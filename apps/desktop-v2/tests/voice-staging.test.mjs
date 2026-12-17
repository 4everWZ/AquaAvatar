import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { stageVoice } from '../tools/stage-voice.mjs';

async function fixture(t) {
  const base = fileURLToPath(new URL('../../../tmp/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await realpath(base);
  const work = await mkdtemp(join(root, 'aqua-voice-'));
  t.after(async () => {
    assert.equal(dirname(await realpath(work)), root);
    await rm(work, { recursive: true });
  });
  const release = join(work, '本地 Windows');
  await mkdir(release);
  return { work, release, voice: join(release, 'voice') };
}

test('voice staging requires an existing direct directory and refuses any existing voice entry', async t => {
  const { work, release, voice } = await fixture(t);
  await assert.rejects(stageVoice(''), /release directory/);
  await assert.rejects(stageVoice(join(work, 'missing')), { code: 'ENOENT' });
  await writeFile(voice, 'existing');
  await assert.rejects(stageVoice(release), /already contains/);
  assert.equal(await readFile(voice, 'utf8'), 'existing');
  await assert.rejects(stageVoice(voice), /without links/);
  const alias = join(work, 'linked');
  await symlink(release, alias, 'junction');
  await assert.rejects(stageVoice(alias), /without links/);
  assert.deepEqual(await readdir(release), ['voice']);
});

test('the staged Windows package starts from its own files and never inherits the Jetson config', {
  skip: process.platform !== 'win32' || process.arch !== 'x64',
}, async t => {
  const { work, release, voice } = await fixture(t);
  const config = join(release, 'aqua-jetson.json');
  await writeFile(config, 'untouched');
  assert.deepEqual(await stageVoice(release), { version: process.versions.node, scripts: 8 });
  assert.deepEqual((await readdir(release)).sort(), ['aqua-jetson.json', 'voice']);
  assert.equal(await readFile(config, 'utf8'), 'untouched');
  const files = await readdir(voice, { recursive: true, withFileTypes: true });
  assert.deepEqual(files.filter(f => f.isFile()).map(f =>
    relative(voice, join(f.parentPath, f.name)).replaceAll('\\', '/')).sort(), [
    'LICENSE', 'node.exe',
    'plugins/voice/call.mjs', 'plugins/voice/engineered.mjs', 'plugins/voice/index.mjs',
    'tools/jetson/voice-host.mjs', 'tools/jetson/voice-io.mjs', 'tools/jetson/voice-session.mjs',
    'tools/jetson/windows-listener.ps1', 'tools/jetson/windows-speech.ps1',
  ]);
  assert.deepEqual(await readFile(join(voice, 'LICENSE')), await readFile(join(dirname(process.execPath), 'LICENSE')));
  const child = spawnSync(join(voice, 'node.exe'), [join(voice, 'tools/jetson/voice-host.mjs'), config, '--fixture'], {
    cwd: work, windowsHide: true, encoding: 'utf8',
    input: '{"type":"start","approved":false,"context":""}\n',
  });
  assert.equal(child.status, 0);
  assert.deepEqual(child.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)).slice(-2), [
    { type: 'error', code: 'not_approved' }, { type: 'state', state: 'ended' },
  ]);
  await assert.rejects(stageVoice(release), /already contains/);
});
