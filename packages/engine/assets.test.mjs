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

function sandbox() {
  const images = [];
  const surfaces = [];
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
      if (value.includes('/q/')) queueMicrotask(() => this.onload?.());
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
      performance,
      cancelAnimationFrame() {},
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
    canvas: {
      ownerDocument: document,
      getContext: () => gl,
      getBoundingClientRect: () => ({ width: 30, height: 30 }),
      addEventListener() {},
      removeEventListener() {},
    },
  };
}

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
