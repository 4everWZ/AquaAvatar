import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readingPack, stageLocal } from '../tools/stage-local.mjs';

function makePngHeader(width, height, colorType = 6) {
  const buf = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(buf, 0);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = colorType;
  return buf;
}

function makeWebpStub() {
  const buf = Buffer.alloc(16);
  buf.write('RIFF', 0, 'ascii');
  buf.write('WEBP', 8, 'ascii');
  return buf;
}

const metadata = { format: 'aqua-standing-portrait', apiVersion: 1, pose: 'upright' };

async function makeRigDir(root) {
  for (const [form, w, h] of [['q', 1752, 2336], ['mature', 1664, 2496]]) {
    const dir = join(root, form, 'png');
    await mkdir(dir, { recursive: true });
    for (let i = 1; i <= 6; i += 1) {
      await writeFile(join(dir, `0${i}.png`), makePngHeader(w, h));
    }
  }
  await writeFile(join(root, 'mature/png/standing.json'), JSON.stringify(metadata));
}

async function fixture(t) {
  const temporary = fileURLToPath(new URL('../../../tmp/', import.meta.url));
  await mkdir(temporary, { recursive: true });
  const workspaceTemp = await realpath(temporary);
  const work = await mkdtemp(join(workspaceTemp, 'aqua-stage-'));
  assert.equal(dirname(await realpath(work)), workspaceTemp);
  t.after(() => rm(work, { recursive: true, force: true }));

  const input = join(work, 'rig');
  await makeRigDir(input);
  return { input, spriteInput: join(work, 'sprite-pack'), output: join(work, 'out') };
}

async function makePack(root, form) {
  const sprite = join(root, form, 'sprite');
  await mkdir(sprite, { recursive: true });
  const manifest = {
    apiVersion: 1,
    format: 'aqua-sprite-pack',
    form,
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
  await writeFile(join(sprite, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(sprite, 'idle.webp'), makeWebpStub());
  await writeFile(join(sprite, 'stray.webp'), makeWebpStub());
  await writeFile(join(sprite, 'stray.txt'), 'must-not-copy');
  return manifest;
}

test('stage only registered reading files and reject broken replacements before changing the pack', async t => {
  const paths = await fixture(t);
  const readingInput = join(dirname(paths.input), 'reading');
  const source = join(readingInput, 'mature/reading');
  const staged = join(paths.output, 'mature/reading');
  const marker = 'mature/png/standing.json';
  await mkdir(source, { recursive: true });
  await writeFile(join(paths.input, marker), JSON.stringify({ ...metadata, notes: 'private' }));
  const manifest = {
    format: 'aqua-reading-portrait', apiVersion: 1, width: 120, height: 180, anchor: [40, 99],
    layers: [{ id: 'body', file: 'pose.png', rect: [11, 12, 80, 140], source: 'private' }],
    receipt: 'private',
  };
  const stage = () => stageLocal({ ...paths, readingInput });
  await writeFile(join(source, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(source, 'request.json'), 'private');
  await writeFile(join(source, 'pose.png'), makePngHeader(80, 140));
  await writeFile(join(source, 'room.png'), makePngHeader(1600, 900));
  await stage();
  assert.deepEqual((await readdir(staged)).sort(), ['manifest.json', 'pose.png', 'room.png']);
  assert.deepEqual(JSON.parse(await readFile(join(paths.output, marker))), metadata);
  assert.doesNotMatch(await readFile(join(staged, 'manifest.json'), 'utf8'), /private/);
  await writeFile(join(source, 'pose.png'), makePngHeader(79, 140));
  await assert.rejects(stage(), /Invalid reading plate/);
  assert.equal((await readFile(join(staged, 'pose.png'))).readUInt32BE(16), 80);
  await writeFile(join(source, 'pose.png'), makePngHeader(80, 140));
  await writeFile(join(source, 'room.png'), makePngHeader(900, 1600));
  await assert.rejects(stage(), /Invalid reading plate/);
  const scene = { width: 2496, height: 1664, origin: [704, 64] };
  manifest.scene = { ...scene, notes: 'private' };
  await writeFile(join(source, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(source, 'room.png'), makePngHeader(1600, 900));
  await assert.rejects(stage(), /Invalid reading plate/);
  assert.equal(JSON.parse(await readFile(join(staged, 'manifest.json'))).scene, undefined);
  await writeFile(join(source, 'room.png'), makePngHeader(2496, 1664));
  await stage();
  assert.deepEqual(JSON.parse(await readFile(join(staged, 'manifest.json'))).scene, scene);
  manifest.layers[0].file = 'Room.png';
  await writeFile(join(source, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(stage(), /Reserved/);
  await writeFile(join(paths.input, marker), JSON.stringify({ format: 'aqua-standing-tail', apiVersion: 1 }));
  await assert.rejects(stageLocal(paths), /Unsupported standing portrait/);
  assert.deepEqual(JSON.parse(await readFile(join(paths.output, marker))), metadata);
  assert.ok(await readFile(join(staged, 'manifest.json')));
  await rm(join(paths.input, marker));
  await assert.rejects(stageLocal(paths), /Unsupported standing portrait/);
  await writeFile(join(paths.input, marker), JSON.stringify(metadata));
  await stageLocal(paths);
  await assert.rejects(readdir(staged), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await readFile(join(paths.output, marker))), metadata);
});

test('the transparent nook shares room pixels, survives preview repacking and can be removed', async t => {
  const paths = await fixture(t);
  const readingInput = join(dirname(paths.input), 'reading');
  const source = join(readingInput, 'mature/reading');
  const staged = join(paths.output, 'mature/reading');
  const makePack = () => stageLocal({ ...paths, readingInput });
  const manifest = {
    format: 'aqua-reading-portrait', apiVersion: 1, width: 120, height: 180, anchor: [40, 99],
    layers: [{ id: 'body', file: 'pose.png', rect: [11, 12, 80, 140] }],
  };
  await mkdir(source, { recursive: true });
  const save = () => writeFile(join(source, 'manifest.json'), JSON.stringify(manifest));
  const nook = join(source, 'nook.png');
  await save();
  await writeFile(join(source, 'pose.png'), makePngHeader(80, 140));
  await writeFile(join(source, 'room.png'), makePngHeader(1600, 900, 2));
  await writeFile(nook, makePngHeader(1600, 900));
  await makePack();
  const pack = await readingPack(paths.output);
  assert.equal(pack.manifest.nook, 'nook.png');
  assert.deepEqual(pack.files.sort(), ['nook.png', 'pose.png', 'room.png']);
  assert.equal(JSON.parse(await readFile(join(staged, 'manifest.json'))).nook, 'nook.png');
  // A smaller plate with the same aspect ratio is still misregistered.
  for (const broken of [makePngHeader(1280, 720), makePngHeader(1600, 900, 2), Buffer.alloc(33)]) {
    await writeFile(nook, broken);
    await assert.rejects(makePack(), /Invalid reading plate: nook.png/);
    assert.deepEqual(await readFile(join(staged, 'nook.png')), makePngHeader(1600, 900));
  }
  manifest.scene = { width: 2496, height: 1664, origin: [704, 64] };
  manifest.nook = 'nook.png';
  await save();
  await writeFile(join(source, 'room.png'), makePngHeader(2496, 1664, 2));
  await writeFile(nook, makePngHeader(2496, 1664));
  await makePack();
  assert.equal((await readingPack(paths.output)).manifest.nook, 'nook.png');
  await rm(nook);
  await makePack();
  assert.deepEqual((await readdir(staged)).sort(), ['manifest.json', 'pose.png', 'room.png']);
  assert.equal(JSON.parse(await readFile(join(staged, 'manifest.json'))).nook, undefined);
  manifest.layers[0].file = 'Nook.png';
  await save();
  await assert.rejects(makePack(), /Reserved/);
});

test('forms can independently gain or lose their optional pack without mixing or leaving stale files', async (t) => {
  const paths = await fixture(t);
  const { spriteInput, output } = paths;
  const check = async (forms) => {
    assert.deepEqual(await stageLocal(paths), { layerCount: 12, spriteCount: 2 * forms.length });
    for (const form of ['q', 'mature']) {
      assert.equal((await readdir(join(output, form, 'png'))).length, form === 'mature' ? 7 : 6);
      const sprite = join(output, form, 'sprite');
      if (!forms.includes(form)) {
        await assert.rejects(readdir(sprite), { code: 'ENOENT' });
        continue;
      }
      assert.deepEqual((await readdir(sprite)).sort(), ['idle.webp', 'manifest.json']);
      assert.equal(JSON.parse(await readFile(join(sprite, 'manifest.json'), 'utf8')).form, form);
    }
  };
  await check([]);
  await makePack(spriteInput, 'q');
  await check(['q']);
  await makePack(spriteInput, 'mature');
  await check(['q', 'mature']);
  await rm(join(spriteInput, 'q', 'sprite', 'manifest.json'));
  await check(['mature']);
  await rm(join(spriteInput, 'mature', 'sprite', 'manifest.json'));
  await check([]);
});

test('invalid or cross-form packs are rejected before either previous pack is changed', async (t) => {
  const paths = await fixture(t);
  const { spriteInput, output } = paths;
  await makePack(spriteInput, 'q');
  await makePack(spriteInput, 'mature');
  await stageLocal(paths);
  await rm(join(spriteInput, 'q', 'sprite', 'manifest.json'));
  const sprite = join(spriteInput, 'mature', 'sprite');
  const manifest = await makePack(spriteInput, 'mature');
  const save = () => writeFile(join(sprite, 'manifest.json'), JSON.stringify(manifest));
  manifest.form = 'q';
  await save();
  await assert.rejects(stageLocal(paths), /form mismatch: expected mature, got q/);
  manifest.form = 'mature';
  manifest.atlases.idle.file = '../escape.webp';
  await save();
  await assert.rejects(stageLocal(paths), /invalid filename/);
  manifest.atlases.idle.file = 'idle.webp';
  await save();
  await writeFile(join(sprite, 'idle.webp'), Buffer.from('NOTWEBPHEADER'));
  await assert.rejects(stageLocal(paths), /magic header/);
  await rm(join(sprite, 'idle.webp'));
  await assert.rejects(stageLocal(paths), /Missing or unsafe sprite atlas/);
  for (const form of ['q', 'mature']) {
    assert.deepEqual(await readFile(join(output, form, 'sprite', 'idle.webp')), makeWebpStub());
  }
});

test('staging rejects aliased inputs and does not follow a linked sprite directory', async (t) => {
  const paths = await fixture(t);
  const { spriteInput, output } = paths;
  await makePack(spriteInput, 'mature');
  await assert.rejects(stageLocal({ ...paths, output: spriteInput }), /separate directories/);
  await assert.rejects(stageLocal({
    ...paths, output: spriteInput, spriteInput: join(spriteInput, 'mature', 'sprite'),
  }), /separate directories/);
  await mkdir(join(output, 'mature'), { recursive: true });
  await symlink(join(spriteInput, 'mature', 'sprite'), join(output, 'mature', 'sprite'), 'junction');
  await assert.rejects(stageLocal(paths), /Unsafe staging directory/);
  await assert.rejects(stageLocal({ ...paths, output: spriteInput, spriteInput: output }), /Unsafe staging directory/);
  assert.deepEqual(await readFile(join(spriteInput, 'mature', 'sprite', 'idle.webp')), makeWebpStub());
});
