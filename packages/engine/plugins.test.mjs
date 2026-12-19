import assert from 'node:assert/strict';
import test from 'node:test';
import { makeGridMesh } from './mesh.mjs';
import { PluginRegistry, PluginSession } from './plugins.mjs';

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
