import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createMotionEngine} from './index.mjs';
import {createFootfallPlanner} from './footfall_planner.mjs';
import {parseGlbBrowser} from '../aqua-avatar-runtime/src/preview_gl.mjs';
import {getGroundNeutralFootCalibration} from '../aqua-avatar-runtime/src/pose_rotations.mjs';

const dir=process.env.AQUA_REVIEW_MODELS,actual={skip:dir?false:'requires the actual isolated Mature GLB and motion weights'};
const sides=['L','R'],dt=1/60;
function run(measured,{goal=[.75,0,0],redirect,cancelAt}={}){
  const a=parseGlbBrowser(fs.readFileSync(path.join(dir,'mature.glb')));
  const cal=getGroundNeutralFootCalibration(a.nodes),weights=JSON.parse(fs.readFileSync(path.join(dir,'navigation-policy.json')));
  assert.ok(Math.abs(cal.legs.L.ankle[2]-cal.legs.R.ankle[2])>.085);
  const e=createMotionEngine({navigationWeights:weights,autoBlink:false,routeSupportEnabled:true,restYaw:0,horizontalNavigationLimit:64});
  assert.equal(e.setRouteSupportFeet(cal,undefined,measured),true);
  e.relocate([0,0,0]);e.setIntent({prompt:'idle',spatialTarget:[0,0,0]});
  for(let i=0;i<100;i++)e.step(dt);
  const walk=t=>e.setIntent({prompt:'慢慢走去看看',urgency:.35,mood:'curious',spatialTarget:t});
  let target=goal;walk(target);
  let previous=null,memo=null,settled=null,wasChanged=false,commits=0;
  const travel=[],replant=[];let turnWithChart=0,inherited=0,previousSupport=null,brakeCommitted=0;
  for(let i=0;i<850;i++){
    const f=e.step(dt),support=f.routeSupport,air=sides.filter(s=>!f.footContacts[s].planted);
    assert.ok(air.length<=1,'lost both ground contacts');
    assert.ok(!support?.failed,support?.failure);
    const swinging=air[0]??null,plan=support?.plannedSwing;
    if(support?.phase==='turn'&&support.turnFeet)turnWithChart++;
    // Check at the boundary while the same foot remains airborne; selecting
    // the next action must not reset the rig's actual ankle coordinate chart.
    if(swinging&&previous===swinging&&previousSupport?.phase==='turn'&&support?.phase==='travel'){
      if(measured){assert.ok(support.turnFeet&&previousSupport.turnFeet);inherited++;}
      else assert.equal(support.turnFeet,undefined);
    }
    if(support?.phase==='brake'&&plan&&previousSupport?.plannedSwing?.side===plan.side){
      assert.deepEqual(plan.target,previousSupport.plannedSwing.target);brakeCommitted++;
    }
    previousSupport=support;
    if(swinging&&swinging!==previous&&support?.phase==='travel')travel.push(i);
    if(swinging&&swinging!==previous&&support?.phase==='settle')replant.push(i);
    if(plan&&swinging&&plan.side===swinging){
      if(memo&&memo.side===swinging&&previous===swinging){
        assert.deepEqual(plan.target,memo.target,'recomputed the landing of an in-flight foot');
        assert.equal(plan.duration,memo.duration);
      }else commits++;
      memo={side:plan.side,target:[...plan.target],duration:plan.duration};
    }else memo=null;
    previous=swinging;
    if(!wasChanged&&support?.phase==='travel'&&Math.hypot(f.rootPosition[0],f.rootPosition[2])>(cancelAt??.24)){
      if(cancelAt!=null&&swinging){
        const at=[f.rootPosition[0],0,f.rootPosition[2]];assert.ok(e.interruptGroundRoute(at));target=at;wasChanged=true;
      }else if(redirect){target=redirect;walk(target);wasChanged=true;}
    }
    if(support?.settled){settled=f;break;}
  }
  assert.ok(settled,'did not settle');assert.ok(wasChanged||(!redirect&&cancelAt==null));
  assert.ok(Math.hypot(settled.rootPosition[0]-target[0],settled.rootPosition[2]-target[2])<.0021);
  assert.ok(sides.every(s=>settled.footContacts[s].planted));
  return {travel,replant,commits,turnWithChart,inherited,brakeCommitted};
}
test('no measured planning without actual finite leg geometry',()=>{assert.equal(createFootfallPlanner({half:.062,pivot:[0,0],scale:1}),null);});
test('Mature commits alternate floor landings and avoids the extra stop step on a straight walk',actual,()=>{
  const original=run(false),candidate=run(true);
  assert.equal(original.commits,0);assert.ok(candidate.commits>=4);
  assert.equal(original.turnWithChart,0);assert.ok(candidate.turnWithChart>0&&candidate.inherited>0,'no measured airborne turn-to-travel handoff exercised');
  assert.ok(candidate.travel.length<original.travel.length);assert.ok(candidate.replant.length<original.replant.length);
  const interval=xs=>[...xs.slice(1).map((x,i)=>x-xs[i])].sort((a,b)=>a-b)[Math.floor((xs.length-1)/2)];
  assert.ok(interval(candidate.travel)>=interval(original.travel)+5);
});
test('measured plans safely release to the normal floor owner on diagonal, opposite retarget and explicit stop in swing',actual,()=>{
  for(const options of [{goal:[.58,0,.31]},{goal:[.75,0,0],redirect:[-.30,0,.25]},{goal:[.75,0,0],cancelAt:.24}])run(true,options);
});
