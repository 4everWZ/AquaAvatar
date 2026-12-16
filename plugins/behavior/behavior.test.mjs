import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorPlugin } from './index.mjs';

function makeManifest(clipIds = [
  'idle', 'thinking', 'listening', 'speaking', 'working', 'success',
  'pet_head', 'poke_body', 'tap_tail', 'drag_dangle',
  'nap', 'walk', 'sit', 'eat', 'read', 'sulk',
]) {
  const clips = {};
  for (const id of clipIds) {
    clips[id] = {
      fps: 12,
      loop: !['pet_head', 'poke_body', 'tap_tail', 'success'].includes(id),
      facing: 'front',
      mirrorable: true,
      faceOverlay: 'none',
      pivot: [0.5, 0.9],
      frames: [{ atlas: 'a0', rect: [0, 0, 128, 128], offset: [0, 0] }],
    };
  }
  return {
    apiVersion: 1,
    format: 'aqua-sprite-pack',
    form: 'q',
    profile: 'full',
    designWidth: 256,
    designHeight: 256,
    bounds: [0, 0, 256, 256],
    defaultClip: 'idle',
    padding: 0,
    hitZones: { head: [0.3, 0.1, 0.7, 0.4], body: [0.3, 0.4, 0.7, 0.8], tail: [0.1, 0.6, 0.3, 0.9] },
    atlases: { a0: { file: 'a0.png', width: 256, height: 256, mime: 'image/png' } },
    clips,
  };
}

test('priority cascade: hold > one-shot > stroke > activity > idle', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest(), behaviorMode: 'reactive' });

  // Idle baseline
  let out = plugin.contributeFrame({ time: 0, pose: { activity: 'idle', yaw: 0, speech: 0 } });
  assert.equal(out.behavior.clip, 'idle');
  assert.deepEqual(plugin.buildFrame(out), []);

  // Activity speaking
  out = plugin.contributeFrame({ time: 1, pose: { activity: 'speaking', yaw: 0, speech: 0.5 } });
  assert.equal(out.behavior.clip, 'speaking');
  assert.ok(['I', 'E', 'O', 'A'].includes(out.behavior.viseme));

  // Stroke beats activity
  out = plugin.contributeFrame({
    time: 1.1,
    pose: { activity: 'speaking', yaw: 0, speech: 0.5 },
    touch: { gesture: 'stroke', type: 'pet', at: 1.05, last: 1.1 },
  });
  assert.equal(out.behavior.clip, 'pet_head');

  // One-shot triggerBehavior beats stroke
  out = plugin.contributeFrame({
    time: 1.2,
    pose: { activity: 'speaking', yaw: 0, speech: 0 },
    touch: { gesture: 'stroke', type: 'pet', at: 1.05, last: 1.2 },
    behaviorTrigger: { name: 'success', opts: { duration: 0.5 }, at: 1.2, seq: 1 },
  });
  assert.equal(out.behavior.clip, 'success');
  assert.equal(out.behavior.emotion, 'joy');

  // Hold (drag_dangle) beats one-shot & activity
  out = plugin.contributeFrame({
    time: 1.3,
    pose: { activity: 'speaking', yaw: 0, speech: 0 },
    touch: { gesture: 'hold', type: 'hold', at: 1.25 },
    behaviorTrigger: { name: 'success', opts: { duration: 0.5 }, at: 1.2, seq: 1 },
  });
  assert.equal(out.behavior.clip, 'drag_dangle');

  // One-shot tap on tail plays tap_tail then expires
  out = plugin.contributeFrame({
    time: 2.0,
    pose: { activity: 'idle', yaw: 0, speech: 0 },
    touch: { gesture: 'tap', type: 'tail', at: 2.0 },
  });
  assert.equal(out.behavior.clip, 'tap_tail');
  out = plugin.contributeFrame({
    time: 2.6,
    pose: { activity: 'idle', yaw: 0, speech: 0 },
    touch: { gesture: 'tap', type: 'tail', at: 2.0 },
  });
  assert.equal(out.behavior.clip, 'idle');
});

test('reactive mode never enters autonomous idle cycle; autonomous mode cycles available clips', () => {
  const reactive = behaviorPlugin.create({ spriteManifest: makeManifest(), behaviorMode: 'reactive', random: () => 0.3 });
  for (let t = 0; t <= 30; t += 1) {
    const out = reactive.contributeFrame({ time: t, pose: { activity: 'idle', yaw: 0 } });
    assert.equal(out.behavior.clip, 'idle');
  }

  const manifestSubset = makeManifest(['idle', 'sit', 'nap', 'walk']);
  const values = [0.1, 0.4, 0.8, 0.2, 0.6];
  let idx = 0;
  const autonomous = behaviorPlugin.create({
    spriteManifest: manifestSubset,
    behaviorMode: 'autonomous',
    random: () => values[idx++ % values.length],
  });
  const seen = new Set();
  for (let t = 0; t <= 40; t += 0.5) {
    const out = autonomous.contributeFrame({ time: t, pose: { activity: 'idle', yaw: 0 } });
    assert.ok(['idle', 'sit', 'nap', 'walk'].includes(out.behavior.clip));
    seen.add(out.behavior.clip);
  }
  assert.ok(seen.size >= 3, `expected autonomous cycling across >=3 clips, saw ${[...seen]}`);
});

test('facing hysteresis applies deadband on pose.yaw', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest() });
  assert.equal(plugin.contributeFrame({ time: 0, pose: { yaw: 0 } }).behavior.facing, 1);
  assert.equal(plugin.contributeFrame({ time: 0.1, pose: { yaw: -0.15 } }).behavior.facing, 1);
  assert.equal(plugin.contributeFrame({ time: 0.2, pose: { yaw: -0.35 } }).behavior.facing, -1);
  assert.equal(plugin.contributeFrame({ time: 0.3, pose: { yaw: 0.15 } }).behavior.facing, -1);
  assert.equal(plugin.contributeFrame({ time: 0.4, pose: { yaw: 0.35 } }).behavior.facing, 1);
});

test('drop squash-and-stretch runs ~0.28s and settles back to 1,1', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest() });
  const touch = { gesture: 'drop', type: 'hold', at: 1.0, released: 2.0 };

  const impact = plugin.contributeFrame({ time: 2.06, pose: { activity: 'idle' }, touch });
  assert.ok(impact.behavior.squashY < 0.95 && impact.behavior.squashX > 1.05);

  const rebound = plugin.contributeFrame({ time: 2.20, pose: { activity: 'idle' }, touch });
  assert.ok(rebound.behavior.squashY > 1.0);

  const settled = plugin.contributeFrame({ time: 2.29, pose: { activity: 'idle' }, touch });
  assert.equal(settled.behavior.squashX, 1);
  assert.equal(settled.behavior.squashY, 1);
});

test('expression overrides take precedence over automatic clip emotion and viseme', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest() });
  const out = plugin.contributeFrame({
    time: 0.5,
    pose: { activity: 'idle', speech: 0 },
    expression: { emotion: 'angry', viseme: 'cat' },
  });
  assert.equal(out.behavior.emotion, 'angry');
  assert.equal(out.behavior.viseme, 'cat');
});
