import assert from 'node:assert/strict';
import test from 'node:test';
import { imageLoader, loadSceneImages } from './assets.mjs';
import { mountAvatar } from './index.mjs';

const rig = { width: 12, height: 9, bounds: [0, 0, 12, 9], layers: { shape: 'shape.png', detail: 'detail.png' } };
const plan = {
  shape: { retain: false },
  detail: { rect: [8, 1, 3, 3], retain: true },
};

test('source loads overlap, baking can access originals, and only declared crops survive binding', async () => {
  const pixels = Array.from({ length: rig.width * rig.height }, (_, index) => index);
  const loadOrder = [];
  const releases = [];
  const createCanvas = (width, height) => {
    const canvas = { width, height, pixels: [] };
    canvas.getContext = () => ({
      drawImage(image, left, top, w, h, dx, dy, dw, dh) {
        assert.deepEqual([dx, dy, dw, dh], [0, 0, w, h]);
        for (let y = top; y < top + h; y++) {
          canvas.pixels.push(...image.pixels.slice(y * rig.width + left, y * rig.width + left + w));
        }
      },
    });
    return canvas;
  };
  let start;
  const ready = new Promise(resolve => { start = resolve; });
  const loadImage = async (form, filename) => {
    loadOrder.push([form, filename]);
    await ready;
    return {
      pixels,
      naturalWidth: rig.width,
      naturalHeight: rig.height,
      removeAttribute(attribute) {
        assert.equal(attribute, 'src');
        releases.push(filename);
      },
    };
  };
  const loading = loadSceneImages({ form: 'q', rig, plan, loadImage, createCanvas, signal: new AbortController().signal });
  assert.deepEqual(loadOrder, [['q', 'shape.png'], ['q', 'detail.png']]);
  start();
  const assets = await loading;
  assert.deepEqual(assets.origins, { detail: [8, 1] });
  assert.deepEqual(releases, ['detail.png']);
  const { shape, detail } = assets.images;
  assert.deepEqual(detail.pixels, [20, 21, 22, 32, 33, 34, 44, 45, 46]);
  assert.equal(shape.naturalWidth, 12);
  assets.releaseTransient();
  assert.deepEqual(Object.keys(assets.images), ['detail']);
  assert.deepEqual(releases, ['detail.png', 'shape.png']);
  assert.equal(detail.width, 3);
  assets.dispose();
  assert.equal(detail.width, 0);
  assert.deepEqual(assets.images, {});
});

test('disposing an unplanned scene releases the original sources after reuse', async () => {
  const closed = [];
  const loadImage = async (_form, filename) => ({
    naturalWidth: rig.width,
    naturalHeight: rig.height,
    removeAttribute() { closed.push(filename); },
  });
  const assets = await loadSceneImages({ form: 'q', rig, loadImage, signal: new AbortController().signal });
  const image = assets.images.shape;
  assets.releaseTransient();
  assert.equal(assets.images.shape, image);
  assert.deepEqual(assets.origins, {});
  assert.deepEqual(closed, []);
  assets.dispose();
  assets.dispose();
  assert.deepEqual(closed, ['shape.png', 'detail.png']);
});

test('an input failure destroys earlier crops and keeps dimension validation', async () => {
  const crops = [];
  const rawReleases = [];
  const createCanvas = (width) => {
    const canvas = { width, getContext: () => ({ drawImage() {} }) };
    crops.push(canvas);
    return canvas;
  };
  await assert.rejects(loadSceneImages({
    form: 'q', rig, plan: { shape: { rect: [2, 3, 5, 6] } }, createCanvas, signal: new AbortController().signal,
    loadImage: async (_form, filename) => ({
      naturalWidth: filename === 'shape.png' ? rig.width : 1,
      naturalHeight: rig.height,
      removeAttribute() { rawReleases.push(filename); },
    }),
  }), /dimensions/);
  assert.deepEqual(rawReleases, ['shape.png', 'detail.png']);
  assert.equal(crops[0].width, 0);
});

function sandbox(automated = ['q']) {
  const images = [];
  const surfaces = [];
  const listeners = new Map();
  const timers = new Map();
  let now = 0;
  let nextTimer = 1;
  const gl = new Proxy({}, { get: (_, name) => {
    if (name === 'getParameter') return () => 2048;
    if (name === 'getShaderParameter' || name === 'getProgramParameter') return () => true;
    return () => ({});
  } });

  class ImageProbe {
    naturalWidth = 12;
    naturalHeight = 9;
    released = false;
    constructor() { images.push(this); }
    set src(value) {
      this.url = value;
      if (automated.some(form => value.includes('/' + form + '/'))) queueMicrotask(() => this.onload?.());
    }
    removeAttribute() {
      assert.equal(this.released, false);
      this.released = true;
    }
  }
  const document = {
    baseURI: 'http://example.test/',
    defaultView: {
      Image: ImageProbe,
      AbortController,
      performance: { now: () => now },
      requestAnimationFrame() { return 1; },
      cancelAnimationFrame() {},
      setTimeout(callback, ms) {
        const id = nextTimer++;
        timers.set(id, { callback, deadline: now + ms });
        return id;
      },
      clearTimeout(id) { timers.delete(id); },
      ResizeObserver: class { observe() {} disconnect() {} },
    },
    createElement() {
      const surface = { getContext: () => ({ drawImage() {} }) };
      surfaces.push(surface);
      return surface;
    },
  };
  return {
    images, surfaces,
    timers,
    advance(ms, { fire = true } = {}) {
      now += ms;
      for (const [id, { callback, deadline }] of timers) {
        if (fire && now >= deadline) {
          timers.delete(id);
          callback();
        }
      }
    },
    dispatch(type, event = {}) { listeners.get(type)?.(event); },
    canvas: {
      ownerDocument: document,
      getContext: () => gl,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 30, height: 30 }),
      addEventListener(type, listener) { listeners.set(type, listener); },
      removeEventListener(type) { listeners.delete(type); },
    },
  };
}

test('eyes lead head and shoulders around a target outside the host, re-aim after a form switch and release', async () => {
  const { canvas, dispatch } = sandbox(['q', 'mature']);
  let next, pose;
  canvas.ownerDocument.defaultView.requestAnimationFrame = callback => { next = callback; return 1; };
  const form = y => ({ ...rig, head: { camera: { pivot: [6, y] } } });
  const avatar = await mountAvatar(canvas, {
    character: { defaultForm: 'q', forms: { q: form(4.5), mature: form(1.5) } },
    assetBase: '/assets', externalLook: true,
    plugins: [{ id: 'observe', create: () => ({
      buildFrame(frame) { pose = frame.pose; return []; },
    }) }],
  });
  let time = 0;
  const tick = (n = 1) => { for (let i = 0; i < n; i++) next(time += 16); };
  tick();
  avatar.setLookTarget({ x: 2, y: 0.5 });
  dispatch('pointerleave');
  tick();
  assert.ok(pose.gazeX > pose.yaw && pose.yaw > pose.turn && pose.turn > 0);
  for (const [x, y] of [[1, 0], [3, 1], [0, 1], [-1, 0], [0, -1]]) {
    avatar.setLookTarget({ x: 0.5 + 2 * x, y: 0.5 + 2 * y });
    tick(60);
    const length = Math.hypot(x, y);
    for (const [observed, component] of [[pose.gazeX, x], [pose.yaw, x], [pose.turn, x],
      [pose.gazeY, y], [pose.pitch, y]]) assert.ok(Math.abs(observed - component / length) < 0.02);
  }
  avatar.setLookTarget({ x: 0.5, y: 0.5 });
  tick(60);
  assert.ok(Math.abs(pose.pitch) < 0.01);
  await avatar.setForm('mature');
  tick(60);
  assert.ok(pose.pitch > 0.8);
  avatar.setLookTarget(null);
  tick(60);
  assert.ok(Math.abs(pose.pitch) < 0.01 && Math.abs(pose.turn) < 0.01);
  avatar.dispose();
});

test('switching or disposing cancels an in-flight source without tearing down the current form early', async () => {
  const { canvas, images, surfaces } = sandbox();
  const bound = [];
  const disposed = [];
  const asset = await mountAvatar(canvas, {
    character: { defaultForm: 'q', forms: { q: rig, mature: rig } },
    assetBase: '/assets',
    sourcePlan: () => plan,
    autoplay: false,
    plugins: [{
      id: 'test',
      create({ form, images: cuts, imageOrigins }) {
        assert.deepEqual(imageOrigins, { detail: [8, 1] });
        assert.equal(cuts.shape.naturalWidth, 12);
        bound.push(form);
        return { buildFrame: () => [], dispose: () => disposed.push(form) };
      },
    }],
  });
  assert.equal(asset.form, 'q');
  assert.equal(surfaces[0].width, 3);
  const first = asset.setForm('mature');
  assert.equal(images[2].url, 'http://example.test/assets/mature/png/shape.png');
  assert.equal(await asset.setForm('q'), true);
  assert.equal(await first, false);
  assert.deepEqual(disposed, []);
  assert.equal(images[2].released, true);
  assert.equal(images[3].released, true);
  const second = asset.setForm('mature');
  images[4].onload();
  assert.equal(images[5].url, 'http://example.test/assets/mature/png/detail.png');
  images[5].onload();
  assert.equal(await second, true);
  assert.deepEqual(bound, ['q', 'mature']);
  assert.deepEqual(disposed, ['q']);
  assert.equal(surfaces[0].width, 0);
  assert.equal(surfaces[1].width, 3);
  asset.dispose();
  asset.dispose();
  assert.deepEqual(disposed, ['q', 'mature']);
  assert.equal(surfaces.at(-1).width, 0);
  assert.equal(await asset.setForm('q'), false);
});

test('an aborted asset resolver cannot start decoding the obsolete layer', async () => {
  const { images, canvas } = sandbox();
  let resolve;
  const raw = new Promise((finish) => { resolve = finish; });
  const load = imageLoader(undefined, () => raw, canvas.ownerDocument.defaultView.Image, 'http://example.test');
  const controller = new AbortController();
  const obsolete = load('q', 'shape.png', controller.signal);
  controller.abort();
  resolve('http://example.test/shape.png');
  await assert.rejects(obsolete, { name: 'AbortError' });
  assert.equal(images.length, 0);
});

async function mountReusable(host, options = {}, hooks = {}) {
  const bound = [];
  const disposed = [];
  const sought = [];
  const avatar = await mountAvatar(host.canvas, {
    character: { defaultForm: 'q', forms: { q: rig, mature: rig, other: rig } },
    sourcePlan: () => plan,
    assetBase: '/assets',
    reuseBoundForms: true,
    plugins: [{
      id: 'test',
      create({ form }) {
        bound.push(form);
        hooks.create?.(form);
        return {
          seek({ time, pose }) { sought.push({ form, time, blink: pose.blink }); },
          buildFrame: () => [],
          dispose() { disposed.push(form); },
        };
      },
    }],
    ...options,
  });
  return { avatar, bound, disposed, sought };
}

test('only the previous bound form is reused, with the current time and pose, before expiry', async () => {
  const host = sandbox(['q', 'mature', 'other']);
  const { avatar, bound, disposed, sought } = await mountReusable(host);
  assert.equal(await avatar.setForm('mature'), true);
  assert.deepEqual(bound, ['q', 'mature']);
  assert.equal(host.images.length, 4);
  assert.equal(host.images.every(image => image.released), true);
  avatar.setPose({ blink: 0.4 });
  avatar.seek(2.1);
  host.advance(425);
  assert.equal(await avatar.setForm('q'), true);
  assert.equal(await avatar.setForm('mature'), true);
  assert.deepEqual(bound, ['q', 'mature']);
  assert.equal(host.images.length, 4);
  assert.deepEqual(sought.slice(-2), [
    { form: 'q', time: 2.1, blink: 0.4 },
    { form: 'mature', time: 2.1, blink: 0.4 },
  ]);
  assert.deepEqual(disposed, []);
  assert.equal(host.timers.size, 1);
  host.advance(1800);
  assert.deepEqual(disposed, ['q']);
  assert.equal(host.surfaces[0].width, 0);
  assert.equal(host.timers.size, 0);
  assert.equal(await avatar.setForm('q'), true);
  assert.deepEqual(bound, ['q', 'mature', 'q']);
  avatar.dispose();
  assert.deepEqual(disposed, ['q', 'mature', 'q']);
  assert.equal(host.surfaces.every(surface => surface.width === 0), true);
  assert.equal(host.timers.size, 0);
});

test('pause, context loss and stale deadlines release the standby without disturbing the visible form', async () => {
  const host = sandbox(['q', 'mature']);
  const { avatar, bound, disposed } = await mountReusable(host);
  await avatar.setForm('mature');
  avatar.pause();
  assert.deepEqual(disposed, ['q']);
  assert.equal(avatar.form, 'mature');
  await avatar.setForm('q');
  avatar.resume();
  await avatar.setForm('mature');
  host.dispatch('webglcontextlost', { preventDefault() {} });
  assert.deepEqual(disposed, ['q', 'mature', 'q']);
  assert.equal(host.timers.size, 0);
  host.dispatch('webglcontextrestored');
  assert.equal(avatar.form, 'mature');
  assert.equal(avatar.playing, true);
  await avatar.setForm('q');
  host.advance(2000, { fire: false });
  await avatar.setForm('mature');
  assert.deepEqual(bound, ['q', 'mature', 'q', 'mature', 'q', 'mature']);
  assert.equal(host.timers.size, 1);
  avatar.dispose();
  assert.equal(host.timers.size, 0);
});

test('form caching is opt-in and skips dynamic assets, full-size sources and degraded bindings', async () => {
  const cases = [
    [{ reuseBoundForms: false }, {}],
    [{ resolveAsset: (form, name) => 'http://example.test/' + form + '/png/' + name }, {}],
    [{ sourcePlan: () => ({}) }, {}],
    [{}, { create(form) { if (form === 'q') throw new Error('broken plugin'); } }],
  ];
  for (const [options, hooks] of cases) {
    const host = sandbox(['q', 'mature']);
    const { avatar, bound } = await mountReusable(host, options, hooks);
    await avatar.setForm('mature');
    await avatar.setForm('q');
    assert.deepEqual(bound, ['q', 'mature', 'q']);
    assert.equal(host.images.length, 6);
    avatar.dispose();
    assert.equal(host.timers.size, 0);
  }
});

test('a newer request cancels pending decode and a failed load leaves the current form active', async () => {
  const host = sandbox(['q', 'mature']);
  const { avatar, bound, disposed } = await mountReusable(host);
  await avatar.setForm('mature');
  const obsolete = avatar.setForm('other');
  assert.equal(await avatar.setForm('mature'), true);
  assert.equal(await obsolete, false);
  assert.equal(host.images[4].released, true);
  assert.equal(host.images[5].released, true);
  const failed = avatar.setForm('other');
  host.images[6].onerror();
  await assert.rejects(failed, /Cannot load avatar layer/);
  assert.equal(host.images[7].released, true);
  assert.equal(avatar.form, 'mature');
  assert.equal(avatar.playing, true);
  assert.deepEqual(bound, ['q', 'mature']);
  assert.deepEqual(disposed, ['q']);
  avatar.dispose();
});
