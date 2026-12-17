import { execFile } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { standingMarker } from '../../characters/dafeiyu/local.mjs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const port = Number(args.find(argument => !argument.startsWith('--')) ?? 4186);
const openBrowser = args.includes('--open');
const marker = 'mature/png/01.reading.json';
const registered = existsSync(resolve(root, '.local/rig-assets', marker));
const assets = resolve(root, process.env.AQUA_ASSET_DIR ?? (registered ? '.local/rig-assets' : '.local/p1/v1'));

const routes = [
  [/^\/rig-assets\/((?:q|mature)\/png\/0[1-6]\.png)$/, assets, 'image/png'],
  [/^\/(apps\/viewer\/[\w-]+\.html)$/, root, 'text/html; charset=utf-8'],
  [/^\/(apps\/viewer\/[\w-]+\.css)$/, root, 'text/css; charset=utf-8'],
  [/^\/(packages\/contracts\/bedtime\.json)$/, root, 'application/json'],
  [/^\/((?:apps\/viewer|packages\/engine|plugins\/(?:body|head|behavior|sprite-pet|reading-portrait)|characters\/dafeiyu)\/[\w-]+\.mjs)$/, root, 'text/javascript; charset=utf-8'],
];

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  if (path === '/rig-assets/' + marker && request.method === 'GET') {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    try {
      const value = standingMarker(JSON.parse(await readFile(resolve(assets, marker), 'utf8')));
      if (!value) throw new Error('Invalid standing portrait marker.');
      response.writeHead(200, headers);
      response.end(JSON.stringify(value));
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 200 : 422, headers);
      response.end('null');
    }
    return;
  }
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
      'Cache-Control': type === 'image/png' && !path.startsWith('/rig-assets/mature/') ? 'private, max-age=300' : 'no-store',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404);
    response.end();
  }
});

server.listen(port, '127.0.0.1', () => {
  const address = `http://127.0.0.1:${server.address().port}/`;
  console.log(`Aqua Avatar 检视台 ${address}`);
  if (openBrowser && process.platform === 'win32') {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process '${address}'`], {
      windowsHide: true,
    }, (error) => {
      if (error) console.error(`请在浏览器打开 ${address}`);
    });
  }
});
