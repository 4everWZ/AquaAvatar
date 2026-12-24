import test from 'node:test';
import assert from 'node:assert/strict';
import {createGroundedGait} from './grounded_gait.mjs';

const ground={grounded:true,requestedSpeed:.35}, dt=1/60;
function pose(support='L',speed=.35) {
  const s=support==='L'?-1:1;
  return {locomotion:'ground',activityPose:{},rootVelocity:[0,0,speed],rootYaw:0,rootPosition:[0,0,0],
    footReferenceHalfWidth:.062,kneeBendL:.25,kneeBendR:.25,chestYaw:0,headYaw:0,armPitchL:0,armPitchR:0,
    footContacts:{L:{x:-.062,y:support==='L'?0:.015,z:s*.07,planted:support!=='R'},
                  R:{x:.062,y:support==='R'?0:.015,z:-s*.07,planted:support!=='L'}}};
}
test('the load follows actual stance and swing; camera/world targets are not translated by the overlay',()=>{
  for(const [side,sign] of [['L',-1],['R',1]]) {
    const g=createGroundedGait(), input=pose(side);let v;
    for(let i=0;i<30;i++)v=g.step(input,dt,ground);
    assert.equal(v.groundedGait.support,side);
    assert.ok(v.groundedGait.lateral*sign>.008&&v.groundedGait.compression<0);
    assert.equal(v.chestYaw,-v.headYaw);
    assert.equal(v.footContacts,input.footContacts);assert.equal(v.rootPosition,input.rootPosition);
    assert.ok(v.armPitchL*v.armPitchR<0);
  }
});
test('rest, sitting, lost support, a long draw gap and swimming do not run a secondary walk cycle',()=>{
  const rest={...pose(),rootVelocity:[0,0,0]};rest.footContacts.R.planted=true;rest.footContacts.R.y=0;
  const g=createGroundedGait();
  assert.equal(g.step(rest,dt,{grounded:true,requestedSpeed:0}),rest);
  for(const [p,t,opts] of [
    [{...pose(),activityPose:{read:1}},dt,ground],[{...pose(),tailSupport:true},dt,ground],
    [{...pose(),locomotion:'swim'},dt,ground],[pose(),.2,ground],[pose(),dt,{grounded:false}],
    [{...pose(),footContacts:{L:{planted:false},R:{planted:false}}},dt,ground]]){
    g.step(pose(),dt,ground);assert.equal(g.step(p,t,opts),p);assert.equal(g.step(rest,dt,{grounded:true,requestedSpeed:0}),rest);
  }
});
