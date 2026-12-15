import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wireDesktopPerception } from '../src/desktop-perception.mjs';

test('desktop state capture remains inactive until the caller verifies eligibility', async () => {
  let calls = 0;
  const perception = wireDesktopPerception({ readIdleState: () => { calls++; return 'active'; } });
  assert.deepEqual(await perception.sample(1, () => false), { ok: false, reason: 'denied' });
  assert.deepEqual(await perception.sample(1, () => 'granted'), { ok: false, reason: 'denied' });
  assert.equal(calls, 0);
  assert.equal(perception.health(1), 'untried');
});

test('an in-flight reading is discarded when the instance grant changes', async () => {
  let start;
  let finish;
  let grant = true;
  const started = new Promise((resolve) => { start = resolve; });
  const reading = new Promise((resolve) => { finish = resolve; });
  const perception = wireDesktopPerception({ readIdleState: () => { start(); return reading; } });
  const result = perception.sample(1, async () => grant);
  await started;
  grant = false;
  finish('idle');
  assert.deepEqual(await result, { ok: false, reason: 'denied' });
  assert.equal(perception.health(1), 'untried');
});

test('a source exception degrades perception while a later reading can recover', async () => {
  let attempt = 0;
  const perception = wireDesktopPerception({ readIdleState(seconds) {
    assert.equal(seconds, 300);
    if (attempt++ === 0) throw new Error('test exception');
    return 'active';
  } });
  assert.deepEqual(await perception.sample(1, () => true), { ok: false, reason: 'unavailable' });
  assert.equal(perception.health(1), 'degraded');
  assert.deepEqual(await perception.sample(1, () => true), { ok: true, state: 'active' });
  assert.equal(perception.health(1), 'healthy');
});

test('a replacement source uses the same contract without receiving desktop or account payloads', async () => {
  const source = { id: 'desktop-state', domain: 'perception', apiVersion: 1, execute: (input) => {
    assert.equal(input, undefined);
    return 'idle';
  } };
  const perception = wireDesktopPerception({ source });
  assert.deepEqual(await perception.sample(1, () => true), { ok: true, state: 'idle' });
  assert.equal(perception.health(1), 'healthy');
});

test('structured readings, unknown states and locked state cannot cross the perception contract', async () => {
  for (const result of [{ state: 'active', raw: 'fixture' }, 'locked', 'unknown']) {
    const perception = wireDesktopPerception({ readIdleState: () => result });
    assert.deepEqual(await perception.sample(1, () => true), { ok: false, reason: 'unavailable' });
    assert.equal(perception.health(1), 'degraded');
  }
});

test('one Avatar’s degraded reading remains private to that Avatar', async () => {
  let calls = 0;
  const perception = wireDesktopPerception({ readIdleState() {
    if (calls++ === 0) throw new Error('first Avatar fixture');
    return 'active';
  } });
  assert.deepEqual(await perception.sample(1, () => true), { ok: false, reason: 'unavailable' });
  assert.deepEqual(await perception.sample(2, () => false), { ok: false, reason: 'denied' });
  assert.equal(calls, 1);
  assert.equal(perception.health(1), 'degraded');
  assert.equal(perception.health(2), 'untried');
  assert.deepEqual(await perception.sample(2, () => true), { ok: true, state: 'active' });
  assert.equal(perception.health(1), 'degraded');
  assert.equal(perception.health(2), 'healthy');
  perception.forget(1);
  assert.equal(perception.health(1), 'untried');
});
