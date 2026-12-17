import test from 'node:test';
import assert from 'node:assert/strict';
import { dafeiyuCharacter, mountLocalDafeiyu, standingMarker } from '../../characters/dafeiyu/local.mjs';
import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { standingPortraitPlugin, standingSourcePlan, uprightStandingHead } from './standing.mjs';

const rig = dafeiyuCharacter.forms.mature;
function setup(t) {
  const images = Object.fromEntries(Object.entries(standingSourcePlan).map(([layer, { rect }]) => {
    const [left, , width, height] = rect;
    return [layer, { width, height, getContext: () => ({
      // Synthetic leg in front of the left edge of the flukes.
      getImageData: x => ({ data: [0, 0, 0, layer === '01' || left + x < 670 ? 255 : 0] }),
    }) }];
  }));
  assert.throws(() => standingPortraitPlugin.create({ form: 'q', rig, images }), /Mature/);
  const session = new PluginSession(new PluginRegistry([standingPortraitPlugin]), { form: 'mature', rig, images });
  t.after(() => session.dispose());
  return (time, pose = {}, extras = {}) => {
    const frame = { time, pose: { blink: 0, speech: 0, ...pose }, ...extras };
    const draws = [];
    session.render(frame, { draw: command => draws.push(command) });
    assert.equal(session.health()[0].state, 'healthy');
    return draws;
  };
}

test('the grounded tail clears the legs and keeps both painted lobes fixed under all inputs', t => {
  const draw = setup(t);
  const [tail, figure] = draw(0, { still: true });
  const base = figure.mesh.positions.slice();
  const rest = tail.mesh.positions.slice();
  for (const { layer, mesh, source } of [tail, figure]) {
    const [left, top] = standingSourcePlan[layer].rect;
    for (let i = 0; i < mesh.uvs.length; i += 2) {
      assert.ok(Math.abs(mesh.positions[i] - left - mesh.uvs[i] * source.width) < 0.001);
      assert.ok(Math.abs(mesh.positions[i + 1] - top - mesh.uvs[i + 1] * source.height) < 0.001);
    }
  }
  let maxBend = 0, maxCurl = 0, maxGaze = 0;
  for (const sign of [-1, 1]) {
    for (const time of [0, 1.4, 2.9, 4.2, 5.5]) {
      draw(time, { gazeX: sign, gazeY: sign, yaw: sign, pitch: sign, turn: sign, lean: sign, tail: sign });
      const fin = tail.mesh.positions;
      for (let k = 0; k < fin.length; k += 4) {
        const [left, y, right, y2] = fin.subarray(k, k + 4);
        assert.equal(y, rest[k + 1]);
        assert.equal(y, y2);
        assert.ok(Math.abs(right - left - tail.source.width) < 0.001);
        if (y <= 1910 || y >= 2050) assert.equal(left, rest[k]);
        maxBend = Math.max(maxBend, Math.abs(left - rest[k]));
      }
      const body = figure.mesh.positions;
      for (let k = 0; k < body.length; k += 2) {
        const x = base[k], y = base[k + 1];
        const dx = Math.abs(body[k] - x), dy = Math.abs(body[k + 1] - y);
        if (Math.hypot(x - 583, y - 329) <= 24 || Math.hypot(x - 687, y - 329) <= 24) {
          maxGaze = Math.max(maxGaze, dx);
          assert.ok(dy <= 1.51);
        } else if ((x < 414 || x > 891) && y > 590 && y < 990) {
          maxCurl = Math.max(maxCurl, dx);
          assert.equal(dy, 0);
        } else {
          assert.equal(dx + dy, 0);
        }
      }
    }
  }
  assert.ok(maxBend > 2 && maxBend < 3.31);
  assert.ok(maxCurl > 3 && maxCurl <= 4.51);
  assert.ok(maxGaze > 2 && maxGaze <= 3.11);
  draw(1.7, { still: true });
  assert.deepEqual(tail.mesh.positions, rest);
  assert.deepEqual(figure.mesh.positions, base);
});

test('the standing face uses one local patch per feature and the visible surface owns the touch', t => {
  const draw = setup(t);
  const layers = (...args) => draw(...args).map(c => c.layer);
  assert.deepEqual(layers(0), ['01', '03']);
  assert.deepEqual(layers(1, { blink: 0.4, speech: 0.3 }), ['01', '03', '06', '04']);
  assert.deepEqual(layers(2, { blink: 1, speech: 0.8 }), ['01', '03', '02', '05']);
  assert.deepEqual(layers(2, { speech: 1 }, { expression: { viseme: 'closed' } }), ['01', '03']);
  assert.deepEqual(layers(2, {}, { expression: { viseme: 'A' } }), ['01', '03', '05']);
  assert.deepEqual(layers(2, {}, { expression: { viseme: 'U' } }), ['01', '03', '04']);
  for (const [x, y, type] of [[620, 320, 'pet'], [611, 2200, 'poke'], [955, 2220, 'tail']]) {
    const contact = { x, y };
    draw(0, {}, { contact });
    assert.equal(contact.type, type);
    assert.equal(contact.side, x < 666 ? -1 : 1);
  }
  const touch = { type: 'pet', gesture: 'stroke', at: 1, last: 1.2 };
  assert.deepEqual(layers(1.2, {}, { touch }), ['01', '03', '02']);
});

test('standing markers preserve only the registered pose and align the camera with both irises', () => {
  const marker = { format: 'aqua-standing-portrait', apiVersion: 1, pose: 'upright' };
  assert.deepEqual(standingMarker({ ...marker, notes: 'private' }), marker);
  assert.throws(() => standingMarker(null), /Unsupported standing portrait marker/);
  for (const pose of [undefined, null, false, '', 'other']) {
    assert.throws(() => standingMarker({ ...marker, pose }), /Unsupported standing portrait pose/);
  }
  assert.equal(rig.head, uprightStandingHead);
  assert.deepEqual(uprightStandingHead.camera.pivot, [635, 329]);
  assert.deepEqual(uprightStandingHead.eyes.map(({ iris: [x, y, w, h] }) => [x + w / 2, y + h / 2]),
    [[583, 329], [687, 329]]);
});

test('local mounting rejects obsolete markers and loads the full mouth instead of an iris crop', async t => {
  const crops = new Map(), uploads = [];
  let figure;
  const gl = new Proxy({}, { get: (_, key) => {
    if (key === 'getParameter') return () => 4096;
    if (key === 'texImage2D') return (...args) => uploads.push(args.at(-1).layer);
    if (key === 'bufferSubData') return (_, offset, positions) => {
      if (positions.length > 200) figure = positions.slice();
    };
    return () => true;
  } });
  const canvas = {
    getContext: () => gl, addEventListener() {}, removeEventListener() {},
    getBoundingClientRect: () => ({ width: 320, height: 420 }),
    ownerDocument: {
      baseURI: 'http://example.test/',
      defaultView: {
        performance, AbortController, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} },
        Image: class {
          naturalWidth = rig.width;
          naturalHeight = rig.height;
          set src(url) {
            this.layer = String(url).split('/').pop().slice(0, 2);
            if (String(url).endsWith('.webp')) this.naturalWidth = this.naturalHeight = 256;
            queueMicrotask(() => this.onload());
          }
          removeAttribute() {}
        },
      },
      createElement() {
        const surface = { getContext: () => ({ drawImage(source, x, y, w, h) {
          surface.layer = source.layer;
          crops.set(surface.layer, { rect: [x, y, w, h], surface });
        } }) };
        return surface;
      },
    },
  };
  let marker;
  const sprite = {
    format: 'aqua-sprite-pack', apiVersion: 1, profile: 'lite', form: 'q', defaultClip: 'idle',
    designWidth: 256, designHeight: 256, bounds: [0, 0, 256, 256], padding: 4,
    hitZones: { head: [0.2, 0.1, 0.8, 0.4], body: [0.2, 0.4, 0.8, 0.8], tail: [0.1, 0.6, 0.3, 0.9] },
    atlases: { idle: { file: 'idle.webp', width: 256, height: 256, mime: 'image/webp' } },
    clips: { idle: { fps: 10, loop: true, facing: 'front', mirrorable: true, faceOverlay: 'none',
      pivot: [0.5, 1], frames: [{ atlas: 'idle', rect: [0, 0, 128, 128], offset: [-64, -128] }] } },
  };
  let checks = 0;
  const mount = (form = 'mature') => mountLocalDafeiyu(canvas, {
    form, assetBase: '/rig-assets', autoplay: false, pointer: false, maxTextureExtent: 4096,
    fetch: async url => {
      if (url.endsWith('/' + sprite.form + '/sprite/manifest.json')) return { ok: true, json: () => sprite };
      if (url.endsWith('/mature/png/standing.json')) {
        checks++;
        if (marker) return { ok: true, json: () => marker };
      }
      return { status: 404 };
    },
  });
  await assert.rejects(mount(), /Unsupported standing portrait/);
  marker = { format: 'aqua-standing-tail', apiVersion: 1 };
  await assert.rejects(mount(), /Unsupported standing portrait/);
  marker.format = 'aqua-standing-portrait';
  await assert.rejects(mount(), /Unsupported standing portrait pose/);
  assert.equal(crops.size, 0);
  marker.pose = 'upright';
  const avatar = await mount();
  t.after(() => avatar.dispose());
  assert.deepEqual(avatar.health().map(p => [p.id, p.state]), [['standing-portrait', 'healthy']]);
  assert.equal(crops.size, 6);
  const [x, y, w, h] = crops.get('05').rect;
  assert.ok(x <= 480 && y <= 242 && x + w >= 775 && y + h >= 456);
  avatar.setExpression({ viseme: 'O' });
  avatar.setPose({ blink: 1 });
  assert.deepEqual(uploads, ['01', '03', '05', '02']);
  avatar.dispose();
  for (const { surface } of crops.values()) assert.equal(surface.width, 0);

  marker = undefined;
  checks = 0;
  const upright = await mount('q');
  t.after(() => upright.dispose());
  assert.equal(checks, 0);
  await assert.rejects(upright.setForm('mature'), /Unsupported standing portrait/);
  assert.equal(upright.form, 'q');
  marker = { format: 'aqua-standing-portrait', apiVersion: 1, pose: 'upright' };
  assert.equal(await upright.setForm('mature'), true);
  assert.equal(checks, 2);
  upright.setPose({ gazeX: 0, gazeY: 0, blink: 0 });
  const rest = figure;
  upright.setPose({ gazeX: 1, gazeY: 1 });
  const moved = [0, 0];
  for (let k = 0; k < rest.length; k += 2) {
    if (figure[k] === rest[k] && figure[k + 1] === rest[k + 1]) continue;
    const side = rest[k] < 635 ? 0 : 1;
    const dx = rest[k] - [583, 687][side], dy = rest[k + 1] - 329;
    assert.ok(Math.hypot(dx / 24, dy / 17) < 1, 'only the two horizontal irises may move');
    moved[side]++;
  }
  assert.ok(moved.every(count => count > 0));
  assert.equal(await upright.setForm('q'), true);
  assert.equal(upright.form, 'q');
  marker = undefined;
  await assert.rejects(upright.setForm('mature'), /Unsupported standing portrait/);
  assert.equal(upright.form, 'q');
  assert.equal(checks, 3);
  sprite.form = 'mature';
  const independent = await mount();
  t.after(() => independent.dispose());
  assert.ok(independent.health().some(p => p.id === 'sprite-pet' && p.state === 'healthy'));
  assert.equal(checks, 3);
});
