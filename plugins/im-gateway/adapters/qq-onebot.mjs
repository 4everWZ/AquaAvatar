import {
  isOwnerAllowed,
  validateApprovalCard,
  validateInboundMessage,
  validateOutboundMessage,
} from '../../../packages/contracts/im.mjs';
import {
  DEFAULT_MAX_ATTACHMENT_BYTES,
  parseReplyConfirmation,
} from '../router.mjs';

const MAX_ATTACHMENT_REFS = 512;
const MAX_BUCKETS = 256;

function redactSecret(text, secret) {
  const s = String(text ?? '');
  if (!secret) return s;
  return s.split(secret).join('[REDACTED_TOKEN]');
}

function unescapeCqValue(raw) {
  return String(raw ?? '')
    .replace(/&#44;/g, ',')
    .replace(/&#91;/g, '[')
    .replace(/&#93;/g, ']')
    .replace(/&amp;/g, '&');
}

function parseCqString(raw) {
  const segments = [];
  const pattern = /\[CQ:([a-zA-Z0-9_-]+)((?:,[^\]=]+=[^\],]*)*)\]/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const text = unescapeCqValue(raw.slice(lastIndex, match.index));
      if (text) segments.push({ type: 'text', data: { text } });
    }
    const type = match[1];
    const data = {};
    const paramStr = match[2] || '';
    if (paramStr) {
      for (const pair of paramStr.slice(1).split(',')) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) continue;
        const key = pair.slice(0, eqIdx).trim();
        const val = unescapeCqValue(pair.slice(eqIdx + 1));
        data[key] = val;
      }
    }
    segments.push({ type, data });
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < raw.length) {
    const tail = unescapeCqValue(raw.slice(lastIndex));
    if (tail) segments.push({ type: 'text', data: { text: tail } });
  }
  return segments;
}

export function parseCqSegments(message, messageId = 'msg') {
  const segments = Array.isArray(message)
    ? message
    : (typeof message === 'string' ? parseCqString(message) : []);

  const textParts = [];
  const attachments = [];
  const refs = [];
  let attIdx = 0;

  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') continue;
    const type = seg.type;
    const data = seg.data ?? {};
    if (type === 'text' && typeof data.text === 'string') {
      textParts.push(data.text);
    } else if (type === 'image') {
      attIdx += 1;
      const id = `qq_img_${messageId}_${attIdx}`;
      const name = String(data.name || data.file || `image_${attIdx}.png`);
      const sizeBytes = Number.isSafeInteger(Number(data.file_size ?? data.size)) && Number(data.file_size ?? data.size) >= 0
        ? Number(data.file_size ?? data.size)
        : 0;
      attachments.push({ id, kind: 'image', name, sizeBytes, mimeType: 'image/png' });
      refs.push({
        id,
        name,
        file: typeof data.file === 'string' ? data.file : undefined,
        url: typeof data.url === 'string' ? data.url : undefined,
        mimeType: 'image/png',
      });
    } else if (type === 'file') {
      attIdx += 1;
      const id = `qq_file_${messageId}_${attIdx}`;
      const name = String(data.name || data.file || `file_${attIdx}`);
      const rawSize = Number(data.file_size ?? data.size ?? 0);
      const sizeBytes = Number.isSafeInteger(rawSize) && rawSize >= 0 ? rawSize : 0;
      attachments.push({ id, kind: 'file', name, sizeBytes });
      refs.push({
        id,
        name,
        file: typeof data.file === 'string' ? data.file : undefined,
        fileId: typeof data.file_id === 'string' ? data.file_id : undefined,
        url: typeof data.url === 'string' ? data.url : undefined,
      });
    }
  }

  return {
    text: textParts.join('').trim(),
    attachments,
    refs,
  };
}

export class TokenBucketLimiter {
  #capacity;
  #refillPerMs;
  #now;
  #buckets = new Map();

  constructor({ capacity = 5, refillPerSec = 1, now = () => Date.now() } = {}) {
    if (!Number.isFinite(capacity) || capacity <= 0) {
      throw new RangeError('TokenBucketLimiter capacity must be positive.');
    }
    if (!Number.isFinite(refillPerSec) || refillPerSec <= 0) {
      throw new RangeError('TokenBucketLimiter refillPerSec must be positive.');
    }
    this.#capacity = capacity;
    this.#refillPerMs = refillPerSec / 1000;
    this.#now = now;
  }

  tryConsume(key, cost = 1) {
    const id = String(key ?? 'default');
    const currentMs = this.#now();
    let bucket = this.#buckets.get(id);
    if (!bucket) {
      if (this.#buckets.size >= MAX_BUCKETS) {
        const oldest = this.#buckets.keys().next().value;
        if (oldest !== undefined) this.#buckets.delete(oldest);
      }
      bucket = { tokens: this.#capacity, lastRefillMs: currentMs };
      this.#buckets.set(id, bucket);
    } else {
      const elapsed = Math.max(0, currentMs - bucket.lastRefillMs);
      bucket.tokens = Math.min(this.#capacity, bucket.tokens + elapsed * this.#refillPerMs);
      bucket.lastRefillMs = currentMs;
    }

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return { allowed: true, retryAfterMs: 0, remaining: bucket.tokens };
    }
    const deficit = cost - bucket.tokens;
    const retryAfterMs = Math.ceil(deficit / this.#refillPerMs);
    return { allowed: false, retryAfterMs, remaining: bucket.tokens };
  }

  reset() {
    this.#buckets.clear();
  }
}

export function createQqOneBotAdapter({
  id = 'im_qq_onebot',
  ownerAllowlist = [],
  httpUrl = '',
  wsUrl = '',
  accessToken = '',
  allowGroupMessages = false,
  fetch: fetchImpl = globalThis.fetch,
  WebSocketImpl = globalThis.WebSocket,
  autoConnect = true,
  rateLimit = { capacity: 5, refillPerSec: 1 },
  outboundRateLimit = { capacity: 5, refillPerSec: 1 },
  now = () => Date.now(),
  maxAttachmentBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
} = {}) {
  const baseHttpUrl = httpUrl ? httpUrl.replace(/\/+$/, '') : '';
  const inboundLimiter = new TokenBucketLimiter({ ...rateLimit, now });
  const outboundLimiter = new TokenBucketLimiter({ ...outboundRateLimit, now });
  const attachmentRefs = new Map();

  let ws = null;
  let onMessage = null;
  let onConfirmation = null;
  let droppedUnauthorized = 0;
  let droppedGroup = 0;
  let rateLimitedInbound = 0;
  let rateLimitedOutbound = 0;

  function rememberAttachmentRef(ref) {
    if (attachmentRefs.size >= MAX_ATTACHMENT_REFS) {
      const oldest = attachmentRefs.keys().next().value;
      if (oldest !== undefined) attachmentRefs.delete(oldest);
    }
    attachmentRefs.set(ref.id, ref);
  }

  async function callHttpAction(action, params) {
    if (!baseHttpUrl) {
      throw new Error('QQ OneBot HTTP URL is not configured.');
    }
    const headers = { 'content-type': 'application/json' };
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    const res = await fetchImpl(`${baseHttpUrl}/${action}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || (data && data.status === 'failed')) {
      const msg = redactSecret(data?.wording ?? data?.message ?? `HTTP ${res.status}`, accessToken);
      throw new Error(`OneBot ${action} failed: ${msg}`);
    }
    return data?.data ?? data;
  }

  async function sendAction(action, params) {
    if (ws && ws.readyState === 1) {
      const echo = `aq_${now()}_${Math.random().toString(16).slice(2, 8)}`;
      ws.send(JSON.stringify({ action, params, echo }));
      return { message_id: echo };
    }
    return callHttpAction(action, params);
  }

  async function processEvent(event) {
    if (!event || typeof event !== 'object') return { handled: false, reason: 'invalid' };
    if (event.post_type !== 'message') return { handled: false, reason: 'ignored_post_type' };

    if (event.message_type !== 'private') {
      if (!allowGroupMessages) {
        droppedGroup += 1;
        return { handled: false, dropped: true, reason: 'group_disabled' };
      }
    }

    const senderId = String(event.user_id ?? '');
    if (!isOwnerAllowed(ownerAllowlist, senderId)) {
      droppedUnauthorized += 1;
      return { handled: false, dropped: true, reason: 'unauthorized' };
    }

    const limit = inboundLimiter.tryConsume(senderId);
    if (!limit.allowed) {
      rateLimitedInbound += 1;
      return { handled: false, dropped: true, reason: 'rate_limited', retryAfterMs: limit.retryAfterMs };
    }

    const messageId = String(event.message_id ?? `${now()}`);
    const parsed = parseCqSegments(event.message ?? event.raw_message ?? '', messageId);
    if (!parsed.text && parsed.attachments.length === 0) {
      return { handled: false, reason: 'empty' };
    }

    const conversationId = event.message_type === 'group'
      ? `group_${event.group_id}`
      : senderId;

    const replyConfirm = parseReplyConfirmation(parsed.text);
    if (replyConfirm && typeof onConfirmation === 'function') {
      const outcome = await onConfirmation({
        channel: 'qq_onebot_v11',
        code4: replyConfirm.code4,
        decision: replyConfirm.decision,
        senderId,
        conversationId,
      });
      return { handled: true, type: 'confirmation', outcome };
    }

    for (const ref of parsed.refs) rememberAttachmentRef(ref);

    const inbound = validateInboundMessage({
      channel: 'qq_onebot_v11',
      messageId,
      conversationId,
      senderId,
      text: parsed.text,
      receivedAtMs: Number.isSafeInteger(event.time) ? event.time * 1000 : now(),
      attachments: parsed.attachments,
    });

    if (typeof onMessage === 'function') {
      await onMessage(inbound);
    }
    return { handled: true, type: 'message', inbound };
  }

  async function send(outboundInput) {
    const msg = validateOutboundMessage(outboundInput);
    const limit = outboundLimiter.tryConsume(msg.conversationId);
    if (!limit.allowed) {
      rateLimitedOutbound += 1;
      return { ok: false, error: 'rate_limited', retryAfterMs: limit.retryAfterMs };
    }
    try {
      const isGroup = msg.conversationId.startsWith('group_');
      const action = isGroup ? 'send_group_msg' : 'send_private_msg';
      const targetKey = isGroup ? 'group_id' : 'user_id';
      const targetVal = isGroup ? Number(msg.conversationId.slice(6)) : Number(msg.conversationId);
      const payload = {
        [targetKey]: Number.isSafeInteger(targetVal) ? targetVal : msg.conversationId,
        message: msg.text,
      };
      const result = await sendAction(action, payload);
      return { ok: true, externalId: result?.message_id !== undefined ? String(result.message_id) : undefined };
    } catch (error) {
      return { ok: false, error: redactSecret(error?.message ?? error, accessToken) };
    }
  }

  async function sendApprovalCard(conversationId, cardInput, { code4 = '' } = {}) {
    const card = validateApprovalCard(cardInput);
    const code = code4 || card.cardId.slice(-4);
    const lines = [
      `[Aqua 确认请求] ${card.summary}`,
      `风险级别: ${card.riskLevel} | 操作: ${card.actionType}`,
      `回复: 确认 ${code}  或  取消 ${code}`,
    ];
    if (card.allowedDecisions.includes('spit_undo')) {
      lines.push(`撤销: 吐出 ${code}`);
    }
    return send({
      channel: 'qq_onebot_v11',
      conversationId,
      text: lines.join('\n'),
      approvalCard: card,
    });
  }

  async function downloadAttachment(attachment) {
    const ref = attachmentRefs.get(attachment.id);
    if (!ref) {
      throw new Error(`Unknown QQ attachment reference: ${attachment.id}`);
    }
    let url = ref.url;
    if (!url && ref.fileId && baseHttpUrl) {
      const fileData = await callHttpAction('get_file', { file_id: ref.fileId });
      url = fileData?.url;
    }
    if (!url || typeof url !== 'string') {
      throw new Error(`QQ attachment ${attachment.id} has no downloadable URL.`);
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error('QQ attachment URL is invalid.');
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error(`Unsupported QQ attachment URL protocol: ${parsedUrl.protocol}`);
    }
    const res = await fetchImpl(url);
    if (!res.ok) {
      throw new Error(`QQ attachment download failed: HTTP ${res.status}`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxAttachmentBytes) {
      const err = new RangeError(`QQ attachment exceeds size cap (${bytes.byteLength} > ${maxAttachmentBytes} bytes).`);
      err.code = 'ATTACHMENT_TOO_LARGE';
      throw err;
    }
    return {
      data: bytes,
      name: ref.name ?? attachment.name,
      mimeType: ref.mimeType ?? attachment.mimeType,
    };
  }

  function start(context = {}) {
    onMessage = context.onMessage ?? null;
    onConfirmation = context.onConfirmation ?? null;
    if (autoConnect && wsUrl && typeof WebSocketImpl === 'function') {
      const urlObj = new URL(wsUrl);
      if (accessToken && !urlObj.searchParams.has('access_token')) {
        urlObj.searchParams.set('access_token', accessToken);
      }
      ws = new WebSocketImpl(urlObj.toString());
      ws.addEventListener?.('message', (evt) => {
        try {
          const payload = JSON.parse(String(evt.data));
          void processEvent(payload);
        } catch {
          // Malformed WS frames ignored.
        }
      });
      context.signal?.addEventListener?.('abort', () => {
        ws?.close?.();
      }, { once: true });
    }
  }

  function stop() {
    if (ws) {
      try {
        ws.close?.();
      } catch {
        // Ignore close errors.
      }
      ws = null;
    }
  }

  const meta = Object.freeze({
    id,
    domain: 'im_channel',
    name: 'QQ OneBot v11',
    version: '1.0.0',
    description: 'Standard OneBot v11 adapter (NapCatQQ alt) with owner allowlist, token-bucket limiter, CQ parsing, and reply confirmation.',
    default_enabled: true,
    capabilities: Object.freeze(['text', 'attachments', 'rate_limit', 'reply_approval']),
    origin: 'builtin',
  });

  return Object.freeze({
    id,
    domain: 'im_channel',
    apiVersion: 1,
    channel: 'qq_onebot_v11',
    meta,
    start,
    send,
    sendApprovalCard,
    stop,
    processEvent,
    downloadAttachment,
    getStats: () => Object.freeze({
      droppedUnauthorized,
      droppedGroup,
      rateLimitedInbound,
      rateLimitedOutbound,
      cachedRefs: attachmentRefs.size,
    }),
  });
}
