import assert from 'node:assert/strict';
import test from 'node:test';
import { dafeiyuCharacter, mountDafeiyu } from '../../characters/dafeiyu/index.mjs';
import { mountAvatar } from '../../packages/engine/index.mjs';
import { behaviorPlugin } from '../behavior/index.mjs';
import { spritePetPlugin } from './index.mjs';

function makeSpriteManifest(overrides = {}) {
  return {
    apiVersion: 1,
    format: 'aqua-sprite-pack',
    form: 'q',
    profile: 'full',
    designWidth: 1000,
    designHeight: 1000,
    bounds: [50, 20, 950, 980],
    defaultClip: 'idle',
    padding: 2,
    hitZones: {
      head: [0.3, 0.05, 0.7, 0.35],
      body: [0.25, 0.35, 0.75, 0.85],
      tail: [0.05, 0.55, 0.25, 0.95],
    },
    atlases: {
      a_idle: { file: 'idle.webp', width: 1024, height: 1024, mime: 'image/webp' },
      a_face: { file: 'face.png', width: 512, height: 512, mime: 'image/png' },
      a_walk: { file: 'walk.webp', width: 2048, height: 2048, mime: 'image/webp' },
      a_sit: { file: 'sit.webp', width: 1024, height: 1024, mime: 'image/webp' },
      a_nap: { file: 'nap.webp', width: 1024, height: 1024, mime: 'image/webp' },
    },
    face: {
      front: {
        atlas: 'a_face',
        baseSize: [100, 100],
        anchor: [50, 50],
        irisRange: [12, 8],
        brows: { neutral: [0, 0, 40, 20], joy: [40, 0, 40, 20] },
        eyes: { open: [0, 20, 40, 20], half: [40, 20, 40, 20], closed: [80, 20, 40, 20] },
        iris: [0, 40, 20, 20],
        mouths: { closed: [0, 60, 30, 20], A: [30, 60, 30, 20], smile: [60, 60, 30, 20] },
        bangs: [0, 80, 60, 30],
      },
    },
    clips: {
      idle: {
        fps: 10,
        loop: true,
        facing: 'front',
        mirrorable: true,
        faceOverlay: 'full',
        faceView: 'front',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'a_idle', rect: [10, 20, 200, 300], offset: [-95, -280], head: { x: 0.5, y: 0.22, scale: 1.5, rot: 0 } }],
      },
      speaking: {
        fps: 10,
        loop: true,
        facing: 'front',
        mirrorable: true,
        faceOverlay: 'mouth-only',
        faceView: 'front',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'a_idle', rect: [10, 20, 200, 300], offset: [-100, -270], head: { x: 0.5, y: 0.22, scale: 1, rot: 0 } }],
      },
      walk: {
        fps: 10,
        loop: true,
        facing: 'side',
        mirrorable: true,
        faceOverlay: 'none',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'a_walk', rect: [0, 0, 400, 500], offset: [0, 0] }],
      },
      sit: {
        fps: 10,
        loop: true,
        facing: 'three_quarter',
        mirrorable: false,
        faceOverlay: 'none',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'a_sit', rect: [0, 0, 300, 400], offset: [0, 0] }],
      },
      nap: {
        fps: 10,
        loop: true,
        facing: 'side',
        mirrorable: true,
        faceOverlay: 'none',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'a_nap', rect: [0, 0, 300, 400], offset: [0, 0] }],
      },
    },
    ...overrides,
  };
}

test('quad geometry anchors at pivot with offset, squash, 0.5px UV inset, and conditional horizontal UV flip', () => {
  const manifest = makeSpriteManifest();
  const initialAtlases = new Map([
    ['a_idle', { id: 'a_idle', removeAttribute() {} }],
    ['a_face', { id: 'a_face', removeAttribute() {} }],
    ['a_sit', { id: 'a_sit', removeAttribute() {} }],
  ]);
  const plugin = spritePetPlugin.create({ spriteManifest: manifest, initialAtlases });

  const cmds = plugin.buildFrame({
    time: 0,
    pose: { blink: 0, gazeX: 0, gazeY: 0, speech: 0 },
    behavior: { clip: 'idle', clipTime: 0, facing: 1, squashX: 1.2, squashY: 0.8, emotion: 'neutral', viseme: 'closed' },
  });
  const body = cmds[0];
  assert.equal(body.maxExtent, 2048);
  assert.deepEqual(body.uvRegion, [0, 0, 1, 1]);
  assert.equal(body.mesh.positions.length, 8);
  assert.equal(body.mesh.indices.length, 6);

  // Anchor = (500, 900); rect 200x300, offset [-95, -280]
  // localLeft = -95, localRight = 105, localTop = -280, localBottom = 20
  assert.ok(Math.abs(body.mesh.positions[0] - (500 - 95 * 1.2)) < 1e-4);
  assert.ok(Math.abs(body.mesh.positions[2] - (500 + 105 * 1.2)) < 1e-4);
  assert.ok(Math.abs(body.mesh.positions[1] - (900 - 280 * 0.8)) < 1e-4);
  assert.ok(Math.abs(body.mesh.positions[5] - (900 + 20 * 0.8)) < 1e-4);

  // 0.5px UV inset on [10, 20, 200, 300] inside 1024x1024
  assert.ok(Math.abs(body.mesh.uvs[0] - 10.5 / 1024) < 1e-6);
  assert.ok(Math.abs(body.mesh.uvs[2] - 209.5 / 1024) < 1e-6);
  assert.ok(Math.abs(body.mesh.uvs[1] - 20.5 / 1024) < 1e-6);
  assert.ok(Math.abs(body.mesh.uvs[5] - 319.5 / 1024) < 1e-6);

  // Mirrored when facing === -1 && mirrorable
  const mirrored = plugin.buildFrame({
    time: 0,
    pose: { blink: 0, gazeX: 0, gazeY: 0, speech: 0 },
    behavior: { clip: 'idle', clipTime: 0, facing: -1, squashX: 1, squashY: 1, emotion: 'neutral', viseme: 'closed' },
  })[0];
  assert.ok(Math.abs(mirrored.mesh.uvs[0] - 209.5 / 1024) < 1e-6);
  assert.ok(Math.abs(mirrored.mesh.uvs[2] - 10.5 / 1024) < 1e-6);

  // Not mirrored when mirrorable === false (sit)
  const nonMirror = plugin.buildFrame({
    time: 0,
    pose: {},
    behavior: { clip: 'sit', clipTime: 0, facing: -1, squashX: 1, squashY: 1 },
  })[0];
  assert.ok(nonMirror.mesh.uvs[0] < nonMirror.mesh.uvs[2]);
});

test('faceOverlay renders iris/eyes/brows/mouths/bangs with gaze, blink, mouth-only and contact hitZones', () => {
  const manifest = makeSpriteManifest();
  const initialAtlases = new Map([
    ['a_idle', { removeAttribute() {} }],
    ['a_face', { removeAttribute() {} }],
  ]);
  const plugin = spritePetPlugin.create({ spriteManifest: manifest, initialAtlases });

  // Full overlay with gaze offset
  const cmds = plugin.buildFrame({
    time: 0,
    pose: { blink: 0, gazeX: 1, gazeY: -0.5, speech: 0.9 },
    behavior: { clip: 'idle', clipTime: 0, facing: 1, squashX: 1, squashY: 1, emotion: 'joy', viseme: 'A' },
  });
  // body + iris + eyes + brows + mouths + bangs = 6 commands
  assert.equal(cmds.length, 6);
  assert.ok(cmds.every(cmd => cmd.atlasPadding === manifest.padding));
  const iris = cmds[1];
  // head at (500, 220), scale 1.5, gazeX=1 * irisRange[0]=12 => +18px shift around center
  const irisCenterX = (iris.mesh.positions[0] + iris.mesh.positions[2]) / 2;
  assert.ok(Math.abs(irisCenterX - (500 + 12 * 1.5)) < 1e-4);

  // Blink >= 0.72 hides iris and picks closed eye
  const blinkCmds = plugin.buildFrame({
    time: 0,
    pose: { blink: 0.95, gazeX: 0, gazeY: 0, speech: 0 },
    behavior: { clip: 'idle', clipTime: 0, facing: 1, squashX: 1, squashY: 1, emotion: 'neutral', viseme: 'closed' },
  });
  assert.equal(blinkCmds.length, 5); // no iris

  // mouth-only emits only body + mouth
  const mouthOnly = plugin.buildFrame({
    time: 0,
    pose: { blink: 0, gazeX: 0, gazeY: 0, speech: 0.5 },
    behavior: { clip: 'speaking', clipTime: 0, facing: 1, squashX: 1, squashY: 1, emotion: 'neutral', viseme: 'A' },
  });
  assert.equal(mouthOnly.length, 2);
  assert.ok(mouthOnly.every(cmd => cmd.atlasPadding === manifest.padding));

  // Hit zones mapping (normal and mirrored)
  const headHit = { x: 500, y: 200 };
  plugin.buildFrame({ time: 0, pose: {}, behavior: { clip: 'idle', facing: 1 }, contact: headHit });
  assert.equal(headHit.type, 'pet');

  const tailHit = { x: 150, y: 750 };
  plugin.buildFrame({ time: 0, pose: {}, behavior: { clip: 'idle', facing: 1 }, contact: tailHit });
  assert.equal(tailHit.type, 'tail');

  const mirroredTailHit = { x: 850, y: 750 };
  plugin.buildFrame({ time: 0, pose: {}, behavior: { clip: 'idle', facing: -1 }, contact: mirroredTailHit });
  assert.equal(mirroredTailHit.type, 'tail');

  delete manifest.hitZones.tail;
  const withoutTail = { x: 150, y: 750 };
  plugin.buildFrame({ time: 0, pose: {}, behavior: { clip: 'idle', facing: 1 }, contact: withoutTail });
  assert.equal(withoutTail.type, 'poke');

  const bodyHit = { x: 500, y: 600 };
  plugin.buildFrame({ time: 0, pose: {}, behavior: { clip: 'idle', facing: 1 }, contact: bodyHit });
  assert.equal(bodyHit.type, 'poke');
});

test('async non-pinned loading renders previous ready frame, LRU evicts with releaseTexture, and dispose aborts inflight', async () => {
  const manifest = makeSpriteManifest();
  const released = [];
  const disposedImgs = [];
  const aborted = [];
  const pendingLoads = new Map();

  const makeImg = (id) => ({
    id,
    removeAttribute() { disposedImgs.push(id); },
  });

  const initialAtlases = new Map([
    ['a_idle', makeImg('a_idle')],
    ['a_face', makeImg('a_face')],
  ]);

  const plugin = spritePetPlugin.create({
    spriteManifest: manifest,
    initialAtlases,
    maxCachedAtlases: 3,
    releaseTexture: (id) => released.push(id),
    loadAtlas: (id, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        aborted.push(id);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
      pendingLoads.set(id, () => resolve(makeImg(id)));
    }),
  });

  // Request 'walk' (a_walk not loaded yet) -> renders a_idle (no flicker!)
  const loadingFrame = plugin.buildFrame({ time: 0, pose: {}, behavior: { clip: 'walk', facing: 1 } });
  assert.equal(loadingFrame[0].sourceKey, 'a_idle');

  // Finish loading a_walk -> renders a_walk; cache has a_idle, a_face, a_walk (size 3)
  pendingLoads.get('a_walk')();
  await new Promise((r) => setTimeout(r, 0));
  const walkFrame = plugin.buildFrame({ time: 0.1, pose: {}, behavior: { clip: 'walk', facing: 1 } });
  assert.equal(walkFrame[0].sourceKey, 'a_walk');

  // Load a_sit -> cache exceeds maxCachedAtlases (3) -> evicts oldest non-pinned (a_walk, since a_idle & a_face are pinned!)
  plugin.buildFrame({ time: 0.2, pose: {}, behavior: { clip: 'sit', facing: 1 } });
  pendingLoads.get('a_sit')();
  await new Promise((r) => setTimeout(r, 0));
  const sitFrame = plugin.buildFrame({ time: 0.3, pose: {}, behavior: { clip: 'sit', facing: 1 } });
  assert.equal(sitFrame[0].sourceKey, 'a_sit');
  assert.ok(released.includes('a_walk'));
  assert.ok(disposedImgs.includes('a_walk'));
  assert.ok(!released.includes('a_idle'));
  assert.ok(!released.includes('a_face'));

  // Start loading a_nap then dispose -> aborts inflight load
  plugin.buildFrame({ time: 0.4, pose: {}, behavior: { clip: 'nap', facing: 1 } });
  plugin.dispose();
  assert.deepEqual(aborted, ['a_nap']);
});

function createEngineSandbox({ manifestResponse, legacyWidth = 1752, legacyHeight = 2336 } = {}) {
  if (typeof globalThis.Path2D === 'undefined') {
    globalThis.Path2D = class Path2D {
      moveTo() {}
      lineTo() {}
      bezierCurveTo() {}
      quadraticCurveTo() {}
      closePath() {}
      rect() {}
      ellipse() {}
      arc() {}
      addPath() {}
    };
  }
  const loadedUrls = [];
  const rafQueue = [];
  let now = 0;
  let drawCount = 0;
  let lastBeginBounds = null;

  const gl = new Proxy({}, {
    get(_target, name) {
      if (name === name.toUpperCase()) return name;
      if (name === 'getParameter') return () => 2048;
      if (name === 'getShaderParameter' || name === 'getProgramParameter') return () => true;
      if (name === 'drawElements') return () => { drawCount += 1; };
      if (name === 'readPixels') return (_x, _y, _w, _h, _f, _t, buf) => { buf[3] = 255; };
      return () => 1;
    },
  });

  class FakeImage {
    naturalWidth = legacyWidth;
    naturalHeight = legacyHeight;
    set src(url) {
      this.url = url;
      loadedUrls.push(url);
      queueMicrotask(() => this.onload?.());
    }
    removeAttribute() {}
  }

  const ctx2d = new Proxy({
    imageSmoothingQuality: 'high',
    globalCompositeOperation: 'source-over',
    drawImage() {},
    getImageData: (_x, _y, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4) }),
    putImageData() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
  });

  const document = {
    baseURI: 'http://example.test/',
    defaultView: {
      Image: FakeImage,
      AbortController,
      performance: { now: () => now },
      requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
      cancelAnimationFrame: () => { rafQueue.length = 0; },
      setTimeout,
      clearTimeout,
      ResizeObserver: class { observe() {} disconnect() {} },
    },
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }),
  };

  const canvas = {
    ownerDocument: document,
    width: 400,
    height: 400,
    getContext: () => gl,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    addEventListener() {},
    removeEventListener() {},
  };

  const fetchMock = async (url) => {
    loadedUrls.push(`fetch:${url}`);
    return typeof manifestResponse === 'function' ? manifestResponse(url) : manifestResponse;
  };

  return {
    canvas,
    loadedUrls,
    fetchMock,
    get drawCount() { return drawCount; },
    resetDraws() { drawCount = 0; },
    tick(ms) {
      now += ms;
      const cbs = rafQueue.splice(0, rafQueue.length);
      for (const cb of cbs) cb(now);
    },
    setLastBeginBounds(b) { lastBeginBounds = b; },
    getLastBeginBounds() { return lastBeginBounds; },
  };
}

test('ambient tracking allows a reading gaze, while explicit look targets or manual eyes own it', async t => {
  const manifest = makeSpriteManifest();
  const host = createEngineSandbox({ manifestResponse: { ok: true, json: async () => manifest } });
  let controlled;
  const observe = { id: 'observe', create: () => ({
    buildFrame(f) { controlled = f.gazeControlled; return []; },
  }) };
  const avatar = await mountDafeiyu(host.canvas, {
    form: 'q', assetBase: '/rig-assets/', fetch: host.fetchMock, autoplay: false, externalLook: true,
    selectPlugins: () => [behaviorPlugin, spritePetPlugin, observe],
  });
  t.after(() => avatar.dispose());
  avatar.resume();
  host.tick(0);
  assert.equal(controlled, false);
  const point = { x: .1, y: .3 };
  avatar.setLookTarget(point, { ambient: true });
  host.tick(17);
  assert.equal(controlled, false);
  avatar.setPose({ gazeY: 0 });
  host.tick(17);
  assert.equal(controlled, true);
  avatar.setPose({ gazeY: null });
  avatar.setLookTarget(point);
  host.tick(17);
  assert.equal(controlled, true);
  avatar.setLookTarget(null);
  host.tick(17);
  assert.equal(controlled, false);
});

test('managed reading holds only identical pixels and still responds to touches, resize and pause', async t => {
  const manifest = makeSpriteManifest();
  const source = manifest.clips.speaking;
  manifest.clips.read = { ...source, fps: 8, faceOverlay: 'none',
    frames: [0, 1, 2].map(i => ({ ...source.frames[0], rect: [i * 220, 0, 200, 300] })) };
  manifest.clips.pet_head = { ...source, fps: 20, loop: false, frames: [...source.frames, ...source.frames] };
  const host = createEngineSandbox({ manifestResponse: { ok: true, json: async () => manifest } });
  const frames = [], touches = [];
  const avatar = await mountDafeiyu(host.canvas, {
    form: 'q', assetBase: '/rig-assets/', fetch: host.fetchMock, autoplay: false,
    coalesceSpriteClips: ['read'], reportSpriteFace: true,
    onFrame: f => frames.push(f), onInteraction: hit => touches.push(hit),
  });
  t.after(() => avatar.dispose());
  avatar.triggerBehavior('read', { managed: true });
  avatar.resume();
  host.resetDraws();
  host.tick(0);
  host.tick(50);
  avatar.setPose({ speech: .8 });
  host.tick(50);
  assert.equal(host.drawCount, 1);
  assert.deepEqual(frames.at(-1).sprite, { clip: 'read', index: 0, ready: true });
  host.tick(25);
  assert.equal(host.drawCount, 2);
  assert.equal(frames.at(-1).dt, .125);
  assert.equal(frames.at(-1).sprite.index, 1);
  host.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });
  host.tick(10);
  assert.equal(host.drawCount, 3);
  assert.equal(frames.at(-1).width, 500);
  avatar.contact('tap', { x: .5, y: .25 });
  host.tick(10);
  assert.equal(touches[0]?.type, 'pet');
  host.tick(10);
  assert.equal(frames.at(-1).sprite.clip, 'pet_head');
  host.tick(150);
  assert.equal(frames.at(-1).sprite.clip, 'read');
  const time = avatar.time;
  avatar.pause();
  host.tick(9000);
  avatar.resume();
  host.tick(0);
  assert.equal(avatar.time, time);
  assert.equal(frames.at(-1).dt, 0);
  avatar.seek(.125);
  assert.equal(frames.at(-1).sprite.index, 1);
});

test('held cels keep actual face keys, gaze and sibling overlays, with a heartbeat for one-cell loops', async t => {
  const manifest = makeSpriteManifest();
  manifest.clips.read = manifest.clips.idle;
  const host = createEngineSandbox({ manifestResponse: { ok: true, json: async () => manifest } });
  const frames = [];
  let layer = false;
  const extra = { id: 'extra', create: () => ({
    buildFrame: f => layer ? [{ ...f.spriteBatch.commands[0], order: 99 }] : [],
  }) };
  const avatar = await mountDafeiyu(host.canvas, {
    form: 'q', assetBase: '/rig-assets/', fetch: host.fetchMock, autoplay: false,
    selectPlugins: () => [behaviorPlugin, spritePetPlugin, extra],
    coalesceSpriteClips: ['read'], reportSpriteFace: true, onFrame: f => frames.push(f),
  });
  t.after(() => avatar.dispose());
  avatar.triggerBehavior('read', { managed: true });
  avatar.setPose({ gazeX: 0, gazeY: .1, blink: 0, speech: 0 });
  avatar.resume();
  host.tick(0);
  const start = frames.length;
  host.tick(230);
  assert.equal(frames.length, start);
  host.tick(22);
  assert.equal(frames.length, start + 1);
  avatar.setPose({ gazeY: .1001 });
  host.tick(16);
  assert.equal(frames.at(-1).sprite.gazeY, .1001);
  assert.equal(frames.at(-1).sprite.eyeKey, 'open');
  avatar.setExpression({ viseme: 'A' });
  host.tick(16);
  assert.equal(frames.at(-1).sprite.viseme, 'A');
  avatar.setExpression({ viseme: 'I' });
  avatar.setPose({ blink: 1 });
  host.tick(16);
  assert.equal(frames.at(-1).sprite.viseme, 'closed', 'report the actual fallback mouth');
  assert.equal(frames.at(-1).sprite.eyeKey, 'closed');
  assert.ok(!('gazeY' in frames.at(-1).sprite));
  const beforeLayer = frames.length;
  layer = true;
  host.tick(16);
  host.tick(16);
  layer = false;
  host.tick(16);
  host.tick(16);
  assert.equal(frames.length, beforeLayer + 3, 'two overlay frames and one to clear it');
  assert.ok(avatar.health().every(p => p.state === 'healthy'));
});

test('mountDafeiyu mounts sprite-pet on q without loading legacy 6 PNGs, uses manifest bounds, and supports idleFps/pause/seek', async () => {
  const manifest = makeSpriteManifest();
  const host = createEngineSandbox({
    manifestResponse: { status: 200, ok: true, text: async () => JSON.stringify(manifest) },
  });
  const health = [];
  const frames = [];
  const avatar = await mountDafeiyu(host.canvas, {
    form: 'q',
    assetBase: '/rig-assets/',
    fetch: host.fetchMock,
    autoplay: false,
    idleFps: 10,
    onHealth: (e) => health.push(e),
    onFrame: (f) => frames.push(f),
  });

  assert.equal(health.length, 0);
  const info = avatar.spriteClipInfo('idle');
  assert.deepEqual(info, { frames: manifest.clips.idle.frames.length, loop: manifest.clips.idle.loop });
  info.frames = 0;
  assert.ok(avatar.spriteClipInfo('idle').frames > 0);
  assert.equal(avatar.spriteClipInfo('put_book'), undefined);
  assert.equal(avatar.spriteClipInfo('constructor'), undefined);
  assert.deepEqual(avatar.health().map((h) => [h.id, h.state]), [['behavior', 'healthy'], ['sprite-pet', 'healthy']]);
  assert.equal(host.loadedUrls.some((u) => /\/png\/0[1-6]\.png/.test(u)), false, 'legacy 6 PNGs must not load when sprite pack succeeds');
  assert.ok(host.loadedUrls.some((u) => u.endsWith('/q/sprite/idle.webp')));
  assert.ok(host.loadedUrls.some((u) => u.endsWith('/q/sprite/face.png')));

  // Paused: 0 frames render autonomously; seek/setPose/setActivity/setExpression render immediately
  const initialCount = frames.length;
  assert.deepEqual(frames.at(-1).sprite, { clip: 'idle', index: 0, ready: true });
  host.tick(100);
  assert.equal(frames.length, initialCount);

  avatar.seek(0.2);
  assert.equal(frames.length, initialCount + 1);
  avatar.setExpression({ emotion: 'joy', viseme: 'smile' });
  assert.equal(frames.length, initialCount + 2);
  avatar.setActivity('speaking');
  assert.equal(frames.length, initialCount + 3);
  avatar.setActivity('idle');
  avatar.setPose({ yaw: 0.1 });
  assert.equal(frames.length, initialCount + 5);

  // Adaptive FPS skip at idleFps: 10 (100ms) when running at 60Hz (16.67ms)
  avatar.resume();
  const beforeRun = frames.length;
  for (let i = 0; i < 30; i += 1) host.tick(16.6667); // 500ms total
  const renderedDuring500ms = frames.length - beforeRun;
  assert.ok(renderedDuring500ms >= 4 && renderedDuring500ms <= 7, `expected ~5-6 renders at 10fps in 500ms, got ${renderedDuring500ms}`);

  // Pause stops rendering
  avatar.pause();
  const afterPause = frames.length;
  host.tick(200);
  assert.equal(frames.length, afterPause);

  // triggerBehavior and setBehaviorMode work cleanly
  avatar.setBehaviorMode('lively');
  avatar.setBehaviorMode('quiet');
  avatar.setBehaviorMode('reactive');
  avatar.triggerBehavior('walk', { duration: 0.5 });
  assert.equal(frames.length, afterPause + 4);

  avatar.dispose();
  assert.equal(avatar.spriteClipInfo('idle'), undefined);
});

test('mountDafeiyu falls back on absent, corrupt, failed or wrong-form sprite packs', async () => {
  // 1. 404 manifest -> silent fallback to legacy 2.5D
  const missingHost = createEngineSandbox({
    manifestResponse: { status: 404, ok: false },
  });
  const missingHealth = [];
  const missingAvatar = await mountDafeiyu(missingHost.canvas, {
    form: 'q',
    assetBase: '/rig-assets/',
    fetch: missingHost.fetchMock,
    autoplay: false,
    onHealth: (e) => missingHealth.push(e),
  });
  assert.equal(missingHealth.length, 0);
  assert.deepEqual(missingAvatar.health().map((h) => h.id), ['articulated-body', 'layered-head']);
  assert.ok(missingHost.loadedUrls.some((u) => u.endsWith('/q/png/01.png')));
  missingAvatar.dispose();

  // 2. Corrupt JSON -> emit onHealth degraded + fallback to legacy 2.5D
  const corruptHost = createEngineSandbox({
    manifestResponse: { status: 200, ok: true, text: async () => '{invalid-json' },
  });
  const corruptHealth = [];
  const corruptAvatar = await mountDafeiyu(corruptHost.canvas, {
    form: 'q',
    assetBase: '/rig-assets/',
    fetch: corruptHost.fetchMock,
    autoplay: false,
    onHealth: (e) => corruptHealth.push(e),
  });
  assert.equal(corruptHealth.length, 1);
  assert.equal(corruptHealth[0].id, 'sprite-pet');
  assert.equal(corruptHealth[0].state, 'degraded');
  assert.deepEqual(corruptAvatar.health().map((h) => h.id), ['articulated-body', 'layered-head']);
  corruptAvatar.dispose();

  // 3. sprite-pet degrades -> emit onHealth degraded + fallback cleanly to legacy 2.5D
  const manifest = makeSpriteManifest();
  const brokenHost = createEngineSandbox({
    manifestResponse: { status: 200, ok: true, text: async () => JSON.stringify(manifest) },
  });
  const brokenHealth = [];
  const brokenSpritePlugin = {
    id: 'sprite-pet',
    domain: 'rig',
    apiVersion: 1,
    create() {
      throw new Error('simulated sprite-pet failure');
    },
  };
  const brokenAvatar = await mountAvatar(brokenHost.canvas, {
    character: dafeiyuCharacter,
    form: 'q',
    assetBase: '/rig-assets/',
    fetch: brokenHost.fetchMock,
    autoplay: false,
    selectPlugins: ({ spriteManifest }) => (spriteManifest ? [behaviorPlugin, brokenSpritePlugin] : []),
    onHealth: (e) => brokenHealth.push(e),
  });
  assert.equal(brokenHealth.length, 1);
  assert.equal(brokenHealth[0].id, 'sprite-pet');
  assert.equal(brokenHealth[0].state, 'degraded');
  assert.deepEqual(brokenAvatar.health(), []);
  brokenAvatar.dispose();

  // A misplaced Chibi pack must not silently replace the Mature artwork.
  const matureHost = createEngineSandbox({
    manifestResponse: { status: 200, ok: true, text: async () => JSON.stringify(manifest) },
    legacyWidth: 1664,
    legacyHeight: 2496,
  });
  const matureAvatar = await mountDafeiyu(matureHost.canvas, {
    form: 'mature',
    assetBase: '/rig-assets/',
    fetch: matureHost.fetchMock,
    autoplay: false,
  });
  assert.ok(matureHost.loadedUrls.some((u) => u.endsWith('/mature/sprite/manifest.json')));
  assert.deepEqual(matureAvatar.health().map((h) => h.id), ['articulated-body', 'layered-head']);
  matureAvatar.dispose();

  manifest.form = 'mature';
  const painted = await mountDafeiyu(matureHost.canvas, {
    form: 'mature',
    assetBase: '/rig-assets/',
    fetch: matureHost.fetchMock,
    autoplay: false,
  });
  assert.deepEqual(painted.health().map((h) => h.id), ['behavior', 'sprite-pet']);
  painted.dispose();
});
