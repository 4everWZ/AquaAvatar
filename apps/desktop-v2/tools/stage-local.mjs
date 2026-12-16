// Only these runtime layers and validated sprite pack files may be embedded in a local build.
import { copyFile, lstat, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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

async function optionalInfo(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function checkDirectory(path) {
  const info = await optionalInfo(path);
  if (info && !info.isDirectory()) {
    throw new Error('Unsafe staging directory: ' + path);
  }
  return Boolean(info);
}

async function spriteFiles(spriteInput, form, manifestFile) {
  const manifestPath = join(spriteInput, form, manifestFile);
  const spriteDir = dirname(manifestPath);
  await checkDirectory(join(spriteInput, form));
  await checkDirectory(spriteDir);
  const manifestInfo = await optionalInfo(manifestPath);
  if (!manifestInfo) return [];
  if (!manifestInfo.isFile()) {
    throw new Error('Invalid sprite manifest path: ' + manifestPath);
  }

  const rawManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const manifest = validateSpriteManifest(rawManifest, form);
  const atlasFiles = new Set();
  for (const [atlasId, entry] of Object.entries(manifest.atlases)) {
    if (atlasFiles.has(entry.file)) continue;
    const atlasPath = join(spriteDir, entry.file);
    const info = await optionalInfo(atlasPath);
    if (!info?.isFile()) {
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

  return [manifestFile, ...Array.from(atlasFiles, file => join(dirname(manifestFile), file))];
}

export async function stageLocal({
  input = process.env.AQUA_RIG_DIR
    ? resolve(process.env.AQUA_RIG_DIR)
    : join(project, '../../.local/rig-assets'),
  spriteInput = process.env.AQUA_SPRITE_DIR
    ? resolve(process.env.AQUA_SPRITE_DIR)
    : join(project, '../../.local/sprite-pack/full'),
  output = join(project, 'dist/rig-assets'),
} = {}) {
  const files = [];
  const packs = [];
  const destination = await checkDirectory(output) ? await realpath(output) : null;
  for (const source of [input, spriteInput]) {
    if (await checkDirectory(source) && destination) {
      const path = relative(destination, await realpath(source));
      if (!isAbsolute(path) && path.split(sep)[0] !== '..') {
        throw new Error('Inputs and staging output must be separate directories.');
      }
    }
  }

  // Validate both forms before replacing either pack, including stale files from earlier builds.
  for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
    await checkDirectory(join(output, form));
    await checkDirectory(join(output, form, 'png'));
    for (const file of Object.values(rig.layers)) {
      const part = join(form, 'png', file);
      const path = join(input, part);
      const info = await optionalInfo(path);
      if (!info?.isFile()) throw new Error('Missing local layer ' + part + '. Set AQUA_RIG_DIR.');
      const bytes = await readFile(path);
      if (bytes.length < 24 || bytes.toString('hex', 0, 8) !== PNG_MAGIC
          || bytes.readUInt32BE(16) !== rig.width || bytes.readUInt32BE(20) !== rig.height) {
        throw new Error('Layer size or format does not match the rig: ' + part);
      }
      files.push(part);
    }
    const manifest = rig.spritePack?.manifest;
    if (!manifest) continue;
    const spriteOut = resolve(output, form, dirname(manifest));
    if (dirname(spriteOut) !== resolve(output, form)) throw new Error('Unsafe sprite output directory.');
    await checkDirectory(spriteOut);
    packs.push({ form, spriteOut, files: await spriteFiles(spriteInput, form, manifest) });
  }

  for (const part of files) {
    const to = join(output, part);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(join(input, part), to);
  }
  let spriteCount = 0;
  for (const pack of packs) {
    await rm(pack.spriteOut, { recursive: true, force: true });
    if (!pack.files.length) continue;
    await mkdir(pack.spriteOut, { recursive: true });
    for (const file of pack.files) {
      await copyFile(join(spriteInput, pack.form, file), join(output, pack.form, file));
      spriteCount += 1;
    }
  }
  if (spriteCount) console.log('Staged %d private layers + %d sprite files', files.length, spriteCount);
  else console.log('Staged %d private layers (no sprite pack)', files.length);
  return { layerCount: files.length, spriteCount };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await stageLocal();
}
