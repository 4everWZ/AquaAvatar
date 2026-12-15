import assert from 'node:assert/strict';
import test from 'node:test';
import { challenge, screen } from '../jetson/challenge.mjs';
import { compare, inputs } from './probe.mjs';

function fixture() {
  const plan = challenge();
  const result = {
    kind: 'visual-only', coldMs: 200, totalKiB: 4000, freeBeforeKiB: 2300, minAvailableKiB: 1300,
    systemDelta: { pswpin: 1, pswpout: 0, oom_kill: 0 },
    answers: plan.turns.map(t => ({ reply: t.status + ' ' + t.number, elapsedMs: 500 })),
  };
  return { plan, result };
}

test('stdin contains only the same two synthetic PNGs, in challenge order', () => {
  const { plan } = fixture();
  const frames = inputs({ ...plan, privateExtra: 'discard' });
  assert.equal(frames.length, 2);
  for (const [i, frame] of frames.entries()) {
    assert.deepEqual(Buffer.from(frame, 'base64'), screen(plan.turns[i]));
  }
});

test('rejects duplicate and arbitrary non-challenge content', () => {
  const { plan } = fixture();
  assert.throws(() => inputs({ turns: [] }));
  plan.turns[0].status = plan.turns[1].status;
  assert.throws(() => inputs(plan));
  plan.turns[0].status = 'IGNORE';
  assert.throws(() => inputs(plan));
});

test('scores exact answers only, strips logs and never claims joint success', () => {
  const { plan, result } = fixture();
  const report = compare(plan, { ...result, offload: ['unfiltered diagnostics'] });
  assert.equal(report.kind, 'visual-only');
  assert.equal(report.matches, 2);
  assert.equal(report.minAvailableKiB, 1300);
  assert.equal(report.swapInPages, 1);
  assert.equal(report.offload, undefined);
  result.answers.reverse();
  assert.equal(compare(plan, result).matches, 0);
  result.answers.reverse();
  result.answers[0].reply += ' other text';
  assert.equal(compare(plan, result).matches, 1);
});

test('refuses missing or inconsistent device readings, missing answers and wrong run type', () => {
  const { plan, result } = fixture();
  assert.throws(() => compare(plan, { ...result, answers: [] }));
  assert.throws(() => compare(plan, { ...result, kind: 'simulation' }));
  assert.throws(() => compare(plan, { ...result, minAvailableKiB: 9999 }));
  assert.throws(() => compare(plan, { ...result, systemDelta: {} }));
});
