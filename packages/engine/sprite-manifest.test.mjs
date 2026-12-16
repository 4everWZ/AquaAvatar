import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchJsonOptional, loadImageFromSource, resourceLoader } from './assets.mjs';
import { PluginRegistry, PluginSession } from './plugins.mjs';
import { AvatarRenderer } from './renderer.mjs';
import {
  CORE_CLIPS,
  DESKTOP_CLIPS,
  EMOTIONS,
  VISEMES,
  speechToViseme,
  validateSpriteManifest,
} from './sprite-manifest.mjs';

function makeValidManifest(overrides = {}) {
  return {
    apiVersion: 1,
    format: 'aqua-sprite-pack',
    form: 'q',
    profile: 'full',
    designWidth: 512,
    designHeight: 512,
    bounds: [0, 0, 512, 512],
    defaultClip: 'idle',
    padding: 2,
    hitZones: {
      head: [0.3, 0.05, 0.7, 0.4],
      body: [0.25, 0.4, 0.75, 0.85],
      tail: [0.05, 0.55, 0.3, 0.9],
    },
    atlases: {
      main: { file: 'atlas-main.webp', width: 2048, height: 2048, mime: 'image/webp' },
      face0: { file: 'atlas-face.png', width: 512, height: 512, mime: 'image/png' },
    },
    face: {
      front: {
        atlas: 'face0',
        baseSize: [128, 128],
        anchor: [64, 64],
        irisRange: [10, 6],
        brows: { neutral: [0, 0, 64, 32], joy: [64, 0, 64, 32] },
        eyes: { open: [0, 32, 64, 32], half: [64, 32, 64, 32], closed: [128, 32, 64, 32] },
        iris: [0, 64, 32, 32],
        mouths: { closed: [0, 96, 48, 32], A: [48, 96, 48, 32], smile: [96, 96, 48, 32] },
        bangs: [0, 128, 128, 64],
      },
    },
    clips: {
      idle: {
        fps: 12,
        loop: true,
        facing: 'front',
        mirrorable: true,
        faceOverlay: 'full',
        faceView: 'front',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'main', rect: [0, 0, 256, 320], offset: [-128, -288], head: { x: 0.5, y: 0.28, scale: 1, rot: 0 } }],
      },
      walk: {
        fps: 12,
        loop: true,
        facing: 'side',
        mirrorable: true,
        faceOverlay: 'none',
        pivot: [0.5, 0.9],
        frames: [{ atlas: 'main', rect: [256, 0, 256, 320], offset: [4, -2] }],
      },
    },
    ...overrides,
  };
}

test('manifest constants match canonical contract', () => {
  assert.deepEqual(CORE_CLIPS, ['idle', 'thinking', 'listening', 'speaking', 'working', 'success']);
  assert.deepEqual(DESKTOP_CLIPS, [
    'idle', 'thinking', 'listening', 'speaking', 'working', 'success',
    'pet_head', 'poke_body', 'tap_tail', 'drag_dangle',
    'nap', 'walk', 'sit', 'eat', 'read', 'sulk',
    'sit_in', 'sit_out', 'nap_in', 'nap_out', 'read_in', 'read_out', 'eat_in', 'eat_out',
  ]);
  assert.deepEqual(EMOTIONS, ['neutral', 'joy', 'fun', 'angry', 'sorrow', 'surprised']);
  assert.deepEqual(VISEMES, ['closed', 'A', 'I', 'U', 'E', 'O', 'smile', 'frown', 'surprised', 'cat']);
});

test('validateSpriteManifest accepts valid full and minimal manifests', () => {
  const full = makeValidManifest();
  assert.equal(validateSpriteManifest(full), full);

  const minimal = makeValidManifest({
    profile: 'lite',
    face: undefined,
    clips: {
      idle: {
        fps: 8,
        loop: true,
        facing: 'front',
        mirrorable: false,
        faceOverlay: 'none',
        pivot: [0.5, 1],
        frames: [{ atlas: 'main', rect: [10, 10, 100, 120], offset: [0, 0] }],
      },
    },
  });
  assert.equal(validateSpriteManifest(minimal), minimal);
});

test('sprite packs must match the requested form at staging and mount time', () => {
  for (const [form, other] of [['q', 'mature'], ['mature', 'q']]) {
    const manifest = makeValidManifest({ form });
    assert.equal(validateSpriteManifest(manifest, form), manifest);
    assert.throws(() => validateSpriteManifest(manifest, other), /form mismatch/);
  }
});

test('validateSpriteManifest rejects invalid fields with TypeError or RangeError', () => {
  assert.throws(() => validateSpriteManifest(null), TypeError);
  assert.throws(() => validateSpriteManifest([]), TypeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ apiVersion: 2 })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ format: 'legacy' })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ form: 'chibi' })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ profile: 'ultra' })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ designWidth: 0 })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ bounds: [10, 0, 10, 100] })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ padding: -1 })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({ defaultClip: 'walk' })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({
    hitZones: { head: [0.5, 0.1, 0.4, 0.5], body: [0.2, 0.4, 0.8, 0.9], tail: [0, 0.5, 0.2, 0.9] },
  })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({
    atlases: { bad: { file: '../evil.png', width: 512, height: 512, mime: 'image/png' } },
  })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({
    atlases: { big: { file: 'big.webp', width: 4096, height: 512, mime: 'image/webp' } },
  })), RangeError);

  const badRect = makeValidManifest();
  badRect.clips.idle.frames[0].rect = [1900, 0, 200, 100];
  assert.throws(() => validateSpriteManifest(badRect), RangeError);

  const missingFaceView = makeValidManifest();
  missingFaceView.clips.idle.faceView = 'side';
  assert.throws(() => validateSpriteManifest(missingFaceView), RangeError);

  const badFps = makeValidManifest();
  badFps.clips.idle.fps = 61;
  assert.throws(() => validateSpriteManifest(badFps), RangeError);

  assert.throws(() => validateSpriteManifest(makeValidManifest({ profile: 'lite' })), RangeError);
  assert.throws(() => validateSpriteManifest(makeValidManifest({
    atlases: { main: { file: 'a.png', width: 512, height: 512, mime: 'image/webp' } },
  })), RangeError);

  const missingHead = makeValidManifest();
  delete missingHead.clips.idle.frames[0].head;
  assert.throws(() => validateSpriteManifest(missingHead), TypeError);

  const outOfRangeHead = makeValidManifest();
  outOfRangeHead.clips.idle.frames[0].head.x = 1.5;
  assert.throws(() => validateSpriteManifest(outOfRangeHead), RangeError);
});

test('speechToViseme returns closed below threshold and cycles I/E/O/A above it', () => {
  assert.equal(speechToViseme(0, 0), 'closed');
  assert.equal(speechToViseme(0.079, 1.5), 'closed');
  assert.equal(speechToViseme(NaN, 1.5), 'closed');

  const seen = new Set();
  for (let i = 0; i < 40; i += 1) {
    const v = speechToViseme(0.2 + (i % 5) * 0.18, i * 0.1);
    assert.ok(['I', 'E', 'O', 'A'].includes(v), `unexpected viseme ${v}`);
    seen.add(v);
  }
  assert.deepEqual([...seen].sort(), ['A', 'E', 'I', 'O']);
  assert.equal(speechToViseme(0.5, 0.11), speechToViseme(0.5, 0.14));
});

test('resourceLoader enforces path safety and returns null when absent', async () => {
  const absent = resourceLoader(undefined, undefined, 'http://example.test/');
  assert.equal(await absent('q', 'sprite/manifest.json'), null);

  const loader = resourceLoader('/rig-assets/', undefined, 'http://example.test/');
  const url = await loader('q', 'sprite/manifest.json');
  assert.equal(String(url), 'http://example.test/rig-assets/q/sprite/manifest.json');

  for (const unsafe of ['../secret.json', 'sprite\\manifest.json', '/etc/passwd', 'sprite/%2e%2e/x.json', '']) {
    await assert.rejects(loader('q', unsafe));
  }
  await assert.rejects(loader('../q', 'sprite/manifest.json'));

  const custom = resourceLoader(undefined, async (form, rel) => (rel === 'sprite/manifest.json' ? `mem://${form}/${rel}` : null));
  assert.equal(await custom('q', 'sprite/manifest.json'), 'mem://q/sprite/manifest.json');
  assert.equal(await custom('q', 'missing.json'), null);
});

test('fetchJsonOptional handles 404/null cleanly and throws on invalid JSON', async () => {
  assert.equal(await fetchJsonOptional(null), null);
  assert.equal(await fetchJsonOptional('http://example.test/a.json', async () => ({ status: 404, ok: false })), null);
  await assert.rejects(fetchJsonOptional('http://example.test/a.json', async () => ({ status: 500, ok: false })), /500/);
  await assert.rejects(
    fetchJsonOptional('http://example.test/a.json', async () => ({ status: 200, ok: true, text: async () => '{bad' })),
    SyntaxError,
  );
  const parsed = await fetchJsonOptional('http://example.test/a.json', async () => ({
    status: 200, ok: true, text: async () => '{"ok":true}',
  }));
  assert.deepEqual(parsed, { ok: true });
});

test('loadImageFromSource resolves, rejects on error, and aborts cleanly', async () => {
  class FakeImg {
    removed = false;
    set src(v) {
      this._src = v;
      if (v.includes('ok')) queueMicrotask(() => this.onload?.());
      else if (v.includes('bad')) queueMicrotask(() => this.onerror?.());
    }
    removeAttribute() { this.removed = true; }
  }
  const img = await loadImageFromSource('http://example.test/ok.png', FakeImg, new AbortController().signal);
  assert.equal(img._src, 'http://example.test/ok.png');
  await assert.rejects(loadImageFromSource('http://example.test/bad.png', FakeImg, new AbortController().signal));

  const ctrl = new AbortController();
  const pending = loadImageFromSource('http://example.test/hang.png', FakeImg, ctrl.signal);
  ctrl.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('AvatarRenderer supports releaseSource and per-command maxExtent up to gl.MAX_TEXTURE_SIZE', () => {
  const calls = [];
  const createdCanvases = [];
  let nextId = 0;
  const gl = new Proxy({}, {
    get(_target, name) {
      if (name === name.toUpperCase()) return name;
      if (name === 'getParameter') return () => 2048;
      if (name === 'getShaderParameter' || name === 'getProgramParameter') return () => true;
      return (...args) => {
        calls.push([name, ...args]);
        if (name.startsWith('create')) return ++nextId;
      };
    },
  });
  const createCanvas = (w, h) => {
    const c = { width: w, height: h, getContext: () => ({ drawImage() {}, imageSmoothingQuality: '' }) };
    createdCanvases.push(c);
    return c;
  };
  const renderer = new AvatarRenderer({ getContext: () => gl, width: 100, height: 100 }, createCanvas, {
    maxTextureExtent: 1024,
  });
  const mesh = {
    positions: new Float32Array([0, 0, 10, 0, 0, 10, 10, 10]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    indices: new Uint16Array([0, 1, 2, 1, 3, 2]),
  };
  renderer.begin([0, 0, 100, 100], 100, 100);
  const atlas2048 = { width: 2048, height: 2048 };
  renderer.draw({ source: atlas2048, sourceKey: 'atlas0', maxExtent: 2048, uvRegion: [0, 0, 1, 1], mesh, order: 10 }, { rig: {} }, 'sprite-pet');
  assert.equal(createdCanvases.length, 0, '2048x2048 sprite atlas must not be downscaled when maxExtent: 2048');

  renderer.draw({ source: atlas2048, sourceKey: 'legacy0', mesh, order: 11 }, { rig: {} }, 'body');
  assert.equal(createdCanvases.length, 1);
  assert.equal(createdCanvases[0].width, 1024);

  assert.equal(renderer.releaseSource('sprite-pet', 'atlas0'), true);
  assert.equal(renderer.releaseSource('sprite-pet', 'atlas0'), false);
  assert.equal(calls.filter((c) => c[0] === 'deleteTexture').length, 1);
  renderer.dispose();
});

test('PluginSession scopes releaseTexture per plugin ID', () => {
  const released = [];
  const registry = new PluginRegistry([
    {
      id: 'alpha',
      create({ releaseTexture }) {
        releaseTexture('tex-1');
        return { buildFrame: () => [] };
      },
    },
    {
      id: 'beta',
      create({ releaseTexture }) {
        releaseTexture('tex-2');
        return { buildFrame: () => [] };
      },
    },
  ]);
  const session = new PluginSession(registry, {
    releaseTexture: (pluginId, key) => released.push([pluginId, key]),
  });
  assert.deepEqual(released, [['alpha', 'tex-1'], ['beta', 'tex-2']]);
  session.dispose();
});
