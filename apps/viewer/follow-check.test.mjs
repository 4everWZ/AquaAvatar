import test from 'node:test';
import assert from 'node:assert/strict';
import { followsRegistration, samplingPlan } from './follow-check.mjs';
import { dafeiyuCharacter } from '../../characters/dafeiyu/local.mjs';
import { letterbox } from '../../packages/engine/renderer.mjs';

test('folded portrait gaze pixels are measured separately from the still head and torso', () => {
  const rig = dafeiyuCharacter.forms.mature;
  assert.deepEqual([rig.width, rig.height], [424, 956]);
  const fit = letterbox(rig.bounds, 320, 420);
  const { offsets } = samplingPlan('mature');
  const pixel = (x, y) =>
    ((419 - Math.round(fit.y + y * fit.scale)) * 320 + Math.round(fit.x + x * fit.scale)) * 4;
  for (const center of [[169, 124], [206, 112]]) {
    assert.ok(offsets.eyes.includes(pixel(...center)));
  }
  assert.equal(offsets.head[0], pixel(116, 52));
  assert.equal(offsets.torso[0], pixel(130, 215));
  const head = new Set(offsets.head);
  assert.ok(offsets.eyes.every(p => !head.has(p)));
});

test('the folded portrait tracks with the eyes while Q retains its ordered follow check', () => {
  const still = { peak: 0 };
  const gaze = { eyes: { onsetMs: 20 }, head: still, torso: still, ordered: false };
  assert.equal(followsRegistration({ ...gaze, form: 'q' }), false);
  assert.equal(followsRegistration({ ...gaze, form: 'q', ordered: true }), true);
  assert.equal(followsRegistration({ ...gaze, form: 'mature' }), true);
  assert.equal(followsRegistration({ ...gaze, form: 'mature', eyes: { onsetMs: null } }), false);
  for (const area of ['head', 'torso']) {
    assert.equal(followsRegistration({ ...gaze, form: 'mature', [area]: { peak: 1 } }), false);
  }
});
