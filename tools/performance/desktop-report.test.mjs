import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRuns, summarizePhase, summarizeRun } from './desktop-report.mjs';

const processSample = size => ({ privateKiB: size * 1024, workingSetKiB: size * 512, systemCpuPercent: size / 100 });
const sample = (...sizes) => ({ processes: sizes.map(processSample) });
const activeWindow = { width: 320, height: 420, paints: 100, frameP95Ms: 16.7, cpuRenderP95Ms: 2, touchMs: [21] };
const sleeping = { ...activeWindow, paints: 0, frameP95Ms: null, cpuRenderP95Ms: null, touchMs: [] };

function phase(count, name, frames) {
  return { count, name, frames, samples: [sample(999), sample(10, 30), sample(5, 35), sample(40), sample(120)] };
}

function run() {
  const result = { ok: true, displayScale: 1.5, phases: [phase(0, 'empty', [])], switches: [] };
  for (const count of [1, 2, 4]) {
    for (const name of ['shown', 'afterSwitch', 'hidden', 'restored', 'released']) {
      const windows = Array(count).fill(name === 'hidden' ? sleeping : activeWindow);
      result.phases.push(phase(count, name, name === 'released' ? [] : windows));
    }
    for (const step of [0, 1, 2, 3]) result.switches.push({ count, step, durationMs: 20 + step, ...sample(10, step) });
  }
  return result;
}

test('simultaneous sums precede the four-sample median and allow a process to exit', () => {
  const result = summarizePhase(phase(1, 'shown', [activeWindow]));
  assert.equal(result.privateMiB, 40);
  assert.equal(result.privateMaxMiB, 120);
  assert.equal(result.workingSetMiB, 20);
  assert.equal(result.cpuPercent, .4);
});

test('a paused window has no frame interval and a switch maximum covers only its completion samples', () => {
  const { stages, switches } = summarizeRun(run());
  assert.equal(stages.length, 16);
  assert.ok(stages.filter(row => row.name === 'hidden').every(row => row.paints === 0 && row.frameP95Ms === null));
  assert.deepEqual(switches[0], { count: 1, medianMs: 21.5, maxMs: 23, maxSampledMiB: 13 });
  assert.equal(compareRuns(run(), run()).stages[1].privateMiB, '40 → 40');
});

test('incomplete runs, missing metrics and unequal window conditions cannot yield a valid comparison', () => {
  const incomplete = run();
  incomplete.switches.pop();
  assert.throws(() => summarizeRun(incomplete), /Incomplete switch/);
  const after = run();
  after.displayScale = 2;
  assert.throws(() => compareRuns(run(), after), /Incompatible/);
  const view = phase(1, 'restored', [sleeping]);
  assert.throws(() => summarizePhase(view), /active window/);
  view.frames = [activeWindow];
  view.samples.at(-1).processes[0].privateKiB = null;
  assert.throws(() => summarizePhase(view), /Incomplete process/);
});

test('single-window probes are valid in isolation but cannot stand in for full runs', () => {
  const one = run();
  one.tiers = [1];
  one.phases = one.phases.filter(phase => phase.count <= 1);
  one.switches = one.switches.filter(row => row.count === 1);
  assert.equal(summarizeRun(one).stages.length, 6);
  assert.throws(() => compareRuns(one, run()), /Incompatible/);
});

test('a late native paint while paused is distinct from an engine draw', () => {
  const paused = phase(1, 'hidden', [{ ...sleeping, paints: 1, draws: 0 }]);
  const summary = summarizePhase(paused);
  assert.equal(summary.draws, 0);
  assert.equal(summary.paints, 1);
  assert.equal(summarizePhase(phase(1, 'shown', [activeWindow])).draws, null);
});
