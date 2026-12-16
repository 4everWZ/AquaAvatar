import assert from 'node:assert/strict';
import test from 'node:test';
import { checkWinding, combinations, opacity, point, shapes } from './mature-binding.mjs';

test('yaw keeps the portrait meshes opaque from end to end', () => {
  for (const id of ['Cheeks','Cascade','Fringe','Ahoge','Mouth','Shoulders']) {
    for (const key of combinations(shapes[id])) assert.equal(opacity(id,key),1);
  }
  for (const suffix of ['East','West']) {
    const sign = suffix === 'East' ? 1 : -1;
    assert.equal(opacity('Fin'+suffix,{ParamAngleX:sign*30}),0);
    assert.equal(opacity('Behind'+suffix,{ParamAngleX:sign*30}),1);
  }
});

test('the head can move without the collar, and each loose end can move relative to its root', () => {
  const pose = { ParamAngleX: 30, ParamBodyAngleX: 0, ParamAngleZ: 0 };
  const xy = [320,480];
  assert.deepEqual(point('Shoulders',...xy,pose),xy);
  assert.ok(point('Cheeks',320,360,pose)[0] > 390);
  for (const [id, param, start, end] of [
    ['Ahoge','ParamAhoge',[332,121],[165,138]],
    ['Cascade','ParamHairBack',[320,180],[120,625]],
    ['Fringe','ParamHairFront',[320,120],[200,585]],
  ]) {
    const move = (p,v) => point(id,...p,{...pose,[param]:v})[0];
    assert.equal(move(start,1), move(start,-1));
    assert.ok(move(end,1) - move(end,-1) > 20);
  }
});

test('authoring rejects collapsed or inverted triangles even at compound keys', () => {
  const points=[[0,0,0],[1,1,0],[2,0,1]];
  const validate = dx => checkWinding('Fringe',points,[[0,0,1,2]],[{
    key:{ParamAngleX:30,ParamHairFront:1},positions:[[0,0,0],[1,dx,0],[2,0,0]],
  }]);
  assert.doesNotThrow(()=>validate(-.8));
  assert.throws(()=>validate(-1),/Fold in Fringe/);
  assert.throws(()=>validate(-2),/Fold in Fringe/);
});
