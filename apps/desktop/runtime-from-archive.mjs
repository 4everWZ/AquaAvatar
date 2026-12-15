import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';

if (process.platform !== 'win32' || !process.argv[2] || process.argv.length !== 3) {
  throw new Error('Supply the path to one Windows Electron ZIP.');
}

const path = resolve(process.argv[2]);
const require = createRequire(import.meta.url);
const electron = dirname(require.resolve('electron'));
const { version } = JSON.parse(readFileSync(join(electron, 'package.json'), 'utf8'));
const artifact = `electron-v${version}-win32-${process.arch}.zip`;
const checksums = JSON.parse(readFileSync(join(electron, 'checksums.json'), 'utf8'));
const hash = createHash('sha256');
for await (const chunk of createReadStream(path)) hash.update(chunk);
if (hash.digest('hex') !== checksums[artifact]) throw new Error(`Archive does not match the pinned ${artifact} SHA-256.`);

const target = join(electron, 'dist');
if (existsSync(target)) throw new Error('The Electron runtime directory already exists. Run pnpm runtime:install to verify it.');
const stage = mkdtempSync(join(electron, '.runtime-'));
try {
  execFileSync('tar.exe', ['-xf', path, '-C', stage], { windowsHide: true, stdio: 'inherit' });
  if (!existsSync(join(stage, 'electron.exe')) || readFileSync(join(stage, 'version'), 'utf8').trim() !== version) {
    throw new Error('The offline archive does not have the expected Electron layout.');
  }
  renameSync(stage, target);
  writeFileSync(join(electron, 'path.txt'), 'electron.exe');
} finally {
  if (dirname(stage) === electron && basename(stage).startsWith('.runtime-') && existsSync(stage)) {
    rmSync(stage, { recursive: true, force: true });
  }
}
