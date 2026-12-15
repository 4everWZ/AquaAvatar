import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundledFile } from './src/bundle.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const require = createRequire(import.meta.url);
const own = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const runtime = join(dirname(require.resolve('electron')), 'dist');
const source = join(root, '.local', 'p1', 'v1');
const releases = join(root, '.local', 'desktop-release');
const appName = 'AquaAvatar.exe';

if (process.platform !== 'win32') throw new Error('Package the Windows host on Windows.');
if (!existsSync(join(runtime, 'electron.exe'))) throw new Error('Run pnpm runtime:install first.');
if (readFileSync(join(runtime, 'version'), 'utf8').trim().replace(/^v/, '') !== own.devDependencies.electron) {
  throw new Error('The downloaded Electron runtime does not match the lockfile.');
}

const codeDirectories = ['packages/engine', 'plugins/body', 'plugins/head', 'characters/dafeiyu'];
const sourceTypes = new Set(['.mjs', '.js', '.cjs', '.json']);
const engineEntry = bundledFile(root, 'characters/dafeiyu/index.mjs');
if (!engineEntry) throw new Error('The shared role package is unavailable.');

function copyPublicModules(from, into) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ['tests', 'node_modules', 'dist', 'tmp', 'private', 'raw', 'source-assets'].includes(entry.name)) continue;
    const input = join(from, entry.name);
    const output = join(into, entry.name);
    if (entry.isDirectory()) copyPublicModules(input, output);
    if (entry.isFile() && sourceTypes.has(extname(entry.name))) {
      mkdirSync(into, { recursive: true });
      cpSync(input, output);
    }
  }
}

function copyNamedFiles(from, into, names) {
  mkdirSync(into, { recursive: true });
  for (const name of names) {
    const file = join(from, name);
    if (!lstatSync(file).isFile()) throw new Error(`Invalid package file ${name}.`);
    cpSync(file, join(into, name));
  }
}

function sourceRevision() {
  try {
    const options = { cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], options).trim();
    const changed = execFileSync('git', ['status', '--porcelain', '--', 'apps/desktop', 'docs/desktop.md', ...codeDirectories], options).trim();
    return { commit, source_clean: !changed };
  } catch {
    return { commit: null, source_clean: null };
  }
}

mkdirSync(releases, { recursive: true });
const baseName = `AquaAvatar-${own.version}-win32-${process.arch}`;
let output = join(releases, baseName);
for (let suffix = 2; existsSync(output) || existsSync(`${output}.zip`); suffix++) output = join(releases, `${baseName}-r${suffix}`);
const staging = mkdtempSync(join(releases, '.desktop-building-'));
const bundle = join(staging, basename(output));
const stagingZip = join(staging, 'portable.zip');
try {
  mkdirSync(bundle);
  for (const entry of readdirSync(runtime, { withFileTypes: true })) {
    if (entry.name === 'resources' || entry.name === 'electron.exe') continue;
    if (entry.isFile() || entry.isDirectory()) cpSync(join(runtime, entry.name), join(bundle, entry.name), { recursive: true });
  }
  cpSync(join(runtime, 'electron.exe'), join(bundle, appName));
  const app = join(bundle, 'resources', 'app');
  copyNamedFiles(here, app, ['main.mjs', 'package.json', 'preload.cjs']);
  copyPublicModules(join(here, 'src'), join(app, 'src'));
  copyNamedFiles(join(here, 'renderer'), join(app, 'renderer'), ['panel.html', 'panel.css', 'panel.mjs', 'pet.html', 'pet.css', 'pet.mjs']);
  copyNamedFiles(join(here, 'tests'), join(app, 'tests'), ['native-smoke.mjs', 'native-benchmark.mjs', 'native-resources.mjs', 'native-studio.mjs']);
  for (const dir of codeDirectories) copyPublicModules(join(root, dir), join(app, dir));
  for (const form of ['q', 'mature']) {
    const layerSource = join(source, form, 'png');
    const artifactTarget = join(app, 'rig-assets', form, 'png');
    const layers = Array.from({ length: 6 }, (_, index) => `0${index + 1}.png`);
    if (!layers.every((layer) => bundledFile(source, `${form}/png/${layer}`))) throw new Error(`Missing approved runtime layers for ${form}.`);
    copyNamedFiles(layerSource, artifactTarget, layers);
  }
  execFileSync('uv', ['run', '--project', join(root, 'tools', 'art-pipeline'), '--locked', '--offline', 'python',
    join(here, 'make-portraits.py'), '--source', join(app, 'rig-assets'), '--output', join(app, 'portraits'),
  ], { stdio: 'inherit', windowsHide: true });
  cpSync(join(root, 'docs', 'desktop.md'), join(bundle, '使用说明.md'));
  writeFileSync(join(bundle, 'release.json'), `${JSON.stringify({
    version: own.version, runtime: own.devDependencies.electron, architecture: process.arch, ...sourceRevision(),
  }, null, 2)}\n`);
  execFileSync('tar.exe', ['-a', '-cf', stagingZip, '-C', staging, basename(output)], { stdio: 'inherit', windowsHide: true });
  renameSync(bundle, output);
  const zip = `${output}.zip`;
  renameSync(stagingZip, zip);
  console.log(join(output, appName));
  console.log(zip);
} finally {
  if (dirname(staging) === releases && basename(staging).startsWith('.desktop-building-') && existsSync(staging)) {
    rmSync(staging, { recursive: true, force: true });
  }
}
