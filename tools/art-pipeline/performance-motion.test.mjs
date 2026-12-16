import test from 'node:test';
import assert from 'node:assert/strict';
import { createPerformance, demoTarget, duration } from '../../plugins/multiview/performance.mjs';
import { performanceMotion } from './performance-motion.mjs';
import { axes } from './mature-binding.mjs';
import { hairPhysics } from './cubism-hair.mjs';

test('native pendulums have exclusive ownership of their output parameters', () => {
  const physics = hairPhysics();
  const { Curves } = performanceMotion();
  const outputs = physics.PhysicsSettings.flatMap(group => group.Output.map(o => o.Destination.Id));
  assert.deepEqual([...outputs, ...Curves.map(c => c.Id)].sort(), Object.keys(axes).sort());
});

const bounds = {
  ParamAngleX: [-30, 30], ParamAngleZ: [-25, 25], ParamBodyAngleX: [-30, 30],
  ParamEyeBallX: [-1, 1], ParamEyeLOpen: [0, 1], ParamEyeROpen: [0, 1],
  ParamMouthOpenY: [0, 1], ParamEyeSmile: [0, 1],
};

test('the serialized performance has complete bounded linear curves and correct point counts', () => {
  const { Version, Meta, Curves, UserData } = JSON.parse(JSON.stringify(performanceMotion()));
  assert.equal(Version, 3);
  assert.equal(Meta.Duration, duration);
  assert.equal(Meta.Fps, 60);
  assert.equal(Meta.Loop, true);
  assert.equal(Meta.CurveCount, Curves.length);
  assert.equal(Meta.UserDataCount, UserData.length);
  assert.deepEqual(Curves.map(c => c.Id).sort(), Object.keys(bounds).sort());
  let total = 0;
  for (const { Target, Id, Segments } of Curves) {
    const [low, high] = bounds[Id];
    assert.equal(Target, 'Parameter');
    assert.equal(Segments[0], 0);
    assert.equal(Segments.at(-2), duration);
    assert.equal(Segments.at(-1), Segments[1]);
    let maxStep = 0;
    for (let i = 2; i < Segments.length; i += 3) {
      const [type, time, value] = Segments.slice(i, i + 3);
      assert.equal(type, 0);
      assert.ok(time > Segments[i - 2]);
      assert.ok(value >= low && value <= high);
      maxStep = Math.max(maxStep, Math.abs(value - Segments[i - 1]));
      total++;
    }
    assert.ok(maxStep > 0 && maxStep < .3 * (high - low), Id);
  }
  assert.equal(total, Meta.TotalSegmentCount);
  assert.equal(total + Curves.length, Meta.TotalPointCount);
});

test('export samples match the live controller at every frame, including the loop seam', () => {
  const { Meta, Curves } = performanceMotion();
  const preview = createPerformance();
  for (let frame = 0; frame <= duration * Meta.Fps; ++frame) {
    const t = frame / Meta.Fps;
    const sample = preview.advance(demoTarget(t), frame ? 1 / Meta.Fps : 0);
    for (const { Id, Segments } of Curves) {
      assert.equal(Segments[3 * frame], t);
      const tolerance = t === duration ? .001 : 1e-6;
      assert.ok(Math.abs(Segments[3 * frame + 1] - sample[Id]) <= tolerance, Id);
    }
  }
});
