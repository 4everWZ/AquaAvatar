import test from 'node:test';
import assert from 'node:assert/strict';
import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { createReadingPortrait, loadReadingPortrait, readingPortraitPlugin, validateReadingManifest } from './index.mjs';

function fixture() {
  const layer = (id, rect, extra) => ({ id, file: id + '.png', rect, ...extra });
  const manifest = {
    format: 'aqua-reading-portrait', apiVersion: 1, width: 800, height: 1200, anchor: [350, 667],
    layers: [
      layer('tail', [400, 500, 380, 680], {
        path: [[456, 545], [630, 754], [610, 965], [602, 1050]], ground: [604, 1140],
      }),
      layer('back_hair_l', [88, 238, 195, 430], { path: [[257, 250], [205, 398], [133, 639]] }),
      layer('body', [85, 137, 459, 1044]),
      layer('eyes_closed', [263, 217, 100, 38]),
      layer('eyes_half', [263, 217, 100, 40]),
      layer('eyes_up', [263, 217, 100, 42]),
      layer('mouth_open', [285, 266, 35, 22]),
      layer('mouth_small', [285, 266, 35, 22]),
      layer('front_hair_tuft', [205, 38, 172, 126], { path: [[334, 147], [300, 52], [218, 117]] }),
    ],
  };
  const images = Object.fromEntries(manifest.layers.map(({ id, rect }) =>
    [id, { id, width: rect[2], height: rect[3] }]));
  return { manifest, images };
}

function mount() {
  const { manifest, images } = fixture();
  const registry = new PluginRegistry([readingPortraitPlugin]);
  const session = new PluginSession(registry, { readingManifest: manifest, images });
  return {
    render(time, pose = {}) {
      const frame = { time, pose };
      const draws = {};
      session.render(frame, { draw: command => { draws[command.sourceKey] = command.mesh; } });
      assert.equal(session.health()[0].state, 'healthy');
      return draws;
    },
    dispose() { session.dispose(); },
  };
}

test('rejects unsafe files, misregistration, invalid joints and attempts to warp the fixed body', () => {
  const { manifest, images } = fixture();
  assert.equal(validateReadingManifest(manifest), manifest);
  const invalid = [
    m => { m.anchor[1] = m.height; },
    m => { m.layers[0].path.push(m.layers[0].path[0]); },
    m => { m.layers[0].ground[1] = 332; },
    m => { m.layers[2].path = m.layers[1].path; },
    m => { m.layers[3].rect[3] = 1100; },
    m => { m.layers[3].rect = m.layers[2].rect; },
    m => { m.layers[4].file = 'Eyes_Closed.png'; },
    m => { m.layers[1].id = 'tail'; },
    m => { m.layers.reverse(); },
    m => { m.layers = []; },
    ...['../tail.png', 'data:image/png', '%2e%2e.png', 'NUL.png', 'a.svg'].map(file =>
      m => { m.layers[0].file = file; }),
  ];
  for (const mutate of invalid) {
    const copy = structuredClone(manifest);
    mutate(copy);
    assert.throws(() => validateReadingManifest(copy));
  }
  images.tail.width++;
  assert.throws(() => createReadingPortrait(manifest, images), /dimensions/);
});

test('speech and blinks replace a single face patch at a time without disturbing the book', t => {
  const rig = mount();
  t.after(() => rig.dispose());
  const still = rig.render(0, { still: true }).body.positions.slice();
  const thinking = rig.render(0, { thinking: true });
  assert.ok(thinking.eyes_up && !thinking.mouth_open);
  const reply = rig.render(0.7, { speaking: true, speech: 1 });
  assert.ok(reply.eyes_up && reply.mouth_open && !reply.mouth_small);
  const blink = rig.render(2.33, { speaking: true, speech: 0.25 });
  assert.ok(blink.eyes_closed && !blink.eyes_up && !blink.eyes_half);
  assert.ok(blink.mouth_small && !blink.mouth_open);
  const quiet = rig.render(3, { speaking: true, speech: 0, blink: 0.45 });
  assert.ok(quiet.eyes_half && !quiet.eyes_up && !quiet.mouth_open && !quiet.mouth_small);
  assert.deepEqual(quiet.body.positions, still);
  assert.deepEqual(Object.keys(rig.render(5)), ['tail', 'back_hair_l', 'body', 'front_hair_tuft']);
});

test('an optional scene registers the whole portrait inside the backdrop at integer coordinates', () => {
  const { manifest, images } = fixture();
  const scene = { width: 2496, height: 1664, origin: [1696, 464] };
  for (const value of [null, {}, { ...scene, width: 4097 }, { ...scene, height: 1664.5 },
    ...[[0], [-1, 0], [0.5, 4], [1697, 0], [0, 465], [1, 2, 3]].map(origin => ({ ...scene, origin }))]) {
    assert.throws(() => validateReadingManifest({ ...manifest, scene: value }), /scene registration/);
  }
  const player = createReadingPortrait({ ...manifest, scene: { ...scene, notes: 'private' } }, images);
  assert.deepEqual(player.scene, scene);
  assert.notEqual(player.scene.origin, scene.origin);
  player.dispose();
});

test('a grounded tail bends along its shaft with a fixed root, locked contacts and a single fluke plane', t => {
  const rig = mount();
  t.after(() => rig.dispose());
  const neutral = rig.render(0, { still: true });
  const rest = neutral.tail.positions.slice(), hair = neutral.back_hair_l.positions.slice();
  let maxShift = 0, maxHair = 0, forkShift = 0;
  for (let i = 0; i < 48; i++) {
    const frame = rig.render(i / 8);
    const p = frame.tail.positions;
    for (let j = 0; j < p.length; j += 2) {
      const y = p[j + 1], shift = p[j] - rest[j];
      assert.equal(y, rest[j + 1]);
      if (y <= 610 || y >= 1100) assert.equal(shift, 0);
      if (j > 0 && y === p[j - 1]) {
        assert.ok(Math.abs(shift - (p[j - 2] - rest[j - 2])) < 0.0001);
      }
      maxShift = Math.max(maxShift, Math.abs(shift));
      if (y >= 1030) forkShift = Math.max(forkShift, Math.abs(shift));
    }
    const q = frame.back_hair_l.positions;
    for (let j = 0; j < q.length; j += 2) {
      const change = Math.hypot(q[j] - hair[j], q[j + 1] - hair[j + 1]);
      if (Math.hypot(hair[j] - 257, hair[j + 1] - 250) < 38) assert.equal(change, 0);
      maxHair = Math.max(maxHair, change);
    }
  }
  assert.ok(maxShift > 5 && maxShift < 9);
  assert.ok(forkShift > 0.1 && forkShift < maxShift / 2);
  assert.ok(maxHair > 1);
  const reset = rig.render(18, { still: true });
  assert.deepEqual(reset.tail.positions, rest);
  assert.deepEqual(reset.back_hair_l.positions, hair);
});

test('2D fallback honours the caller transform and never pivots the grounded fluke or the book', () => {
  const { manifest, images } = fixture();
  const player = createReadingPortrait(manifest, images);
  let depth = 0;
  const record = [];
  const ctx = {
    save() { depth++; }, restore() { depth--; }, translate() {}, rotate() {},
    drawImage(source) { record.push([source.id, depth]); },
  };
  assert.deepEqual(player.draw(ctx, { seconds: 1, viseme: 'A', blink: 1 }),
    { eyes: 'eyes_closed', mouth: 'mouth_open', renderer: 'canvas2d' });
  assert.deepEqual(record, [['tail', 0], ['back_hair_l', 1], ['body', 0], ['eyes_closed', 0],
    ['mouth_open', 0], ['front_hair_tuft', 1]]);
  assert.equal(depth, 0);
  player.dispose();
  player.dispose();
  assert.throws(() => player.draw(ctx), /disposed/);
});

test('a shared cutout with long locks never shifts the crown or bangs over the eyes', () => {
  const { manifest, images } = fixture();
  const lock = manifest.layers[1];
  lock.rect = [110, 25, 530, 565];
  lock.path = [[331, 267], [339, 400], [341, 581]];
  Object.assign(images[lock.id], { width: 530, height: 565 });
  const instance = readingPortraitPlugin.create({ readingManifest: manifest, images });
  const frame = { time: 3.4, pose: { still: true }, reading: {} };
  const rest = instance.buildFrame(frame)[1].mesh.positions.slice();
  frame.pose.still = false;
  const lockDraw = instance.buildFrame(frame)[1];
  assert.equal(lockDraw.angle, 0);
  const live = lockDraw.mesh.positions;
  assert.notDeepEqual(live, rest);
  for (let k = 0; k < rest.length; k += 2) {
    if (rest[k + 1] <= 267) {
      assert.equal(live[k], rest[k]);
      assert.equal(live[k + 1], rest[k + 1]);
    }
  }
  instance.dispose();
});

test('directory loader cancels sibling requests and releases all of its own images on failure, abort or disposal', async t => {
  const { manifest, images } = fixture();
  manifest.scene = { width: 2496, height: 1664, origin: [704, 64] };
  let mode = 'normal';
  const active = new Set();
  const previous = globalThis.Image;
  t.after(() => {
    if (previous) globalThis.Image = previous;
    else delete globalThis.Image;
  });
  globalThis.Image = class {
    set src(value) {
      active.add(this);
      const id = value.split('/').at(-1).slice(0, -4);
      Object.assign(this, images[id]);
      if (mode === 'wait') return;
      queueMicrotask(() => mode === 'fail' && id === 'body' ? this.onerror?.() : this.onload?.());
    }
    removeAttribute() { active.delete(this); }
  };
  const dir = 'https://example.test/reading';
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, dir + '/manifest.json');
    return { ok: true, json: async () => manifest };
  });
  const player = await loadReadingPortrait(dir);
  assert.deepEqual(player.scene, manifest.scene);
  assert.equal(active.size, manifest.layers.length);
  player.dispose();
  assert.equal(active.size, 0);
  mode = 'fail';
  await assert.rejects(loadReadingPortrait(dir), /Cannot load reading layer/);
  assert.equal(active.size, 0);
  mode = 'wait';
  const controller = new AbortController();
  const request = loadReadingPortrait(dir, { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(active.size, manifest.layers.length);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(active.size, 0);
});
