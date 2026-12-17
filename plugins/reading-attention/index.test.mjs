import assert from 'node:assert/strict';
import test from 'node:test';
import { localPlugins } from '../../characters/dafeiyu/local.mjs';
import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { validateSpriteManifest } from '../../packages/engine/sprite-manifest.mjs';
import { behaviorPlugin } from '../behavior/index.mjs';
import { spritePetPlugin } from '../sprite-pet/index.mjs';
import { readingAttentionPlugin } from './index.mjs';

function pack() {
  const plain = {
    fps: 8, loop: true, facing: 'front', mirrorable: false, faceOverlay: 'none', pivot: [0, 0],
    frames: [{ atlas: 'body', rect: [0, 0, 64, 64], offset: [0, 0] }],
  };
  const seated = {
    ...plain, faceOverlay: 'full', faceView: 'front',
    frames: [0, 1].map(i => ({
      atlas: 'body', rect: [64 * i, 0, 64, 64], offset: [0, 0],
      head: { x: 0.5, y: 0.3 + i * 0.01, scale: 1, rot: 0 },
    })),
  };
  const tile = x => [x * 8, 64, 8, 8];
  return validateSpriteManifest({
    apiVersion: 1, format: 'aqua-sprite-pack', form: 'q', profile: 'full',
    designWidth: 64, designHeight: 64, defaultClip: 'idle', bounds: [0, 0, 64, 64], padding: 0,
    hitZones: { head: [0, 0, 1, 0.5], body: [0, 0.5, 1, 1] },
    atlases: { body: { file: 'body.png', mime: 'image/png', width: 128, height: 128 } },
    face: { front: {
      atlas: 'body', baseSize: [8, 8], anchor: [0.5, 0.5], iris: tile(0), irisRange: [2, 1],
      eyes: { neutral: tile(1), surprised: tile(2), closed: tile(3) },
      brows: { neutral: tile(4), surprised: tile(5) },
      mouths: { closed: tile(6), A: tile(7), surprised: tile(8) },
    } },
    clips: { idle: plain, sit: seated, read: plain },
  });
}

const base = [behaviorPlugin, spritePetPlugin];
const attentive = [behaviorPlugin, readingAttentionPlugin, spritePetPlugin];

test('local assembly requires eyes, brows, mouth and per-frame registration on a supported full clip', () => {
  const plugins = spriteManifest => localPlugins({ spriteManifest });
  assert.deepEqual(plugins({}), base);
  assert.deepEqual(plugins(pack()), attentive);
  for (const disable of [
    p => { p.form = 'mature'; },
    p => { p.profile = 'lite'; },
    p => { p.clips.sit.faceOverlay = 'mouth-only'; },
    p => { delete p.clips.sit.frames[1].head; },
    p => { delete p.face.front.eyes.surprised; },
    p => { delete p.face.front.brows.surprised; },
    p => { delete p.face.front.mouths.closed; },
  ]) {
    const p = pack();
    disable(p);
    assert.deepEqual(plugins(p), base);
  }
  const future = pack();
  future.clips.read = future.clips.sit;
  delete future.clips.sit;
  assert.deepEqual(plugins(future), attentive);
});

function session(t, plugins, clip = 'sit') {
  const registry = new PluginRegistry(plugins);
  const instance = new PluginSession(registry, {
    spriteManifest: pack(), initialAtlases: new Map([['body', {}]]),
  });
  t.after(() => instance.dispose());
  return (time, activity, expression = { viseme: 'A' }, blink = 0) => {
    const frame = {
      time, expression, pose: Object.freeze({ activity, blink, gazeX: 0.23, gazeY: -0.7, speech: 0.5 }),
      behaviorTrigger: { name: clip, seq: 1, at: 0, opts: { managed: true } },
    };
    const layers = {};
    instance.render(frame, { draw: command => { layers[command.order] = command.mesh; } });
    assert.ok(instance.health().every(record => record.state === 'healthy'));
    return { behavior: frame.behavior, sprite: frame.sprite, layers };
  };
}

test('one conversation briefly changes only eyes and brows while preserving gait, gaze and speech', t => {
  const off = session(t, base);
  const on = session(t, attentive);
  assert.deepEqual(on(0, 'idle'), off(0, 'idle'));
  const before = off(0.2, 'listening');
  const after = on(0.2, 'listening');
  assert.equal(after.sprite.clip, 'sit');
  assert.deepEqual(after.sprite, before.sprite);
  assert.equal(after.behavior.viseme, 'A');
  assert.deepEqual(after.behavior, { ...before.behavior, emotion: 'surprised' });
  for (const order of [10, 20, 26]) assert.deepEqual(after.layers[order], before.layers[order]);
  for (const order of [22, 24]) assert.notDeepEqual(after.layers[order].uvs, before.layers[order].uvs);
  assert.deepEqual(on(0.25, 'thinking', {}, 1), off(0.25, 'thinking', {}, 1));
  assert.deepEqual(on(0.65, 'speaking'), off(0.65, 'speaking'));
  assert.deepEqual(on(1, 'idle'), off(1, 'idle'));
  assert.equal(on(1.1, 'speaking').behavior.emotion, 'surprised');
  assert.equal(on(0.9, 'speaking').behavior.emotion, 'neutral');
});

test('explicit emotions, unavailable lip tiles and baked reading frames stay untouched', t => {
  for (const expression of [{ emotion: 'neutral' }, { emotion: 'angry' }, { viseme: 'U' }]) {
    assert.deepEqual(session(t, attentive)(1, 'speaking', expression), session(t, base)(1, 'speaking', expression));
  }
  assert.deepEqual(session(t, attentive, 'read')(1, 'listening'), session(t, base, 'read')(1, 'listening'));
});

test('registered reading eyes follow the page, answer, and settle without taking over manual gaze', () => {
  const spriteManifest = pack();
  spriteManifest.clips.read = spriteManifest.clips.sit;
  const plugin = readingAttentionPlugin.create({ spriteManifest });
  const behavior = Object.freeze({ clip: 'read', emotion: 'neutral', viseme: 'A', clipTime: 0.83 });
  const pose = Object.freeze({ activity: 'idle', blink: 0.45, gazeX: 0.4, gazeY: -0.7, speech: 0 });
  const draw = (time, updates, gazeControlled = false) => plugin.contributeFrame({
    time, pose: { ...pose, ...updates }, behavior, gazeControlled,
    expression: { emotion: 'neutral', viseme: 'A' },
  });
  const reading = draw(0);
  assert.equal(reading.pose.gazeY, 0.88);
  assert.ok(draw(0.09, { activity: 'listening' }).pose.gazeY < 0.88);
  const answer = draw(0.22, { activity: 'speaking', speech: 0.82 });
  assert.ok(answer.pose.gazeY < -0.43);
  assert.equal(answer.pose.speech, 0.82);
  assert.equal(answer.pose.blink, 0.45);
  assert.equal(answer.behavior, undefined);
  assert.equal(draw(0.28, { activity: 'speaking' }, true).pose, undefined);
  assert.ok(draw(0.35, { speech: 0.7 }).pose.gazeY < 0);
  assert.deepEqual(draw(0.8), reading);
});
