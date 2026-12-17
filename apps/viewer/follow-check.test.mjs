import test from 'node:test';
import assert from 'node:assert/strict';
import { followsRegistration } from './follow-check.mjs';

test('the upright portrait tracks with the eyes while Q retains its ordered follow check', () => {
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
