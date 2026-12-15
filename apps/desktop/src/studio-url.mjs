const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function studioBase(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) throw new Error('请输入完整的工坊地址。');
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(LOOPBACK.has(url.hostname) && url.protocol === 'http:')) ||
      url.username || url.password || /[?#\\]/.test(value) || /%2f|%5c/i.test(url.pathname)) {
    throw new Error('工坊地址须为 HTTPS 或本机 HTTP，且不含凭据、查询参数或片段。');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
  return url;
}

export function studioNavigation(base, value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === base.origin && !url.username && !url.password && !/%2f|%5c/i.test(url.pathname) &&
    (url.pathname === base.pathname.slice(0, -1) || url.pathname.startsWith(base.pathname));
}

export function studioResource(base, value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password) return false;
  if (url.protocol === 'ws:' || url.protocol === 'wss:') {
    return url.host === base.host && url.protocol === (base.protocol === 'https:' ? 'wss:' : 'ws:');
  }
  return url.origin === base.origin;
}
