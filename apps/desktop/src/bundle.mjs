import { lstatSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

export const APP_ORIGIN = 'aqua://app';
export const PET_URL = `${APP_ORIGIN}/pet.html`;
export const PANEL_URL = `${APP_ORIGIN}/panel.html`;
export const CONTENT_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob: data:",
  "connect-src 'self'", "media-src 'self' blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

export const LAYERS = /^(q|mature)\/png\/0[1-6]\.png$/;
export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

const RENDERER = /^(pet|panel)\.(html|mjs|css)$/;
const CODE = /^(packages\/engine|plugins|characters\/dafeiyu)\/[\w/-]+\.(m?js|json)$/;

export function locateBundleRequest(rawUrl, { renderer, project, art, portraits }) {
  const url = new URL(rawUrl);
  if (url.protocol !== 'aqua:' || url.host !== 'app' || url.username || url.password || url.search) return;
  const path = url.pathname.slice(1);
  if (path.includes('//') || path.split('/').includes('..')) return;
  if (RENDERER.test(path)) return bundledFile(renderer, path);
  if (CODE.test(path)) return bundledFile(project, path);
  if (portraits && /^portraits\/(q|mature)\.png$/.test(path)) return bundledFile(portraits, path.slice('portraits/'.length));
  const layerPath = path.startsWith('rig-assets/') ? path.slice('rig-assets/'.length) : '';
  if (LAYERS.test(layerPath)) return bundledFile(art, layerPath);
}

export function bundledFile(root, path) {
  const file = resolve(root, path);
  const prefix = resolve(root) + sep;
  if (!file.startsWith(prefix)) return;
  try {
    let current = root;
    for (const part of path.split('/')) {
      current = join(current, part);
      if (lstatSync(current).isSymbolicLink()) return;
    }
    if (lstatSync(file).isFile()) return { file, mime: MIME[extname(file)] };
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
  }
}
