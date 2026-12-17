import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from './audit.mjs';
import { challenge, screen } from './challenge.mjs';
import { simulate } from './simulate.mjs';
import { ENGINEERED, NATIVE } from '../../plugins/voice/index.mjs';

function run(command, dir) {
  if (command === 'audit' && dir) {
    const data = {};
    for (const key of ['plan', 'trace', 'samples', 'reviews']) {
      try {
        data[key] = JSON.parse(readFileSync(join(dir, key + '.json'), 'utf8'));
      } catch {
        throw new Error('无法读取 ' + key + '.json，文件缺失或 JSON 格式错误');
      }
    }
    return audit(data);
  }
  if (!['prepare', 'simulate', 'simulate-engineered'].includes(command) || dir) {
    throw new Error('用法：node tools/jetson/probe.mjs prepare | simulate | simulate-engineered | audit <本地目录>');
  }
  const plan = challenge();
  const folder = join('.local', 'jetson', plan.runId);
  mkdirSync(folder, { recursive: true });
  function save(name, data) {
    writeFileSync(join(folder, name), data, { flag: 'wx' });
  }
  for (const t of plan.turns) save(t.id + '.png', screen(t));
  const implementation = command === 'simulate-engineered' ? ENGINEERED : NATIVE;
  const data = command === 'prepare' ? { plan } : { plan, ...simulate(plan, implementation) };
  for (const [key, value] of Object.entries(data)) save(key + '.json', JSON.stringify(value, null, 2) + '\n');
  return { folder, ...(command === 'prepare' ? { status: 'prepared' } : audit(data)) };
}

try {
  const result = run(process.argv[2], process.argv[3]);
  console.log(JSON.stringify(result, null, 2));
  if (result.status === 'blocked') process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ status: 'blocked', issues: [error.code ?? error.message] }));
  process.exitCode = 1;
}
