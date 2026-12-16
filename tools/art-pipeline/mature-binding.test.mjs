import assert from 'node:assert/strict';
import test from 'node:test';
import { compile, warp } from './mature-binding.mjs';
import { checkWinding,register } from './landmark-warp.mjs';
import { headGuides } from './head-guides.mjs';
import { shoulderGuides } from './shoulder-guides.mjs';
import { panels, panel } from './face-guides.mjs';

test('all 7 drawings own both range endpoints, including the occluded side', () => {
  for (const [i,name] of panels.entries()) {
    assert.equal(headGuides[name].length,49);
    assert.equal(shoulderGuides[name].length,45);
    assert.equal(panel(i).eyes.length, i===0 || i===6 ? 1 : 2);
    for (const part of ['Locks','Skin','Rear','Torso']) {
      const id=part+i;
      const mesh={points:[[0,320,180],[1,300,200],[2,300,180]],triangles:[[0,0,1,2]]};
      const {poses}=compile({[id]:mesh});
      const axis=part==='Torso'?'ParamBodyAngleX':'ParamAngleX';
      for (const x of [-30,0,30,panel(i).yaw]) {
        const bound=poses[id].filter(({key})=>key[axis]===x);
        assert.ok(bound.length);
        assert.ok(bound.every(({opacity})=>opacity===Number(x===panel(i).yaw)));
      }
    }
  }
});

test('the crown turns about the neck while the bottom edge stays level and swings', () => {
  const pose={ParamAngleX:0,ParamHairBack:0,ParamAngleZ:25};
  const theta=-25*Math.PI/180;
  const crown=warp('Rear3',pose,320,180);
  assert.ok(Math.abs(crown[0]-(320+245*Math.sin(theta)))<1e-6);
  assert.ok(Math.abs(crown[1]-(425-245*Math.cos(theta)))<1e-6);
  assert.deepEqual(warp('Rear3',pose,100,630),[100,630]);
  const wind={...pose,ParamHairBack:1};
  assert.deepEqual(warp('Rear3',wind,320,180),crown);
  assert.ok(warp('Rear3',wind,100,630)[0]>122);
});

test('the brooch and the centre button have different trajectories in side view',()=>{
  const field=register(shoulderGuides.front,shoulderGuides.left,.11);
  const [pin]=field(250,467),[button]=field(250,596);
  assert.ok(Math.abs(pin+27)<3);
  assert.ok(button<pin-30);
});

test('the far eye passes behind the fringe before reaching the profile',()=>{
  for(const [id,side,yaw] of [['EyeR1','R',-1],['EyeL5','L',1]]) {
    const mesh={points:[[0,201,340]],triangles:[]};
    const {poses}=compile({[id]:mesh});
    const open=poses[id].filter(({key})=>key['ParamEye'+side+'Open']===1);
    assert.ok(open.some(({key,opacity})=>key.ParamAngleX===20*yaw&&opacity===1));
    assert.ok(open.every(({key,opacity})=>key.ParamAngleX*yaw<25||opacity===0));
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
