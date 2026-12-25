// Private measured candidate: only complete quiet frames use bounded paired body steps / 30Hz draw.
// Admission evidence is deliberately separate from the simulation clock. A late
// poll may never restore a revoked/unknown fact. No pointer sample is inferred.
import {WALKING_PROFILE,WALKING_MODELS,ROUNDED_CONTACT_PHASE_PROFILE,HEEL_CONTACT_PHASE_PROFILE,walkingModelDigest} from './walking_profile.mjs';
export const DUAL_IDLE_PROFILE='qm-quiet-30hz';
export const ROUNDED_DUAL_IDLE_PROFILE='qm-quiet-30hz-mature-rounded';
export const HEEL_DUAL_IDLE_PROFILE='qm-quiet-30hz-mature-heel-support';
export function idleModelDigest(policy,form){
 if(policy==='q-quiet-30hz'&&form==='chibi')return WALKING_MODELS.chibi;
 if(policy===DUAL_IDLE_PROFILE&&Object.hasOwn(WALKING_MODELS,form))return WALKING_MODELS[form];
 if(policy===ROUNDED_DUAL_IDLE_PROFILE)return walkingModelDigest(ROUNDED_CONTACT_PHASE_PROFILE,form);
 if(policy===HEEL_DUAL_IDLE_PROFILE)return walkingModelDigest(HEEL_CONTACT_PHASE_PROFILE,form);
 return null;
}
const POINTER_VALID_MS=200; // Existing 45ms probe; bounded even if a later routing IPC hangs.
export function createIdleAdmission(){
 let revision=0,quietAt=null,quietScope=null,pointer=null,pointerAt=null,lastPointerStart=-Infinity;
 function revoke(){revision++;quietAt=quietScope=null;pointer=null;pointerAt=null;lastPointerStart=-Infinity;}
 return {
   invalidate:revoke,
   reset:revoke,
   ticket(){return revision;},
   observe(ticket,busy,sent,received,scope=null){
     if(ticket!==revision)return false;
     quietAt=busy===false&&Number.isFinite(sent)&&received>=sent&&received-sent<=2000?sent:null;
     quietScope=quietAt===null?null:scope;
     return quietAt!==null;
   },
   pointer(ticket,near,started,received){
     if(ticket!==revision||Number.isFinite(started)&&started<lastPointerStart)return false;
     if(Number.isFinite(started))lastPointerStart=started;
     const fresh=Number.isFinite(started)&&Number.isFinite(received)&&received>=started&&received-started<=POINTER_VALID_MS;
     pointer=fresh&&typeof near==='boolean'?near:null;
     pointerAt=pointer===null?null:started;
     return pointer===false;
   },
   busy(now,scope=null){
     return quietScope!==scope||pointer!==false||pointerAt===null||quietAt===null||!Number.isFinite(now)
       ||now<pointerAt||now-pointerAt>POINTER_VALID_MS||now<quietAt||now-quietAt>2500;
   },
   state(){return {pointer,pointerAt,quietAt,revision};}
 };
}
// Consume the elapsed since the last draw, split into at most
// two bounded steps. Cadence already exits on a long RAF gap; accumulated
// elapsed from skipped callbacks may legitimately exceed one 50ms step.
export function pairedBodyDts(elapsed){
 if(!(elapsed>0&&Number.isFinite(elapsed)))return [];
 const dt=Math.min(.075,elapsed);
 return dt>=2/240?[dt/2,dt/2]:[dt];
}
const INTERVAL=1000/30,WAIT=2000,BOOST=800;
export function createIdleCadence(){
 let quietSince=null,last=null,next=null,boostUntil=-Infinity,reduced=false;
 let stats;const clearStats=()=>({largeGaps:0,notQuiet:0,expressiveFrames:0,boosted:0,wakes:0,paired:0,longestQuietMs:0,largestGapMs:0});stats=clearStats();
 function reset(){quietSince=last=next=null;boostUntil=-Infinity;reduced=false;stats=clearStats();}
 function wake(t){stats.wakes++;if(Number.isFinite(t))boostUntil=Math.max(boostUntil,t+BOOST);quietSince=next=null;reduced=false;}
 function tick(t,quiet,expressing=false){
  if(!Number.isFinite(t)){reset();return 'normal';}
  const delta=last===null?0:t-last;
  if(last!==null&&(delta<0||delta>INTERVAL+2)){stats.largeGaps++;stats.largestGapMs=Math.max(stats.largestGapMs,delta);quietSince=next=null;reduced=false;}
  last=t;
  if(!quiet||t<boostUntil){if(!quiet)stats.notQuiet++;if(t<boostUntil)stats.boosted++;quietSince=next=null;reduced=false;return 'normal';}
  quietSince??=t;stats.longestQuietMs=Math.max(stats.longestQuietMs,t-quietSince);
  // A natural blink or mouth movement draws at full speed. It does not reset the owner's inactivity clock.
  if(expressing){stats.expressiveFrames++;next=null;reduced=false;return 'normal';}
  if(t-quietSince<WAIT)return 'normal';
  if(!reduced){reduced=true;next=t+Math.max(0,INTERVAL-delta);return 'skip';}
  if(t+1e-6<next)return 'skip';
  // At most two simulation steps in an output. No catch-up burst after a stall.
  next+=INTERVAL;if(next<=t)next=t+INTERVAL;
  stats.paired++;return 'paired';
 }
 return {tick,wake,reset,diagnostics:()=>({...stats}),get reduced(){return reduced;}};
}


// Exact ordinary marker and a separate observer flag. The observer does not
// create the business policy; markerless and --full-rate observers only count.
export function selectOrdinaryIdle(status){
 const observer=status?.idlePackageObserver===true&&status.verifying===true&&status.resourceCheck!==true&&!status.groundWalkCheck;
 const p=status?.rearHairPaint;
 const paired=status?.idleProfile===DUAL_IDLE_PROFILE&&status.walkingProfile===WALKING_PROFILE
   ||status?.idleProfile===ROUNDED_DUAL_IDLE_PROFILE&&status.walkingProfile===ROUNDED_CONTACT_PHASE_PROFILE
   ||status?.idleProfile===HEEL_DUAL_IDLE_PROFILE&&status.walkingProfile===HEEL_CONTACT_PHASE_PROFILE;
 const named=status?.idleProfile==='q-quiet-30hz'||paired&&p?.available===true&&p.enabled===true&&p.classic===false&&p.quietIdleTrial===true;
 // Skin-contact is scoped to the already admitted current rounded pair, not
 // a second scheduler, unverified legacy body or general quality bypass.
 const finish=status?.figureFinish==='painted'||status?.figureFinish==='skin-contact'&&paired&&[ROUNDED_DUAL_IDLE_PROFILE,HEEL_DUAL_IDLE_PROFILE].includes(status.idleProfile);
 const enabled=named&&status.ownDeskCandidate===true&&status.combinedQDeskPackage===true&&
   status.matureDeskTrial!==true&&status.combinedQDeskTrial!==true&&status.resourceCheck!==true&&!status.groundWalkCheck&&
   (status.verifying===false||observer)&&finish;
 return {observer:!!observer,enabled:!!enabled};
}
export function ordinaryIdleBody(frame,{modelBound,permitKnown,geometryKnown}={}){
 return !!(modelBound&&permitKnown&&geometryKnown&&frame?.locomotion==='ground'&&
    Number.isFinite(frame.rootPosition?.[1])&&Math.abs(frame.rootPosition[1])<.01&&
    frame.footContacts?.L?.planted===true&&frame.footContacts?.R?.planted===true&&
    !frame.routeSupport?.active&&!frame.routeSupport?.failed);
}
// One posture gate feeds the actual RAF decision. A settled floor plan has
// seated=1; it must not pass through the idle motor's all-zero weight test.
export function quietBodyTask(frame,posture,life,floorPlan=null){
 if(!frame||frame.locomotion!=='ground'||posture!==life||!Array.isArray(frame.rootVelocity)||frame.rootVelocity.length!==3||
    !frame.rootVelocity.every(Number.isFinite)||Math.hypot(...frame.rootVelocity)>=.008)return false;
 if(posture==='sit')return floorPlan!==null&&frame.activityPlan===floorPlan;
 const a=frame.activityPose;
 return posture==='idle'&&a!=null&&Object.values(a).every(v=>Number.isFinite(v)&&Math.abs(v)<.01);
}
export function ordinaryIdleReadback(result,modelEpoch,modelBound,permitKnown,floor=null){
 if(!modelBound||!permitKnown||!Number.isSafeInteger(modelEpoch)||modelEpoch<1||result?.idleModelEpoch!==modelEpoch||
    typeof result.idleInteraction!=='boolean'||typeof result.blocked!=='boolean'||!result.life)return undefined;
 const life=result.life;
 const posture=life.display_posture??life.posture;
 // Only the already-presented current native sit revision can provide a
 // scoped quiet receipt. The original standing-idle result stays unchanged.
 const seated=posture==='sit'&&life.posture==='sit'&&floor&&!floor.moodChanged&&ordinaryFloorSitReceipt(floor.plan,floor.receipt,modelEpoch,life.revision);
 return result.idleInteraction||result.blocked||(posture!=='idle'&&!seated)||!!life.motion||!!life.toys||
    !!life.pending||!!life.tail||Boolean(seated&&(result.play_bubble===true||result.air_ball||result.own_air_ball));
}

// The actual activity receipt is a visual witness from its existing owner.
// A textual sit or an old renderer's floor marker grants no cadence.
export function ordinaryIdleObservation(result,modelEpoch,modelBound,permitKnown,floor=null){
 const busy=ordinaryIdleReadback(result,modelEpoch,modelBound,permitKnown,floor);
 return {busy,scope:busy===false&&(result.life.display_posture??result.life.posture)==='sit'?floor.plan:null};
}
export function ordinaryFloorSitReceipt(plan,receipt,modelEpoch,revision){
 return !!(Number.isSafeInteger(modelEpoch)&&modelEpoch>0&&Number.isSafeInteger(revision)&&revision>0&&
   plan?.status==='selected'&&plan.provider==='desktop_ground_rest'&&plan.activity==='sit'&&plan.support==='floor'&&
   plan.motor==='idle'&&plan.object===null&&plan.modelEpoch===modelEpoch&&plan.revision===revision&&
   receipt?.plan===plan&&receipt.modelEpoch===modelEpoch&&receipt.revision===revision&&receipt.floorHeld===true&&receipt.object===null);
}
export function ordinaryFloorSitBody(frame,{form,floor,plan,receipt,modelEpoch,modelBound,permitKnown,geometryKnown}={}){
 if(!ordinaryIdleBody(frame,{modelBound,permitKnown,geometryKnown})||!ordinaryFloorSitReceipt(plan,receipt,modelEpoch,plan?.revision)||
    frame.activityPlan!==plan||floor?.bound!==true||floor.active!==true||floor.held!==true||floor.wanted!==true||floor.leaving!==false||floor.waitingDraw!==false||
    floor.activity!=='sit'||floor.sleep!==0)return false;
 const marker=form==='chibi'&&!frame.matureFloorRest?frame.floorSquatReview:
     form==='mature'&&!frame.floorSquatReview?frame.matureFloorRest:null;
 if(!marker||marker.version!==(form==='chibi'?'q-floor-squat-review-v1':'mature-floor-rest-b90-v1')||
    !Number.isFinite(marker.time)||marker.time<=0||marker.time!==floor.time||
    !Array.isArray(marker.origin)||!marker.origin.every(Number.isFinite)||marker.origin.length!==3||!Array.isArray(frame.rootPosition)||frame.rootPosition.length!==3||!frame.rootPosition.every(Number.isFinite)||
    Math.hypot(...marker.origin.map((v,i)=>v-frame.rootPosition[i]))>=1e-4||
    !Number.isFinite(marker.yaw)||!Number.isFinite(frame.rootYaw)||Math.abs(Math.atan2(Math.sin(marker.yaw-frame.rootYaw),Math.cos(marker.yaw-frame.rootYaw)))>=1e-4)return false;
 const a=frame.activityPose;
 return !!(a&&Number.isFinite(a.seated)&&a.seated>=.999&&a.seated<=1.001&&Object.entries(a).every(([k,v])=>Number.isFinite(v)&&(k==='seated'||Math.abs(v)<.01))&&
    (frame.certifiedFloorNap==null||Number.isFinite(frame.certifiedFloorNap)&&Math.abs(frame.certifiedFloorNap)<.01)&&
    Array.isArray(frame.rootVelocity)&&frame.rootVelocity.length===3&&frame.rootVelocity.every(Number.isFinite)&&Math.hypot(...frame.rootVelocity)<.008&&['L','R'].every(side=>['x','y','z'].every(k=>Number.isFinite(frame.footContacts[side][k]))&&Math.abs(frame.footContacts[side].y)<.005)&&
    !frame.tactile&&!frame.tailMotionOwned&&!frame.toyReach&&!frame.ownedForearmSupport&&!frame.ownedForearmEgress);
}
