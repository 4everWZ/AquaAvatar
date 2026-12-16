import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageLocal } from '../tools/stage-local.mjs';

function makePngHeader(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(buf, 0);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeWebpStub() {
  const buf = Buffer.alloc(16);
  buf.write('RIFF', 0, 'ascii');
  buf.write('WEBP', 8, 'ascii');
  return buf;
}

async function makeRigDir(root) {
  for (const [form, w, h] of [['q', 1752, 2336], ['mature', 1664, 2496]]) {
    const dir = join(root, form, 'png');
    await mkdir(dir, { recursive: true });
    for (let i = 1; i <= 6; i += 1) {
      await writeFile(join(dir, `0${i}.png`), makePngHeader(w, h));
    }
  }
}

test('stageLocal stages 12 PNGs without sprite pack and whitelists valid sprite pack files', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'aqua-stage-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const rigDir = join(work, 'rig');
  const spriteDir = join(work, 'sprite-pack');
  const outDir = join(work, 'out');
  await makeRigDir(rigDir);

  // Without sprite pack
  const res1 = await stageLocal({ input: rigDir, spriteInput: spriteDir, output: outDir });
  assert.deepEqual(res1, { layerCount: 12, spriteCount: 0 });

  // With valid sprite pack + an unreferenced stray file that must NOT be copied
  const qSprite = join(spriteDir, 'q', 'sprite');
  await mkdir(qSprite, { recursive: true });
  const manifest = {
    apiVersion: 1,
    format: 'aqua-sprite-pack',
    form: 'q',
    profile: 'lite',
    designWidth: 256,
    designHeight: 256,
    bounds: [0, 0, 256, 256],
    defaultClip: 'idle',
    padding: 4,
    hitZones: { head: [0.2, 0.1, 0.8, 0.4], body: [0.2, 0.4, 0.8, 0.8], tail: [0.1, 0.6, 0.3, 0.9] },
    atlases: { idle: { file: 'idle.webp', width: 256, height: 256, mime: 'image/webp' } },
    clips: {
      idle: {
        fps: 10, loop: true, facing: 'front', mirrorable: true, faceOverlay: 'none',
        pivot: [0.5, 1], frames: [{ atlas: 'idle', rect: [0, 0, 128, 128], offset: [-64, -128] }],
      },
    },
  };
  await writeFile(join(qSprite, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(qSprite, 'idle.webp'), makeWebpStub());
  await writeFile(join(qSprite, 'stray.txt'), 'must-not-copy');

  const res2 = await stageLocal({ input: rigDir, spriteInput: spriteDir, output: outDir });
  assert.deepEqual(res2, { layerCount: 12, spriteCount: 2 });
  const stagedFiles = await readdir(join(outDir, 'q', 'sprite'));
  assert.deepEqual(stagedFiles.sort(), ['idle.webp', 'manifest.json']);

  // Bad magic header fails loudly
  await writeFile(join(qSprite, 'idle.webp'), Buffer.from('NOTWEBPHEADER'));
  await assert.rejects(stageLocal({ input: rigDir, spriteInput: spriteDir, output: outDir }), /magic header/);
});
