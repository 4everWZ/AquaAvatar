// After the local desktop build, export only the validated reading plates and renderer.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { readingDirectory, readingPack } from './stage-local.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const output = readingDirectory();
const pack = await readingPack(join(app, 'dist/rig-assets'));
if (!pack) throw new Error('Stage the local reading pack before exporting the preview.');
const { manifest, files, directory } = pack;
const ids = new Set(manifest.layers.map(layer => layer.id.replace(/^(back|front)_hair_.+$/, '$1_hair')));
for (const id of ['tail', 'back_hair', 'front_hair', 'body', 'eyes_half', 'eyes_up', 'eyes_closed',
  'mouth_open', 'mouth_small']) {
  if (!ids.has(id)) throw new Error('Incomplete reading preview, missing ' + id);
}

const images = {};
for (const file of files) {
  images[file] = 'data:image/png;base64,' + await readFile(join(directory, file), 'base64');
}

// An IIFE works directly on file:// in browsers that restrict local module imports.
const [{ output: chunks }] = await build({
  root: app,
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: join(app, 'tools/reading-preview.mjs'), name: 'ReadingPreview', formats: ['iife'] },
    minify: 'esbuild',
  },
});
if (chunks.length !== 1 || chunks[0].type !== 'chunk') throw new Error('Expected one self-contained script.');
const template = await readFile(new URL('reading-preview.html', import.meta.url), 'utf8');
const html = template
  .replace('<!--SCRIPT-->', () => chunks[0].code.replace(/<\/script/gi, '<\\/script'))
  .replace('<!--ASSETS-->', () => JSON.stringify({ manifest, images }).replaceAll('<', '\\u003c'));
await mkdir(output, { recursive: true });
const temporary = join(output, 'reading-' + randomUUID() + '.tmp');
try {
  await writeFile(temporary, html, { flag: 'wx' });
  await rename(temporary, join(output, 'reading.html'));
} finally {
  await rm(temporary, { force: true });
}
console.log('Exported reading.html (' + (Buffer.byteLength(html) / 1024 ** 2).toFixed(1) + ' MiB).');
