import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen } from '../jetson/challenge.mjs';

function validate(plan) {
  const turns = plan?.turns;
  if (!Array.isArray(turns) || turns.length !== 2 ||
      !turns.every((t, i) => t?.id === ['A', 'B'][i] &&
        typeof t.number === 'string' && /^[1-9]\d{3}$/.test(t.number) &&
        ['PASS', 'FAIL'].includes(t.status)) ||
      turns[0].status === turns[1].status || turns[0].number === turns[1].number) {
    throw new Error('需要同轮 A、B 两张编号和状态不同的合成画面');
  }
  return turns;
}

// Render from the small allowlisted challenge definition, never from arbitrary
// files. Only the two base64 PNGs go to the isolated container's stdin.
export function inputs(plan) {
  return validate(plan).map(({ number, status }) => screen({ number, status }).toString('base64'));
}

export function compare(plan, result) {
  const turns = validate(plan);
  const count = n => Number.isSafeInteger(n) && n >= 0;
  if (result?.kind !== 'visual-only' || !Array.isArray(result.answers) || result.answers.length !== 2 ||
      !result.answers.every(a => typeof a?.reply === 'string' && count(a.elapsedMs)) ||
      !['coldMs', 'totalKiB', 'freeBeforeKiB', 'minAvailableKiB'].every(k => count(result[k])) ||
      result.totalKiB === 0 || result.minAvailableKiB > result.freeBeforeKiB ||
      result.freeBeforeKiB > result.totalKiB ||
      !['pswpin', 'pswpout', 'oom_kill'].every(k => count(result.systemDelta?.[k]))) {
    throw new Error('视觉记录格式不符或缺少应答、时延、设备采样');
  }
  const cases = turns.map((t, i) => {
    const { reply, elapsedMs } = result.answers[i];
    return { frame: t.id, matches: reply.trim() === t.status + ' ' + t.number, elapsedMs };
  });
  return {
    kind: 'visual-only', matches: cases.filter(c => c.matches).length, cases, coldMs: result.coldMs,
    minAvailableKiB: result.minAvailableKiB, swapInPages: result.systemDelta.pswpin,
    swapOutPages: result.systemDelta.pswpout, oomKills: result.systemDelta.oom_kill,
  };
}

if (import.meta.main) {
  const [command, directory] = process.argv.slice(2);
  try {
    if (!directory || !['input', 'check'].includes(command)) {
      throw new Error('用法：node tools/jetson-vision/probe.mjs <input|check> <试验目录>');
    }
    const read = name => {
      try {
        return JSON.parse(readFileSync(join(directory, name), 'utf8'));
      } catch {
        throw new Error('无法读取 ' + name + '，请检查文件是否存在且为完整 JSON');
      }
    };
    const plan = read('plan.json');
    if (command === 'input') {
      console.log(JSON.stringify(inputs(plan)));
    } else {
      const summary = compare(plan, read('vision.json'));
      console.log(JSON.stringify(summary, null, 2));
      if (summary.matches !== 2 || summary.oomKills) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
