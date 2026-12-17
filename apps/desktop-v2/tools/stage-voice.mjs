import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const scripts = [
  'tools/jetson/voice-host.mjs',
  'tools/jetson/voice-session.mjs',
  'tools/jetson/voice-io.mjs',
  'tools/jetson/windows-listener.ps1',
  'tools/jetson/windows-speech.ps1',
  'plugins/voice/call.mjs',
  'plugins/voice/engineered.mjs',
  'plugins/voice/index.mjs',
];

async function requireVacant(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error('The release already contains a voice entry.');
}

export async function stageVoice(directory) {
  if (typeof directory !== 'string' || !directory.trim()) throw new Error('Supply an existing release directory.');
  const release = resolve(directory);
  if (release.startsWith('\\\\') || dirname(release) === release ||
      !(await lstat(release)).isDirectory() || relative(release, await realpath(release))) {
    throw new Error('Expected a local release directory without links.');
  }
  const destination = join(release, 'voice');
  await requireVacant(destination);

  const version = (await readFile(join(repository, '.node-version'), 'utf8')).trim();
  if (process.platform !== 'win32' || process.arch !== 'x64' || process.versions.node !== version ||
      basename(process.execPath).toLowerCase() !== 'node.exe') {
    throw new Error('Run with Windows x64 Node.js ' + version + '.');
  }
  // A version manager may link the runtime directory. Resolve it once to
  // pair the running executable with its own unmodified license.
  const runtime = await realpath(dirname(process.execPath));
  const inputs = [
    ['node.exe', join(runtime, 'node.exe')],
    ['LICENSE', join(runtime, 'LICENSE')],
    ...scripts.map(file => [file, join(repository, file)]),
  ];
  for (const [file, path] of inputs) {
    const info = await lstat(path);
    if (!info.isFile() || !info.size || info.nlink !== 1 || relative(path, await realpath(path))) {
      throw new Error('Unsafe voice input: ' + file);
    }
  }
  if (!(await readFile(join(runtime, 'LICENSE'), 'utf8')).includes('Copyright Node.js contributors')) {
    throw new Error('Missing Node.js license notice.');
  }

  // The host must never discover a half-populated voice directory.
  const staging = await mkdtemp(join(release, '.voice-'));
  try {
    for (const [file, path] of inputs) {
      const target = join(staging, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(path, target, constants.COPYFILE_EXCL);
    }
    await requireVacant(destination);
    await rename(staging, destination);
  } catch (error) {
    if (!relative(staging, await realpath(staging))) await rm(staging, { recursive: true });
    throw error;
  }
  return { version, scripts: scripts.length };
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node stage-voice.mjs <release-directory>');
    const staged = await stageVoice(process.argv[2]);
    console.log('Staged Node.js %s, LICENSE and %d voice scripts.', staged.version, staged.scripts);
  } catch (error) {
    console.error('Could not stage voice:', error.code ?? error.message);
    process.exitCode = 1;
  }
}
