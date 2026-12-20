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
} from '../router.mjs';

const DECISION_LABELS = Object.freeze({
  approve: '确认执行',
  deny: '取消',
  spit_undo: '吐出来/撤销',
});

const MAX_CALLBACK_BYTES = 64;
const MAX_ATTACHMENT_REFS = 512;

function redactToken(text, token) {
  const s = String(text ?? '');
  if (!token) return s;
  return s.split(token).join('[REDACTED_TOKEN]');
}

function buildInlineKeyboard(card, nonce = '') {
  const row = card.allowedDecisions.map((decision) => {
    const callbackData = encodeApprovalCallback({ decision, cardId: card.cardId, nonce });
    if (Buffer.byteLength(callbackData, 'utf8') > MAX_CALLBACK_BYTES) {
      throw new RangeError(`Telegram callback_data exceeds ${MAX_CALLBACK_BYTES} bytes.`);
    }
    return {
      text: DECISION_LABELS[decision] ?? decision,
      callback_data: callbackData,
    };
  });
  return { inline_keyboard: [row] };
}

function extractAttachments(msg) {
  const out = [];
  const refs = [];
  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const largest = msg.photo.reduce((best, cur) => ((cur.file_size ?? 0) >= (best.file_size ?? 0) ? cur : best));
    const id = `tg_photo_${msg.message_id}`;
    out.push({
      id,
      kind: 'image',
      name: `photo_${msg.message_id}.jpg`,
      sizeBytes: largest.file_size ?? 0,
      mimeType: 'image/jpeg',
    });
    refs.push({ id, fileId: largest.file_id, name: `photo_${msg.message_id}.jpg`, mimeType: 'image/jpeg' });
  }
  if (msg.document) {
    const id = `tg_doc_${msg.message_id}`;
    const name = msg.document.file_name || `doc_${msg.message_id}`;
    out.push({
      id,
      kind: 'file',
      name,
      sizeBytes: msg.document.file_size ?? 0,
      ...(msg.document.mime_type ? { mimeType: msg.document.mime_type } : {}),
    });
    refs.push({ id, fileId: msg.document.file_id, name, mimeType: msg.document.mime_type });
  }
  if (msg.audio) {
    const id = `tg_audio_${msg.message_id}`;
    const name = msg.audio.file_name || `audio_${msg.message_id}.mp3`;
    out.push({
      id,
      kind: 'audio',
      name,
      sizeBytes: msg.audio.file_size ?? 0,
      ...(msg.audio.mime_type ? { mimeType: msg.audio.mime_type } : {}),
    });
    refs.push({ id, fileId: msg.audio.file_id, name, mimeType: msg.audio.mime_type });
  }
  if (msg.voice) {
    const id = `tg_voice_${msg.message_id}`;
    const name = `voice_${msg.message_id}.ogg`;
    out.push({
      id,
      kind: 'voice',
      name,
      sizeBytes: msg.voice.file_size ?? 0,
      mimeType: msg.voice.mime_type ?? 'audio/ogg',
    });
    refs.push({ id, fileId: msg.voice.file_id, name, mimeType: msg.voice.mime_type ?? 'audio/ogg' });
  }
  return { attachments: out, refs };
}

export function createTelegramAdapter({
  id = 'im_telegram',
  botToken = '',
  ownerAllowlist = [],
  apiBaseUrl = 'https://api.telegram.org',
  fetch: fetchImpl = globalThis.fetch,
  pollTimeoutSec = 25,
  pollIntervalMs = 50,
  autoPoll = true,
  maxAttachmentBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('Telegram adapter requires a fetch implementation.');
  }
  const baseUrl = apiBaseUrl.replace(/\/+$/, '');
  const attachmentRefs = new Map();
  let offset = 0;
  let running = false;
  let onMessage = null;
  let onConfirmation = null;
  let loopPromise = null;
  let droppedUnauthorized = 0;

  function rememberAttachmentRef(ref) {
    if (attachmentRefs.size >= MAX_ATTACHMENT_REFS) {
      const oldest = attachmentRefs.keys().next().value;
      if (oldest !== undefined) attachmentRefs.delete(oldest);
    }
    attachmentRefs.set(ref.id, ref);
  }

  async function callApi(method, payload = {}, signal = undefined) {
    if (!botToken) {
      throw new Error('Telegram botToken is not configured.');
    }
    const url = `${baseUrl}/bot${botToken}/${method}`;
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      throw new Error(`Telegram ${method} request failed: ${redactToken(error?.message ?? error, botToken)}`);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const desc = redactToken(data?.description ?? `HTTP ${res.status}`, botToken);
      throw new Error(`Telegram ${method} error: ${desc}`);
    }
    return data.result;
  }

  async function processUpdate(update) {
    if (!update || typeof update !== 'object') return { handled: false, reason: 'invalid' };
    if (Number.isSafeInteger(update.update_id) && update.update_id >= offset) {
      offset = update.update_id + 1;
    }

    if (update.callback_query) {
      const cq = update.callback_query;
      const senderId = String(cq.from?.id ?? '');
      if (!isOwnerAllowed(ownerAllowlist, senderId)) {
        droppedUnauthorized += 1;
        return { handled: false, dropped: true, reason: 'unauthorized' };
      }
      const parsed = decodeApprovalCallback(cq.data);
      if (!parsed) {
        return { handled: false, reason: 'invalid_callback' };
      }
      const conversationId = String(cq.message?.chat?.id ?? senderId);
      let outcome = null;
      if (typeof onConfirmation === 'function') {
        outcome = await onConfirmation({
          channel: 'telegram',
          cardId: parsed.cardId,
          nonce: parsed.nonce,
          decision: parsed.decision,
          senderId,
          conversationId,
        });
      }
      await callApi('answerCallbackQuery', {
        callback_query_id: cq.id,
        text: outcome?.ok ? '已处理' : `已拒绝: ${outcome?.reason ?? 'unknown'}`,
      }).catch(() => null);
      return { handled: true, type: 'callback_query', outcome };
    }

    const msg = update.message;
    if (!msg) return { handled: false, reason: 'unsupported_update' };

    const senderId = String(msg.from?.id ?? '');
    if (!isOwnerAllowed(ownerAllowlist, senderId)) {
      droppedUnauthorized += 1;
      return { handled: false, dropped: true, reason: 'unauthorized' };
    }

    const text = typeof msg.text === 'string' ? msg.text : (typeof msg.caption === 'string' ? msg.caption : '');
    const { attachments, refs } = extractAttachments(msg);
    if (!text.trim() && attachments.length === 0) {
      return { handled: false, reason: 'empty' };
    }
    for (const ref of refs) rememberAttachmentRef(ref);

    const inbound = validateInboundMessage({
      channel: 'telegram',
      messageId: String(msg.message_id),
      conversationId: String(msg.chat?.id ?? senderId),
      senderId,
      text,
      receivedAtMs: Number.isSafeInteger(msg.date) ? msg.date * 1000 : Date.now(),
      attachments,
      ...(msg.reply_to_message?.message_id !== undefined ? { replyToId: String(msg.reply_to_message.message_id) } : {}),
    });

    if (typeof onMessage === 'function') {
      await onMessage(inbound);
    }
    return { handled: true, type: 'message', inbound };
  }

  async function pollOnce(signal) {
    const updates = await callApi('getUpdates', {
      offset,
      timeout: pollTimeoutSec,
      allowed_updates: ['message', 'callback_query'],
    }, signal);
    const list = Array.isArray(updates) ? updates : [];
    const results = [];
    for (const update of list) {
      results.push(await processUpdate(update));
    }
    return results;
  }

  async function send(outboundInput) {
    const msg = validateOutboundMessage(outboundInput);
    const payload = {
      chat_id: msg.conversationId,
      text: msg.text,
      ...(msg.replyToId ? { reply_to_message_id: Number(msg.replyToId) || undefined } : {}),
      ...(msg.approvalCard ? { reply_markup: buildInlineKeyboard(msg.approvalCard) } : {}),
    };
    try {
      const result = await callApi('sendMessage', payload);
      return { ok: true, externalId: result?.message_id !== undefined ? String(result.message_id) : undefined };
    } catch (error) {
      return { ok: false, error: redactToken(error?.message ?? error, botToken) };
    }
  }

  async function sendApprovalCard(conversationId, cardInput, { nonce = '' } = {}) {
    const card = validateApprovalCard(cardInput);
    const text = `[确认请求] ${card.summary}\n风险级别: ${card.riskLevel}\n操作: ${card.actionType}`;
    try {
      const result = await callApi('sendMessage', {
        chat_id: conversationId,
        text,
        reply_markup: buildInlineKeyboard(card, nonce),
      });
      return { ok: true, externalId: result?.message_id !== undefined ? String(result.message_id) : undefined };
    } catch (error) {
      return { ok: false, error: redactToken(error?.message ?? error, botToken) };
    }
  }

  async function downloadAttachment(attachment) {
    const ref = attachmentRefs.get(attachment.id);
    if (!ref) {
      throw new Error(`Unknown Telegram attachment reference: ${attachment.id}`);
    }
    const fileInfo = await callApi('getFile', { file_id: ref.fileId });
    const filePath = fileInfo?.file_path;
    if (typeof filePath !== 'string' || !filePath || filePath.includes('..') || filePath.startsWith('/')) {
      throw new Error('Telegram getFile returned invalid file_path.');
    }
    if (Number.isSafeInteger(fileInfo.file_size) && fileInfo.file_size > maxAttachmentBytes) {
      const err = new RangeError(`Telegram file exceeds size cap (${fileInfo.file_size} > ${maxAttachmentBytes} bytes).`);
      err.code = 'ATTACHMENT_TOO_LARGE';
      throw err;
    }
    const downloadUrl = `${baseUrl}/file/bot${botToken}/${filePath}`;
    const res = await fetchImpl(downloadUrl);
    if (!res.ok) {
      throw new Error(`Telegram file download failed: HTTP ${res.status}`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxAttachmentBytes) {
      const err = new RangeError(`Telegram file exceeds size cap (${bytes.byteLength} > ${maxAttachmentBytes} bytes).`);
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
    running = true;
    const signal = context.signal;
    if (autoPoll && botToken) {
      loopPromise = (async () => {
        while (running && !signal?.aborted) {
          try {
            await pollOnce(signal);
          } catch {
            if (!running || signal?.aborted) break;
          }
          if (pollIntervalMs > 0 && running && !signal?.aborted) {
            await new Promise((resolve) => {
              const t = setTimeout(resolve, pollIntervalMs);
              t.unref?.();
            });
          }
        }
      })();
    }
  }

  async function stop() {
    running = false;
    if (loopPromise) {
      await loopPromise.catch(() => null);
      loopPromise = null;
    }
  }

  const meta = Object.freeze({
    id,
    domain: 'im_channel',
    name: 'Telegram Bot API',
    version: '1.0.0',
    description: 'Official Telegram Bot API adapter with long polling, inline approvals, and file staging.',
    default_enabled: true,
    capabilities: Object.freeze(['text', 'attachments', 'inline_approval', 'long_polling']),
    origin: 'builtin',
  });

  return Object.freeze({
    id,
    domain: 'im_channel',
    apiVersion: 1,
    channel: 'telegram',
    meta,
    start,
    send,
    sendApprovalCard,
    stop,
    pollOnce,
    processUpdate,
    downloadAttachment,
    getStats: () => Object.freeze({ offset, droppedUnauthorized, cachedRefs: attachmentRefs.size }),
  });
}
