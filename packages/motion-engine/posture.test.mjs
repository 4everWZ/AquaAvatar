import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine } from './index.mjs';

const weights = new URL('../../.local/models/navigation-policy.json', import.meta.url);
const navigationWeights = fs.existsSync(weights) ? JSON.parse(fs.readFileSync(weights)) : undefined;

test('a stationary desktop body supports its head and limbs without suppressing directed motion', () => {
  for (const y of [0, .35]) {
    const engine = createMotionEngine({ navigationWeights });
    const spatialTarget = [.5,y,0];
    engine.relocate(spatialTarget);
    const step = () => engine.step(1/60);
    const look = { prompt: 'idle', spatialTarget, gazeTarget: [1.4,y+.49,.5] };
    engine.setIntent(look);
    for (let i=0; i<90; i++) step();
    assert.ok(step().headYaw > .25);
    for (const prompt of ['sit','idle','walk']) {
      engine.setIntent({ prompt, spatialTarget, mood:'calm' });
      for (let i=0; i<150; i++) step();
      const frames = Array.from({length:240}, step);
      const range = key => {
        const values = frames.map(f => f[key]);
        return Math.max(...values) - Math.min(...values);
      };
      for (const key of ['headYaw','headPitch','headRoll','chestPitch','chestYaw','armPitchL','armPitchR']) {
        assert.ok(range(key) < .12, `${y} ${prompt} ${key}: ${range(key)}`);
      }
      assert.ok(range('kneeBendL') < .02 && range('kneeBendR') < .02);
    }
    engine.setIntent({ prompt:'read', spatialTarget });
    for (let i=0; i<180; i++) step();
    const reading = step();
    assert.ok(reading.headPitch > .15 && Math.abs(reading.armPitchL) > .3);
  }
});
