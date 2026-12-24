import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrateSwingSoles,limitSwingSolePitch} from './sole_clearance.mjs';
import {skinSoleWitness} from './sole_probe.mjs';
import {soften} from './pose_math.mjs';

const matrix=(x=0,y=0,z=0,a=0)=>{
  const c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0,0,c,s,0,0,-s,c,0,x,y,z,1]);
};
function fixture(morph=false){
  // One end of the left shoe is mixed 80:20 between ankle and shin. The
  // other end follows the ankle only. The right shoe is a planted control.
  const pos=new Float32Array([0,-.03,.11, 0,-.029,.09, 0,-.03,-.03, 0,-.029,-.03]);
  const joints=new Uint8Array([1,0,0,0, 1,0,0,0, 3,0,0,0, 3,0,0,0]);
  const weights=new Float32Array([.8,.2,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0]);
  const p={mat:0,pos,joints,weights,idx:new Uint16Array([0,1,2,1,2,3]),
    targets:[{posDelta:new Float32Array([morph ? .001 : 0,0,0])}]};
  const asset={nodes:[{parent:-1},{parent:0},{parent:1},{parent:-1},{parent:3}],
    meshes:[{primitives:[p]}],materials:[{name:'patent shoes'}],
    skins:[{joints:[0,1,2,3,4],ibms:[0,1,2,3,4].map(()=>matrix())}]};
  const legs={L:{indexes:[0,0,1],positions:[[],[],[-.062,0,0]]},R:{indexes:[0,0,3],positions:[[],[],[.062,0,0]]}};
  const swing=soften(.7*.16,.12), world=[matrix(-.062,.034),matrix(-.062,.034,0,swing),
    matrix(-.062,.034,.04,swing),matrix(.062,.034),matrix(.062,.034,.04)];
  const pose={rootYaw:0,rootPosition:[0,0,0],locomotion:'ground',legSwingL:.7,legSwingR:0,
    footContacts:{L:{x:0,y:.004,z:0,planted:false},R:{x:0,y:0,z:0,planted:true}}};
  const actual=s=>{
    const out=[];for(let i=0;i<2;i++){
      const terms=[];for(let k=0;k<4;k++){const w=weights[i*4+k];if(w)terms.push([joints[i*4+k],...pos.slice(i*3,i*3+3).map(v=>v*w),w]);}
      out.push(skinSoleWitness(terms,s)[1]);
    }return Math.min(...out);
  };
  return {asset,legs,world,pose,actual,cal:calibrateSwingSoles(asset,legs)};
}
test('limits an actual crossing using mixed skin weights without moving the ankle or support foot',()=>{
  const {cal,world,pose,actual}=fixture();
  assert.ok(actual(world)<-.001);
  const out=limitSwingSolePitch(cal,world,pose);
  assert.notStrictEqual(out,world);assert.ok(actual(out)>=0 && actual(out)<.00003);
  assert.strictEqual(out[0],world[0]);assert.strictEqual(out[3],world[3]);assert.strictEqual(out[4],world[4]);
  assert.deepEqual(out[1].slice(12),world[1].slice(12));assert.notStrictEqual(out[2],world[2]);
  assert.ok(actual(world)<-.001,'source remains available for the paired observation');
});
test('does not invent support, alter a clear swing or fix penetration caused by something other than swing pitch',()=>{
  const {cal,world,pose}=fixture();
  for(const patch of [{activityPose:{seated:.1}},{activityPose:{read:1}},{tailSupport:true},
    {ownedForearmSupport:{}},{ownedForearmEgress:{}},{locomotion:'airborne'},
    {footContacts:{L:pose.footContacts.L}},{footContacts:{L:{...pose.footContacts.L,planted:true},R:pose.footContacts.R}},
    {footContacts:{L:pose.footContacts.L,R:{...pose.footContacts.R,planted:false}}}]){
    assert.strictEqual(limitSwingSolePitch(cal,world,{...pose,...patch}),world);
  }
  const airborneShoe=world.map(m=>{const copy=m.slice();copy[13]+=.05;return copy;});
  assert.strictEqual(limitSwingSolePitch(cal,airborneShoe,pose),airborneShoe);
  const tooLow=world.map(m=>{const copy=m.slice();copy[13]-=.1;return copy;});
  assert.strictEqual(limitSwingSolePitch(cal,tooLow,pose),tooLow);
});
test('unmeasured position morph or missing leg binding bypasses the calibrated floor correction',()=>{
  const {asset,legs}=fixture(true);
  assert.equal(calibrateSwingSoles(asset,legs),null);
  assert.equal(calibrateSwingSoles(asset,null),null);
});
