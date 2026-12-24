import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {createHash} from 'node:crypto';
import {createMotionEngine} from './index.mjs';
import {qCruiseCalibration} from './q_cruise.mjs';
import {validNativeWalkPreset} from '../../apps/desktop-3d/src/check_native_walk.mjs';
import {parseGlbBrowser} from '../aqua-avatar-runtime/src/preview_gl.mjs';
import {getGroundNeutralFootCalibration,getWalkingDrapeReadiness} from '../aqua-avatar-runtime/src/pose_rotations.mjs';
import {combinedDeskModelSha} from '../aqua-avatar-runtime/src/desk_candidate.mjs';
const dir=process.env.AQUA_REVIEW_MODELS,actual={skip:dir?false:'requires the isolated signed Q / Mature actual GLBs and motion weights'};
const dt=1/60,sides=['L','R'],trialModes=['qslow','qstride'];
const preset=(mode,form='chibi',mirror=false)=>({mode,form,seed:mirror?1:0,start:mirror?[.6,1]:[.4,1],target:mirror?[.4,1]:[.6,1],figureFinish:'painted',deskHandoff:false});
test('only the two Q presets use the mirrored fixed route; desk remains exact support',()=>{
 for(const mode of trialModes){
  for(const mirror of [false,true])assert.equal(validNativeWalkPreset(preset(mode,'chibi',mirror)),true);
  assert.equal(validNativeWalkPreset(preset(mode,'mature')),false);
  assert.equal(validNativeWalkPreset({...preset(mode),deskHandoff:true}),false);
  assert.equal(validNativeWalkPreset({...preset(mode),target:[.61,1]}),false);
 }
 assert.equal(validNativeWalkPreset(preset('unknown')),false);
 assert.equal(validNativeWalkPreset(preset('support','bad')),false);
 assert.equal(validNativeWalkPreset({...preset('support'),deskHandoff:true}),true);
 assert.equal(validNativeWalkPreset({...preset('support','chibi',true),deskHandoff:true}),false);
 assert.equal(validNativeWalkPreset({...preset('support'),deskHandoff:true,figureFinish:'skin-contact'}),false);
 assert.equal(validNativeWalkPreset(preset('footfall','mature')),true);
 assert.equal(validNativeWalkPreset(preset('footfall')),false);
});
let cache;
function assets(){if(cache)return cache;const q=fs.readFileSync(path.join(dir,'chibi.glb')),m=fs.readFileSync(path.join(dir,'mature.glb'));
 assert.equal(createHash('sha256').update(q).digest('hex'),combinedDeskModelSha,'not the measured signed Q');
 const Q=parseGlbBrowser(q),M=parseGlbBrowser(m),normal=getGroundNeutralFootCalibration(Q.nodes),cal=getGroundNeutralFootCalibration(Q.nodes,undefined,Q),mature=getGroundNeutralFootCalibration(M.nodes);
 return cache={Q,M,normal,cal,mature,weights:JSON.parse(fs.readFileSync(path.join(dir,'navigation-policy.json')))};
}
function engine(mode){const {weights}=assets();return createMotionEngine({navigationWeights:weights,autoBlink:false,routeSupportEnabled:true,restYaw:0,horizontalNavigationLimit:64,qCruiseMode:mode});}
const witness=f=>getWalkingDrapeReadiness(assets().Q.nodes,f).ready;
test('actual Q measures low material chord once on demand; Mature and bad registrations are rejected',actual,()=>{
 const {Q,M,normal,cal,mature}=assets();assert.ok(cal&&normal&&mature);assert.equal(normal.qSoleChordM,undefined);assert.ok(Math.abs(cal.qSoleChordM-.1064606563)<1e-6);assert.equal(getGroundNeutralFootCalibration(M.nodes,undefined,M),null);assert.equal(getGroundNeutralFootCalibration(Q.nodes,undefined,M),null);
 assert.ok(qCruiseCalibration(cal));assert.equal(qCruiseCalibration(normal),null);assert.equal(qCruiseCalibration({...cal,qSoleChordM:NaN}),null);assert.equal(qCruiseCalibration({...mature,qSoleChordM:cal.qSoleChordM}),null);
 const broken={...cal,legs:{...cal.legs,L:{...cal.legs.L,hip:[NaN,0,0]}}};
 for(const mode of trialModes){assert.equal(engine(mode).setRouteSupportFeet(normal,witness),false);assert.equal(engine(mode).setRouteSupportFeet(broken,witness),false);assert.equal(engine(mode).setRouteSupportFeet(mature,undefined),false);assert.equal(engine(mode).setRouteSupportFeet(cal,witness,true),false);assert.equal(engine(mode).setRouteSupportFeet(cal,witness),true);}
 assert.equal(engine('unknown').setRouteSupportFeet(cal,witness),false);
});
const intent=t=>({prompt:'慢慢走去看看',urgency:.35,mood:'curious',spatialTarget:t,gazeTarget:[t[0],.49,t[2]]});
function init(mode,sign=1){const {cal,normal}=assets(),e=engine(mode),start=[-.30516765*sign,0,0],target=[-start[0],0,0];assert.ok(e.setRouteSupportFeet(mode?cal:normal,witness));e.relocate(start);e.setIntent({prompt:'idle',spatialTarget:start});for(let t=0;t<60;t++)e.step(dt);e.setIntent(intent(target));return {e,start,target};}
function run(mode,sign){const {e,start,target}=init(mode,sign),onsets=[],moves=[],swings=[];let firstMove=null,firstLift=null,arrive=null,last=null,settled=null,n=0,commit=null;for(let t=0;t<540;t++){
 const f=e.step(dt),s=f.routeSupport,air=sides.find(k=>!f.footContacts[k].planted);assert.ok(sides.some(k=>f.footContacts[k].planted));assert.ok(!s?.failed,s?.failure);
 if(firstLift===null&&air)firstLift=t;if(firstMove===null&&Math.hypot(f.rootPosition[0]-start[0],f.rootPosition[2])>.002)firstMove=t;if(arrive===null&&Math.hypot(f.rootPosition[0]-target[0],f.rootPosition[2])<=.002)arrive=t;
 if(previousAir(last)!==air&&air&&s?.phase==='travel')onsets.push({t,side:air});
 if(s?.phase==='travel'){
  if(mode)assert.equal(s.qCruise?.mode,mode);else assert.equal(s.qCruise,undefined);
  if(s.plannedSwing){assert.equal(mode,'qstride');n++;const plan=s.plannedSwing;if(commit&&previousAir(last)===air&&air===plan.side&&commit.side===air){assert.deepEqual(plan.target,commit.target);assert.equal(plan.duration,commit.duration);}commit={...plan,target:[...plan.target]};}else commit=null;
 }
 if(s?.phase==='turn'||s?.phase==='brake')assert.equal(s.plannedSwing,undefined,'Q must not use the Mature turn owner');
 if(s?.settled){settled=t;assert.ok(sides.every(k=>f.footContacts[k].planted));assert.ok(Math.hypot(f.rootPosition[0]-target[0],f.rootPosition[2]-target[2])<.0021);break;}last=f;
 }
 assert.notEqual(settled,null);const steps=onsets.slice(1).map((x,i)=>x.t-onsets[i].t).sort((a,b)=>a-b);return {firstMove,firstLift,arrive,settled,n,interval:steps[Math.floor(steps.length/2)]};}
function previousAir(f){return f?sides.find(k=>!f.footContacts[k].planted):null;}
test('actual two independent Q modes preserve start and route, stride differs only in travel plan',actual,()=>{
 for(const sign of [1,-1]){const base=run(undefined,sign),slow=run('qslow',sign),stride=run('qstride',sign);
  assert.equal(base.firstLift,slow.firstLift);assert.equal(slow.firstLift,stride.firstLift);assert.equal(base.firstMove,slow.firstMove);assert.equal(slow.firstMove,stride.firstMove);
  assert.ok(Math.abs(slow.arrive-stride.arrive)<=1);assert.ok(slow.arrive>base.arrive);assert.equal(slow.n,0);assert.ok(stride.n>10);assert.ok(stride.interval>=slow.interval+5);
 }
});
test('actual Q cancel while the planned foot is airborne retires the old plan, then replacement starts',actual,()=>{
 const {e}=init('qstride');let f,at=null;for(let t=0;t<240;t++){f=e.step(dt);if(t>75&&f.routeSupport?.plannedSwing&&sides.some(k=>!f.footContacts[k].planted)){at=[f.rootPosition[0],0,f.rootPosition[2]];break;}}assert.ok(at);assert.ok(e.interruptGroundRoute(at));let settled=false;
 for(let t=0;t<360;t++){f=e.step(dt);assert.equal(f.routeSupport?.plannedSwing,undefined);assert.ok(!f.routeSupport?.failed);assert.ok(Math.hypot(f.rootPosition[0]-at[0],f.rootPosition[2]-at[2])<1e-6);if(f.routeSupport?.settled){settled=true;break;}}
 assert.ok(settled&&sides.every(k=>f.footContacts[k].planted));const goal=[at[0],0,at[2]+.25];e.setIntent(intent(goal));let firstMove=null,firstLift=null,done=false;
 for(let t=0;t<600;t++){f=e.step(dt);assert.ok(!f.routeSupport?.failed);if(firstLift===null&&sides.some(k=>!f.footContacts[k].planted))firstLift=t;if(firstMove===null&&Math.hypot(f.rootPosition[0]-at[0],f.rootPosition[2]-at[2])>.002)firstMove=t;if(f.routeSupport?.settled){done=true;break;}}
 assert.ok(done&&firstLift!==null&&firstLift<18&&firstMove!==null&&firstMove<90);assert.ok(Math.hypot(f.rootPosition[0]-goal[0],f.rootPosition[2]-goal[2])<.0021);
});
