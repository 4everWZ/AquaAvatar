export const IM_CONTRACT_VERSION = 1;

export const IM_CHANNEL_KINDS = Object.freeze([
  'telegram',
  'qq_onebot_v11',
  'wecom',
  'local_test',
]);

export const APPROVAL_DECISIONS = Object.freeze(['approve', 'deny', 'spit_undo']);
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireId(value, field) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new TypeError(`${field} must be a valid identifier.`);
  }
  return value;
}

function requireText(value, field, allowEmpty = false) {
  if (typeof value !== 'string') {
    throw new TypeError(`${field} must be a string.`);
  }
  if (!allowEmpty && !value.trim()) {
    throw new TypeError(`${field} must not be empty.`);
  }
  return value;
}

/**
 * Default-deny owner-only IM allowlist check.
 * Rejects empty lists, empty sender IDs, and wildcard entries ('*').
 */
export function isOwnerAllowed(allowlist, senderId) {
  if (!Array.isArray(allowlist) && !(allowlist instanceof Set)) {
    return false;
  }
  if (typeof senderId !== 'string') {
    return false;
  }
  const candidate = senderId.trim();
  if (!candidate || candidate === '*') {
    return false;
  }
  for (const entry of allowlist) {
    if (typeof entry !== 'string') continue;
    const normalized = entry.trim();
    if (!normalized || normalized === '*') continue;
    if (normalized === candidate) return true;
  }
  return false;
}

function validateAttachments(raw, field) {
  if (raw === undefined) return Object.freeze([]);
  if (!Array.isArray(raw)) {
    throw new TypeError(`${field} must be an array.`);
  }
  return Object.freeze(raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new TypeError(`${field}[${idx}] must be an object.`);
    }
    const id = requireId(item.id, `${field}[${idx}].id`);
    const kind = requireText(item.kind, `${field}[${idx}].kind`);
    const name = requireText(item.name, `${field}[${idx}].name`);
    const sizeBytes = item.sizeBytes ?? 0;
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
      throw new RangeError(`${field}[${idx}].sizeBytes must be a non-negative integer.`);
    }
    const mimeType = item.mimeType === undefined ? undefined : requireText(item.mimeType, `${field}[${idx}].mimeType`);
    const digest = item.digest === undefined ? undefined : requireText(item.digest, `${field}[${idx}].digest`);
    return Object.freeze({
      id,
      kind,
      name,
      sizeBytes,
      ...(mimeType !== undefined ? { mimeType } : {}),
      ...(digest !== undefined ? { digest } : {}),
    });
  }));
}

export function validateInboundMessage(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('InboundMessage must be an object.');
  }
  const version = input.version ?? IM_CONTRACT_VERSION;
  if (version !== IM_CONTRACT_VERSION) {
    throw new TypeError(`Unsupported InboundMessage version: ${version}.`);
  }
  const channel = requireText(input.channel, 'InboundMessage.channel');
  if (!IM_CHANNEL_KINDS.includes(channel)) {
    throw new TypeError(`Unsupported IM channel kind: ${channel}.`);
  }
  const messageId = requireId(input.messageId, 'InboundMessage.messageId');
  const conversationId = requireId(input.conversationId, 'InboundMessage.conversationId');
  const senderId = requireId(input.senderId, 'InboundMessage.senderId');
  const text = requireText(input.text ?? '', 'InboundMessage.text', true);
  const receivedAtMs = input.receivedAtMs;
  if (!Number.isSafeInteger(receivedAtMs) || receivedAtMs < 0) {
    throw new RangeError('InboundMessage.receivedAtMs must be a non-negative safe integer.');
  }
  const attachments = validateAttachments(input.attachments, 'InboundMessage.attachments');
  if (!text.trim() && attachments.length === 0) {
    throw new TypeError('InboundMessage must contain non-empty text or at least one attachment.');
  }
  const replyToId = input.replyToId === undefined ? undefined : requireId(input.replyToId, 'InboundMessage.replyToId');
  return Object.freeze({
    version: IM_CONTRACT_VERSION,
    channel,
    messageId,
    conversationId,
    senderId,
    text,
    receivedAtMs,
    attachments,
    ...(replyToId !== undefined ? { replyToId } : {}),
  });
}

export function validateOutboundMessage(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('OutboundMessage must be an object.');
  }
  const version = input.version ?? IM_CONTRACT_VERSION;
  if (version !== IM_CONTRACT_VERSION) {
    throw new TypeError(`Unsupported OutboundMessage version: ${version}.`);
  }
  const channel = requireText(input.channel, 'OutboundMessage.channel');
  if (!IM_CHANNEL_KINDS.includes(channel)) {
    throw new TypeError(`Unsupported IM channel kind: ${channel}.`);
  }
  const conversationId = requireId(input.conversationId, 'OutboundMessage.conversationId');
  const text = requireText(input.text, 'OutboundMessage.text');
  const requestId = input.requestId === undefined ? undefined : requireId(input.requestId, 'OutboundMessage.requestId');
  const replyToId = input.replyToId === undefined ? undefined : requireId(input.replyToId, 'OutboundMessage.replyToId');
  const approvalCard = input.approvalCard === undefined ? undefined : validateApprovalCard(input.approvalCard);
  return Object.freeze({
    version: IM_CONTRACT_VERSION,
    channel,
    conversationId,
    text,
    ...(requestId !== undefined ? { requestId } : {}),
    ...(replyToId !== undefined ? { replyToId } : {}),
    ...(approvalCard !== undefined ? { approvalCard } : {}),
  });
}

export function validateApprovalCard(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('ApprovalCard must be an object.');
  }
  const version = input.version ?? IM_CONTRACT_VERSION;
  if (version !== IM_CONTRACT_VERSION) {
    throw new TypeError(`Unsupported ApprovalCard version: ${version}.`);
  }
  const cardId = requireId(input.cardId, 'ApprovalCard.cardId');
  const actionType = requireText(input.actionType, 'ApprovalCard.actionType');
  const summary = requireText(input.summary, 'ApprovalCard.summary');
  const riskLevel = input.riskLevel ?? 'confirm';
  if (!['low', 'confirm', 'restricted'].includes(riskLevel)) {
    throw new TypeError(`Invalid ApprovalCard.riskLevel: ${riskLevel}.`);
  }
  const expiresAtMs = input.expiresAtMs;
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0) {
    throw new RangeError('ApprovalCard.expiresAtMs must be a positive safe integer.');
  }
  const rawDecisions = input.allowedDecisions ?? ['approve', 'deny'];
  if (!Array.isArray(rawDecisions) || rawDecisions.length === 0 ||
      rawDecisions.some(d => !APPROVAL_DECISIONS.includes(d))) {
    throw new TypeError('ApprovalCard.allowedDecisions must contain valid decision names.');
  }
  const batchId = input.batchId === undefined ? undefined : requireId(input.batchId, 'ApprovalCard.batchId');
  return Object.freeze({
    version: IM_CONTRACT_VERSION,
    cardId,
    actionType,
    summary,
    riskLevel,
    expiresAtMs,
    allowedDecisions: Object.freeze([...new Set(rawDecisions)]),
    ...(batchId !== undefined ? { batchId } : {}),
  });
}

export function validateImChannelPlugin(plugin) {
  if (!isPlainObject(plugin)) {
    throw new TypeError('ImChannelPlugin must be an object.');
  }
  const id = requireId(plugin.id, 'ImChannelPlugin.id');
  if (plugin.domain !== 'im_channel' || plugin.apiVersion !== IM_CONTRACT_VERSION) {
    throw new TypeError('ImChannelPlugin requires domain "im_channel" and apiVersion 1.');
  }
  if (!IM_CHANNEL_KINDS.includes(plugin.channel)) {
    throw new TypeError(`Unsupported ImChannelPlugin channel: ${plugin.channel}.`);
  }
  for (const fn of ['start', 'send', 'stop']) {
    if (typeof plugin[fn] !== 'function') {
      throw new TypeError(`ImChannelPlugin missing required method: ${fn}.`);
    }
  }
  if (plugin.sendApprovalCard !== undefined && typeof plugin.sendApprovalCard !== 'function') {
    throw new TypeError('ImChannelPlugin.sendApprovalCard must be a function when provided.');
  }
  return Object.freeze({
    id,
    domain: 'im_channel',
    apiVersion: IM_CONTRACT_VERSION,
    channel: plugin.channel,
    start: plugin.start.bind(plugin),
    send: plugin.send.bind(plugin),
    stop: plugin.stop.bind(plugin),
    ...(plugin.sendApprovalCard ? { sendApprovalCard: plugin.sendApprovalCard.bind(plugin) } : {}),
  });
}
