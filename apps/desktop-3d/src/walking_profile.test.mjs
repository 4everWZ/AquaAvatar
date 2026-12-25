import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {canResumeWalkingForm,selectWalking,selectRestProfile,standingTailBound,WALKING_MODELS,WALKING_PROFILE,CONTACT_PHASE_PROFILE,ROUNDED_CONTACT_PHASE_PROFILE,MATURE_ROUNDED_SHA,walkingModelDigest} from './walking_profile.mjs';
import {createGroundCalibration} from './ground_scale.mjs';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {getGroundNeutralFootCalibration,getWalkingDrapeReadiness} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';

test('passive visits require the native certified normal launch; quality/rate selections do not revoke the same body',()=>{
 const normal={walkingProfile:ROUNDED_CONTACT_PHASE_PROFILE,ordinaryBodyPackage:true,ownDeskCandidate:true,verifying:false};
 assert.equal(selectWalking(normal).ordinaryVisits,true);
 for(const status of [{figureFinish:'skin-contact'},{figureFinish:'skin-contact',idleProfile:null},{figureFinish:'painted',idleProfile:null}])assert.equal(selectWalking({...normal,...status}).ordinaryVisits,true);
 for(const change of [{ordinaryBodyPackage:false},{ordinaryBodyPackage:undefined},{ownDeskCandidate:false},{verifying:true},
   {groundWalkCheck:{mode:'package'}},{walkingProfile:CONTACT_PHASE_PROFILE},{walkingProfile:WALKING_PROFILE}]){
   assert.equal(selectWalking({...normal,...change}).ordinaryVisits,false);
 }
 assert.equal(selectWalking({qCourtesyCandidate:true}).ordinaryVisits,false);
});

test('ordinary walking selection is exact, form-specific and independent of verifier controls',()=>{
  for(const status of [null,{}, {walkingProfile:true}, {walkingProfile:'other'},
    {groundWalkCheck:{mode:'package',form:'mature'}}]){
    const s=selectWalking(status);
    assert.equal(s.ordinary,false);
    assert.equal(s.support,false);
  }
  const ordinary=selectWalking({walkingProfile:WALKING_PROFILE});
  assert.equal(ordinary.ordinary,true);
  assert.equal(ordinary.support,true);
  assert.equal(ordinary.footfall('mature'),true);
  assert.equal(ordinary.footfall('chibi'),false);
  assert.equal(ordinary.qCruiseMode,undefined);
  assert.equal(ordinary.contactPhase('chibi'),false);
  for(const groundWalkCheck of [undefined,{mode:'package',form:'chibi'}]){
    const next=selectWalking({walkingProfile:CONTACT_PHASE_PROFILE,groundWalkCheck});
    for(const form of ['chibi','mature'])assert.equal(next.contactPhase(form),true);
    assert.equal(next.contactPhase('unbound'),false);
    assert.equal(next.footfall('mature'),true);assert.equal(next.footfall('chibi'),false);
  }
  assert.equal(selectWalking({walkingProfile:CONTACT_PHASE_PROFILE,groundWalkCheck:{mode:'baseline',form:'chibi'}}).contactPhase('chibi'),false);
  for(const form of ['chibi','mature']){
    const observed=selectWalking({walkingProfile:WALKING_PROFILE,groundWalkCheck:{mode:'package',form}});
    assert.equal(observed.ordinary,true);
    assert.equal(observed.footfall('mature'),true);
    assert.equal(observed.footfall('chibi'),false);
    assert.equal(observed.qCruiseMode,undefined);
  }
  for(const mode of ['baseline','scale','body','support','footfall','qslow','qstride']){
    const form=mode==='footfall'?'mature':'chibi';
    const control=selectWalking({walkingProfile:WALKING_PROFILE,groundWalkCheck:{mode,form}});
    assert.equal(control.ordinary,false);
    assert.equal(control.support,['support','footfall','qslow','qstride'].includes(mode));
    assert.equal(control.footfall(form),mode==='footfall');
  }
});

test('the grounded Mature tail is bound to the loaded rig, independent of the hand and observer privileges',()=>{
  const m=MATURE_ROUNDED_SHA, pair=ROUNDED_CONTACT_PHASE_PROFILE;
  assert.equal(standingTailBound('mature',m,pair),true);
  const witnessed=selectWalking({anatomicalRestProfile:pair});
  assert.equal(witnessed.ordinary,false);
  assert.equal(standingTailBound('mature',m,witnessed.profile,pair),true);
  for(const args of [['chibi',m,pair],['mature',WALKING_MODELS.mature,pair],
    ['mature',null,pair],['mature',m,null],['mature',m,null,'unregistered'],
    ['mature',m,CONTACT_PHASE_PROFILE,pair]]){
    assert.equal(standingTailBound(...args),false);
  }
});

test('ground measurement is fail closed pending and ignores an old form result',async()=>{
  const replies=[];
  const owner={view:{projectPoint:p=>[.5+p[0],.5]},nav:{setGroundSpan:()=>false},halfWidth:.062};
  const cal=createGroundCalibration(()=>owner,()=>new Promise(resolve=>replies.push(resolve)));
  const old=cal.setRig({ankleWidth:.14,floorZ:0});
  const current=cal.setRig({ankleWidth:.13,floorZ:0});
  assert.equal(cal.verified(),false);
  replies[1]([[2],[.5,1]]);await current;
  // A valid measured span need not differ from the existing span.
  assert.equal(cal.verified(),true);
  replies[0]([[0],[.5,1]]);await old;
  assert.equal(cal.verified(),true);
  const unavailable=cal.refresh();
  assert.equal(cal.verified(),false);
  replies[2]([[0],[.5,1]]);await unavailable;
  assert.equal(cal.verified(),false);
});

test('ordinary engine cannot use unbound or revoked route authority',()=>{
  const engine=createMotionEngine({routeSupportEnabled:true,requireRouteCalibration:true});
  engine.relocate([0,0,0]);
  engine.setIntent({prompt:'walk',spatialTarget:[.6,0,0]});
  assert.equal(engine.requestRestFacing(Math.PI/2),false);
  assert.equal(engine.setRouteSupportFeet(null),false);
  for(let i=0;i<60;i++)assert.equal(engine.step(1/60).routeSupport,undefined);
});

const directory=process.env.AQUA_REVIEW_MODELS;
test('actual Mature to Chibi form-specific route, measured handoff and seated reading',
  {skip:!directory&&'AQUA_REVIEW_MODELS not configured'},()=>{
  const navigationWeights=JSON.parse(fs.readFileSync(path.join(directory,'navigation-policy.json'),'utf8'));
  const m=parseGlbBrowser(fs.readFileSync(path.join(directory,'mature.glb')));
  const q=parseGlbBrowser(fs.readFileSync(path.join(directory,'chibi.glb')));
  const engine=createMotionEngine({navigationWeights,restYaw:0,routeSupportEnabled:true,requireRouteCalibration:true});
  const steps=n=>Array.from({length:n},()=>engine.step(1/60));
  const walk=target=>engine.setIntent({prompt:'慢慢走去看看',urgency:.35,spatialTarget:target});
  engine.relocate([0,0,0]);
  assert(engine.setRouteSupportFeet(getGroundNeutralFootCalibration(m.nodes),undefined,true));
  walk([.8,0,0]);
  assert(steps(130).some(f=>f.routeSupport?.plannedSwing));
  const flying=engine.getState().frame;
  // Form change performs the original relocation and retires the old binding.
  engine.relocate([flying.rootPosition[0],0,flying.rootPosition[2]]);
  assert.equal(engine.setRouteSupportFeet(null),false);
  assert.equal(engine.requestRestFacing(0),false);
  walk([.2,0,0]);
  assert(steps(10).every(f=>!f.routeSupport));
  engine.relocate([0,0,0]);
  let witnesses=0;
  const cal=getGroundNeutralFootCalibration(q.nodes);
  assert.equal(cal.drapeRoots,14);
  assert(engine.setRouteSupportFeet(cal,pose=>{
    witnesses++;
    return getWalkingDrapeReadiness(q.nodes,pose).ready;
  },false));
  walk([.61,0,0]);
  const qRoute=steps(430);
  assert(qRoute.some(f=>f.routeSupport?.settled));
  assert(witnesses>0);
  assert(!qRoute.some(f=>f.routeSupport?.plannedSwing||f.routeSupport?.qCruise));
  // Explicit desk approach can request a real face turn after floor handoff.
  assert(engine.requestRestFacing(0));
  const turn=steps(360);
  assert(turn.some(f=>f.routeSupport?.settled));
  assert(Math.abs(turn.at(-1).rootYaw)<.075);
  const current=()=>[...engine.getState().frame.rootPosition];
  engine.setIntent({prompt:'sit',spatialTarget:current()});
  assert(steps(160).at(-1).activityPose.seated>.9);
  engine.setIntent({prompt:'read',spatialTarget:current()});
  const reading=steps(160).at(-1).activityPose;
  assert(reading.seated>.9&&reading.read>.9);
  engine.relocate([0,.35,0]);
  assert.equal(engine.setRouteSupportFeet(null),false);
  const oldWitnesses=witnesses;
  assert(engine.setRouteSupportFeet(getGroundNeutralFootCalibration(m.nodes),undefined,true));
  engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});
  const landing=steps(360);
  assert.equal(landing.at(-1).locomotion,'ground');
  assert(!landing.some(f=>f.routeSupport?.plannedSwing));
  assert.equal(witnesses,oldWitnesses,'retired Q rig callback survived Mature rebind');
});

test('form reload restores only its own previously granted live permission on a fully committed rig',()=>{
  const saved={granted:true,epoch:3},current={epoch:3,revoked:true,committed:true,live:true,locked:false};
  assert.equal(canResumeWalkingForm(saved,current),true);
  for(const delta of [{epoch:4},{revoked:false},{committed:false},{live:false},{locked:true}])
    assert.equal(canResumeWalkingForm(saved,{...current,...delta}),false);
  assert.equal(canResumeWalkingForm({...saved,granted:false},current),false);
});


test('only the measured Q clears the empty chair; both measured forms have a pelvis-relative reading anchor',()=>{
  for(const [form,sha] of Object.entries(WALKING_MODELS)){
    assert.deepEqual(selectRestProfile(form,sha,{ordinary:true}),{floor:form==='chibi',reading:true,emptyArms:form==='chibi'});
    assert.deepEqual(selectRestProfile(form,'unrelated',{ordinary:true,verifyRead:true,verifyFloor:true}),{floor:false,reading:false,emptyArms:false});
    assert.deepEqual(selectRestProfile(form,sha),{floor:false,reading:false,emptyArms:false});
    assert.deepEqual(selectRestProfile(form,sha,{verifyEmptyArms:true}),{floor:false,reading:false,emptyArms:form==='chibi'});
    assert.deepEqual(selectRestProfile(form,'wrong',{verifyEmptyArms:true}),{floor:false,reading:false,emptyArms:false});
    assert.deepEqual(selectRestProfile(form,sha,{verifyRead:true}),{floor:false,reading:true,emptyArms:false});
    assert.deepEqual(selectRestProfile(form,sha,{verifyFloor:true}),{floor:form==='chibi',reading:false,emptyArms:false});
  }
  assert.deepEqual(selectRestProfile('other',undefined,{ordinary:true}),{floor:false,reading:false,emptyArms:false});
});

test('rounded Mature is a separate contact-phase byte pair, never an old trial or grant',()=>{
  const s=selectWalking({walkingProfile:ROUNDED_CONTACT_PHASE_PROFILE});
  assert.equal(s.ordinary,true);assert.equal(s.contactPhase('mature'),true);assert.equal(s.contactPhase('chibi'),true);
  assert.equal(s.footfall('mature'),true);assert.equal(s.modelDigest('mature'),MATURE_ROUNDED_SHA);
  assert.equal(s.modelDigest('chibi'),WALKING_MODELS.chibi);
  assert.equal(walkingModelDigest(CONTACT_PHASE_PROFILE,'mature'),WALKING_MODELS.mature);
  assert.equal(walkingModelDigest('unknown','mature'),null);assert.equal(s.modelDigest('toString'),null);
  const rounded={ordinary:true,profile:ROUNDED_CONTACT_PHASE_PROFILE};
  assert.deepEqual(selectRestProfile('mature',MATURE_ROUNDED_SHA,rounded),{floor:false,reading:true,emptyArms:false});
  for(const ctx of [{ordinary:true,profile:CONTACT_PHASE_PROFILE},{ordinary:true,profile:WALKING_PROFILE},{verifyRead:true,verifyFloor:true},{ordinary:true,profile:'unknown'}]){
    assert.deepEqual(selectRestProfile('mature',MATURE_ROUNDED_SHA,ctx),{floor:false,reading:false,emptyArms:false});
  }
  const witness={verifyRead:true,verifyReadProfile:ROUNDED_CONTACT_PHASE_PROFILE};
  assert.deepEqual(selectRestProfile('mature',MATURE_ROUNDED_SHA,witness),{floor:false,reading:true,emptyArms:false});
  assert.deepEqual(selectRestProfile('chibi',WALKING_MODELS.chibi,witness),{floor:false,reading:true,emptyArms:false});
  assert.equal(selectRestProfile('mature',MATURE_ROUNDED_SHA,{...witness,verifyRead:false}).reading,false);
  for(const [digest,profile] of [[WALKING_MODELS.mature,ROUNDED_CONTACT_PHASE_PROFILE],[MATURE_ROUNDED_SHA,CONTACT_PHASE_PROFILE],[WALKING_MODELS.mature,'unknown'],['unrecognized',ROUNDED_CONTACT_PHASE_PROFILE]]){
    assert.equal(selectRestProfile('mature',digest,{...witness,verifyReadProfile:profile}).reading,false);
  }
  assert.equal(selectWalking({anatomicalRestProfile:ROUNDED_CONTACT_PHASE_PROFILE}).ordinary,false);
  assert.deepEqual(selectRestProfile('mature',WALKING_MODELS.mature,rounded),{floor:false,reading:false,emptyArms:false});
  assert.deepEqual(selectRestProfile('chibi',WALKING_MODELS.chibi,rounded),{floor:true,reading:true,emptyArms:true});
  assert.equal(selectWalking({walkingProfile:ROUNDED_CONTACT_PHASE_PROFILE,groundWalkCheck:{mode:'support',form:'mature'}}).modelDigest('mature'),null);
  const saved={granted:true,epoch:3},now={epoch:4,revoked:true,committed:true,live:true,locked:false};
  assert.equal(canResumeWalkingForm(saved,now),false);
});

test('heel-support profile binds exact new bytes without expanding old pair',async()=>{
 const {HEEL_CONTACT_PHASE_PROFILE,MATURE_HEEL_SUPPORT_SHA,isMatureRoundedFamilyProfile,roundedMatureBound}=await import('./walking_profile.mjs');
 const profile=HEEL_CONTACT_PHASE_PROFILE,sha=MATURE_HEEL_SUPPORT_SHA,old=ROUNDED_CONTACT_PHASE_PROFILE;
 assert.equal(walkingModelDigest(profile,'mature'),sha);
 assert.equal(walkingModelDigest(profile,'chibi'),WALKING_MODELS.chibi);
 assert.equal(walkingModelDigest(old,'mature'),MATURE_ROUNDED_SHA);
 assert.equal(isMatureRoundedFamilyProfile(old),true);assert.equal(isMatureRoundedFamilyProfile(profile),true);assert.equal(isMatureRoundedFamilyProfile('unknown'),false);
 const status={walkingProfile:profile,ordinaryBodyPackage:true,ownDeskCandidate:true,verifying:false};
 const w=selectWalking(status);assert.equal(w.ordinary,true);assert.equal(w.ordinaryVisits,true);assert.equal(w.contactPhase('mature'),true);assert.equal(w.footfall('mature'),true);
 assert.equal(selectWalking({...status,verifying:true}).ordinaryVisits,false);assert.equal(selectWalking({anatomicalRestProfile:profile}).ordinary,false);
 assert.equal(roundedMatureBound('mature',sha,profile),true);assert.equal(standingTailBound('mature',sha,null,profile),true);
 for(const [digest,requested] of [[sha,old],[MATURE_ROUNDED_SHA,profile],[sha,'unknown'],['unknown',profile],[sha,null]]){
   assert.equal(roundedMatureBound('mature',digest,requested),false);
   assert.equal(selectRestProfile('mature',digest,{ordinary:true,profile:requested}).reading,false);
 }
 assert.equal(roundedMatureBound('mature',sha,old,profile),false);
 assert.equal(selectRestProfile('mature',sha,{ordinary:false,verifyRead:true,verifyReadProfile:profile}).reading,true);
 assert.equal(selectRestProfile('mature',sha,{ordinary:false,verifyRead:false,verifyReadProfile:profile}).reading,false);
});


test('ordinary deformation capabilities are supplied by authored source metadata, not a QA flag or model id',async()=>{
 const {modelDynamics,prepareModelDynamics}=await import('./desktop_model_presentation.mjs');
 const walking=selectWalking({walkingProfile:ROUNDED_CONTACT_PHASE_PROFILE,ordinaryBodyPackage:true,ownDeskCandidate:true,verifying:false});
 const a=prepareModelDynamics({form:'mature',digest:walking.modelDigest('mature'),walking});
 assert.equal(a.cranial,true);assert.equal(a.matureAuthoredRest,true);assert.equal(a.elastic,false);assert.equal(a.cloth,false);
 const s={features:['cranial','caudalElastic','shaftTissue','clothSecondary']};
 const b=modelDynamics(s);
 assert.equal(b.elastic,true);assert.equal(b.shaftTissue,true);assert.equal(b.cloth,true);
 assert.equal(modelDynamics({features:['shaftTissue']}).shaftTissue,false);
 assert.equal(prepareModelDynamics({form:'mature',digest:'wrong',walking}).cranial,false);
 const privateOnly=modelDynamics(null,{privateElastic:true});
 assert.equal(privateOnly.cloth,true);assert.equal(privateOnly.shaftTissue,true);
});
