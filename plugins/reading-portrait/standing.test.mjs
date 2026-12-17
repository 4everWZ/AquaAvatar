import test from 'node:test';
import assert from 'node:assert/strict';
import { dafeiyuCharacter } from '../../characters/dafeiyu/index.mjs';
import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { standingBodyPlugin } from './standing.mjs';

test('desktop standing plates share one translation and both flukes stay planted and visible', () => {
  const rig = dafeiyuCharacter.forms.mature;
  const images = { '01': { id: 'fin' }, '03': { id: 'torso' } };
  const crops = {};
  function createCanvas(width, height) {
    const canvas = { width, height, getContext: () => ({
      drawImage(image, x, y) { crops[image.id] = { x: -x, y: -y, canvas }; },
      getImageData() { return { data: [0, 0, 0, 255] }; },
    }) };
    return canvas;
  }
  assert.throws(() => standingBodyPlugin.create({ form: 'q', rig, images, createCanvas }), /Mature/);
  const session = new PluginSession(new PluginRegistry([standingBodyPlugin]),
    { form: 'mature', rig, images, createCanvas });
  let rest;
  let maxBend = 0;
  for (let i = 0; i < 60; i++) {
    const frame = {
      time: i / 10, pose: { yaw: 1, turn: -1, pitch: 1, lean: -1, blink: 0.4 },
      contact: i ? { x: 1200, y: 2280 } : { x: 430, y: 265 },
    };
    const draws = [];
    session.render(frame, { draw: command => draws.push(command) });
    assert.equal(session.health()[0].state, 'healthy');
    assert.deepEqual(draws.map(d => d.layer), ['01', '03']);
    assert.deepEqual(frame.pose, { yaw: 0, turn: 0, pitch: 0, lean: 0, blink: 0.4 });
    assert.equal(frame.contact.type, i ? 'tail' : 'pet');
    assert.equal(frame.contact.side, i ? 1 : -1);
    const [fin, torso] = draws;
    const { headPoint, collarPoint, dx } = frame.body;
    assert.equal(torso.mesh.positions[0], crops.torso.x + dx);
    assert.deepEqual(headPoint(...rig.body.neck), [rig.body.neck[0] + dx, rig.body.neck[1]]);
    assert.deepEqual(collarPoint(...rig.body.neck), headPoint(...rig.body.neck));
    rest ??= torso.mesh.positions.slice();
    assert.deepEqual(torso.mesh.positions, rest);
    const pos = fin.mesh.positions;
    for (let k = 0; k < pos.length; k += 4) {
      const [left, y, right, y2] = pos.subarray(k, k + 4);
      const bend = left - (crops.fin.x + dx);
      assert.ok(left > rig.bounds[0] && right < rig.bounds[2]);
      assert.ok(Math.abs(right - left - fin.source.width) < 0.001);
      assert.equal(y, y2);
      if (y < 1350 || y > 2350) assert.equal(bend, 0);
      maxBend = Math.max(maxBend, Math.abs(bend));
    }
  }
  assert.ok(maxBend > 5 && maxBend < 16);
  session.dispose();
  assert.equal(crops.torso.canvas.width + crops.fin.canvas.width, 0);
});
