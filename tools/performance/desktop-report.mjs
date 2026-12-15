import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const phaseNames = ['shown', 'afterSwitch', 'hidden', 'restored', 'released'];

function metric(value) {
  if (!Number.isFinite(value) || value < 0) throw new Error('Incomplete process or timing sample');
  return value;
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

function total(sample, field) {
  if (!sample.processes.length) throw new Error('Missing process group');
  return sample.processes.reduce((sum, process) => sum + metric(process[field]), 0);
}

function worst(values) {
  const present = values.filter(value => value != null);
  return present.length ? Math.max(...present.map(metric)) : null;
}

// Sum simultaneous process readings first. A tab may exit or change PID between samples.
export function summarizePhase({ count, name, samples, frames }) {
  const tail = samples.slice(-4);
  if (tail.length !== 4) throw new Error('Expected at least four samples per phase');
  const live = name !== 'empty' && name !== 'released';
  if (frames.length !== (live ? count : 0)) throw new Error('Missing window measurements');
  if (live && name !== 'hidden' && frames.some(frame =>
    frame.paints < 1 || frame.frameP95Ms == null || frame.touchMs.length !== 1)) {
    throw new Error('Missing active window response');
  }
  const series = tail.map(sample => total(sample, 'privateKiB') / 1024);
  return {
    count, name,
    privateMiB: median(series), privateMinMiB: Math.min(...series), privateMaxMiB: Math.max(...series),
    workingSetMiB: median(tail.map(sample => total(sample, 'workingSetKiB') / 1024)),
    cpuPercent: median(tail.map(sample => total(sample, 'systemCpuPercent'))),
    paints: frames.reduce((all, frame) => all + metric(frame.paints), 0),
    draws: frames.some(frame => frame.draws == null) ? null
      : frames.reduce((all, frame) => all + metric(frame.draws), 0),
    frameP95Ms: worst(frames.map(frame => frame.frameP95Ms)),
    renderP95Ms: worst(frames.map(frame => frame.cpuRenderP95Ms)),
    touchMaxMs: worst(frames.flatMap(frame => frame.touchMs)),
  };
}

export function summarizeRun(run) {
  if (run.ok !== true) throw new Error('Measurement did not complete');
  // The initial resources trace predates the single-window mode and its tier metadata.
  const counts = run.tiers ?? [1, 2, 4];
  if (!Array.isArray(counts) || !['1', '1,2,4'].includes(counts.join(','))) throw new Error('Unknown window tiers');
  const phases = [[0, 'empty'], ...counts.flatMap(count => phaseNames.map(name => [count, name]))];
  if (run.phases.length !== phases.length) throw new Error('Incomplete phase sequence');
  const stages = phases.map(([count, name]) => {
    const matches = run.phases.filter(phase => phase.name === name && phase.count === count);
    if (matches.length !== 1) throw new Error(`Expected one ${name} measurement for ${count} pets`);
    return summarizePhase(matches[0]);
  });
  const switches = counts.map(count => {
    const batch = run.switches.filter(row => row.count === count);
    if (batch.length !== 4 || batch.some((row, i) => row.step !== i)) throw new Error('Incomplete switch cycle');
    const durations = batch.map(row => metric(row.durationMs));
    return {
      count, medianMs: median(durations), maxMs: Math.max(...durations),
      maxSampledMiB: Math.max(...batch.map(row => total(row, 'privateKiB') / 1024)),
    };
  });
  return { stages, switches };
}

function conditions(run) {
  const { electron, platform, displayScale, frameRateCap, offscreenRendering, nativeWindowOpacity } = run;
  const measurements = run.phases.map(({ name, count, samples, frames }) =>
    [count, name, samples.length, frames.map(({ width, height }) => [width, height])]);
  return { electron, platform, displayScale, frameRateCap, offscreenRendering, nativeWindowOpacity, measurements };
}

export function compareRuns(before, after) {
  const a = summarizeRun(before);
  const b = summarizeRun(after);
  if (JSON.stringify(conditions(before)) !== JSON.stringify(conditions(after))) {
    throw new Error('Incompatible environment, sample duration or window sizes');
  }
  const rows = (left, right) => left.map((item, i) => Object.fromEntries(
    Object.entries(item).map(([key, value]) => {
      if (key === 'name' || key === 'count') return [key, value];
      const show = n => n == null ? '–' : Number(n.toFixed(2));
      return [key, `${show(value)} → ${show(right[i][key])}`];
    }),
  ));
  return { stages: rows(a.stages, b.stages), switches: rows(a.switches, b.switches) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (files.length < 1 || files.length > 2) throw new Error('Usage: node desktop-report.mjs <run.json> [after.json]');
  const [a, b] = await Promise.all(files.map(async file => JSON.parse(await readFile(file, 'utf8'))));
  const result = b ? compareRuns(a, b) : summarizeRun(a);
  if (b) {
    const { stages, switches } = result;
    console.table(stages.map(({ count, name, privateMiB, workingSetMiB, cpuPercent, paints, draws }) =>
      ({ count, name, privateMiB, workingSetMiB, cpuPercent, paints, draws })));
    console.table(stages.filter(row => row.frameP95Ms !== '– → –').map(
      ({ count, name, frameP95Ms, renderP95Ms, touchMaxMs }) => ({ count, name, frameP95Ms, renderP95Ms, touchMaxMs })));
    console.table(switches);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}
