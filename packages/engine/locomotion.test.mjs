import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocomotionRegistry, validateTravel } from './locomotion.mjs';

const frame = (travel, contacts) => ({ travel, ms: 80, contacts });
const plugin = (id, kind, plan) => ({ domain: 'locomotion', apiVersion: 1, id, kind, plan });

test('ground transfer can carry multiple paws, but cannot silently slide or swap support', () => {
  const start = frame(0, { hind: [0, 0.8], fore: [0.2, 0.8] });
  const transfer = frame(0.1, { fore: [0.1, 0.8], hind2: [-0.1, 0.8] });
  const end = frame(0.15, { hind2: [-0.15, 0.8] });
  validateTravel('ground', [start, transfer, end]);
  assert.throws(() => validateTravel('ground', [start, end]), /support/);
  for (const point of [[0.2, 0.8], [0.1, 0.79]]) {
    assert.throws(() => validateTravel('ground', [start, frame(0.1, { fore: point })]), /Sliding/);
  }
});

test('hops need takeoff, free flight and landing, floating pets need no artificial contacts', () => {
  const path = [frame(0, { base: [0, 0.9] }), frame(0.1), frame(0.2, { base: [0, 0.9] })];
  validateTravel('hop', path);
  assert.throws(() => validateTravel('hop', path.slice(0, 2)), /landing/);
  assert.throws(() => validateTravel('hop', [path[0], frame(0.1, { foot: [0, 1] })]), /flight/);
  validateTravel('float', [frame(0), frame(0.15)]);
});

test('a rejected plan disables only its own movement and cannot affect another pet', () => {
  const faults = [];
  const registry = createLocomotionRegistry([
    plugin('bad', 'ground', () => [frame(0), frame(0.1)]),
    plugin('ray', 'float', ({ short }) => [frame(0), frame(short ? 0.12 : 0.24)]),
    plugin('bad-short', 'float', ({ short }) => [frame(0), frame(short ? 0.9 : 0.1)]),
    plugin('missing', 'hop', () => { throw Error('No animation'); }),
  ], id => faults.push(id));
  assert.deepEqual(faults, ['bad', 'bad-short', 'missing']);
  assert.equal(registry.get('missing', true), null);
  assert.equal(registry.has('bad'), false);
  assert.equal(registry.get('ray', false, true).at(-1).travel, 0.12);
  assert.equal(registry.get('ray', true).at(-1).travel, 0.24);
});

test('reject non-finite, negative, stationary or reversed travel and missing durations', () => {
  for (const path of [[frame(0), frame(0)], [frame(0), frame(-1), frame(1)],
    [frame(0), frame(0.3), frame(0.2)], [frame(0), frame(Infinity)],
    [frame(0), { travel: 0.2 }], [frame(0), frame(0.1, { foot: [0, NaN] })]]) {
    assert.throws(() => validateTravel('float', path));
  }
});
