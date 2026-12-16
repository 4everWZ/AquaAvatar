const { studioBase } = require('../studio-url.mjs');

const MODES = ['local', 'openai', 'studio'];
const ROLES = ['companion', 'focus', 'memo'];
const PERMISSIONS = ['sensing', 'sending', 'memory'];
const MAX_MESSAGES = 100;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const text = (value, max) => typeof value === 'string' ? value.trim().replaceAll('\0', '').slice(0, max) : '';
const defaults = () => ({ sensing: false, sending: false, memory: false });

class CompanionError extends Error {}

function compatibleBase(value) {
  if (!URL.canParse(value) || /[?#\\]/.test(value)) {
    throw new CompanionError('请输入完整的服务地址，地址不能包含凭据、查询或片段。');
  }
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) ||
      url.username || url.password || /%2f|%5c/i.test(url.pathname)) {
    throw new CompanionError('服务地址须为 HTTPS 或本机 HTTP，且不含凭据。');
  }
  return url.href;
}

function compatibleTarget(value) {
  const url = new URL(compatibleBase(value));
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = !path ? '/v1/chat/completions' : /\/chat\/completions$/.test(path) ? path : path + '/chat/completions';
  return url.href;
}

function studioAddress(value) {
  try {
    return studioBase(value).href;
  } catch {
    throw new CompanionError('工坊地址须为 HTTPS 或本机 HTTP，且不含凭据、查询或片段。');
  }
}

function normalizePermission(raw, mode) {
  return {
    sensing: mode === 'studio' && raw?.sensing === true,
    sending: mode !== 'local' && raw?.sending === true,
    memory: raw?.memory === true,
  };
}

function normalizeMessages(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-MAX_MESSAGES).flatMap(item => {
    if (!['user', 'assistant'].includes(item?.role)) return [];
    const content = text(item.text, 4000);
    return content ? [{ role: item.role, text: content }] : [];
  });
}

function normalizeNotes(value) {
  return Array.isArray(value) ? value.slice(-24).map(note => text(note, 250)).filter(Boolean) : [];
}

function normalizeState(raw) {
  const input = raw?.version === 1 ? raw : {};
  const mode = MODES.includes(input.mode) ? input.mode : 'local';
  const grants = Object.fromEntries(MODES.map(key => [key, normalizePermission(input.grants?.[key], key)]));
  return {
    version: 1,
    mode,
    roleName: text(input.roleName, 40) || 'Aqua',
    persona: text(input.persona, 600),
    role: ROLES.includes(input.role) ? input.role : 'companion',
    endpoint: text(input.endpoint, 1000),
    model: text(input.model, 180),
    studioUrl: text(input.studioUrl, 1000),
    credential: text(input.credential, 24000),
    grants,
    memory: {
      local: grants.local.memory ? text(input.memory?.local, 2_200_000) : '',
      openai: grants.openai.memory ? text(input.memory?.openai, 2_200_000) : '',
    },
  };
}

function settings(previous, payload) {
  const { mode } = payload;
  if (!MODES.includes(mode)) throw new CompanionError('请选择陪伴来源。');
  if (payload.role !== undefined && !ROLES.includes(payload.role)) {
    throw new CompanionError('请选择有效的陪伴角色。');
  }
  const next = {
    ...previous, mode,
    roleName: payload.roleName === undefined ? previous.roleName : (text(payload.roleName, 40) || 'Aqua'),
    persona: payload.persona === undefined ? previous.persona : text(payload.persona, 600),
    role: payload.role ?? previous.role,
    grants: { ...previous.grants },
    memory: { ...previous.memory },
  };
  const apiKey = text(payload.apiKey, 3000);
  if (apiKey && /[^\x21-\x7E]/.test(apiKey)) throw new CompanionError('API 密钥格式无效。');
  if (apiKey && (mode !== 'openai' || payload.removeKey === true)) throw new CompanionError('请分别保存或清除 API 密钥。');

  if (mode === 'studio') {
    next.studioUrl = studioAddress(text(payload.studioUrl ?? previous.studioUrl, 1000));
    if (next.studioUrl !== previous.studioUrl) next.grants.studio = defaults();
  }
  if (mode === 'openai') {
    next.endpoint = compatibleBase(text(payload.endpoint ?? previous.endpoint, 1000));
    next.model = text(payload.model ?? previous.model, 180);
    if (!next.model) throw new CompanionError('请输入模型名称。');
  }
  if (next.endpoint !== previous.endpoint) next.credential = '';
  if (next.endpoint !== previous.endpoint || next.model !== previous.model) {
    next.grants.openai = defaults();
    next.memory.openai = '';
  }
  if (payload.removeKey === true) next.credential = '';
  if (mode !== previous.mode) next.grants[mode] = { ...next.grants[mode], sending: false };
  if (next.roleName !== previous.roleName || next.persona !== previous.persona || next.role !== previous.role) {
    next.memory = { local: '', openai: '' };
  }
  return { next, apiKey };
}

module.exports = {
  MAX_MESSAGES, PERMISSIONS, CompanionError, compatibleTarget, normalizePermission, normalizeState,
  normalizeMessages, normalizeNotes, settings, studioAddress, text,
};
