import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  IM_CHANNEL_KINDS,
  isOwnerAllowed,
  validateApprovalCard,
  validateImChannelPlugin,
  validateInboundMessage,
  validateOutboundMessage,
} from '../../packages/contracts/im.mjs';
import {
  PluginHub,
  PluginRegistry,
  validatePluginMeta,
} from '../../packages/engine/plugin_hub.mjs';

export const DEFAULT_MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const DEFAULT_APPROVAL_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_ISOLATION_TIMEOUT_MS = 15_000;

const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const SAFE_NAME_CHARS = /[^a-zA-Z0-9._\-\u4e00-\u9fff]+/g;
const BIDI_OR_CTL_RE = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const DECISION_CODE = Object.freeze({ approve: 'a', deny: 'd', spit_undo: 'u' });
const CODE_DECISION = Object.freeze({ a: 'approve', d: 'deny', u: 'spit_undo' });

export function encodeApprovalCallback({ decision, cardId, nonce }) {
  const short = DECISION_CODE[decision];
  if (!short) throw new TypeError(`Unsupported approval decision: ${String(decision)}`);
  return `aq|${short}|${cardId}|${nonce}`;
}

export function decodeApprovalCallback(raw) {
  if (typeof raw !== 'string') return null;
  const parts = raw.split('|');
  if (parts.length !== 4 || parts[0] !== 'aq') return null;
  const decision = CODE_DECISION[parts[1]];
  const cardId = parts[2];
  const nonce = parts[3];
  if (!decision || !cardId || !nonce) return null;
  return { decision, cardId, nonce };
}

export function parseReplyConfirmation(text) {
  if (typeof text !== 'string') return null;
  const match = text.trim().match(/^(确认|取消|撤回|吐出|approve|deny)\s+([a-zA-Z0-9]{4,8})$/i);
  if (!match) return null;
  const verb = match[1].toLowerCase();
  const code4 = match[2].toLowerCase();
  let decision;
  if (verb === '确认' || verb === 'approve') decision = 'approve';
  else if (verb === '取消' || verb === 'deny') decision = 'deny';
  else decision = 'spit_undo';
  return { decision, code4 };
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function sanitizeAttachmentName(rawName) {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw new TypeError('Attachment name must be a non-empty string.');
  }
  const trimmed = rawName.trim();
  const candidates = [trimmed, safeDecodeURIComponent(trimmed)];
  for (const candidate of candidates) {
    if (candidate.includes('\0')) {
      throw new Error('Attachment name contains null byte.');
    }
    if (BIDI_OR_CTL_RE.test(candidate)) {
      throw new Error('Attachment name rejected due to bidi override or control character.');
    }
    if (candidate.includes(':')) {
      throw new Error('Attachment name rejected due to colon (drive prefix or NTFS alternate data stream).');
    }
    if (/^[a-zA-Z]:/.test(candidate) || candidate.startsWith('/') || candidate.startsWith('\\')) {
      throw new Error('Attachment name must not be an absolute path.');
    }
    const segments = candidate.split(/[\\/]+/);
    if (segments.length > 1 || segments.some((seg) => seg === '..' || seg === '.')) {
      throw new Error('Attachment name rejected due to path traversal segment.');
    }
  }
  const extRaw = path.posix.extname(trimmed);
  const ext = extRaw.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
  const baseRaw = trimmed.slice(0, trimmed.length - extRaw.length);
  const baseClean = baseRaw.replace(SAFE_NAME_CHARS, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 64) || 'file';
  let result = `${baseClean}${ext}`;
  if (RESERVED_WIN_NAMES.test(result)) {
    result = `_${result}`;
  }
  return result;
}

export function stageAttachmentToInbox({
  inboxDir,
  attachmentId,
  originalName,
  data,
  maxBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
  mimeType,
  channel,
  senderId,
  nowMs = Date.now(),
}) {
  if (typeof inboxDir !== 'string' || !inboxDir.trim()) {
    throw new TypeError('inboxDir must be a non-empty directory path.');
  }
  const buf = Buffer.isBuffer(data)
    ? data
    : (data instanceof Uint8Array ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null);
  if (!buf) {
    throw new TypeError('Attachment data must be a Buffer or Uint8Array.');
  }
  if (buf.byteLength > maxBytes) {
    const err = new RangeError(`Attachment exceeds size cap (${buf.byteLength} > ${maxBytes} bytes).`);
    err.code = 'ATTACHMENT_TOO_LARGE';
    throw err;
  }

  const sanitizedName = sanitizeAttachmentName(originalName);
  const digest = crypto.createHash('sha256').update(buf).digest('hex');
  const idPrefix = String(attachmentId || digest.slice(0, 12)).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  const storedName = `${nowMs}_${idPrefix}_${sanitizedName}`;

  const resolvedRoot = path.resolve(inboxDir);
  const targetPath = path.resolve(resolvedRoot, storedName);
  const relative = path.relative(resolvedRoot, targetPath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    const err = new Error('Resolved attachment path escapes inbox directory.');
    err.code = 'PATH_TRAVERSAL';
    throw err;
  }

  fs.mkdirSync(resolvedRoot, { recursive: true });
  fs.writeFileSync(targetPath, buf);

  return Object.freeze({
    id: String(attachmentId || digest.slice(0, 16)),
    name: sanitizedName,
    storedName,
    path: targetPath,
    sizeBytes: buf.byteLength,
    digest: `sha256:${digest}`,
    ...(mimeType ? { mimeType } : {}),
    ...(channel ? { channel } : {}),
    ...(senderId ? { senderId } : {}),
    stagedAtMs: nowMs,
  });
}

function timingSafeMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function makeShortCardId() {
  return `c_${crypto.randomBytes(6).toString('hex')}`;
}

function makeNonce() {
  return crypto.randomBytes(9).toString('base64url');
}

function makeCode4(existing) {
  for (let i = 0; i < 32; i += 1) {
    const num = crypto.randomInt(1000, 10000);
    const code = String(num);
    if (!existing.has(code)) return code;
  }
  return crypto.randomBytes(2).toString('hex');
}

function resolveAllowlist(ownerAllowlist, channel) {
  if (Array.isArray(ownerAllowlist) || ownerAllowlist instanceof Set) {
    return ownerAllowlist;
  }
  if (ownerAllowlist && typeof ownerAllowlist === 'object') {
    if (Object.hasOwn(ownerAllowlist, channel)) {
      return ownerAllowlist[channel];
    }
    return [];
  }
  return [];
}

function buildDefaultMeta(plugin) {
  return validatePluginMeta({
    id: plugin.id,
    domain: 'im_channel',
    name: plugin.channel,
    version: '1.0.0',
    description: `IM channel adapter for ${plugin.channel}`,
    default_enabled: true,
    capabilities: ['text'],
    origin: 'builtin',
  });
}

export function createImGateway({
  pluginHub = new PluginHub(),
  registry = null,
  ownerAllowlist = [],
  bridge = {},
  inboxDir = null,
  maxAttachmentBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
  approvalTtlMs = DEFAULT_APPROVAL_TTL_MS,
  isolationTimeoutMs = DEFAULT_ISOLATION_TIMEOUT_MS,
  onActivity = null,
  onAudit = null,
  now = () => Date.now(),
} = {}) {
  const imRegistry = registry ?? pluginHub.getRegistry('im_channel') ?? new PluginRegistry('im_channel', { trackGrants: true });
  if (pluginHub.getRegistry('im_channel') !== imRegistry) {
    pluginHub.registerRegistry('im_channel', imRegistry);
  }

  const adapters = new Map();
  const channelToPluginId = new Map();
  const abortControllers = new Map();
  const approvals = new Map();
  const activeCodeIndex = new Map();

  const stats = {
    inboundAccepted: 0,
    inboundDroppedUnauthorized: 0,
    inboundDroppedInvalid: 0,
    attachmentsStaged: 0,
    attachmentsRejected: 0,
    approvalsIssued: 0,
    approvalsConfirmed: 0,
    approvalsDenied: 0,
    approvalsRejected: 0,
    approvalsRejectedByReason: {
      unauthorized: 0,
      not_found: 0,
      replayed: 0,
      expired: 0,
      invalid_decision: 0,
      wrong_channel: 0,
      invalid_nonce: 0,
      revision_mismatch: 0,
      grant_revoked: 0,
      execution_failed: 0,
    },
    outboundSent: 0,
    outboundFailed: 0,
    adapterErrors: 0,
  };

  function emitAudit(event) {
    if (typeof onAudit === 'function') {
      try {
        onAudit({ ...event, atMs: now() });
      } catch {
        // Audit observers must never break routing.
      }
    }
  }

  function emitActivity(event) {
    if (typeof onActivity === 'function') {
      try {
        onActivity({ ...event, atMs: now() });
      } catch {
        // Presence hooks must never break routing.
      }
    }
  }

  function checkOwner(channel, senderId, overrideAllowlist = null) {
    const list = overrideAllowlist ?? resolveAllowlist(ownerAllowlist, channel);
    return isOwnerAllowed(list, senderId);
  }

  function registerAdapter(adapter, { replace = false } = {}) {
    const contract = validateImChannelPlugin(adapter);
    const meta = adapter.meta ? validatePluginMeta(adapter.meta) : buildDefaultMeta(adapter);
    if (meta.id !== contract.id) {
      throw new TypeError(`Adapter meta.id "${meta.id}" does not match id "${contract.id}".`);
    }
    const wrapped = {
      ...adapter,
      meta,
      id: contract.id,
      domain: 'im_channel',
      apiVersion: 1,
      channel: contract.channel,
      start: contract.start,
      send: contract.send,
      stop: contract.stop,
      ...(contract.sendApprovalCard ? { sendApprovalCard: contract.sendApprovalCard } : {}),
    };
    imRegistry.register(wrapped, { replace });
    adapters.set(contract.id, wrapped);
    channelToPluginId.set(contract.channel, contract.id);
    return meta;
  }

  function getAdapterForChannel(channel) {
    const pluginId = channelToPluginId.get(channel);
    if (!pluginId) return null;
    if (!imRegistry.isEnabled(pluginId)) return null;
    const adapter = adapters.get(pluginId);
    return adapter ? { pluginId, adapter } : null;
  }

  function issueApprovalCard({
    channel,
    conversationId,
    actionType,
    summary,
    riskLevel = 'confirm',
    allowedDecisions = ['approve', 'deny'],
    batchId,
    actionPayload = null,
    ttlMs = approvalTtlMs,
    targetOwnerIds = null,
  }) {
    if (!IM_CHANNEL_KINDS.includes(channel)) {
      throw new TypeError(`Unsupported approval channel: ${String(channel)}`);
    }
    const entry = getAdapterForChannel(channel);
    if (!entry) throw new Error(`No enabled adapter for approval channel: ${channel}`);
    const issuedAtMs = now();
    const cardId = makeShortCardId();
    const nonce = makeNonce();
    const code4 = makeCode4(activeCodeIndex);
    const card = validateApprovalCard({
      cardId,
      actionType,
      summary,
      riskLevel,
      expiresAtMs: issuedAtMs + ttlMs,
      allowedDecisions,
      ...(batchId !== undefined ? { batchId } : {}),
    });
    const record = {
      card,
      nonce,
      code4,
      revision: 1,
      state: 'pending',
      channel,
      pluginId: entry.pluginId,
      generation: imRegistry.generation(entry.pluginId),
      conversationId,
      actionPayload,
      targetOwnerIds,
      issuedAtMs,
      decidedAtMs: null,
      decidedBy: null,
    };
    approvals.set(cardId, record);
    activeCodeIndex.set(code4, cardId);
    stats.approvalsIssued += 1;
    emitAudit({ type: 'approval_issued', channel, cardId, actionType, riskLevel, expiresAtMs: card.expiresAtMs });
    return Object.freeze({ card, nonce, code4, revision: record.revision });
  }

  function rejectApproval(reason, extra = {}) {
    stats.approvalsRejected += 1;
    if (Object.hasOwn(stats.approvalsRejectedByReason, reason)) {
      stats.approvalsRejectedByReason[reason] += 1;
    }
    emitAudit({ type: 'approval_rejected', reason, ...extra });
    return Object.freeze({ ok: false, reason });
  }

  async function confirmApproval({
    channel,
    cardId = null,
    code4 = null,
    nonce = null,
    decision,
    senderId,
    conversationId = null,
    expectedRevision = null,
  }) {
    const normalizedCode = typeof code4 === 'string' ? code4.trim().toLowerCase() : null;
    const resolvedId = cardId ?? (normalizedCode ? activeCodeIndex.get(normalizedCode) ?? null : null);
    const record = resolvedId ? approvals.get(resolvedId) : null;

    if (!checkOwner(channel, senderId, record?.targetOwnerIds ?? null)) {
      return rejectApproval('unauthorized', { channel, cardId: resolvedId, senderId: String(senderId ?? '') });
    }
    if (!record) {
      return rejectApproval('not_found', { channel, cardId: resolvedId, code4: normalizedCode });
    }
    if (record.channel !== channel) {
      return rejectApproval('wrong_channel', { channel, expectedChannel: record.channel, cardId: record.card.cardId });
    }
    if (record.state !== 'pending') {
      return rejectApproval('replayed', { channel, cardId: record.card.cardId, state: record.state });
    }
    const currentMs = now();
    if (currentMs > record.card.expiresAtMs) {
      record.state = 'expired';
      activeCodeIndex.delete(record.code4);
      return rejectApproval('expired', { channel, cardId: record.card.cardId });
    }
    if (nonce !== null && !timingSafeMatch(record.nonce, nonce)) {
      return rejectApproval('invalid_nonce', { channel, cardId: record.card.cardId });
    }
    if (nonce === null && (!normalizedCode || !timingSafeMatch(record.code4.toLowerCase(), normalizedCode))) {
      return rejectApproval('invalid_nonce', { channel, cardId: record.card.cardId });
    }
    if (expectedRevision !== null && expectedRevision !== record.revision) {
      return rejectApproval('revision_mismatch', { channel, cardId: record.card.cardId, expectedRevision, actualRevision: record.revision });
    }
    if (!record.card.allowedDecisions.includes(decision)) {
      return rejectApproval('invalid_decision', { channel, cardId: record.card.cardId, decision });
    }

    const entry = getAdapterForChannel(channel);
    if (!entry || entry.pluginId !== record.pluginId || imRegistry.generation(entry.pluginId) !== record.generation) {
      record.state = 'revoked';
      activeCodeIndex.delete(record.code4);
      return rejectApproval('grant_revoked', { channel, cardId: record.card.cardId });
    }

    // Consume single-use card before invoking side effects.
    record.state = decision === 'approve' ? 'approved' : (decision === 'spit_undo' ? 'undone' : 'denied');
    record.revision += 1;
    record.decidedAtMs = currentMs;
    record.decidedBy = senderId;
    activeCodeIndex.delete(record.code4);

    let executionResult = null;
    if (decision === 'approve' || decision === 'spit_undo') {
      stats.approvalsConfirmed += 1;
      if (typeof bridge.executeAction === 'function') {
        try {
          executionResult = await bridge.executeAction({
            card: record.card,
            decision,
            actionPayload: record.actionPayload,
            channel,
            conversationId: conversationId ?? record.conversationId,
            senderId,
            decidedAtMs: currentMs,
          });
        } catch (error) {
          stats.approvalsRejected += 1;
          stats.approvalsRejectedByReason.execution_failed += 1;
          const detail = error instanceof Error ? error.message : String(error);
          emitAudit({ type: 'approval_execution_failed', channel, cardId: record.card.cardId, error: detail });
          return Object.freeze({ ok: false, reason: 'execution_failed', error: detail, revision: record.revision });
        }
      }
    } else {
      stats.approvalsDenied += 1;
    }

    emitAudit({ type: 'approval_decided', channel, cardId: record.card.cardId, decision, revision: record.revision });
    emitActivity({
      type: 'im_approval',
      channel,
      conversationId: conversationId ?? record.conversationId,
      senderId,
      cardId: record.card.cardId,
      decision,
    });

    return Object.freeze({
      ok: true,
      cardId: record.card.cardId,
      decision,
      revision: record.revision,
      result: executionResult,
    });
  }

  async function send(outboundInput) {
    const outbound = validateOutboundMessage(outboundInput);
    const entry = getAdapterForChannel(outbound.channel);
    if (!entry) {
      stats.outboundFailed += 1;
      return Object.freeze({ ok: false, error: `No enabled adapter for channel: ${outbound.channel}` });
    }
    const iso = await imRegistry.arunIsolated(
      entry.pluginId,
      () => entry.adapter.send(outbound),
      [],
      { timeoutMs: isolationTimeoutMs },
    );
    if (!iso.ok) {
      stats.outboundFailed += 1;
      stats.adapterErrors += 1;
      emitAudit({ type: 'adapter_error', pluginId: entry.pluginId, op: 'send', error: iso.error });
      return Object.freeze({ ok: false, error: iso.error });
    }
    if (iso.result?.ok) stats.outboundSent += 1;
    else stats.outboundFailed += 1;
    return iso.result;
  }

  async function sendApprovalCard(channel, conversationId, card, meta = {}) {
    const validatedCard = validateApprovalCard(card);
    const entry = getAdapterForChannel(channel);
    if (!entry) {
      stats.outboundFailed += 1;
      return Object.freeze({ ok: false, error: `No enabled adapter for channel: ${channel}` });
    }
    const iso = await imRegistry.arunIsolated(
      entry.pluginId,
      () => (entry.adapter.sendApprovalCard
        ? entry.adapter.sendApprovalCard(conversationId, validatedCard, meta)
        : entry.adapter.send(validateOutboundMessage({
          channel,
          conversationId,
          text: `${validatedCard.summary} (code: ${meta.code4 ?? validatedCard.cardId})`,
          approvalCard: validatedCard,
        }))),
      [],
      { timeoutMs: isolationTimeoutMs },
    );
    if (!iso.ok) {
      stats.outboundFailed += 1;
      stats.adapterErrors += 1;
      emitAudit({ type: 'adapter_error', pluginId: entry.pluginId, op: 'sendApprovalCard', error: iso.error });
      return Object.freeze({ ok: false, error: iso.error });
    }
    if (iso.result?.ok) stats.outboundSent += 1;
    else stats.outboundFailed += 1;
    return iso.result;
  }

  async function stageInboundAttachments(pluginId, adapter, message) {
    const staged = [];
    if (!message.attachments || message.attachments.length === 0) return staged;
    if (!inboxDir) {
      stats.attachmentsRejected += message.attachments.length;
      emitAudit({ type: 'attachment_rejected', pluginId, reason: 'no_inbox_dir' });
      return staged;
    }

    for (const att of message.attachments) {
      if (att.sizeBytes > maxAttachmentBytes) {
        stats.attachmentsRejected += 1;
        emitAudit({ type: 'attachment_rejected', pluginId, attachmentId: att.id, reason: 'oversized' });
        continue;
      }
      if (typeof adapter.downloadAttachment !== 'function') {
        stats.attachmentsRejected += 1;
        emitAudit({ type: 'attachment_rejected', pluginId, attachmentId: att.id, reason: 'download_unsupported' });
        continue;
      }
      const dlIso = await imRegistry.arunIsolated(
        pluginId,
        () => adapter.downloadAttachment(att, message),
        [],
        { timeoutMs: isolationTimeoutMs },
      );
      if (!dlIso.ok || !dlIso.result?.data) {
        stats.attachmentsRejected += 1;
        if (!dlIso.ok) stats.adapterErrors += 1;
        emitAudit({ type: 'attachment_rejected', pluginId, attachmentId: att.id, reason: 'download_failed', error: dlIso.error });
        continue;
      }
      try {
        const record = stageAttachmentToInbox({
          inboxDir,
          attachmentId: att.id,
          originalName: dlIso.result.name ?? att.name,
          data: dlIso.result.data,
          maxBytes: maxAttachmentBytes,
          mimeType: dlIso.result.mimeType ?? att.mimeType,
          channel: message.channel,
          senderId: message.senderId,
          nowMs: message.receivedAtMs,
        });
        staged.push(record);
        stats.attachmentsStaged += 1;
        if (bridge.stomach && typeof bridge.stomach.ingest === 'function') {
          await bridge.stomach.ingest(record);
        }
      } catch (error) {
        stats.attachmentsRejected += 1;
        emitAudit({
          type: 'attachment_rejected',
          pluginId,
          attachmentId: att.id,
          reason: error?.code ?? 'stage_failed',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return staged;
  }

  async function handleInbound(pluginId, rawMessage) {
    const adapter = adapters.get(pluginId);
    if (!adapter || !imRegistry.isEnabled(pluginId)) {
      return Object.freeze({ ok: false, dropped: true, reason: 'adapter_disabled' });
    }
    const channel = rawMessage?.channel ?? adapter.channel;
    const senderId = rawMessage?.senderId;
    if (!checkOwner(channel, senderId)) {
      stats.inboundDroppedUnauthorized += 1;
      emitAudit({ type: 'inbound_dropped', reason: 'unauthorized', channel, senderId: String(senderId ?? '') });
      return Object.freeze({ ok: false, dropped: true, reason: 'unauthorized' });
    }

    let message;
    try {
      message = validateInboundMessage(rawMessage);
    } catch (error) {
      stats.inboundDroppedInvalid += 1;
      emitAudit({ type: 'inbound_dropped', reason: 'invalid', channel, error: error instanceof Error ? error.message : String(error) });
      return Object.freeze({ ok: false, dropped: true, reason: 'invalid' });
    }

    stats.inboundAccepted += 1;

    // Support text reply confirmation codes directly across channels.
    const replyConfirm = parseReplyConfirmation(message.text);
    if (replyConfirm) {
      const outcome = await confirmApproval({
        channel: message.channel,
        code4: replyConfirm.code4,
        decision: replyConfirm.decision,
        senderId: message.senderId,
        conversationId: message.conversationId,
      });
      return Object.freeze({ ok: true, confirmation: outcome });
    }

    const stagedAttachments = await stageInboundAttachments(pluginId, adapter, message);

    emitActivity({
      type: 'im_message',
      channel: message.channel,
      conversationId: message.conversationId,
      senderId: message.senderId,
      messageId: message.messageId,
      attachmentCount: stagedAttachments.length,
    });

    if (typeof bridge.handleMessage !== 'function') {
      return Object.freeze({ ok: true, message, stagedAttachments });
    }

    const response = await bridge.handleMessage(message, {
      channel: message.channel,
      conversationId: message.conversationId,
      senderId: message.senderId,
      pluginId,
      stagedAttachments,
      reply: (text) => send({
        channel: message.channel,
        conversationId: message.conversationId,
        replyToId: message.messageId,
        text,
      }),
      issueApprovalCard: (opts) => issueApprovalCard({
        channel: message.channel,
        conversationId: message.conversationId,
        ...opts,
      }),
      confirmApproval: (opts) => confirmApproval({
        channel: message.channel,
        senderId: message.senderId,
        conversationId: message.conversationId,
        ...opts,
      }),
    });

    if (response?.actionRequest) {
      const issued = issueApprovalCard({
        channel: message.channel,
        conversationId: message.conversationId,
        ...response.actionRequest,
      });
      await sendApprovalCard(message.channel, message.conversationId, issued.card, {
        nonce: issued.nonce,
        code4: issued.code4,
      });
      return Object.freeze({ ok: true, message, stagedAttachments, approval: issued });
    }

    if (response?.text) {
      await send({
        channel: message.channel,
        conversationId: message.conversationId,
        replyToId: message.messageId,
        text: response.text,
        ...(response.approvalCard ? { approvalCard: response.approvalCard } : {}),
      });
    }

    return Object.freeze({ ok: true, message, stagedAttachments, response });
  }

  async function startAll() {
    const results = {};
    for (const [pluginId, adapter] of adapters) {
      if (!imRegistry.isEnabled(pluginId)) {
        results[pluginId] = { ok: false, error: 'disabled' };
        continue;
      }
      const controller = new AbortController();
      abortControllers.set(pluginId, controller);
      const iso = await imRegistry.arunIsolated(
        pluginId,
        () => adapter.start({
          signal: controller.signal,
          onMessage: (msg) => handleInbound(pluginId, msg),
          onConfirmation: (payload) => confirmApproval({ ...payload, channel: payload?.channel ?? adapter.channel }),
        }),
        [],
        { timeoutMs: isolationTimeoutMs },
      );
      if (!iso.ok) {
        stats.adapterErrors += 1;
        emitAudit({ type: 'adapter_error', pluginId, op: 'start', error: iso.error });
      }
      results[pluginId] = iso;
    }
    return results;
  }

  async function stopAll() {
    for (const controller of abortControllers.values()) {
      controller.abort();
    }
    abortControllers.clear();
    for (const [pluginId, adapter] of adapters) {
      await imRegistry.arunIsolated(pluginId, () => adapter.stop(), [], {
        timeoutMs: isolationTimeoutMs,
        markSuccess: false,
      });
    }
  }

  function getHealth() {
    return imRegistry.listHealth();
  }

  function getStats() {
    return Object.freeze({
      ...stats,
      approvalsRejectedByReason: Object.freeze({ ...stats.approvalsRejectedByReason }),
    });
  }

  return Object.freeze({
    hub: pluginHub,
    registry: imRegistry,
    registerAdapter,
    startAll,
    stopAll,
    routeInbound: handleInbound,
    send,
    sendApprovalCard,
    issueApprovalCard,
    confirmApproval,
    getHealth,
    getStats,
  });
}
