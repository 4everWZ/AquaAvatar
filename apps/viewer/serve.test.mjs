import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('the viewer exposes the folded portrait and six Q layers only', async t => {
  const tmp = fileURLToPath(new URL('../../tmp/', import.meta.url));
  await mkdir(tmp, { recursive: true });
  const assets = await mkdtemp(join(tmp, 'viewer-assets-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const layers = Array.from({ length: 6 }, (_, i) => '0' + (i + 1) + '.png');
  for (const form of ['q', 'mature']) {
    const folder = join(assets, form, 'png');
    await mkdir(folder, { recursive: true });
    for (const file of [...layers, 'folded.png', 'standing.json']) {
      await writeFile(join(folder, file), form + '/' + file);
    }
  }
  const server = spawn(process.execPath, [fileURLToPath(new URL('serve.mjs', import.meta.url)), '0'], {
    env: { ...process.env, AQUA_ASSET_DIR: assets }, windowsHide: true,
  });
  t.after(() => server.kill());
  const lines = createInterface({ input: server.stdout });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) });
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+\//)[0] + 'rig-assets/';
  for (const path of ['packages/contracts/desktop-pack.mjs', 'packages/engine/local-sprite.mjs',
    'plugins/reading-attention/index.mjs', 'apps/viewer/sprite-preview.mjs']) {
    const response = await fetch(new URL('/' + path, base));
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /javascript/);
  }
  const folded = await fetch(base + 'mature/png/folded.png');
  assert.equal(folded.headers.get('content-type'), 'image/png');
  assert.equal(folded.headers.get('cache-control'), 'no-store');
  assert.equal(await folded.text(), 'mature/folded.png');
  for (const file of layers) {
    assert.equal(await (await fetch(base + 'q/png/' + file)).text(), 'q/' + file);
  }
  for (const path of ['q/png/folded.png', 'mature/png/standing.json', ...layers.map(f => 'mature/png/' + f)]) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
});
