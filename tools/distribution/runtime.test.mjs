import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const exporter = fileURLToPath(new URL('./export-runtime.mjs', import.meta.url));
const temporary = fileURLToPath(new URL('../../tmp/', import.meta.url));

test('runtime exports only the pinned portable modules and can load both character forms', async (t) => {
  await mkdir(temporary, { recursive: true });
  const workspaceTemp = await realpath(temporary);
  const staging = await mkdtemp(join(workspaceTemp, 'aqua-distribution-'));
  assert.equal(dirname(await realpath(staging)), workspaceTemp);
  t.after(() => rm(staging, { recursive: true, force: true }));
  const destination = join(staging, 'runtime');
  const run = () => spawnSync(process.execPath, [exporter, destination], { encoding: 'utf8' });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const files = (await readdir(destination, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile());
  assert.equal(files.filter((entry) => entry.name.endsWith('.mjs')).length, 22);
  assert.deepEqual(files.filter((entry) => !entry.name.endsWith('.mjs')).map((entry) => entry.name), ['version.json']);
  const version = JSON.parse(await readFile(join(destination, 'version.json'), 'utf8'));
  assert.match(version.sourceRevision, /^[0-9a-f]{40}$/);
  const runtime = await import(pathToFileURL(join(destination, version.entry)).href);
  assert.equal(typeof runtime.mountDafeiyu, 'function');
  assert.deepEqual(Object.keys(runtime.dafeiyuCharacter.forms), ['q', 'mature']);
  assert.equal(runtime.dafeiyuCharacter.forms.q.spritePack?.manifest, 'sprite/manifest.json');
  for (const rig of Object.values(runtime.dafeiyuCharacter.forms)) {
    assert.deepEqual(Object.values(rig.layers), ['01.png', '02.png', '03.png', '04.png', '05.png', '06.png']);
  }

  const untouched = join(destination, 'user-file.txt');
  await writeFile(untouched, '留在本机');
  const rejected = run();
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /outside the runtime package/);
  assert.equal(await readFile(untouched, 'utf8'), '留在本机');
});
