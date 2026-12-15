// Only these runtime layers may be embedded in a local build. No directory copy.
import { copyFile, lstat, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dafeiyuCharacter } from '../../../characters/dafeiyu/index.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const input = process.env.AQUA_RIG_DIR
  ? resolve(process.env.AQUA_RIG_DIR)
  : join(project, '../../.local/desktop-release/AquaAvatar-1.1.0-win32-x64-r5/resources/app/rig-assets');
const output = join(project, 'dist/rig-assets');
const files = [];
for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
  for (const file of Object.values(rig.layers)) {
    const part = join(form, 'png', file);
    const path = join(input, part);
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile()) throw new Error('Missing local layer ' + part + '. Set AQUA_RIG_DIR.');
    const bytes = await readFile(path);
    if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a'
        || bytes.readUInt32BE(16) !== rig.width || bytes.readUInt32BE(20) !== rig.height) {
      throw new Error('Layer size or format does not match the rig: ' + part);
    }
    files.push(part);
  }
}
for (const part of files) {
  const to = join(output, part);
  await mkdir(dirname(to), {recursive:true});
  await copyFile(join(input, part), to);
}
console.log('Staged %d private layers for local use only.', files.length);
const model = join(project, '../../.local/turn-study/3d/mature.glb');
const info = await lstat(model).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (info?.isFile()) {
  if ((await readFile(model)).toString('ascii', 0, 4) !== 'glTF') throw new Error('Invalid mature GLB');
  await copyFile(model, join(output, 'mature/mature.glb'));
  console.log('Staged local 3D study.');
}
