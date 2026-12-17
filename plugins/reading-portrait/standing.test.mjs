import test from 'node:test';
import assert from 'node:assert/strict';
import { dafeiyuCharacter, mountLocalDafeiyu } from '../../characters/dafeiyu/local.mjs';
import { standingPortraitPlugin } from './standing.mjs';

const rig = dafeiyuCharacter.forms.mature;

test('folded portrait preserves painted leg, tail, and flukes in one draw under all pose inputs', () => {
  assert.deepEqual(rig.layers, { figure: 'folded.png' });
  const source = { width: 424, height: 956 };
  const images = { figure: source };
  assert.throws(() => standingPortraitPlugin.create({ form: 'q', rig, images }), /Mature/);
  const instance = standingPortraitPlugin.create({ form: 'mature', rig, images });
  const [rest] = instance.buildFrame({ time: 0, pose: {} });
  const base = rest.mesh.positions.slice();
  for (const sign of [-1, 1]) {
    const draws = instance.buildFrame({ time: 1, pose: {
      yaw: sign, tail: sign, turn: sign, blink: 1, speech: 1, gazeX: sign, gazeY: sign,
    } });
    assert.equal(draws.length, 1);
    assert.equal(draws[0].source, source);
    const { positions, uvs } = draws[0].mesh;
    const moved = new Set();
    for (let k = 0; k < base.length; k += 2) {
      assert.ok(Math.abs(base[k] - uvs[k] * source.width) < 0.001);
      assert.ok(Math.abs(base[k + 1] - uvs[k + 1] * source.height) < 0.001);
      if (positions[k] === base[k] && positions[k + 1] === base[k + 1]) continue;
      const eye = rig.head.irisCenters.findIndex(([x, y]) =>
        Math.hypot((base[k] - x) / 9, (base[k + 1] - y) / 7) < 1);
      assert.notEqual(eye, -1, 'only the iris interiors may move');
      moved.add(eye);
    }
    assert.equal(moved.size, 2);
  }
  instance.buildFrame({ time: 2, pose: {} });
  assert.deepEqual(rest.mesh.positions, base);
  for (const [x, y, type] of [[173, 85, 'pet'], [169, 903, 'poke'], [293, 871, 'tail']]) {
    const contact = { x, y };
    instance.buildFrame({ time: 3, pose: {}, contact });
    assert.equal(contact.type, type);
  }
});

test('desktop portrait loads only the selected PNG and preserves independent sprite precedence', async t => {
  const uploads = [], requests = [];
  const gl = new Proxy({}, { get: (_, key) => {
    if (key === 'getParameter') return () => 4096;
    if (key === 'texImage2D') return (...args) => uploads.push(args.at(-1).layer);
    return () => true;
  } });
  let available = true;
  const canvas = {
    getContext: () => gl, addEventListener() {}, removeEventListener() {},
    getBoundingClientRect: () => ({ width: 320, height: 420 }),
    ownerDocument: {
      baseURI: 'http://example.test/',
      defaultView: {
        performance, AbortController, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} },
        Image: class {
          get width() { return this.naturalWidth; }
          get height() { return this.naturalHeight; }
          naturalWidth = rig.width;
          naturalHeight = rig.height;
          set src(url) {
            this.layer = String(url).split('/').pop();
            requests.push(this.layer);
            if (this.layer.endsWith('.webp')) this.naturalWidth = this.naturalHeight = 256;
            queueMicrotask(() => available || this.layer.endsWith('.webp') ? this.onload() : this.onerror());
          }
          removeAttribute() {}
        },
      },
      createElement() { return { getContext: () => ({ drawImage() {} }) }; },
    },
  };
  const sprite = {
    format: 'aqua-sprite-pack', apiVersion: 1, profile: 'lite', form: 'q', defaultClip: 'idle',
    designWidth: 256, designHeight: 256, bounds: [0, 0, 256, 256], padding: 4,
    hitZones: { head: [0.2, 0.1, 0.8, 0.4], body: [0.2, 0.4, 0.8, 0.8], tail: [0.1, 0.6, 0.3, 0.9] },
    atlases: { idle: { file: 'idle.webp', width: 256, height: 256, mime: 'image/webp' } },
    clips: { idle: { fps: 10, loop: true, facing: 'front', mirrorable: true, faceOverlay: 'none',
      pivot: [0.5, 1], frames: [{ atlas: 'idle', rect: [0, 0, 128, 128], offset: [-64, -128] }] } },
  };
  const avatar = await mountLocalDafeiyu(canvas, {
    form: 'q', assetBase: '/rig-assets', autoplay: false, pointer: false,
    fetch: async url => url.endsWith('/' + sprite.form + '/sprite/manifest.json')
      ? { ok: true, json: () => sprite } : { status: 404 },
  });
  t.after(() => avatar.dispose());
  assert.equal(await avatar.setForm('mature'), true);
  assert.deepEqual(avatar.health().map(p => [p.id, p.state]), [['standing-portrait', 'healthy']]);
  assert.equal(uploads.at(-1), 'folded.png');
  assert.equal(await avatar.setForm('q'), true);
  available = false;
  await assert.rejects(avatar.setForm('mature'), /folded.png/);
  assert.equal(avatar.form, 'q');
  sprite.form = 'mature';
  assert.equal(await avatar.setForm('mature'), true);
  assert.ok(avatar.health().some(p => p.id === 'sprite-pet' && p.state === 'healthy'));
  assert.deepEqual(requests.filter(f => f.endsWith('.png')), ['folded.png', 'folded.png']);
});
