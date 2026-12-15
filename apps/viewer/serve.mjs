import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.argv[2] ?? 4186);
const assets = resolve(root, process.env.AQUA_ASSET_DIR ?? '.local/p1/v1');

const routes = [
  [/^\/rig-assets\/((?:q|mature)\/png\/0[1-6]\.png)$/, assets, 'image/png'],
  [/^\/(apps\/viewer\/[\w-]+\.html)$/, root, 'text/html; charset=utf-8'],
  [/^\/(apps\/viewer\/[\w-]+\.css)$/, root, 'text/css; charset=utf-8'],
  [/^\/((?:apps\/viewer|packages\/engine|plugins\/(?:body|head)|characters\/dafeiyu)\/[\w-]+\.mjs)$/, root, 'text/javascript; charset=utf-8'],
];

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  if (path === '/' || path === '/apps/viewer/') {
    response.writeHead(302, { Location: '/apps/viewer/index.html' });
    response.end();
    return;
  }
  const matched = routes.find(([pattern]) => pattern.test(path));
  if (!matched || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.writeHead(404);
    response.end();
    return;
  }
  const [pattern, base, type] = matched;
  const file = resolve(base, path.match(pattern)[1]);
  try {
    const { size } = await stat(file);
    response.writeHead(200, {
      'Content-Type': type,
      'Content-Length': size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': type === 'image/png' ? 'private, max-age=300' : 'no-store',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404);
    response.end();
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Aqua Avatar 检视台 http://127.0.0.1:${port}/`);
});
