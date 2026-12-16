import { execFileSync } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const version = '0.3.0';
const sourceRevision = '6fbdbcae74cec34a4bd71ea2447b2c27f4314222';
const entry = 'characters/dafeiyu/index.mjs';
const files = new Set([
  entry,
  'characters/dafeiyu/body.mjs',
  'characters/dafeiyu/head-mature.mjs',
  'characters/dafeiyu/head-q.mjs',
  'characters/dafeiyu/torso.mjs',
  'packages/engine/assets.mjs',
  'packages/engine/index.mjs',
  'packages/engine/mesh.mjs',
  'packages/engine/plugins.mjs',
  'packages/engine/renderer.mjs',
  'packages/engine/sprite-manifest.mjs',
  'plugins/behavior/index.mjs',
  'plugins/body/contact.mjs',
  'plugins/body/index.mjs',
  'plugins/body/springs.mjs',
  'plugins/body/tail.mjs',
  'plugins/body/torso.mjs',
  'plugins/head/face-paint.mjs',
  'plugins/head/index.mjs',
  'plugins/head/surface.mjs',
  'plugins/head/textures.mjs',
  'plugins/sprite-pet/index.mjs',
]);
const browserGlobals = {
  'packages/engine/assets.mjs': 'URL',
  'packages/engine/index.mjs': 'queueMicrotask',
  'plugins/body/torso.mjs': 'Path2D',
  'plugins/head/face-paint.mjs': 'Path2D',
  'plugins/head/textures.mjs': 'OffscreenCanvas, document, Path2D',
  'plugins/sprite-pet/index.mjs': 'AbortController',
};

function releaseSources() {
  const sources = new Map([...files].map(file => [
    file, execFileSync('git', ['show', `${sourceRevision}:${file}`], { cwd: root }),
  ]));
  const seen = new Set();
  function visit(file) {
    if (seen.has(file)) return;
    if (!sources.has(file)) throw new Error(`Runtime module outside export list: ${file}`);
    seen.add(file);
    for (const [, specifier] of sources.get(file).toString('utf8').matchAll(
      /^\s*(?:import|export)\b[^"'\n]*?\bfrom\s+['"]([^'"]+)['"]/gm,
    )) {
      if (!specifier.startsWith('.')) throw new Error(`Non-portable runtime dependency: ${specifier}`);
      visit(posix.normalize(posix.join(posix.dirname(file), specifier)));
    }
  }
  visit(entry);
  if (seen.size !== files.size) throw new Error('Runtime export list must equal the entry point’s transitive module set.');
  return sources;
}

async function assertDedicatedTarget(destination, prefix = '') {
  const children = await readdir(resolve(destination, prefix), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const child of children) {
    const path = posix.join(prefix, child.name);
    if (child.isFile() && (files.has(path) || path === 'version.json')) continue;
    if (child.isDirectory() && [...files].some(file => file.startsWith(path + '/'))) {
      await assertDedicatedTarget(destination, path);
      continue;
    }
    throw new Error(`Target contains something outside the runtime package: ${path}`);
  }
}

const destinationArg = process.argv[2];
if (process.argv.length !== 3 || !destinationArg) {
  throw new Error('Usage: node tools/distribution/export-runtime.mjs <dedicated target directory>');
}
const destination = resolve(destinationArg);
const sources = releaseSources();
await assertDedicatedTarget(destination);
for (const [file, source] of sources) {
  const path = resolve(destination, file);
  await mkdir(dirname(path), { recursive: true });
  const globals = browserGlobals[file];
  await writeFile(path, globals ? Buffer.concat([Buffer.from(`/* global ${globals} */\n`), source]) : source);
}
await writeFile(resolve(destination, 'version.json'), JSON.stringify({
  name: 'aqua-avatar-runtime', version, sourceRevision, entry,
}, null, 2) + '\n');
console.log(`Aqua Avatar ${version} · exported ${sources.size} runtime modules`);
