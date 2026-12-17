import assert from 'node:assert/strict';
import test from 'node:test';
import { speechToViseme } from '../../packages/engine/sprite-manifest.mjs';
import { behaviorPlugin } from './index.mjs';
import bedtime from '../../packages/contracts/bedtime.json' with { type: 'json' };

const TRANSITION_CLIPS = ['sit_in', 'sit_out', 'nap_in', 'nap_out', 'read_in', 'read_out', 'put_book', 'eat_in', 'eat_out'];

test('only an explicit new managed retry restarts the same non-looping clip', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest() });
  for (const [name, offset] of [['put_book', 0], ['read', 10]]) {
    const clock = (time, seq, replay) => plugin.contributeFrame({
      time: offset + time,
      behaviorTrigger: { seq: offset + seq, at: offset + seq, name, opts: { managed: true, replay } },
    }).behavior.clipTime;
    assert.equal(clock(1, 1), 0);
    assert.equal(clock(3, 3), 2);
    assert.equal(clock(4, 4, true), name === 'read' ? 3 : 0);
    assert.equal(clock(5, 4, true), name === 'read' ? 4 : 1);
  }
});

test('host timeline survives conversation, long holds, touches and re-binding either form', () => {
  const trigger = { seq: 1, at: 2, name: 'read', opts: { managed: true } };
  for (const form of ['q', 'mature']) {
    const plugin = behaviorPlugin.create({ spriteManifest: { ...makeManifest(), form }, behaviorMode: 'quiet' });
    const frame = (time, activity, touch) => plugin.contributeFrame({
      time, behaviorTrigger: trigger, pose: { activity, yaw: -1 }, touch,
    }).behavior;
    assert.equal(frame(2, 'idle').clip, 'read');
    assert.equal(frame(3, 'thinking').clip, 'read');
    const speech = frame(4, 'speaking');
    assert.equal(speech.clip, 'read');
    assert.equal(speech.clipTime, 2);
    assert.notEqual(speech.viseme, 'closed');
    assert.equal(frame(5, 'idle', { gesture: 'tap', at: 5, type: 'pet' }).clip, 'pet_head');
    const after = frame(600, 'idle', { gesture: 'drop', released: 599.94 });
    assert.equal(after.clip, 'read');
    assert.equal(after.clipTime, 598);
    assert.equal(after.mirror, form === 'q');
    assert.equal(after.squashY === 1, form === 'mature');
  }
});

test('bedtime clips follow acknowledged steps with posture fallback on partial packs', () => {
  for (const partial of [false, true]) {
    const manifest = partial ? makeManifest(['idle', 'read', 'nap', 'sit', 'walk']) : makeManifest();
    const plugin = behaviorPlugin.create({ spriteManifest: manifest });
    let time = 0, seq = 0;
    for (const step of bedtime.steps) {
      const behaviorTrigger = { seq: ++seq, at: time, name: step.clip, opts: { managed: true, fallback: step.posture } };
      const { behavior } = plugin.contributeFrame({ time, behaviorTrigger, pose: { activity: 'idle' } });
      assert.equal(behavior.clip, partial ? step.posture : step.clip);
      time += step.durationMs / 1000;
    }
  }
});

function makeManifest(clipIds = [
  'idle', 'thinking', 'listening', 'speaking', 'working', 'success',
  'pet_head', 'poke_body', 'tap_tail', 'drag_dangle',
  'nap', 'walk', 'sit', 'eat', 'read', 'sulk',
  ...TRANSITION_CLIPS,
]) {
  const clips = {};
  for (const id of clipIds) {
    const isOnce = ['pet_head', 'poke_body', 'tap_tail', 'success', ...TRANSITION_CLIPS].includes(id);
    clips[id] = {
      fps: 10,
      loop: !isOnce,
      facing: 'front',
      mirrorable: true,
      faceOverlay: 'none',
      pivot: [0.5, 0.9],
      frames: id.endsWith('_in') || id.endsWith('_out')
        ? Array.from({ length: 4 }, () => ({ atlas: 'a0', rect: [0, 0, 128, 128], offset: [0, 0] }))
        : [{ atlas: 'a0', rect: [0, 0, 128, 128], offset: [0, 0] }],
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

  let out = plugin.contributeFrame({ time: 0, pose: { activity: 'idle', yaw: 0, speech: 0 } });
  assert.equal(out.behavior.clip, 'idle');
  assert.deepEqual(plugin.buildFrame(out), []);

  out = plugin.contributeFrame({ time: 1, pose: { activity: 'speaking', yaw: 0, speech: 0.5 } });
  assert.equal(out.behavior.clip, 'speaking');
  assert.ok(['I', 'E', 'O', 'A'].includes(out.behavior.viseme));

  out = plugin.contributeFrame({
    time: 1.1,
    pose: { activity: 'speaking', yaw: 0, speech: 0.5 },
    touch: { gesture: 'stroke', type: 'pet', at: 1.05, last: 1.1 },
  });
  assert.equal(out.behavior.clip, 'pet_head');

  out = plugin.contributeFrame({
    time: 1.2,
    pose: { activity: 'speaking', yaw: 0, speech: 0 },
    touch: { gesture: 'stroke', type: 'pet', at: 1.05, last: 1.2 },
    behaviorTrigger: { name: 'success', opts: { duration: 0.5 }, at: 1.2, seq: 1 },
  });
  assert.equal(out.behavior.clip, 'success');
  assert.equal(out.behavior.emotion, 'joy');

  out = plugin.contributeFrame({
    time: 1.3,
    pose: { activity: 'speaking', yaw: 0, speech: 0 },
    touch: { gesture: 'hold', type: 'hold', at: 1.25 },
    behaviorTrigger: { name: 'success', opts: { duration: 0.5 }, at: 1.2, seq: 1 },
  });
  assert.equal(out.behavior.clip, 'drag_dangle');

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

test('reactive never cycles; quiet (and autonomous alias) + lively follow calm weighted cadence without walk', () => {
  const reactive = behaviorPlugin.create({ spriteManifest: makeManifest(), behaviorMode: 'reactive', random: () => 0.3 });
  for (let t = 0; t <= 120; t += 1) {
    assert.equal(reactive.contributeFrame({ time: t, pose: { activity: 'idle', yaw: 0 } }).behavior.clip, 'idle');
  }

  // quiet (via 'autonomous' alias): initial hold 45..90s (random()=0 => 45s)
  const quiet = behaviorPlugin.create({
    spriteManifest: makeManifest(),
    behaviorMode: 'autonomous',
    random: () => 0.0,
  });
  assert.equal(quiet.contributeFrame({ time: 44, pose: { activity: 'idle' } }).behavior.clip, 'idle');
  assert.equal(quiet.contributeFrame({ time: 45, pose: { activity: 'idle' } }).behavior.clip, 'sit_in');
  assert.equal(quiet.contributeFrame({ time: 45.4, pose: { activity: 'idle' } }).behavior.clip, 'sit');
  assert.equal(quiet.contributeFrame({ time: 70.4, pose: { activity: 'idle' } }).behavior.clip, 'sit_out');
  assert.equal(quiet.contributeFrame({ time: 70.8, pose: { activity: 'idle' } }).behavior.clip, 'idle');

  // lively cycles faster (15..30s initial), allows sulk at high roll (0.98), never auto-selects walk
  const livelyRolls = [0.2, 0.98, 0.1, 0.5, 0.2, 0.6];
  let idx = 0;
  const lively = behaviorPlugin.create({
    spriteManifest: makeManifest(),
    behaviorMode: 'lively',
    random: () => livelyRolls[idx++ % livelyRolls.length],
  });
  const seen = new Set();
  for (let t = 0; t <= 120; t += 1) {
    seen.add(lively.contributeFrame({ time: t, pose: { activity: 'idle' } }).behavior.clip);
  }
  assert.ok(seen.has('sulk'), `expected lively mode to allow sulk, saw ${[...seen]}`);
  assert.equal(seen.has('walk'), false, 'walk must not be part of default autonomous pool');

  // Explicit triggerBehavior('walk') still plays walk
  const walked = lively.contributeFrame({
    time: 121,
    pose: { activity: 'idle' },
    behaviorTrigger: { name: 'walk', opts: { duration: 1 }, at: 121, seq: 1 },
  });
  assert.equal(walked.behavior.clip, 'walk');

  // Dynamic frame.behaviorMode switching to reactive returns to idle
  assert.equal(lively.contributeFrame({ time: 123, pose: { activity: 'idle' }, behaviorMode: 'reactive' }).behavior.clip, 'idle');
});

test('transition queue plays A_out -> B_in -> B and clears on immediate interrupts', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest(), behaviorMode: 'reactive' });
  // Trigger sit (4-frame sit_in @ 10fps = 0.4s)
  assert.equal(plugin.contributeFrame({
    time: 0, pose: { activity: 'idle' },
    behaviorTrigger: { name: 'sit', opts: { duration: 2 }, at: 0, seq: 1 },
  }).behavior.clip, 'sit_in');
  assert.equal(plugin.contributeFrame({ time: 0.45, pose: { activity: 'idle' } }).behavior.clip, 'sit');

  // Switch sit -> nap: plays sit_out (0.4s) -> nap_in (0.4s) -> nap
  assert.equal(plugin.contributeFrame({
    time: 1.0, pose: { activity: 'idle' },
    behaviorTrigger: { name: 'nap', opts: { duration: 2 }, at: 1.0, seq: 2 },
  }).behavior.clip, 'sit_out');
  assert.equal(plugin.contributeFrame({ time: 1.45, pose: { activity: 'idle' } }).behavior.clip, 'nap_in');
  assert.equal(plugin.contributeFrame({ time: 1.85, pose: { activity: 'idle' } }).behavior.clip, 'nap');

  // Trigger read, then interrupt during read_in with speaking -> clears transition queue
  assert.equal(plugin.contributeFrame({
    time: 2.0, pose: { activity: 'idle' },
    behaviorTrigger: { name: 'read', opts: { duration: 2 }, at: 2.0, seq: 3 },
  }).behavior.clip, 'nap_out');
  assert.equal(plugin.contributeFrame({ time: 2.1, pose: { activity: 'speaking' } }).behavior.clip, 'speaking');
  assert.equal(plugin.contributeFrame({ time: 2.5, pose: { activity: 'idle' } }).behavior.clip, 'idle');
});

test('facing hysteresis applies 0.34 deadband on pose.yaw', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest() });
  assert.equal(plugin.contributeFrame({ time: 0, pose: { yaw: 0 } }).behavior.facing, 1);
  assert.equal(plugin.contributeFrame({ time: 0.1, pose: { yaw: -0.25 } }).behavior.facing, 1);
  assert.equal(plugin.contributeFrame({ time: 0.2, pose: { yaw: -0.40 } }).behavior.facing, -1);
  assert.equal(plugin.contributeFrame({ time: 0.3, pose: { yaw: 0.25 } }).behavior.facing, -1);
  assert.equal(plugin.contributeFrame({ time: 0.4, pose: { yaw: 0.40 } }).behavior.facing, 1);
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

test('procedural mouth viseme animates during text-streaming speaking while audio speech takes priority', () => {
  const plugin = behaviorPlugin.create({ spriteManifest: makeManifest() });
  const seen = new Set();
  for (let i = 0; i < 20; i += 1) {
    const out = plugin.contributeFrame({ time: i * 0.1, pose: { activity: 'speaking' } });
    seen.add(out.behavior.viseme);
    assert.ok(['I', 'E', 'O', 'A'].includes(out.behavior.viseme));
  }
  assert.ok(seen.size >= 2);

  // Real audio speech >= 0.08 takes priority over synthetic curve
  const audioOut = plugin.contributeFrame({ time: 0.35, pose: { activity: 'speaking', speech: 0.92 } });
  assert.equal(audioOut.behavior.viseme, speechToViseme(0.92, 0.35));

  // Manual expression overrides take precedence over both
  const overrideOut = plugin.contributeFrame({
    time: 0.5,
    pose: { activity: 'idle', speech: 0 },
    expression: { emotion: 'angry', viseme: 'cat' },
  });
  assert.equal(overrideOut.behavior.emotion, 'angry');
  assert.equal(overrideOut.behavior.viseme, 'cat');
});

test('audio pauses close the mouth on both forms without replacing a managed reading pose', () => {
  for (const form of ['q', 'mature']) {
    for (const managed of [false, true]) {
      const plugin = behaviorPlugin.create({ spriteManifest: { ...makeManifest(), form } });
      const behaviorTrigger = managed ? { seq: 1, at: 0, name: 'read', opts: { managed } } : null;
      for (const [time, speech] of [0.7, 0.079, 0, 0.9].entries()) {
        const frame = plugin.contributeFrame({ time, pose: { activity: 'speaking', speech }, behaviorTrigger });
        assert.equal(frame.behavior.clip, managed ? 'read' : 'speaking');
        assert.equal(frame.behavior.viseme, speechToViseme(speech, time));
      }
    }
  }
});
