// Only these runtime layers (and validated Q sprite pack files) may be embedded in a local build. No directory copy.
import { copyFile, lstat, mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dafeiyuCharacter } from '../../../characters/dafeiyu/index.mjs';
import { validateSpriteManifest } from '../../../packages/engine/sprite-manifest.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const MAX_ATLAS_BYTES = 8 * 1024 * 1024;
const PNG_MAGIC = '89504e470d0a1a0a';

function hasValidMagic(bytes, mime) {
  if (mime === 'image/png') {
    return bytes.length >= 8 && bytes.toString('hex', 0, 8) === PNG_MAGIC;
  }
  if (mime === 'image/webp') {
    return bytes.length >= 12
      && bytes.toString('ascii', 0, 4) === 'RIFF'
      && bytes.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

export async function stageLocal({
  input = process.env.AQUA_RIG_DIR
    ? resolve(process.env.AQUA_RIG_DIR)
    : join(project, '../../.local/desktop-release/AquaAvatar-1.1.0-win32-x64-r5/resources/app/rig-assets'),
  spriteInput = process.env.AQUA_SPRITE_DIR
    ? resolve(process.env.AQUA_SPRITE_DIR)
    : join(project, '../../.local/sprite-pack/full'),
  output = join(project, 'dist/rig-assets'),
} = {}) {
  const files = [];
  for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
    for (const file of Object.values(rig.layers)) {
      const part = join(form, 'png', file);
      const path = join(input, part);
      const info = await lstat(path).catch(() => null);
      if (!info?.isFile()) throw new Error('Missing local layer ' + part + '. Set AQUA_RIG_DIR.');
      const bytes = await readFile(path);
      if (bytes.toString('hex', 0, 8) !== PNG_MAGIC
          || bytes.readUInt32BE(16) !== rig.width || bytes.readUInt32BE(20) !== rig.height) {
        throw new Error('Layer size or format does not match the rig: ' + part);
      }
      files.push(part);
    }
  }
  for (const part of files) {
    const to = join(output, part);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(join(input, part), to);
  }

  const spriteOut = join(output, 'q', 'sprite');
  await rm(spriteOut, { recursive: true, force: true });

  const spriteDir = join(spriteInput, 'q', 'sprite');
  const manifestPath = join(spriteDir, 'manifest.json');
  const manifestInfo = await lstat(manifestPath).catch(() => null);
  if (!manifestInfo) {
    console.log('Staged %d private layers (no sprite pack)', files.length);
    return { layerCount: files.length, spriteCount: 0 };
  }
  if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink()) {
    throw new Error('Invalid sprite manifest path: ' + manifestPath);
  }

  const rawManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const manifest = validateSpriteManifest(rawManifest);
  const atlasFiles = new Set();
  for (const [atlasId, entry] of Object.entries(manifest.atlases)) {
    if (atlasFiles.has(entry.file)) continue;
    const atlasPath = join(spriteDir, entry.file);
    const info = await lstat(atlasPath).catch(() => null);
    if (!info?.isFile() || info.isSymbolicLink()) {
      throw new Error(`Missing or unsafe sprite atlas "${atlasId}": ${entry.file}`);
    }
    if (info.size < 12 || info.size > MAX_ATLAS_BYTES) {
      throw new Error(`Sprite atlas "${atlasId}" (${entry.file}) exceeds size bounds.`);
    }
    const bytes = await readFile(atlasPath);
    if (!hasValidMagic(bytes, entry.mime)) {
      throw new Error(`Sprite atlas "${atlasId}" (${entry.file}) failed magic header check.`);
    }
    atlasFiles.add(entry.file);
  }

  await mkdir(spriteOut, { recursive: true });
  await copyFile(manifestPath, join(spriteOut, 'manifest.json'));
  for (const file of atlasFiles) {
    await copyFile(join(spriteDir, file), join(spriteOut, file));
  }
  const spriteCount = 1 + atlasFiles.size;
  console.log('Staged %d private layers + %d sprite files', files.length, spriteCount);
  return { layerCount: files.length, spriteCount };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await stageLocal();
}
