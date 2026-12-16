import assert from 'node:assert/strict';
import test from 'node:test';
import { hairPhysics } from './cubism-hair.mjs';

test('emits self-consistent Cubism v3 metadata and a fresh JSON object', () => {
  const physics = hairPhysics();
  const { Version, Meta, PhysicsSettings } = physics;
  assert.equal(Version, 3);
  assert.equal(Meta.PhysicsSettingCount, PhysicsSettings.length);
  assert.deepEqual(Meta.PhysicsDictionary.map(({ Id }) => Id), PhysicsSettings.map(({ Id }) => Id));

  for (const [count, entries] of [
    ['TotalInputCount', 'Input'],
    ['TotalOutputCount', 'Output'],
    ['VertexCount', 'Vertices'],
  ]) {
    assert.equal(Meta[count], PhysicsSettings.flatMap(setting => setting[entries]).length);
  }

  assert.deepEqual(JSON.parse(JSON.stringify(physics)), physics);
  PhysicsSettings[0].Input[0].Weight = 0;
  assert.ok(hairPhysics().PhysicsSettings[0].Input[0].Weight > 0);
});

test('wires the three driven hair parameters and separates their pendulum dynamics', () => {
  const { PhysicsSettings } = hairPhysics();
  const outputs = PhysicsSettings.flatMap(({ Output }) => Output);
  assert.deepEqual(outputs.map(({ Destination }) => Destination.Id), [
    'ParamHairFront', 'ParamHairBack', 'ParamAhoge',
  ]);
  const timings = [];

  for (const { Input, Output, Vertices, Normalization } of PhysicsSettings) {
    assert.deepEqual(Input.map(({ Source, Type, Reflect }) => [Source.Id, Type, Reflect]), [
      ['ParamAngleX', 'X', true],
      ['ParamAngleZ', 'Angle', true],
      ['ParamBodyAngleX', 'X', true],
    ]);
    assert.ok(Input.every(({ Source, Weight }) => Source.Target === 'Parameter' && Weight > 0));
    assert.equal(Input[0].Weight + Input[2].Weight, 100);
    assert.equal(Input[1].Weight, 100);
    assert.equal(Output.length, 1);
    const [strand] = Output;
    assert.equal(strand.Destination.Target, 'Parameter');
    assert.equal(strand.Type, 'Angle');
    assert.equal(strand.Reflect, true);
    assert.equal(strand.Weight, 100);
    assert.ok(strand.Scale > 0);
    assert.equal(Vertices[0].Radius, 0);
    assert.ok(strand.VertexIndex > 0 && strand.VertexIndex < Vertices.length);
    const { Radius, Mobility, Delay, Acceleration } = Vertices[strand.VertexIndex];
    assert.ok(Radius > 0 && Mobility > 0 && Mobility < 1 && Delay > 0 && Acceleration > 0);
    timings.push([Radius, Mobility, Delay, Acceleration].join(','));
    for (const { Minimum, Default, Maximum } of Object.values(Normalization)) {
      assert.equal(Default, 0);
      assert.ok(Maximum > 0);
      assert.equal(Minimum, -Maximum);
    }
  }

  assert.equal(new Set(timings).size, PhysicsSettings.length);
});
