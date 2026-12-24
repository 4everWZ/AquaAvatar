// Private measured candidate: only complete quiet frames use bounded paired body steps / 30Hz draw.
// Admission evidence is deliberately separate from the simulation clock. A late
// poll may never restore a revoked/unknown fact. No pointer sample is inferred.
import {WALKING_PROFILE,WALKING_MODELS,ROUNDED_CONTACT_PHASE_PROFILE,walkingModelDigest} from './walking_profile.mjs';
export const DUAL_IDLE_PROFILE='qm-quiet-30hz';
export const ROUNDED_DUAL_IDLE_PROFILE='qm-quiet-30hz-mature-rounded';
export function idleModelDigest(policy,form){
 if(policy==='q-quiet-30hz'&&form==='chibi')return WALKING_MODELS.chibi;
 if(policy===DUAL_IDLE_PROFILE&&Object.hasOwn(WALKING_MODELS,form))return WALKING_MODELS[form];
 if(policy===ROUNDED_DUAL_IDLE_PROFILE)return walkingModelDigest(ROUNDED_CONTACT_PHASE_PROFILE,form);
 return null;
}
const POINTER_VALID_MS=200; // Existing 45ms probe; bounded even if a later routing IPC hangs.
export function createIdleAdmission(){
 let revision=0,quietAt=null,pointer=null,pointerAt=null,lastPointerStart=-Infinity;
 function revoke(){revision++;quietAt=null;pointer=null;pointerAt=null;lastPointerStart=-Infinity;}
 return {
   invalidate:revoke,
   reset:revoke,
   ticket(){return revision;},
   observe(ticket,busy,sent,received){
     if(ticket!==revision)return false;
     quietAt=busy===false&&Number.isFinite(sent)&&received>=sent&&received-sent<=2000?sent:null;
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
   busy(now){
     return pointer!==false||pointerAt===null||quietAt===null||!Number.isFinite(now)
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
   ||status?.idleProfile===ROUNDED_DUAL_IDLE_PROFILE&&status.walkingProfile===ROUNDED_CONTACT_PHASE_PROFILE;
 const named=status?.idleProfile==='q-quiet-30hz'||paired&&p?.available===true&&p.enabled===true&&p.classic===false&&p.quietIdleTrial===true;
 const enabled=named&&status.ownDeskCandidate===true&&status.combinedQDeskPackage===true&&
   status.matureDeskTrial!==true&&status.combinedQDeskTrial!==true&&status.resourceCheck!==true&&!status.groundWalkCheck&&
   (status.verifying===false||observer)&&status.figureFinish==='painted';
 return {observer:!!observer,enabled:!!enabled};
}
export function ordinaryIdleBody(frame,{modelBound,permitKnown,geometryKnown}={}){
 return !!(modelBound&&permitKnown&&geometryKnown&&frame?.locomotion==='ground'&&
    Number.isFinite(frame.rootPosition?.[1])&&Math.abs(frame.rootPosition[1])<.01&&
    frame.footContacts?.L?.planted===true&&frame.footContacts?.R?.planted===true&&
    !frame.routeSupport?.active&&!frame.routeSupport?.failed);
}
export function ordinaryIdleReadback(result,modelEpoch,modelBound,permitKnown){
 if(!modelBound||!permitKnown||!Number.isSafeInteger(modelEpoch)||modelEpoch<1||result?.idleModelEpoch!==modelEpoch||
    typeof result.idleInteraction!=='boolean'||typeof result.blocked!=='boolean'||!result.life)return undefined;
 const life=result.life;
 return result.idleInteraction||result.blocked||(life.display_posture??life.posture)!=='idle'||!!life.motion||!!life.toys||
    !!life.pending||!!life.tail;
}
