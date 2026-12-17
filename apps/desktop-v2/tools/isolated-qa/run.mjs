import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import scenarios from './scenarios.json' with { type: 'json' };

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const tools = dirname(fileURLToPath(import.meta.url));

export function parseRequest([version, ...input]) {
  const scenario = Object.keys(scenarios).find(key => {
    const args = scenarios[key];
    return args.length === input.length && args.every((arg, i) => arg === input[i]);
  });
  if (!/^alpha\.\d+$/.test(version) || !scenario) {
    throw new Error('Expected a package version and one supported offline verification command. See README.md.');
  }
  return { version, scenario, pets: Number(scenario.split('-').at(-1)) };
}

async function checkDirectory(directory) {
  if (!(await lstat(directory)).isDirectory() || relative(directory, await realpath(directory))) {
    throw new Error('Expected a local directory without links.');
  }
}

async function createOutput() {
  let directory = root;
  for (const part of ['tmp', 'desktop-qa']) {
    directory = join(directory, part);
    await mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
    await checkDirectory(directory);
  }
  return mkdtemp(join(directory, 'run-'));
}

export async function collectReport(output, { scenario, pets }, code) {
  if (!Object.hasOwn(scenarios, scenario)) throw new Error('Unknown scenario.');
  if (code !== 0 && code !== 1) throw new Error('Private desktop verification stopped (exit ' + code + ').');
  const file = scenario + '.json';
  const source = join(output, 'worker', 'verification', file);
  const info = await lstat(source);
  if (!info.isFile() || info.nlink !== 1 || relative(source, await realpath(source))) {
    throw new Error('Unexpected report location.');
  }
  let report;
  try { report = JSON.parse(await readFile(source, 'utf8')); }
  catch { throw new Error('Unreadable verification report.'); }
  if (report.pets !== pets || typeof report.ok !== 'boolean') throw new Error('Unexpected report format.');
  const destination = join(output, file);
  await writeFile(destination, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  if (code !== 0 || !report.ok) throw new Error('Verification failed. See ' + relative(root, destination));
  return destination;
}

async function run(request) {
  if (process.platform !== 'win32' || process.arch !== 'x64' || root.startsWith('\\\\')) {
    throw new Error('Run from a local Windows x64 checkout.');
  }
  await checkDirectory(root);
  await checkDirectory(tools);
  const output = await createOutput();
  const work = join(output, 'worker');
  await mkdir(work);
  try {
    const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(shell, [
      '-NoProfile', '-NonInteractive', '-File', join(tools, 'launch.ps1'),
      '-RunName', basename(output), '-Package', request.version, '-Scenario', request.scenario,
    ], { cwd: tools, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
    const [code] = await once(child, 'exit');
    const result = await collectReport(output, request, code);
    console.log('Verified', relative(root, result));
  } finally {
    await checkDirectory(work);
    await rm(work, { recursive: true, maxRetries: 10, retryDelay: 125 });
    await rmdir(output).catch(error => { if (error.code !== 'ENOTEMPTY') throw error; });
  }
}

if (import.meta.main) {
  try {
    await run(parseRequest(process.argv.slice(2)));
  } catch (error) {
    console.error('Offline QA:', error.code ?? error.message);
    process.exitCode = 1;
  }
}
