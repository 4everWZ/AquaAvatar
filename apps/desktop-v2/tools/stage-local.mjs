// Only these runtime layers and validated sprite pack files may be embedded in a local build.
import { copyFile, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dafeiyuCharacter, isStandingTail } from '../../../characters/dafeiyu/local.mjs';
import { validateSpriteManifest } from '../../../packages/engine/sprite-manifest.mjs';
import { readingRegistration, validateReadingManifest } from '../../../plugins/reading-portrait/index.mjs';
import { roomSizeMatches } from '../src/readingScene.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const MAX_ATLAS_BYTES = 8 * 1024 * 1024;
const PNG_MAGIC = '89504e470d0a1a0a';

export function readingDirectory() {
  return process.env.AQUA_READING_DIR
    ? resolve(process.env.AQUA_READING_DIR) : join(project, '../../.local/reading');
}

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

async function optionalJson(file) {
  const info = await optionalInfo(file);
  if (!info) return null;
  if (!info.isFile() || info.size > 65536) throw new Error('Unsafe local manifest.');
  const raw = JSON.parse(await readFile(file, 'utf8'));
  if (!raw || typeof raw !== 'object') throw new Error('Invalid local manifest.');
  return raw;
}

export async function readingPack(input) {
  if (!input) return null;
  await checkDirectory(join(input, 'mature'));
  const directory = join(input, 'mature', 'reading');
  if (!await checkDirectory(directory)) return null;
  const raw = await optionalJson(join(directory, 'manifest.json'));
  if (!raw) return null;
  const { apiVersion, format, width, height, anchor, layers } = validateReadingManifest(raw);
  const scene = readingRegistration(raw);
  const files = ['room.png'];
  for (const { file, rect } of [...layers, { file: 'room.png' }]) {
    if (rect && file.toLowerCase() === 'room.png') throw new Error('Reserved reading plate filename.');
    const path = join(directory, file);
    const info = await optionalInfo(path);
    if (!info?.isFile() || info.size < 33 || info.size > 16 * 1024 ** 2) {
      throw new Error('Missing or unsafe reading plate: ' + file);
    }
    const bytes = await readFile(path);
    const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
    if (!hasValidMagic(bytes, 'image/png') || bytes.toString('ascii', 12, 16) !== 'IHDR'
        || (rect ? w !== rect[2] || h !== rect[3] : !roomSizeMatches(scene, w, h))) {
      throw new Error('Invalid reading plate: ' + file);
    }
    if (rect) files.push(file);
  }
  // Only the public playback schema goes into the executable, never production notes.
  const manifest = { apiVersion, format, width, height, anchor, scene,
    layers: layers.map(({ id, file, rect, path, ground }) => ({ id, file, rect, path, ground })) };
  return { directory, manifest, files };
}

export async function stageLocal({
  input = process.env.AQUA_RIG_DIR
    ? resolve(process.env.AQUA_RIG_DIR)
    : join(project, '../../.local/rig-assets'),
  spriteInput = process.env.AQUA_SPRITE_DIR
    ? resolve(process.env.AQUA_SPRITE_DIR)
    : join(project, '../../.local/sprite-pack/full'),
  readingInput = null,
  output = join(project, 'dist/rig-assets'),
} = {}) {
  const files = [];
  const packs = [];
  const destination = await checkDirectory(output) ? await realpath(output) : null;
  for (const source of [input, spriteInput, readingInput].filter(Boolean)) {
    if (await checkDirectory(source) && destination) {
      const path = relative(destination, await realpath(source));
      if (!isAbsolute(path) && path.split(sep)[0] !== '..') {
        throw new Error('Inputs and staging output must be separate directories.');
      }
    }
  }
  const roomOut = join(output, 'mature', 'reading');
  const marker = join('mature', 'png', '01.reading.json');
  const standing = await optionalJson(join(input, marker));
  if (standing && !isStandingTail(standing)) {
    throw new Error('Unknown standing tail version.');
  }
  const room = await readingPack(readingInput);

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

  await checkDirectory(roomOut);
  for (const part of files) {
    const to = join(output, part);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(join(input, part), to);
  }
  await rm(join(output, marker), { force: true });
  if (standing) await writeFile(join(output, marker), JSON.stringify({ format: standing.format, apiVersion: 1 }));
  await rm(roomOut, { recursive: true, force: true });
  if (room) {
    await mkdir(roomOut);
    for (const file of room.files) await copyFile(join(room.directory, file), join(roomOut, file));
    await writeFile(join(roomOut, 'manifest.json'), JSON.stringify(room.manifest));
    console.log('Staged reading room + %d portrait layers', room.manifest.layers.length);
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
  await stageLocal({ readingInput: readingDirectory() });
}
