import assert from 'node:assert/strict';
import test from 'node:test';
import { dafeiyuCharacter } from '../../characters/dafeiyu/index.mjs';
import { bodyPlugin } from '../../plugins/body/index.mjs';
import { makeGridMesh } from './mesh.mjs';
import { PluginRegistry, PluginSession } from './plugins.mjs';

const neutral = { yaw: 0, gazeX: 0, gazeY: 0, lean: 0, lift: 0, tail: 0, activity: 'idle' };

test('a failed rig plugin preserves sibling frame contribution and draw order', () => {
  const health = [];
  let badCalls = 0;
  const mesh = makeGridMesh({ x: 0, y: 0, width: 10, height: 10, imageWidth: 10, imageHeight: 10 });
  const registry = new PluginRegistry([
    {
      id: 'attach',
      create: () => ({
        contributeFrame: () => ({ attachment: 17 }),
        buildFrame: () => [{ order: 30, mesh }],
      }),
    },
    {
      id: 'broken',
      create: () => ({
        buildFrame() {
          badCalls += 1;
          throw new Error('malformed shape');
        },
      }),
    },
    {
      id: 'form-face',
      create: () => ({
        buildFrame({ attachment }) {
          assert.equal(attachment, 17);
          return [{ order: 50, mesh }, { order: 20, mesh }];
        },
      }),
    },
  ]);
  const session = new PluginSession(registry, {}, (event) => health.push(event));
  const orders = [];
  const renderer = { draw: (command) => orders.push(command.order) };
  session.render({}, renderer);
  session.render({}, renderer);
  assert.deepEqual(orders, [20, 30, 50, 20, 30, 50]);
  assert.equal(badCalls, 1);
  assert.equal(health[0].id, 'broken');
  assert.equal(health[0].state, 'degraded');
  session.dispose();
});

function tailSnapshot(plugin, time, pose, touch, seekFirst) {
  const frame = { time, dt: 1 / 60, pose, poseAt: () => pose, touch };
  if (seekFirst) plugin.seek(frame);
  const { body } = plugin.contributeFrame(frame);
  const [tail, clothes] = plugin.buildFrame(frame);
  const neck = body.headPoint(body.pivotX, body.pivotY);
  assert.deepEqual(neck, [body.pivotX + body.dx, body.pivotY + body.dy]);
  assert.ok(tail.order < clothes.order);
  return { positions: [...tail.mesh.positions], indices: tail.mesh.indices };
}

function validateTriangles({ positions, indices }) {
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const [a, b, c] = indices.subarray(triangle, triangle + 3).map((vertex) => vertex * 2);
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    assert.ok(abx * acy - aby * acx > 0, 'A bent tail triangle inverted or collapsed.');
  }
}

function difference(a, b) {
  return Math.max(...a.positions.map((position, i) => Math.abs(position - b.positions[i])));
}

for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
  test(`${form}: the tail bends at both extremes and replays the same pose after a seek`, () => {
    assert.deepEqual(Object.values(rig.layers), ['01.png', '02.png', '03.png', '04.png', '05.png', '06.png']);
    const instance = bodyPlugin.create({ rig });
    const left = tailSnapshot(instance, 1.4, { ...neutral, lean: -1, tail: -1 }, null, true);
    const right = tailSnapshot(instance, 1.4, { ...neutral, lean: 1, tail: 1 }, null, true);
    validateTriangles(left);
    validateTriangles(right);
    for (const time of [2.75, 3.00, 7.75, 8.00]) {
      validateTriangles(tailSnapshot(instance, time, { ...neutral, lean: 1, tail: 1 }, null, true));
    }
    assert.ok(difference(left, right) > 50);
    assert.deepEqual(tailSnapshot(instance, 1.4, { ...neutral, lean: -1, tail: -1 }, null, true), left);
  });

  test(`${form}: poke transfers gradually into the tail and subsides`, () => {
    const touch = { type: 'poke', x: 0.31, y: 0.67, at: 0.5 };
    const observed = bodyPlugin.create({ rig });
    const baseline = bodyPlugin.create({ rig });
    tailSnapshot(observed, 0.5, neutral, touch, true);
    tailSnapshot(baseline, 0.5, neutral, null, true);
    const delta = [];
    let previous;
    for (let i = 1; i <= 180; i += 1) {
      const time = 0.5 + i / 60;
      const next = tailSnapshot(observed, time, neutral, touch, false);
      if (previous) assert.ok(difference(previous, next) < 16);
      previous = next;
      delta.push(difference(next, tailSnapshot(baseline, time, neutral, null, false)));
    }
    assert.ok(delta[0] < 0.3);
    assert.ok(Math.max(...delta) > 20);
    assert.ok(delta.at(-1) < 2);
  });
}
