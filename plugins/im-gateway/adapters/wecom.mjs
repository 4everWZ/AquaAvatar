import crypto from 'node:crypto';

import {
  isOwnerAllowed,
  validateApprovalCard,
  validateInboundMessage,
  validateOutboundMessage,
} from '../../../packages/contracts/im.mjs';
import {
  DEFAULT_MAX_ATTACHMENT_BYTES,
  decodeApprovalCallback,
  encodeApprovalCallback,
  parseReplyConfirmation,
} from '../router.mjs';

const DECISION_LABELS = Object.freeze({
  approve: '确认执行',
  deny: '取消',
  spit_undo: '吐出来/撤销',
});

const MAX_XML_BYTES = 256 * 1024;
const MAX_ATTACHMENT_REFS = 512;
const TOKEN_EXPIRED_CODES = new Set([40014, 42001]);

function redactSecret(text, secret) {
  const s = String(text ?? '');
  if (!secret) return s;
  return s.split(secret).join('[REDACTED_SECRET]');
}

function unescapeXml(value) {
  return String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function verifyWeComSignature({ token, timestamp, nonce, encryptOrMsg = '', signature }) {
  if (!token || !signature || !timestamp || !nonce) return false;
  const parts = [String(token), String(timestamp), String(nonce)];
  if (encryptOrMsg) parts.push(String(encryptOrMsg));
  parts.sort();
  const digest = crypto.createHash('sha1').update(parts.join(''), 'utf8').digest('hex');
  const expected = Buffer.from(digest, 'utf8');
  const actual = Buffer.from(String(signature).trim().toLowerCase(), 'utf8');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function verifyHmacSignature({ secret, payload, signature }) {
  if (!secret || !signature || payload === undefined || payload === null) return false;
  const raw = typeof payload === 'string' || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload);
  const digest = crypto.createHmac('sha256', String(secret)).update(raw).digest('hex');
  const expected = Buffer.from(digest, 'utf8');
  const actual = Buffer.from(String(signature).trim().toLowerCase().replace(/^sha256=/, ''), 'utf8');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function decryptWeComPayload({ encodingAesKey, encryptBase64, expectedCorpId = '' }) {
  if (typeof encodingAesKey !== 'string' || encodingAesKey.length !== 43) {
    throw new TypeError('WeCom encodingAesKey must be a 43-character base64 string.');
  }
  const aesKey = Buffer.from(`${encodingAesKey}=`, 'base64');
  const iv = aesKey.subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
  decipher.setAutoPadding(false);
  const padded = Buffer.concat([decipher.update(Buffer.from(encryptBase64, 'base64')), decipher.final()]);
  const padLen = padded[padded.length - 1];
  if (!padLen || padLen < 1 || padLen > 32) {
    throw new Error('Invalid WeCom PKCS#7 padding.');
  }
  const content = padded.subarray(0, padded.length - padLen);
  if (content.length < 20) {
    throw new Error('Decrypted WeCom payload too short.');
  }
  const msgLen = content.readUInt32BE(16);
  if (20 + msgLen > content.length) {
    throw new Error('Decrypted WeCom payload length mismatch.');
  }
  const message = content.subarray(20, 20 + msgLen).toString('utf8');
  const corpId = content.subarray(20 + msgLen).toString('utf8');
  if (expectedCorpId && corpId !== expectedCorpId) {
    throw new Error('WeCom corpId mismatch in decrypted payload.');
  }
  return { message, corpId };
}

export function parseWeComXml(xml) {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new TypeError('WeCom XML payload must be a non-empty string.');
  }
  if (Buffer.byteLength(xml, 'utf8') > MAX_XML_BYTES) {
    throw new RangeError('WeCom XML payload exceeds maximum allowed size.');
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new Error('WeCom XML payload rejected: DTD/ENTITY declarations are forbidden.');
  }
  const matchRoot = xml.match(/<xml>([\s\S]*?)<\/xml>/i);
  const body = matchRoot ? matchRoot[1] : xml;
  const result = {};
  const tagPattern = /<([a-zA-Z0-9_]+)>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))\s*<\/\1>/g;
  let match;
  while ((match = tagPattern.exec(body)) !== null) {
    const key = match[1];
    const val = match[2] !== undefined ? match[2] : unescapeXml(match[3] ?? '');
    result[key] = val;
  }
  return result;
}

function buildTemplateCard(card, nonce = '', code4 = '') {
  return {
    card_type: 'button_interaction',
    source: { desc: 'Aqua' },
    main_title: { title: 'Aqua 确认请求', desc: `${card.actionType} (${card.riskLevel})` },
    sub_title_text: code4 ? `${card.summary}\n确认码: ${code4}` : card.summary,
    task_id: card.cardId,
    button_list: card.allowedDecisions.map((decision, idx) => ({
      text: DECISION_LABELS[decision] ?? decision,
      style: decision === 'approve' ? 1 : (decision === 'deny' ? 3 : 2),
      key: encodeApprovalCallback({ decision, cardId: card.cardId, nonce }) || `btn_${idx}`,
    })),
  };
}

export function createWeComAdapter({
  id = 'im_wecom',
  corpId = '',
  corpSecret = '',
  agentId = 0,
  callbackToken = '',
  encodingAesKey = '',
  ownerAllowlist = [],
  apiBaseUrl = 'https://qyapi.weixin.qq.com',
  fetch: fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  tokenRefreshSkewSec = 300,
  maxAttachmentBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('WeCom adapter requires a fetch implementation.');
  }
  const baseUrl = apiBaseUrl.replace(/\/+$/, '');
  const attachmentRefs = new Map();

  let cachedToken = null;
  let tokenExpiresAtMs = 0;
  let refreshPromise = null;
  let tokenRefreshCount = 0;
  let onMessage = null;
  let onConfirmation = null;
  let droppedUnauthorized = 0;
  let droppedBadSignature = 0;

  function rememberAttachmentRef(ref) {
    if (attachmentRefs.size >= MAX_ATTACHMENT_REFS) {
      const oldest = attachmentRefs.keys().next().value;
      if (oldest !== undefined) attachmentRefs.delete(oldest);
    }
    attachmentRefs.set(ref.id, ref);
  }

  async function getAccessToken({ forceRefresh = false } = {}) {
    if (!corpId || !corpSecret) {
      throw new Error('WeCom corpId and corpSecret are required.');
    }
    const skewMs = tokenRefreshSkewSec * 1000;
    if (!forceRefresh && cachedToken && now() < tokenExpiresAtMs - skewMs) {
      return cachedToken;
    }
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
      const url = `${baseUrl}/cgi-bin/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(corpSecret)}`;
      const res = await fetchImpl(url, { method: 'GET' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.errcode !== 0 || !data.access_token) {
        const errText = redactSecret(data?.errmsg ?? `HTTP ${res.status}`, corpSecret);
        throw new Error(`WeCom gettoken failed: ${errText}`);
      }
      const ttlSec = Number.isFinite(data.expires_in) ? data.expires_in : 7200;
      cachedToken = data.access_token;
      tokenExpiresAtMs = now() + ttlSec * 1000;
      tokenRefreshCount += 1;
      return cachedToken;
    })().finally(() => {
      refreshPromise = null;
    });

    return refreshPromise;
  }

  async function callApi(pathWithQuery, init = {}, retried = false) {
    const token = await getAccessToken({ forceRefresh: retried });
    const sep = pathWithQuery.includes('?') ? '&' : '?';
    const url = `${baseUrl}${pathWithQuery}${sep}access_token=${encodeURIComponent(token)}`;
    const res = await fetchImpl(url, init);
    const data = await res.json().catch(() => null);
    if (!retried && data && TOKEN_EXPIRED_CODES.has(data.errcode)) {
      cachedToken = null;
      return callApi(pathWithQuery, init, true);
    }
    if (!res.ok || (data && data.errcode !== 0)) {
      const msg = redactSecret(data?.errmsg ?? `HTTP ${res.status}`, corpSecret);
      throw new Error(`WeCom API ${pathWithQuery} error: ${msg}`);
    }
    return data;
  }

  async function processCallback(payloadInput, { signature, timestamp, nonce, encrypt } = {}) {
    if (callbackToken) {
      const ok = verifyWeComSignature({
        token: callbackToken,
        timestamp,
        nonce,
        encryptOrMsg: encrypt ?? '',
        signature,
      });
      if (!ok) {
        droppedBadSignature += 1;
        return { handled: false, dropped: true, reason: 'invalid_signature' };
      }
    }

    let payload = typeof payloadInput === 'string'
      ? (payloadInput.trim().startsWith('<') ? parseWeComXml(payloadInput) : JSON.parse(payloadInput))
      : payloadInput;

    if (payload?.Encrypt && encodingAesKey) {
      const dec = decryptWeComPayload({
        encodingAesKey,
        encryptBase64: payload.Encrypt,
        expectedCorpId: corpId,
      });
      payload = dec.message.trim().startsWith('<') ? parseWeComXml(dec.message) : JSON.parse(dec.message);
    }

    if (!payload || typeof payload !== 'object') {
      return { handled: false, reason: 'invalid' };
    }

    const senderId = String(payload.FromUserName ?? payload.senderId ?? '');
    if (!isOwnerAllowed(ownerAllowlist, senderId)) {
      droppedUnauthorized += 1;
      return { handled: false, dropped: true, reason: 'unauthorized' };
    }

    const msgType = String(payload.MsgType ?? payload.msgtype ?? 'text').toLowerCase();
    if (msgType === 'event' && String(payload.Event ?? '').toLowerCase() === 'template_card_event') {
      const parsed = decodeApprovalCallback(payload.EventKey ?? '');
      if (!parsed) return { handled: false, reason: 'invalid_callback' };
      const outcome = typeof onConfirmation === 'function'
        ? await onConfirmation({
          channel: 'wecom',
          cardId: parsed.cardId,
          nonce: parsed.nonce,
          decision: parsed.decision,
          senderId,
          conversationId: senderId,
        })
        : null;
      return { handled: true, type: 'template_card_event', outcome };
    }

    const text = String(payload.Content ?? payload.text ?? '');
    const replyConfirm = parseReplyConfirmation(text);
    if (replyConfirm && typeof onConfirmation === 'function') {
      const outcome = await onConfirmation({
        channel: 'wecom',
        code4: replyConfirm.code4,
        decision: replyConfirm.decision,
        senderId,
        conversationId: senderId,
      });
      return { handled: true, type: 'confirmation', outcome };
    }

    const messageId = String(payload.MsgId ?? payload.messageId ?? `${now()}`);
    const attachments = [];
    if (payload.MediaId) {
      const idVal = `wc_media_${messageId}`;
      const kind = msgType === 'image' ? 'image' : (msgType === 'voice' ? 'voice' : 'file');
      const ext = kind === 'image' ? '.jpg' : (kind === 'voice' ? '.amr' : '');
      const name = String(payload.FileName || `media_${messageId}${ext}`);
      const sizeBytes = Number.isSafeInteger(Number(payload.FileSize ?? 0)) && Number(payload.FileSize ?? 0) >= 0
        ? Number(payload.FileSize ?? 0)
        : 0;
      attachments.push({ id: idVal, kind, name, sizeBytes });
      rememberAttachmentRef({ id: idVal, mediaId: String(payload.MediaId), name });
    }

    if (!text.trim() && attachments.length === 0) {
      return { handled: false, reason: 'empty' };
    }

    const inbound = validateInboundMessage({
      channel: 'wecom',
      messageId,
      conversationId: String(payload.conversationId ?? senderId),
      senderId,
      text,
      receivedAtMs: Number.isSafeInteger(Number(payload.CreateTime)) ? Number(payload.CreateTime) * 1000 : now(),
      attachments,
    });

    if (typeof onMessage === 'function') {
      await onMessage(inbound);
    }
    return { handled: true, type: 'message', inbound };
  }

  async function send(outboundInput) {
    const msg = validateOutboundMessage(outboundInput);
    const body = msg.approvalCard
      ? {
        touser: msg.conversationId,
        msgtype: 'template_card',
        agentid: agentId,
        template_card: buildTemplateCard(msg.approvalCard),
      }
      : {
        touser: msg.conversationId,
        msgtype: 'text',
        agentid: agentId,
        text: { content: msg.text },
      };
    try {
      const data = await callApi('/cgi-bin/message/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { ok: true, externalId: data?.msgid ? String(data.msgid) : undefined };
    } catch (error) {
      return { ok: false, error: redactSecret(error?.message ?? error, corpSecret) };
    }
  }

  async function sendApprovalCard(conversationId, cardInput, { nonce = '', code4 = '' } = {}) {
    const card = validateApprovalCard(cardInput);
    try {
      const data = await callApi('/cgi-bin/message/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          touser: conversationId,
          msgtype: 'template_card',
          agentid: agentId,
          template_card: buildTemplateCard(card, nonce, code4),
        }),
      });
      return { ok: true, externalId: data?.msgid ? String(data.msgid) : undefined };
    } catch (error) {
      return { ok: false, error: redactSecret(error?.message ?? error, corpSecret) };
    }
  }

  async function uploadMedia({ type = 'file', filename, data, mimeType = 'application/octet-stream' }) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const form = new FormData();
    form.append('media', new Blob([buf], { type: mimeType }), filename);
    return callApi(`/cgi-bin/media/upload?type=${encodeURIComponent(type)}`, {
      method: 'POST',
      body: form,
    });
  }

  async function downloadAttachment(attachment) {
    const ref = attachmentRefs.get(attachment.id);
    if (!ref) {
      throw new Error(`Unknown WeCom attachment reference: ${attachment.id}`);
    }
    const token = await getAccessToken();
    const url = `${baseUrl}/cgi-bin/media/get?access_token=${encodeURIComponent(token)}&media_id=${encodeURIComponent(ref.mediaId)}`;
    const res = await fetchImpl(url, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`WeCom media download failed: HTTP ${res.status}`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxAttachmentBytes) {
      const err = new RangeError(`WeCom media exceeds size cap (${bytes.byteLength} > ${maxAttachmentBytes} bytes).`);
      err.code = 'ATTACHMENT_TOO_LARGE';
      throw err;
    }
    return {
      data: bytes,
      name: ref.name ?? attachment.name,
      mimeType: res.headers?.get?.('content-type') || attachment.mimeType,
    };
  }

  function start(context = {}) {
    onMessage = context.onMessage ?? null;
    onConfirmation = context.onConfirmation ?? null;
  }

  function stop() {
    onMessage = null;
    onConfirmation = null;
  }

  const meta = Object.freeze({
    id,
    domain: 'im_channel',
    name: 'WeCom Official API',
    version: '1.0.0',
    description: 'Official WeCom (enterprise WeChat) self-built app adapter with token caching, signature verification, template cards, and media API.',
    default_enabled: true,
    capabilities: Object.freeze(['text', 'attachments', 'template_card_approval', 'signature_verify']),
    origin: 'builtin',
  });

  return Object.freeze({
    id,
    domain: 'im_channel',
    apiVersion: 1,
    channel: 'wecom',
    meta,
    start,
    send,
    sendApprovalCard,
    stop,
    getAccessToken,
    processCallback,
    uploadMedia,
    downloadAttachment,
    getStats: () => Object.freeze({
      droppedUnauthorized,
      droppedBadSignature,
      tokenRefreshCount,
      cachedRefs: attachmentRefs.size,
      hasToken: Boolean(cachedToken),
    }),
  });
}
