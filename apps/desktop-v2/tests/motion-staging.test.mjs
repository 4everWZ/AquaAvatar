import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { dafeiyuCharacter } from '../../../characters/dafeiyu/local.mjs';
import { motionArt } from '../../../characters/dafeiyu/poses.mjs';
import { stageLocal } from '../tools/stage-local.mjs';

function png(width = 3, height = 4, colorType = 6) {
  const chunk = (name, data) => {
    const bytes = Buffer.alloc(12 + data.length);
    bytes.writeUInt32BE(data.length);
    bytes.write(name, 4);
    data.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  const channels = { 2: 3, 4: 2, 6: 4 }[colorType];
  const pixels = Buffer.alloc((1 + width * channels) * height);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const names = motionArt.map(name => name + '.png');
const result = { layerCount: 7, spriteCount: 0 };

async function fixture(t) {
  const temporary = fileURLToPath(new URL('../../../tmp/', import.meta.url));
  await mkdir(temporary, { recursive: true });
  const base = await realpath(temporary);
  const work = await mkdtemp(join(base, 'aqua-motion-'));
  assert.equal(dirname(await realpath(work)), base);
  t.after(() => rm(work, { recursive: true, force: true }));
  const input = join(work, 'rig');
  const spriteInput = join(work, 'sprites');
  const output = join(work, 'out');
  for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
    const dir = join(input, form, 'png');
    await mkdir(dir, { recursive: true });
    const stub = png().subarray(0, 33);
    stub.writeUInt32BE(rig.width, 16);
    stub.writeUInt32BE(rig.height, 20);
    for (const file of Object.values(rig.layers)) await writeFile(join(dir, file), stub);
  }
  const source = join(input, 'mature', 'motion');
  const staged = join(output, 'mature', 'motion');
  await mkdir(source, { recursive: true });
  for (const file of names) await writeFile(join(source, file), png());
  return { source, staged, stage: () => stageLocal({ input, spriteInput, output }) };
}

test('only the two registered square transparent book plates can reach staging', async t => {
  const { source, staged, stage } = await fixture(t);
  const props = join(source, '../../../props');
  const out = join(staged, '../../q/props');
  await mkdir(props);
  await writeFile(join(props, 'spare.png'), png());
  for (const name of ['stand','rest']) await writeFile(join(props, 'book-' + name + '.png'), png(512,512));
  await stage();
  assert.deepEqual((await readdir(out)).sort(), ['book-rest.png','book-stand.png']);
  await writeFile(join(props, 'book-rest.png'), png(512,513));
  await assert.rejects(stage(), /Invalid book plate size/);
  await writeFile(join(props, 'book-rest.png'), png(512,512,2));
  await assert.rejects(stage(), /Invalid motion plate/);
  await rename(props, props+'-offline');
  await stage();
  await assert.rejects(readdir(out), { code: 'ENOENT' });
});

test('Mature motion stages only registered plates and clears stale art for old packs', async t => {
  const { source, staged, stage } = await fixture(t);
  await writeFile(join(source, names[0]), png(2048, 1, 4));
  await writeFile(join(source, names[1]), png(1, 2048));
  await writeFile(join(source, 'preview.png'), png());
  for (const retired of ['sit.png', 'rest.png', 'eat.png', 'bite.png', 'turn.png']) {
    await writeFile(join(source, retired), png());
    assert.ok(!names.includes(retired));
  }
  await writeFile(join(source, 'production.json'), 'private');
  assert.deepEqual(await stage(), result);
  assert.deepEqual((await readdir(staged)).sort(), [...names].sort());
  assert.deepEqual(await readFile(join(staged, names[0])), png(2048, 1, 4));
  await writeFile(join(staged, 'obsolete.png'), png());
  await stage();
  assert.deepEqual((await readdir(staged)).sort(), [...names].sort());
  await rm(source, { recursive: true });
  assert.deepEqual(await stage(), result);
  await assert.rejects(readdir(staged), { code: 'ENOENT' });
});

test('a missing, broken, oversized or non-alpha plate preserves the last complete pack', async t => {
  const { source, staged, stage } = await fixture(t);
  await stage();
  const last = join(source, names.at(-1));
  await writeFile(join(source, names[0]), png(7, 8));
  await rm(last);
  await assert.rejects(stage(), /Missing or unsafe motion plate/);
  for (const invalid of [
    Buffer.alloc(80), png().subarray(0, -12), png(2, 2, 2),
    png(0, 1), png(1, 0), png(2049, 1), png(1, 2049),
  ]) {
    await writeFile(last, invalid);
    await assert.rejects(stage(), /Invalid motion plate/);
  }
  await truncate(last, 8 * 1024 ** 2 + 1);
  await assert.rejects(stage(), /Missing or unsafe motion plate/);
  assert.deepEqual(await readFile(join(staged, names[0])), png());
  assert.deepEqual(await readFile(join(staged, names.at(-1))), png());
});

test('Mature motion refuses linked files and linked source or output directories', async t => {
  const { source, staged, stage } = await fixture(t);
  const first = join(source, names[0]);
  await rm(first);
  await link(join(source, names[1]), first);
  await assert.rejects(stage(), /Missing or unsafe motion plate/);
  await rm(first);
  await writeFile(first, png());
  const original = source + '-original';
  await rename(source, original);
  await symlink(original, source, 'junction');
  await assert.rejects(stage(), /Unsafe staging directory/);
  await rm(source);
  await rename(original, source);
  await mkdir(dirname(staged), { recursive: true });
  await symlink(source, staged, 'junction');
  await assert.rejects(stage(), /Unsafe staging directory/);
  assert.deepEqual(await readFile(first), png());
});
