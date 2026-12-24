import {createMatureFloorRestController,MATURE_FLOOR_MODEL_SHA} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rest.mjs';
import {prepareMatureFloorRestSidecar} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rear.mjs';
import {bindMatureFloorRest,getMatureFloorRestReadiness} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices,getGroundStepReference,getGroundNeutralFootCalibration,getWalkingDrapeReadiness,getFloorSquatReadiness} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createFloorSitOwner,presentSupportedActivity} from './floor_sit_owner.mjs';
import {bindSoleRocker} from '../../../packages/aqua-avatar-runtime/src/sole_rocker_binding.mjs';
import {makeRockerProfile,createStrideProgression} from '../../../packages/motion-engine/stride_progression.mjs';
import {createPhasePrior} from '../../../packages/aqua-avatar-runtime/src/contact_phase_prior.mjs';
import {contactPhaseCoefficients} from '../../../packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs';
import { tailSpan } from '../../../packages/motion-engine/tail_control.mjs';
import { createTailAttention } from './tail_attention.mjs';
import {createBodyTouchGate,confirmedHeadRegion,heldLeafRegion} from './body_touch_attention.mjs';
import { parseGlbBrowser, createBrowserGlRenderer } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {prepareQRearHairPaint} from '../../../packages/aqua-avatar-runtime/src/q_rear_hair_paint.mjs';
import { followLife } from './autonomous_motion.mjs';
import { installControls } from './pet_controls.mjs';
import { editorInkSnapshot } from './pet_gesture.mjs';
import {prepareDeskCandidate,deskModelSha,matureDeskModelSha,combinedDeskModelSha} from '../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';
import { connectStomach, resolveStomachDrop } from './stomach.mjs';
import {createToyLayer,createToyGlance} from './play_toys.mjs';
import {advanceFlukeScene,createFlukeBubble,bodyStepElapsed} from './fluke_bubble.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';
import { createNavigation } from './navigation.mjs';
import {createGroundPresentation,groundPresentationDts} from './ground_presentation.mjs';
import { createGroundCalibration } from './ground_scale.mjs';
import {canResumeWalkingForm,selectWalking,selectRestProfile} from './walking_profile.mjs';

import {createDeskTicketBridge,createDeskApproach,deskFacingReady} from './desk_ticket_bridge.mjs';
import {createIdleCadence,createIdleAdmission,pairedBodyDts,selectOrdinaryIdle,ordinaryIdleBody,ordinaryIdleReadback,idleModelDigest} from './idle_cadence.mjs';
const $ = selector => document.querySelector(selector);
const invoke = window.__TAURI__.core.invoke;
let toast;
function notice(text) {
  clearTimeout(toast);
  $('#notice').textContent = text;
  if (renderer && text) toast = setTimeout(() => { $('#notice').textContent = ''; }, 3500);
}
const bootStatus = invoke('desktop_status');
const previewStatus = await bootStatus.catch(()=>null);
const walkReview = previewStatus?.groundWalkCheck;
const floorSitOwner=createFloorSitOwner(),floorSitTrial=previewStatus?.floorSitCheck===true;
let floorActionSerial=0,pendingFloorAction=0,readingAnchorReady=false,emptyArmReady=false;
const presentEmptyArms=(p,enabled)=>enabled?{...p,emptyHandLayout:1}:p;
const rearHairStatus=previewStatus?.rearHairPaint;
const rearHairQuietIdleTrial=rearHairStatus?.quietIdleTrial===true;
let currentRearHairOwner=null;
const walking=selectWalking(previewStatus),qCruiseMode=walking.qCruiseMode,supportTrial=walking.support;
const walkOwnerCheck=walking.ordinary&&(walkReview?.deskHandoff===true||!!walkReview?.rafMode);
// Preserve the ordinary default until the native matched gate admits this trial.
const groundCommitTrial=walking.ordinary&&walkReview?.rafMode==='commit';
const groundPresentation=createGroundPresentation();let ordinaryWalkProbe=null,ordinaryPlacementSeq=0,ordinaryAnatomicalDraw=null,ordinaryAnatomicalTiming=null,ordinaryEmbodiedWitness=null;
const swingSoleClearance = walkReview?.mode !== 'baseline'; // isolate the owner-tested 3886b02 foot policy in this single control
let drapeOwned = false, failedHandoff = false, walkingRigReady=false;
let ownerControlEpoch=0,lastPermitAllowed=false;
const figureFinish = walkReview?.mode==='package'&&walkReview.form==='mature'&&walkReview.figureFinish==='skin-only'?'skin-only':previewStatus?.figureFinish === 'skin-contact' ? 'skin-contact' : 'painted';
async function loadEngine() {
  try {
    const navigationWeights = await invoke('navigation_weights');
    return createMotionEngine({ navigationWeights, restYaw: 0, horizontalNavigationLimit:64, groundedGaitEnabled:walking.body,routeSupportEnabled:supportTrial,requireRouteCalibration:walking.ordinary,qCruiseMode });
  } catch(error) {
    if(qCruiseMode!==undefined||walking.ordinary)throw error; // A measured Q trial requires the fitted navigation weights.
    return createMotionEngine({ restYaw: 0, horizontalNavigationLimit:64, groundedGaitEnabled:walking.body,routeSupportEnabled:supportTrial,requireRouteCalibration:walking.ordinary,qCruiseMode });
  }
}
const engine = await loadEngine();
let caudalLimiter;
const groundCalibration=createGroundCalibration(()=>({view:renderer,nav,halfWidth:frame?.footReferenceHalfWidth,physicalWidth:innerWidth*devicePixelRatio}),
  ()=>Promise.all([invoke('toy_scale'),invoke('window_location',{target:null,stroll:null})]));
let nav, controls, editing = false, hidden = false;
let currentPosture = 'idle', mood;
let renderer, form, verifying, loading = false, paused = false, dragging = false, cranialNativeTrial=false,leafHoldCheck=false,gestureSupportRig=false,traceSurface=false,surfacePipeSource=null,airBallAvailable=false,airBallCheck=false,airBall,airBallReview,nextAirSide='L',privatePointerBusy=true,privatePointerEpoch=0;
let frame = engine.getState().frame;
let shelfVersion, currentLife, stroll = null, pollTimer, lastTime, toyLayer;
let stage = 'startup', feedBlocked=false,resourceCheck=false,resourceSampledTextures=false,resourceRaf=0,resourceDraws=0,resourcePolls=0,resourceNonIdle=0,resourceVisibilityPending=0,resourceBodySteps=0;
let resourceIdle30=false,ordinaryIdleProfile=false,idlePolicyName=null,idlePackageObserver=false,measureIdle=false,idleModelBound=false,idlePermitKnown=false,idleClock=null,idlePaired=0,idleSkips=0,idleSteps=0,idleNear=false,idleAdmission=null,idleWakePending=[],idleWakes=[];
function wakeIdle(reason){if(!idleClock)return;const at=performance.now(),wasReduced=idleClock.reduced;idleClock.wake(at);if(measureIdle&&idleWakePending.length<12)idleWakePending.push({reason,at,wasReduced,rafAt:resourceRaf});}
function revokeOrdinaryIdle(reason){if(!ordinaryIdleProfile)return;idleAdmission?.invalidate();wakeIdle(reason);}
function expressingNow(){const b=frame?.blendShapes;return Math.abs(b?.jawOpen??0)>=.02||Math.abs(b?.blink??0)>=.1;}
function quietIdle(){if(!idleClock)return false;if(ordinaryIdleProfile&&!ordinaryIdleBody(frame,{modelBound:idleModelBound,permitKnown:idlePermitKnown,geometryKnown:!walking.ordinary||groundCalibration.verified()}))return false;if(form==='chibi'&&rearHairQuietIdleTrial&&(!rearHairReceipt().ready||rearHairReceipt().stale))return false;const a=frame?.activityPose;return !!(active()&&(form==='chibi'||ordinaryIdleProfile&&idleModelDigest(idlePolicyName,form)!==null)&&!loading&&!manual&&!finishing&&!feedBlocked&&!nav?.moving()&&stroll==null&&currentPosture==='idle'&&currentLife==='idle'&&frame?.locomotion==='ground'&&Math.hypot(...(frame.rootVelocity??[Infinity]))<.008&&a&&Object.values(a).every(v=>Number.isFinite(v)&&Math.abs(v)<.01)&&!frame.tailSupport&&!frame.caudalElastic&&!touchSight&&!edgeSight&&!toySight&&!attention.observe().cue&&!idleNear&&!idleAdmission?.busy(performance.now())&&$('.pet-dock').hidden&&$('#controls').hidden&&!deskBridge?.ticket&&!deskBridge?.pending&&!deskApproach?.pending&&!deskController?.active&&!airBall?.active()&&!toyLayer?.active()&&flukeBubble.phase()==='idle'&&!edgeSource);}
const active = () => renderer && (!walking.ordinary||(!loading&&walkingRigReady)) && !paused && !dragging && !editing && !hidden && !document.hidden;
const attention = createTailAttention(engine);
// A granted window glance takes priority over an optional toy look.
let toySight=null,edgeSight=null,touchSight=null,touchSightTimer=null,touchSightOwner=null,doubleClickMs=500;
function updateSight(){engine.setGazeTarget(edgeSight??toySight??touchSight);}
function sight(owner,p){if(owner==='edge')edgeSight=p;else toySight=p;if(p&&touchSightOwner)clearTouchSight(touchSightOwner);else updateSight();}
function clearTouchSight(expected){
  if(arguments.length&&touchSightOwner!==expected)return false;
  clearTimeout(touchSightTimer);touchSightTimer=null;touchSight=null;touchSightOwner=null;updateSight();return true;
}
function startTouchSight(target,raisedFromBook=false,owner=null){
  clearTimeout(touchSightTimer);touchSight=target;touchSightOwner=owner;updateSight();
  touchSightTimer=setTimeout(()=>clearTouchSight(owner),raisedFromBook?19*1000/60:230);return true;
}
let touchReflexOwner=null;
function cancelTouchReflex(token){
  if(!token||touchReflexOwner!==token)return;
  engine.cancelPreviewTouch(token);touchReflexOwner=null;
}
function refreshBodyPreview(){
  if(touchReflexOwner&&(!bodyTouchGate.reflexCurrent(touchReflexOwner,bodyTouchContext())||edgeSight||toySight))cancelTouchReflex(touchReflexOwner);
  if(touchSightOwner&&(!bodyTouchGate.previewCurrent(touchSightOwner,bodyTouchContext())||edgeSight||toySight))clearTouchSight(touchSightOwner);
}
function reflectTouch(point){
  // Only a fleeting gaze overlay: no tactile/mood/interaction/life receipts.
  // Never steal the existing book, authorized edge or autonomous toy attention.
  if(!renderer||loading||hidden||paused||editing||dragging||edgeSight||toySight||currentPosture==='read')return false;
  const target=renderer.gazeTarget([point.x,point.y],[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]]);
  if(!target)return false;
  return startTouchSight(target);
}
const toyGlance=createToyGlance({set:p=>sight('toy',p),project:(uv,root)=>renderer?.gazeTarget(uv,[root[0],root[1]+EYE_HEIGHT,root[2]])});
let touchEpoch=0, touchSequence=0, ownBubble=false;
let matureDeskTrial=false,combinedQDeskTrial=false,combinedQDeskPackage=false,deskEnabled=false,deskController=null,deskFrame=null,deskTouch=0,deskBridge=null,deskApproach=null,deskModelEpoch=0;
let deskCheckTrace=null,deskLastPhase=null,deskRecoverProof=null;
function deskDiagnostic(event,detail={}){if(deskCheckTrace&&deskCheckTrace.length<40)deskCheckTrace.push({event,...detail});}
function deskDiagnosticPose(p){return {locomotion:p?.locomotion,root:p?.rootPosition,velocity:p?.rootVelocity,yaw:p?.rootYaw,activity:p?.activityPose,elastic:!!p?.caudalElastic,toy:!!p?.toyReach};}
function deskLabel(){
 const b=$('[data-posture=own-desk]');if(!b)return;
 b.hidden=!deskController; const caption=deskApproach?.pending?'取消摆桌':(deskController?.active||deskBridge?.pending)?'收起小桌':'小桌边歇会儿';if(b.textContent!==caption)b.textContent=caption;
}
function deskEligible(){
 return !!deskController&&(active()||verifying)&&(form==='chibi'||(matureDeskTrial&&form==='mature'))&&!loading&&!hidden&&!paused&&!document.hidden&&!editing&&!dragging&&!manual&&!finishing&&!nav?.moving()&&!feedBlocked&&currentPosture==='idle'&&!toyLayer?.active()&&!airBall?.active()&&flukeBubble.phase()==='idle';
}
function releaseDeskLocal(reason){if(deskController?.active)deskDiagnostic('release',{reason,phase:deskFrame?.phase});deskController?.release(reason);if(deskFrame?.contact)deskFrame={...deskFrame,contact:false};}
function releaseDesk(reason){deskApproach?.cancel();releaseDeskLocal(reason);deskBridge?.stop();}
function deskRegistration(){const p=frame;return {epoch:touchEpoch,model_epoch:deskModelEpoch,profile:deskController?.profile??null,repaired_q:deskController?.profile==='q_repaired_dual_arm',visible:!!(active()||verifying)&&!hidden&&!paused&&!document.hidden,grounded_idle:p?.locomotion==='ground'&&Math.hypot(...(p.rootVelocity??[Infinity]))<.03&&currentPosture==='idle'&&(!deskApproach||deskFacingReady(p)),conflict:!deskEligible()||deskApproach?.pending===true,enabled:deskEnabled};}
function dismissHiddenDesk(){if(!deskController?.active)return;deskController.hide();deskFrame=null;renderer?.setOwnDesk(null);if(renderer){frame=caudalLimiter.apply(presentEmptyArms(engine.getState().frame,emptyArmReady),0);render(renderer,$('canvas'));}deskLabel();if(hidden||document.hidden)void deskBridge?.sceneGone();}
function deskToggle(){
  if(!deskBridge)return notice('小桌暂时不可用。');
  if(!deskController?.active&&!deskBridge.ticket&&!deskBridge.pending&&!deskEligible())return notice('等她落地站稳，再摆小桌。');
  wakeIdle('desk-menu');
  if(deskApproach&&!deskController?.active&&!deskBridge.ticket&&!deskBridge.pending){
    const outcome=deskApproach.request();
    if(outcome==='unavailable')notice('等她落地站稳，再摆小桌。');
    if(outcome==='turning')notice('她转过身来摆小桌。');
    return;
  }
  deskBridge.toggle();
}
function startDeskFromTicket(){
 if(deskController?.active)return false;
 const eligible=deskEligible();
 deskDiagnostic('toggle',{eligible,controller:!!deskController,active:active(),verifying,form,loading,hidden,paused,documentHidden:document.hidden,editing,dragging,manual,finishing,moving:nav?.moving(),feedBlocked,currentPosture,currentLife,toys:!!toyLayer?.active(),airBall:!!airBall?.active(),bubble:flukeBubble.phase(),pose:deskDiagnosticPose(frame)});
 const started=eligible&&deskController.start(frame);deskDiagnostic('start',{started});
 if(!started){notice('等她落地站稳，再点「小桌边歇会儿」。');return false;}
 deskLastPhase=null;deskTouch=touchSequence;deskFrame=null;deskLabel();return true;
}

const bodyTouchGate=createBodyTouchGate();
function bodyTouchContext(){
  // Only a settled, awake owner can preview a regional single. A worn prop,
  // a busy navigation owner, or a stale action never borrows the touch lease.
  return {owner:renderer,limiter:caudalLimiter,epoch:touchEpoch,revision:shelfVersion,posture:currentPosture,
    eligible:Boolean((active()||verifying)&&renderer&&!loading&&!hidden&&!paused&&!editing&&!dragging&&!manual&&!finishing&&!nav?.moving()&&!feedBlocked&&currentLife===currentPosture&&['idle','sit','read'].includes(currentPosture)&&!toyLayer?.active()&&!airBall?.active()&&flukeBubble.phase()==='idle')};
}
function leafAttentionToken(point,leaf){
  if(form!=='chibi')return null;
  const context={...bodyTouchContext(),form};if(!context.eligible||edgeSight||toySight||!leaf)return null;
  const cue=renderer.leafTouchSight(leaf,[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]],currentPosture==='read');
  return bodyTouchGate.capture(point,context,cue??{leaf:true});
}
const flukeBubble=createFlukeBubble();
function bubbleLabel(){const b=$('[data-action=fluke-bubble]');if(b)b.textContent=flukeBubble.phase()==='idle'?'吹个泡泡':'收起泡泡';}
function clearBubble(){ownBubble=false;if(flukeBubble.phase()!=='idle'){flukeBubble.clear();bubbleLabel();}}
function clearTouch(preserveDrag=false){releaseDesk("touch/input reset");airBall?.cancel();touchEpoch++;controls?.cancelInput('host-clearTouch',preserveDrag);cancelTouchReflex(touchReflexOwner);clearTouchSight();engine.clearTouch();clearBubble();}
function launchBubble(quiet){
  revokeOrdinaryIdle('bubble-action');
  if(deskController?.active)return;
  if(flukeBubble.phase()!=='idle')return;
  if((!active()&&!verifying)||paused||hidden||editing||dragging||loading||manual||nav.moving()){
    if(!quiet)notice('等她停下来再吹泡泡吧。');return;
  }
  const launch=renderer.flukeLaunch(flukeBubble.side());
  if(!launch){if(!quiet)notice('当前绑定没有可用的尾叶。');return;}
  if(flukeBubble.release(launch.point,launch.height))ownBubble=quiet;
  bubbleLabel();
}
async function placeHandBall(revision,ticket=null){
  revokeOrdinaryIdle('ball-action');
  if(deskController?.active){if(ticket==null)releaseDesk('another toy requested');return 'unavailable';}
  if(!airBall?.canOffer()||(ticket!=null&&privatePointerBusy))return 'unavailable';
  const other=nextAirSide==='L'?'R':'L',proposal=renderer.airBallProposal(nextAirSide)??renderer.airBallProposal(other);
  if(!proposal)return 'unreachable';
  try{if(await airBall.offer(proposal,revision,ticket)){nextAirSide=proposal.side==='L'?'R':'L';return 'placed';}}
  catch(error){if(ticket==null)throw error;} // A revoked private play opportunity is silently skipped.
  return 'changed';
}
function offerBubble(){
  if(deskController?.active){releaseDesk('another toy requested');return;}
  if(flukeBubble.phase()!=='idle'){clearBubble();return;}
  launchBubble(false);
}
function bubbleInFrame(view,dt){
  if(flukeBubble.phase()==='idle')return null;
  if(manual||nav?.moving()){clearBubble();return null;}
  if(dt!=null){const phase=flukeBubble.phase();if(flukeBubble.tick(dt,(p,r)=>view.flukeContact(p,r)))engine.noteTouch('tail');
    if(flukeBubble.phase()!==phase){if(flukeBubble.phase()==='idle')ownBubble=false;bubbleLabel();}}
  return flukeBubble.view();
}
let awakeSitDraw=null,awakeSitCheck=false; // Only the isolated observer installs a callback.
let observeMotion, edgeSource, captureRig, captureAirReceipt; // No ordinary startup source or watcher.

function trackPointer(point,busy=true,sample) {
  if(idleClock&&sample){
    const near=!!point||busy;
    const away=idleAdmission.pointer(sample.ticket,sample.known?near:null,sample.started,performance.now());
    if(sample.ticket===idleAdmission.ticket()){
      if(ordinaryIdleProfile&&(!sample.known||idleAdmission.state().pointer===null)){revokeOrdinaryIdle('pointer-unknown');}
      else if((!away)&&!idleNear)wakeIdle(sample.known&&near?'pointer-near':'pointer-unknown');
      idleNear=!away;
    }
  }
  if(busy&&!privatePointerBusy){privatePointerEpoch++;airBall?.cancelOwn();}
  privatePointerBusy=busy;
  if (observeMotion) observeMotion.point = point;
  if (!point || !active() || manual || !$('#jetson').checked || $('#lock').checked) return attention.clear();
  const span = tailSpan(frame);
  attention.sample(renderer.tailTarget(point, span), span, performance.now());
}

function render(view, canvas, seconds=null, displayPose=frame) {
  const scale = Math.min(devicePixelRatio, 2);
  const width = Math.round(innerWidth * scale), height = Math.round(innerHeight * scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  view.setOwnDesk(deskFrame?.desk??null);
  let drew;
  if(airBall?.active()){drew=view.render(displayPose,0,false,'#10244a',true,airBall.view());airBall.afterRender((...args)=>view.airBallWitness(...args)).catch(()=>{});}
  else if(flukeBubble.phase()==='idle')drew=view.render(displayPose);
  else drew=view.render(displayPose,0,false,'#10244a',true,()=>bubbleInFrame(view,seconds));
  if(drew===true&&view===renderer&&canvas.isConnected&&floorSitOwner.needsRestoredDraw()){
    const rear=view.matureFloorRestInfo();
    floorSitOwner.restoredDraw(!!rear?.bound&&!rear.active&&!displayPose.matureFloorRest&&!displayPose.floorSquatReview&&(displayPose.activityPose?.seated??1)<.01);
  }
  if(drew===true&&view===renderer&&canvas.isConnected&&awakeSitDraw)awakeSitDraw(displayPose,view,canvas);
  if(measureIdle&&drew===true&&view===renderer&&canvas.isConnected){resourceDraws++;if(idleClock&&idleWakePending.length){const t=performance.now();for(const event of idleWakePending)if(idleWakes.length<48)idleWakes.push({...event,firstDrawMs:t-event.at,rafOffset:resourceRaf-event.rafAt,drawCount:resourceDraws});idleWakePending=[];}}
  if(deskBridge&&view===renderer&&canvas.isConnected){
    const r=view.deskDrawReceipt(displayPose);
    if(r){
      const sw=deskFrame?.sampleWitness,b=sw?.bands;
      const bandsReady=(deskController?.profile==='q_repaired_dual_arm'||(combinedQDeskTrial||combinedQDeskPackage)&&deskController?.profile==='q_combined_dual_arm')?b?.L?.valid===true&&b?.R?.valid===true
        :matureDeskTrial&&deskController?.profile==='mature_single_arm'&&b?.R?.valid===true;
      deskBridge.frame({...r,held:deskFrame?.contact===true&&sw?.clear===true&&bandsReady,failed:deskFrame?.failed===true});
    }
  }
  return drew===true;
}

function rearHairReceipt(){
  const texture=renderer?.textureUploadInfo?.()?.qRearHairPaint??null;
  const own=currentRearHairOwner;
  const same=!!own&&own.view===renderer&&own.form===form&&own.epoch===deskModelEpoch;
  const ready=texture?.ready===true;
  const stale=!!(ready&&(!same||form!=='chibi'||own.sourceSha256!==combinedDeskModelSha||!own.chartSha256));
  return {available:rearHairStatus?.available===true,requested:rearHairStatus?.enabled===true,classic:rearHairStatus?.classic===true,
    form,modelEpoch:deskModelEpoch,sourceSha256:same?own.sourceSha256:null,chartSha256:ready&&same?own.chartSha256:null,
    ready,stale,owner:ready&&same?{form,modelEpoch:deskModelEpoch}:null,texture};
}

async function switchForm(next) {
  if (loading) return;
  groundPresentation.reset();
  loading = $('#form').disabled = true;
  idleModelBound=false;idleAdmission?.reset();wakeIdle("form");
  let view;
  const rebind=walking.ordinary&&!!renderer,previous={granted:lastPermitAllowed,epoch:ownerControlEpoch};
  let committed=false,revoked=false;
  if(walking.ordinary)walkingRigReady=false;
  try {
    if(rebind){
      // A real form transition retires old movement/edge/touch permission and
      // native request generation before the new rig may own any contact.
      cancelAnimationFrame(animation);lastTime=null;
      try{revoked=await interrupt(true);}finally{engine.setRouteSupportFeet(null);drapeOwned=false;failedHandoff=false;}
    }
    clearTouch();deskController=null;deskFrame=null;deskLabel();toyGlance.cancel();attention.reset();
    if(edgeSource) await edgeSource.close();
    stage = 'read ' + next;
    const nextEpoch=deskEnabled?await invoke('avatar_begin_load',{form:next}):deskModelEpoch+1;
    const raw = await invoke('avatar_asset', {form:next,modelEpoch:nextEpoch});
    let digest;
    const modelDigest=async()=>digest??=(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw instanceof ArrayBuffer?raw:new Uint8Array(raw))),v=>v.toString(16).padStart(2,'0')).join(''));
    if(walking.ordinary&&(!crypto.subtle||await modelDigest()!==walking.modelDigest(next)))throw Error('Walking rig changed.');
    const verifyEmptyArms=previewStatus?.airBallCheck===true||previewStatus?.anatomicalTouchLivePath===true;
    const wantsRestBinding=walking.ordinary||floorSitTrial||verifyEmptyArms;
    const nextRest=selectRestProfile(next,wantsRestBinding&&crypto.subtle?await modelDigest():null,{
      ordinary:walking.ordinary,profile:walking.profile,verifyFloor:floorSitTrial,verifyRead:previewStatus?.anatomicalTouchLivePath===true,verifyReadProfile:previewStatus?.anatomicalRestProfile,verifyEmptyArms
    });
    // Failure to certify the optional cadence never prevents the old ordinary renderer.
    const idleDigest=ordinaryIdleProfile&&combinedQDeskPackage?idleModelDigest(idlePolicyName,next):null;
    const nextIdleBound=!!idleDigest&&!!crypto.subtle&&await modelDigest().then(x=>x===idleDigest,()=>false);
    if(qCruiseMode!==undefined&&(next!=='chibi'||!crypto.subtle||await modelDigest()!==combinedDeskModelSha))
      throw Error('This Q walking trial requires the exact measured packaged model.');
    if(surfacePipeSource!==null){
      if(next!=='chibi'||!crypto.subtle||!/^[a-f0-9]{64}$/.test(surfacePipeSource))throw Error('Certified Chibi source unavailable.');
      const digest=await modelDigest();
      if(digest!==surfacePipeSource)throw Error('Displayed asset does not match the surface certificate.');
    }
    const asset = parseGlbBrowser(raw);
    let matureRest=null;
    if(next==='mature'&&deskEnabled&&crypto.subtle&&previewStatus?.matureFloorRest?.enabled===true&&await modelDigest()===MATURE_FLOOR_MODEL_SHA){
      try{
        const bytes=await invoke('avatar_mature_floor_rest_chart',{modelEpoch:nextEpoch});
        const candidate=await prepareMatureFloorRestSidecar(asset,bytes,await modelDigest(),previewStatus.matureFloorRest);
        if(candidate&&bindMatureFloorRest(asset.nodes,candidate.route))matureRest=candidate;
      }catch{ /* missing or stale exact private chart means old ordinary M rest */ }
    }
    // Pure color overlay is optional, but bound to this actual source and current native load generation.
    let qRearHairPaint=null,paintSource=null;
    if(rearHairStatus){
      paintSource=crypto.subtle?await modelDigest():null;
      if(next==='chibi'&&deskEnabled&&rearHairStatus.enabled===true&&paintSource===combinedDeskModelSha){
        try{
          const bytes=await invoke('avatar_q_rear_hair_chart',{modelEpoch:nextEpoch});
          qRearHairPaint=await prepareQRearHairPaint(asset,raw,bytes);
        }catch{ /* unavailable/corrupt fixed optional chart => preserve original paint */ }
      }
    }
    const cal=supportTrial?getGroundNeutralFootCalibration(asset.nodes,undefined,qCruiseMode!==undefined?asset:undefined):null;
    if(supportTrial&&(!cal||next==='chibi'&&cal.drapeRoots!==14))throw Error('Measured rig unavailable.');
    let nextDesk=null;
    if(deskEnabled&&(next==='chibi'||(matureDeskTrial&&next==='mature'))&&crypto.subtle){
      const digest=await modelDigest();
      const combined=combinedQDeskTrial||combinedQDeskPackage;
      const expected=next==='chibi'?(combined?combinedDeskModelSha:deskModelSha):matureDeskModelSha;
      if(digest===expected){
        const candidate=prepareDeskCandidate(asset,digest,{matureTrial:matureDeskTrial,combinedTrial:combined});
        const profile=next==='chibi'?(combined?'q_combined_dual_arm':'q_repaired_dual_arm'):'mature_single_arm';
        if(candidate?.profile===profile)nextDesk=candidate;
      }
    }
    // One rate history belongs to exactly this loaded rig; no state crosses forms.
    const softHemTrial=walking.ordinary&&walkReview?.softHem===true&&next==='chibi';
    // The exact ordinary package pair was verified from the loaded bytes above.
    // The hair chains (and Q's existing fin bones) are independent of the idle
    // scheduling policy, including --full-rate. Do not create new Mature ear weights.
    const nextLimiter=createCaudalFrameLimiter(asset,{cranial:walking.ordinary||cranialNativeTrial,swingSoleClearance,...(softHemTrial?{cloth:true}:{}),...((leafHoldCheck||gestureSupportRig)?{elastic:true,cloth:true,shaftTissue:true}:{})});
    const nextFrame=nextLimiter.apply(presentEmptyArms(engine.getState().frame,nextRest.emptyArms),0);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Aqua');
    canvas.tabIndex = 0;
    stage = 'render ' + next;
    view = createBrowserGlRenderer(canvas,{figureFinish:figureFinish==='skin-only'&&next!=='mature'?'painted':figureFinish,swingSoleClearance,desktopFramingScale:next==='mature'?1.12:1,airBallCheck:airBallAvailable,traceSurface,deskTracking:deskEnabled,texturePolicy:resourceCheck&&!resourceSampledTextures&&!awakeSitCheck?'all':'sampled',qRearHairPaint,matureFloorRear:matureRest?.rear??null});
    view.setAsset(asset);
    await view.whenTexturesReady();
    render(view,canvas,null,nextFrame);
    const gl = canvas.getContext('webgl2');
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL');
    if (verifying) {
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let covered = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) covered++;
      if (covered < 100 || covered === pixels.length / 4) throw Error('empty canvas');
      stage += ' ' + covered;
    }
    if(supportTrial){
      const q=next==='chibi'&&cal?.drapeRoots===14;
      const source=walking.contactPhase(next);
      if(source&&walkReview?.soleRocker===true)throw Error('The source step owns the shoe arc on this rig.');
      const roll=source||walkReview?.soleRocker===true?bindSoleRocker(asset,makeRockerProfile):null;
      if((source||walkReview?.soleRocker===true)&&!roll)throw Error('Missing actual outsole binding for the requested walk.');
      // The source advances the common root once. Each rig keeps its own
      // torso/leg calibration and its ordinary wrist/prop solver.
      const makeStride=source?()=>createPhasePrior(asset,roll.calibration,roll.profiles,contactPhaseCoefficients,{form:next,freeArms:q})
        :roll?()=>createStrideProgression(roll.calibration,roll.profiles):null;
      if(!engine.setRouteSupportFeet(cal,q?raw=>getWalkingDrapeReadiness(asset.nodes,raw).ready:undefined,walking.footfall(next),makeStride))
        throw Error('Measured support binding rejected.');
      drapeOwned=q;failedHandoff=false;
    }
    const life = await invoke('avatar_form', { form: next,modelEpoch:nextEpoch });

    if (stroll != null && life.motion) {
      generation++;
      stroll = followLife(nav, life, stroll);
      schedulePoll();
    }
    const old = renderer;
    renderer = view;
    caudalLimiter=nextLimiter;frame=nextFrame;
    captureRig?.(asset);
    view = null;
    $('canvas').replaceWith(canvas);
    old?.dispose();if(deskBridge?.ticket)void deskBridge.sceneGone();
    form=next;deskModelEpoch=nextEpoch;
    floorSitOwner.bind(nextRest.floor?(pose=>getFloorSquatReadiness(asset.nodes,pose)):matureRest?(pose=>getMatureFloorRestReadiness(asset.nodes,pose)):null,
      matureRest?{makeController:()=>createMatureFloorRestController(matureRest.route),releaseMs:6000,requireRestoredDraw:true}:undefined);
    readingAnchorReady=nextRest.reading;emptyArmReady=nextRest.emptyArms;
    currentRearHairOwner={view:renderer,form:next,epoch:nextEpoch,sourceSha256:paintSource,chartSha256:qRearHairPaint?rearHairStatus.chartSha256:null};
    if(walkReview?.mode!=='baseline')await groundCalibration.setRig(getGroundStepReference(asset.nodes));
    if(walking.ordinary&&!groundCalibration.verified())throw Error('Actual workspace chart unavailable.');
    walkingRigReady=committed=true;idleModelBound=nextIdleBound&&(next!=='chibi'||!rearHairQuietIdleTrial||rearHairReceipt().ready&&!rearHairReceipt().stale);

    nextAirSide='L';deskController=nextDesk;deskLabel();
    attention.restore(performance.now());
    $('#form').textContent = form === 'chibi' ? '常规版' : 'Q 版';
    if (!verifying) localStorage.setItem('aqua.form', form);
    controls?.sync();
    controls?.refreshEditorBounds();
    notice('');
  } finally {
    view?.dispose();
    if(walking.ordinary&&!committed){engine.setRouteSupportFeet(null);drapeOwned=false;failedHandoff=false;}
    loading = $('#form').disabled = false;
    if(rebind&&committed&&active()&&(!verifying||walkOwnerCheck)){
      if(!walkOwnerCheck){cancelAnimationFrame(animation);animation=requestAnimationFrame(tick);}
      if(canResumeWalkingForm(previous,{epoch:ownerControlEpoch,revoked,committed,live:!!active(),locked:$('#lock').checked})
        &&await permit(true))await poll();
    }else if(rebind&&committed&&active()&&idlePackageObserver){
      // Controlled observer never grants autonomous motion on reload.
      if(await permit(false)){cancelAnimationFrame(animation);animation=requestAnimationFrame(tick);await poll();}
    }
  }
}

function stepBody(dt) {
  if(measureIdle)resourceBodySteps++;
  if(deskController?.active){
    const allowed=deskEligible()&&touchSequence===deskTouch;
    const base=presentEmptyArms(engine.step(dt,null,{footHeld:true}),emptyArmReady);deskFrame=deskController.step(base,dt,allowed);
    if(deskCheckTrace&&(deskFrame.phase!==deskLastPhase||deskFrame.failed||!allowed)){deskDiagnostic('step',{allowed,phase:deskFrame.phase??null,failed:!!deskFrame.failed,reason:deskFrame.failedReason??null,touchChanged:touchSequence!==deskTouch,base:deskDiagnosticPose(base)});deskLastPhase=deskFrame.phase;}
    frame=deskFrame.pose;
    deskLabel();
    if(deskFrame.failed)notice('小桌动作未确认，已收起。');
    return frame;
  }
  deskFrame=null;
  refreshBodyPreview();
  if(toyLayer?.active())toyGlance.advance(toyLayer.target(),frame.rootPosition);
  edgeSource?.advance(frame.rootPosition);
  // Advance the caudal clock only at this body tick. Drawing, hit tests and
  // contact subframe queries consume these same immutable physical offsets.
  const footHeld=floorSitOwner.claimed()||!!airBall?.active()||!!toyLayer?.active();
  const step=engine.step(dt,ordinaryAnatomicalDraw?w=>{ordinaryEmbodiedWitness=w;}:null,{footHeld}), stepSupport=step.routeSupport;
  // All Q garment roots share one pelvis frame from preparation until a single
  // measured, geometrically continuous release. No per-piece fade or extra clock.
  const standing=presentEmptyArms(step,emptyArmReady);
  const raw=supportTrial&&drapeOwned&&stepSupport?.active?{...standing,walkPelvisDrape:{mode:'owned'}}:standing;
  const floorPose=floorSitOwner.claimed()?floorSitOwner.sample(raw,dt):raw;
  const supported=presentSupportedActivity(floorPose,floorSitOwner.claimed());
  // In a held read the authored grip follows the seated pelvis while shoulders,
  // gaze and the upper arm solve remain free. Blend in/out with the real action.
  const bounded=readingAnchorReady&&supported.activityPose?.read>.15?{...supported,readingAnchor:true}:supported;
  frame=caudalLimiter.apply(airBall?.body(bounded)??bounded,dt);
  if(supportTrial && stepSupport?.failed && !failedHandoff && !nav.moving() && currentPosture!=='idle'){
    failedHandoff=true;
    const token=generation;
    queueMicrotask(async()=>{if(token!==generation||!active())return;try{await posture('idle');}finally{notice('这一步没站稳，先歇一下。');}});
  }
  if(!stepSupport?.failed)failedHandoff=false;
  deskApproach?.advance();
  return frame;
}
// Draw the last accepted physical pose first, then prepare at most one
// next pose. During the asynchronous native write the engine owns just that
// proposed state; the visible frame and all hit semantics retain the last
// acknowledged display pose until the same generation's receipt arrives.
function groundPresentationTick(time){
  const committed=groundPresentation.take(nav.revision());
  if(committed?.accepted)frame=committed.pose;
  if(manual||nav.moving())clearBubble();
  const held=groundPresentation.busy()||nav.waitForGroundPlacement(frame);
  const elapsed=held?0:bodyStepElapsed(lastTime,time);
  const drew=render(renderer,$('canvas'));
  ordinaryWalkProbe?.draw({drew,time,pose:frame,elapsed,held,mode:'commit',view:renderer,canvas:$('canvas'),measured:nav.measured(),desired:nav.windowPoint(frame.rootPosition),physicalTravelPx:nav.physicalTravelPx(),revision:nav.revision(),committed:committed?.accepted??null});
  observeMotion?.frame(time);
  if(toyLayer?.active())toyLayer.paint();
  if(!held&&nav.groundRoute()){
    const dts=groundPresentationDts(elapsed);
    if(dts.length){
      const previous=frame;
      for(const dt of dts)stepBody(dt);
      const candidate=frame,revision=nav.revision();
      frame=previous; // only a physically acknowledged pose becomes visible
      const receipt=nav.follow(candidate,true);
      groundPresentation.stage(candidate,revision,receipt);
      lastTime=time;
      ordinaryWalkProbe?.event({kind:'computed',at:performance.now(),raf:time,revision,root:candidate.rootPosition,simMs:dts.reduce((a,b)=>a+b,0)*1000,elapsedMs:elapsed*1000});
    }
  }
  if(!groundPresentation.busy()&&!nav.moving()&&(stroll!=null||manual)&&!finishing&&!loading){
    finishMovement().catch(()=>notice('移动结果尚未确认。'));
  }
  if(!$('#controls').hidden){
    const [x,y]=nav.windowPoint(frame.rootPosition);$('#map i').style.left=x*100+'%';$('#map i').style.top=y*100+'%';
  }
}
function tick(time) {
  if (active()) {
    if(measureIdle)resourceRaf++;
    attention.tick(time);
    if(groundCommitTrial&&(groundPresentation.busy()||nav.groundRoute()&&frame.locomotion==='ground')){
      groundPresentationTick(time);
      if(active())animation=requestAnimationFrame(tick);
      return;
    }
    const placementHeld=nav.waitForGroundPlacement(frame);
    const elapsed=placementHeld?0:bodyStepElapsed(lastTime,time);
    if(placementHeld)lastTime=time;
    const cadence=idleClock?.tick(time,quietIdle(),expressingNow())??'normal';
    if(cadence==='skip'){if(measureIdle)idleSkips++;animation=requestAnimationFrame(tick);return;}
    if(manual||nav.moving())clearBubble();
    const before=flukeBubble.phase();
    if(elapsed>0){
      if(cadence==='paired'){const dts=pairedBodyDts(elapsed);for(const dt of dts)stepBody(dt);if(measureIdle){idlePaired++;idleSteps+=dts.length;}}
      else advanceFlukeScene(elapsed,stepBody,flukeBubble,(pose,c,r)=>renderer.flukeContactAt(pose,c,r),()=>engine.noteTouch('tail'));
      lastTime=time;
    }else if(lastTime!==null&&time<lastTime)lastTime=time;
    if(flukeBubble.phase()!==before){if(flukeBubble.phase()==='idle')ownBubble=false;bubbleLabel();}
    const drew=render(renderer,$('canvas'));
    ordinaryAnatomicalDraw?.({drew,time,pose:frame,view:renderer,canvas:$('canvas'),previewActive:!!touchSightOwner,embodiedWitness:ordinaryEmbodiedWitness});
    ordinaryWalkProbe?.draw({drew,time,pose:frame,elapsed,held:placementHeld,mode:'legacy',view:renderer,canvas:$('canvas'),measured:nav.measured(),desired:nav.windowPoint(frame.rootPosition),physicalTravelPx:nav.physicalTravelPx(),revision:nav.revision()});
    observeMotion?.frame(time);
    nav.follow(frame);
    if(toyLayer?.active())toyLayer.paint();
    if (!nav.moving() && (stroll != null || manual) && !finishing && !loading) {
      finishMovement().catch(() => notice('移动结果尚未确认。'));
    }
    if (!$('#controls').hidden) {
      const [x, y] = nav.windowPoint(frame.rootPosition);
      $('#map i').style.left = x * 100 + '%';
      $('#map i').style.top = y * 100 + '%';
    }
  } else {lastTime=null;groundPresentation.reset();}
  if (active()) animation = requestAnimationFrame(tick);
}

function showChat(chat) {
  $('#jetson').disabled = chat.connection === 'local';
}

function showShelf({ catalog, life }) {
  toyLayer?.update(life);
  const observed=life.toys?.phase==='beside' && life.toys.beads.find(b=>b.id===life.toys.target);
  toyGlance.update(observed ? [observed.id,...observed.point].join('/') : null);
  shelfVersion = life.revision;
  currentPosture = life.display_posture ?? life.posture;
  refreshBodyPreview();
  $('[data-posture=invite]').textContent = life.pending ? '取消邀请' : '邀她休息';
  if (catalog) $('#shelf').replaceChildren(...catalog.map(book => {
    const line = document.createElement('div');
    line.textContent = '《' + book.title + '》 ' + book.bookmark.through + ' / ' + book.unit_count;
    return line;
  }));
  const reading = life.reading;
  const play = life.toys, bead = play?.target === 'pearl' ? '珍珠' : '珊瑚珠';
  $('#activity').textContent = play ? (play.phase === 'beside' ? '停在' : '走向') + bead + (play.phase === 'beside' ? '旁' : '') : reading && reading.phase !== 'shelved'
    ? reading.book.title + ' · ' + ({ awaiting_book: '待取书', awaiting_seat: '待落座', reading: '阅读中', paused: '已暂停' }[reading.phase] ?? '')
    : ({ idle: '站立', nap: '小憩', eat: '吃点心', read: '看书', sit: '坐下', walk: '散步' }[currentPosture] ?? currentPosture);
}

let generation = 0, animation, grant = 0;
let manual = false, finishing = false;
const sourceLabel = () => engine.metadata.navigation?.source === 'neural' ? '神经导航' : '基础导航 · 缺少可用权重';

function describeMotion(life, blocked) {
  const last = life.last_decision;
  const origin = last?.source === 'jetson' ? 'Jetson' : '本地';
  const label = blocked ? '免打扰' : $('#lock').checked ? '已锁定' : manual ? '手动移动'
    : life.motion ? ({ jetson:'Jetson', manual:'手动' }[life.motion_source] ?? '本地') + ' · ' + life.motion.prompt
    : last ? origin + ' · ' + ({ keep: '保持当前活动', stop: '停下', move: '当前无移动目标', tail: life.tail ? '调整尾姿' : '保持当前活动' }[last.action] ?? '休息')
    : '等待自主选择';
  $('#motionStatus').textContent = sourceLabel() + '　' + label;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!pendingFloorAction && active() && (!verifying||measureIdle||!!walkReview?.rafMode)) pollTimer = setTimeout(poll, 1000);
}

async function permit(allowed) {
  if(ordinaryIdleProfile){idlePermitKnown=false;revokeOrdinaryIdle('permission');}
  const token = ++generation;
  clearTimeout(pollTimer);
  const visible=!paused&&!hidden&&(verifying||!!active()),permitMovement=allowed&&!$('#lock').checked;
  if(!visible||!permitMovement)lastPermitAllowed=false;
  const value = await invoke('desktop_control', {
    visible,allowed:permitMovement,
    lively: $('#lively').checked,
    jetson: $('#jetson').checked && !$('#jetson').disabled,
  });
  if (token !== generation) return false;
  grant=value;lastPermitAllowed=!!(visible&&permitMovement);
  if(ordinaryIdleProfile)idlePermitKnown=Number.isSafeInteger(value)&&value>0&&visible;
  return true;
}

async function applyLife(result, observation) {
  const { life, blocked } = result;feedBlocked=Boolean(blocked);
  // The domain still reports the previous sit while the feet are returning.
  // Its routine poll is not an owner action and must not restart that sit.
  if(pendingFloorAction&&!blocked)return;
  const floorPosture=life.display_posture??life.posture;
  if(floorSitOwner.claimed()&&(blocked||life.motion||life.toys||!['sit','nap'].includes(floorPosture))){
    const owner=generation;
    if(!await floorSitOwner.release()||owner!==generation)return;
  }
  if(deskController?.active){if(blocked||life.motion||(life.posture&&life.posture!=='idle')||life.toys)releaseDesk('scene/life changed');return;}
  if('air_ball' in result)airBall?.update(result.air_ball);else airBall?.cancel();
  if(blocked && edgeSource) await edgeSource.close();
  showShelf(result);
  if(blocked){clearTouch();toyGlance.cancel();toyLayer?.clear();}
  describeMotion(life, blocked);
  if (manual || (!active() && !verifying)) return;
  if (mood !== result.mood) {
    mood = result.mood;
    currentLife = null;
  }
  if (life.motion && !blocked && !$('#lock').checked) {
    currentLife = null;
    stroll = followLife(nav, life, stroll);
  } else {
    if (stroll != null) {
      stroll = null;
      await nav.sync({finishGroundSupport:true});
    }
    if (!nav.moving() && currentLife !== currentPosture) {
      const floor=['sit','nap'].includes(currentPosture)&&!blocked&&!life.motion&&!life.toys&&floorSitOwner.enabled()&&floorSitOwner.request(currentPosture);
      engine.setIntent({ prompt: floor||currentPosture==='nap'?'idle':currentPosture, ...(mood && { mood }), spatialTarget: [...engine.getState().frame.rootPosition] });
      currentLife = currentPosture;
    }
  }
  attention.apply(!blocked && !$('#lock').checked ? life.tail : null, observation.revision, performance.now(),
    life.tail ? {id:life.tail_serial,until:life.tail_until,wall:Date.now(),private:life.tail_private,interrupted:life.tail_private&&observation.tailInterrupted?.()} : null);
  observeMotion?.begin(life);
}

async function poll() {
  clearTimeout(pollTimer);
  const token = ++generation;
  try {
    const observation = attention.observe(), sent=performance.now(), beforeTouch=touchSequence, beforePointer=privatePointerEpoch,idleTicket=idleAdmission?.ticket();
    const result = await invoke('desktop_life', { generation: grant, pointer: observation.cue, privatePointerQuiet: !privatePointerBusy });
    if(measureIdle){resourcePolls++;const l=result.life;if((l.display_posture??l.posture)!=='idle'||l.motion||l.toys)resourceNonIdle++;}
    if (token !== generation) return;
    const idleBusy=ordinaryIdleProfile?ordinaryIdleReadback(result,deskModelEpoch,idleModelBound,idlePermitKnown):result.idleInteraction;
    idleAdmission?.observe(idleTicket,idleBusy,sent,performance.now());
    await applyLife(result, {...observation,tailInterrupted:()=>beforeTouch!==touchSequence});
    if(result.play_bubble && token===generation && beforeTouch===touchSequence && !result.blocked && !$('#lock').checked && performance.now()-sent<=1500
       && result.life.toys?.initiator==='aqua' && result.life.toys.phase==='beside')launchBubble(true);
    if(Number.isSafeInteger(result.own_air_ball)&&result.own_air_ball>0&&!result.play_bubble&&token===generation&&beforeTouch===touchSequence&&beforePointer===privatePointerEpoch&&!privatePointerBusy
       &&!result.blocked&&!$('#lock').checked&&performance.now()-sent<=1500&&result.life.posture==='idle'&&!result.life.motion&&!result.life.toys){
      const placement=await placeHandBall(result.life.revision,result.own_air_ball);
      if(airBallReview&&airBallReview.length<200)airBallReview.push({stage:'private opportunity',result:placement,revision:result.life.revision,locomotion:frame.locomotion,speed:Math.hypot(...frame.rootVelocity),yaw:frame.rootYaw});
    }
    return result.life;
  } catch (error) {
    if (verifying) throw error;
    if (token === generation){revokeOrdinaryIdle('life-unknown');notice('生活状态未同步。');}
  } finally {
    if (token === generation) schedulePoll();
  }
}

async function finishMovement() {
  finishing = true;
  const revision = stroll;
  const outcome = nav.arrived() ? 'arrived' : 'blocked';
  const token = ++generation;
  try {
    if (revision != null) {
      const life = await invoke('motion_receipt', { revision, outcome });
      if (token === generation) {
        describeMotion(life, false);
        if (!life.motion) {
          showShelf({life});
          engine.setIntent({ prompt: ['sit','nap'].includes(currentPosture)?'idle':currentPosture, ...(mood && { mood }), spatialTarget: [...frame.rootPosition] });
          attention.restore(performance.now());
        }
      }
      return life;
    }
  } finally {
    finishing = false;
    if (token === generation) {
      stroll = null;
      manual = false;
      currentLife = null;
      if (outcome === 'blocked') await nav.sync();
      if (token === generation) {
        if (revision == null) await permit(true);
        schedulePoll();
      }
    }
  }
}

async function interrupt(rebinding=false,preserveDrag=false) {
  ++floorActionSerial;pendingFloorAction=0;floorSitOwner.reset();
  groundPresentation.reset();
  if(!rebinding)++ownerControlEpoch;
  revokeOrdinaryIdle('interrupt');
  clearTouch(preserveDrag);toyGlance.cancel();toyLayer?.clear();
  if(edgeSource) await edgeSource.close();
  attention.reset();
  const old = stroll;
  stroll = null;
  manual = false;
  ++generation;
  clearTimeout(pollTimer);
  const measured = nav.sync();
  if (old != null) await invoke('motion_receipt', { revision: old, outcome: 'cancelled' }).catch(() => {});
  const revoked=await permit(false);
  await measured;
  return revoked;
}

async function visibility() {
  if(measureIdle)resourceVisibilityPending++;
  try {
  idleClock?.reset();idleAdmission?.reset();idleWakePending=[];idleNear=false;
  cancelAnimationFrame(animation);
  lastTime = null;
  await interrupt();
  if (!active()) {
    caudalLimiter?.reset();
    // Pause freezes the last visible pose; resume performs the pending local withdrawal.
    // The hidden scene has no support or permissions to replay when the user returns.
    if(hidden||document.hidden)dismissHiddenDesk();
  }
  if (active()) {
    if (!await permit(!measureIdle)) return;
    cancelAnimationFrame(animation);
    if(!walkOwnerCheck)animation = requestAnimationFrame(tick);
    await poll();
  }
  }finally{if(measureIdle)resourceVisibilityPending--;}
}
const bubble = action => invoke('desktop_bubble', { action });
const prefs = () => ({ lock: $('#lock').checked, lively: $('#lively').checked, jetson: $('#jetson').checked,
  connected: !$('#jetson').disabled, paused, form });

async function releaseFloorForAction(serial) {
  const epoch=ownerControlEpoch;
  pendingFloorAction=serial;++generation;clearTimeout(pollTimer);
  let released=false;
  try{released=await floorSitOwner.release();}finally{if(pendingFloorAction===serial)pendingFloorAction=0;}
  const current=serial===floorActionSerial&&epoch===ownerControlEpoch;
  if(!released||!current){
    if(verifying)throw Error('floor-sit handoff: '+JSON.stringify({released,serial,current:floorActionSerial,epoch,now:ownerControlEpoch,owner:floorSitOwner.state()}));
    if(current)notice('她正在重新站稳。');
    return false;
  }
  return true;
}
async function manualMove(point, prompt) {
  if (!active() || $('#lock').checked) return;
  wakeIdle('manual-navigation');
  const serial=++floorActionSerial;
  if(floorSitOwner.claimed()&&!await releaseFloorForAction(serial))return;
  await interrupt();
  if (!active() || $('#lock').checked) return;
  manual = true;
  nav.move(point, { prompt });
  currentLife = null;
  await poll();
}
async function posture(action) {
  wakeIdle('posture');
  const serial=++floorActionSerial;
  if((!['sit','nap'].includes(action)||floorSitOwner.state().leaving)&&floorSitOwner.claimed()&&!await releaseFloorForAction(serial))return;
  if(action==='nap'&&!floorSitOwner.enabled())return notice('她没有可确认的地面休息姿势，先保持清醒。');
  if(action==='own-desk')return deskToggle();
  if(deskController?.active){
    releaseDesk('another activity requested');
    return notice('正在收起小桌，收手后可继续。');
  }
  deskApproach?.cancel();
  if (!active() && !verifying) return notice('请先恢复活动。');
  if (manual && !await permit(true)) return;
  clearTimeout(pollTimer);
  const token = ++generation;
  attention.reset();
  stroll = null;
  manual = false;
  currentLife = null;
  try {
    if (nav.moving() || finishing) await nav.sync({finishGroundSupport:true});
    if (token !== generation) return;
    const life = await invoke('desktop_posture', { action });
    if (token !== generation) return;
    await applyLife({ life, mood, blocked:false }, attention.observe());
    notice(({ declined: '她暂时不想休息', deferred: '稍后再休息', cancelled:'已取消邀请' })[life.outcome] ?? '');
    return life;
  } catch (error) {
    if (verifying) throw error;
    if (token === generation) notice(typeof error === 'string' ? error : '动作未确认。');
  } finally {
    if (token === generation) schedulePoll();
  }
}
async function playAction(action,revision=shelfVersion){
  revokeOrdinaryIdle('toy-action');
  deskApproach?.cancel();
  if(deskController?.active){releaseDesk('another toy requested');return;}
  if(!active()&&!verifying)return;
  const token=++generation;clearTimeout(pollTimer);
  try{
    const life=await invoke('desktop_toys',{action,revision});
    if(token!==generation)return;
    await applyLife({life,mood,blocked:false},attention.observe());return life;
  }catch(error){if(verifying)throw error;notice(typeof error==='string'?error:'玩具状态已更新。');}
  finally{if(token===generation)schedulePoll();}
}

function wire(onPosture = posture, contactCheck = null, gestureCheck=null) {
  let lastSkin=null;
  // A probe and its detail share the exact same depth-winning read. Do not
  // re-use a previous display frame across an asynchronous host hand-off.
  const surfaceAt=(x,y)=>{
    const hit=renderer.contactAt(x,y);
    lastSkin={x,y,owner:renderer,pose:frame,hit};return hit;
  };
  const ownedDetail=p=>{
    const snap=lastSkin;
    const hit=snap?.x===p.x&&snap.y===p.y&&snap.owner===renderer&&snap.pose===frame?snap.hit:surfaceAt(p.x,p.y);
    return hit.part===p.part?hit.detail:null;
  };
  const passiveEligible=()=>!!(active()&&!loading&&!manual&&!finishing&&!feedBlocked&&$('#lively').checked&&$('#controls').hidden&&
      !nav?.moving()&&currentLife===currentPosture&&['idle','sit','read'].includes(currentPosture)&&
      !toyLayer?.active()&&!airBall?.active()&&!deskController?.active&&!edgeSight&&!toySight&&!touchSight&&flukeBubble.phase()==='idle');
  if(deskEnabled&&!$('[data-posture=own-desk]')){
    const b=document.createElement('button');b.type='button';b.dataset.posture='own-desk';b.textContent='小桌边歇会儿';b.hidden=true;$('#actions').append(b);deskLabel();
  }
  if(airBallAvailable&&!$('[data-action=air-ball]')){const b=document.createElement('button');b.type='button';b.dataset.action='air-ball';b.textContent='放个浮泡';b.title='把浮泡放在她手边';$('[data-action=fluke-bubble]').after(b);}
  toyLayer??=createToyLayer({invoke,measured:()=>nav.measured(),request:playAction,report:e=>notice(String(e))});
  controls = installControls({
    toys:()=>playAction({kind:toyLayer.active()?'put_away':'offer'}),flukeBubble:offerBubble,airBall:async()=>{if(!airBallAvailable)return;if(airBall.active()){if(airBall.state()?.spent)return airBall.cancel();return airBall.nudge();}if(!airBall.canOffer())return notice($('#lock').checked?'位置已锁定，浮泡暂时收起。':'等她闲下来、站稳了再放吧。');const result=await placeHandBall(shelfVersion);if(result!=='placed')notice(result==='unreachable'?'眼前没有可安全碰到的浮泡。':'她刚换了动作，等站稳再放吧。');},
    verifying, prefs, doubleClickMs, posture:action=>action==="own-desk"?Promise.resolve(deskToggle()):onPosture(action),
    bubble:async action=>{if(idleClock){idleAdmission.invalidate();wakeIdle('chat');}releaseDesk("chat");airBall?.cancel();if(gestureCheck&&action==='chat-open')gestureCheck.bubbleRequests++;await bubble(action);if(gestureCheck&&action==='chat-open')gestureCheck.bubbleReceipts++;},
    reflect:(kind,point)=>{
      wakeIdle('touch-reflect');
      // A release-time body token may anticipate the owner's touch with only
      // its existing visual cue. Native accounting still waits for single-click
      // arbitration. True tactile feedback remains on the accepted receipt.
      const body=point?.bodyAttention;
      ordinaryAnatomicalTiming?.({kind:'reflect',at:performance.now()});
      if(body){
        if(point.trustedRelease===true&&point.detail&&!edgeSight&&!toySight&&
           bodyTouchGate.pendingCurrent(body,bodyTouchContext())&&!touchReflexOwner&&
           engine.previewTouch(body,point.detail)){
          touchReflexOwner=body;
          ordinaryAnatomicalTiming?.({kind:'reflexPreview',at:performance.now()});
        }
        if(bodyTouchGate.preview(body,bodyTouchContext(),cue=>!edgeSight&&!toySight&&startTouchSight(cue.target,cue.raisedFromBook,body))){
          if(gestureCheck)gestureCheck.attentionPulses=(gestureCheck.attentionPulses??0)+1;
          ordinaryAnatomicalTiming?.({kind:'preview',at:performance.now()});
        }
        return;
      }
      const shown=reflectTouch(point);if(gestureCheck&&shown)gestureCheck.reflections++;
      if(shown)ordinaryAnatomicalTiming?.({kind:'preview',at:performance.now()});
    },
    cancelReflex:()=>cancelTouchReflex(touchReflexOwner),
    validTouch:point=>!point?.bodyAttention||bodyTouchGate.pendingCurrent(point.bodyAttention,bodyTouchContext()),
    discardTouch:point=>{const t=point?.bodyAttention;if(t){bodyTouchGate.discard(t);cancelTouchReflex(t);clearTouchSight(t);}},
    onBodyPress:()=>{wakeIdle('body-press');releaseDesk('body press');},
    pointer: trackPointer,
    idlePointerTicket:idleAdmission?()=>idleAdmission.ticket():undefined,
    editorInk: () => {
      const canvas=$('canvas');
      if(!renderer || !canvas) return null;
      // Render only current character + its own carried activity prop, never scene/toy-stage or another window.
      // The edit freeze avoids sampling a moving silhouette each frame.
      const dpr=Math.min(devicePixelRatio,2);
      const w=Math.round(innerWidth*dpr),h=Math.round(innerHeight*dpr);
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      renderer.render(frame);
      const gl=canvas.getContext('webgl2'), rgba=new Uint8Array(canvas.width*canvas.height*4);
      gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      if(gl.getError()!==gl.NO_ERROR)return null;
      const ink=editorInkSnapshot(rgba,canvas.width,canvas.height);
      if(!ink)return null;
      const support=renderer.editorScaleAnchor();
      const candidate=support?.point;
      const within=candidate&&candidate[0]>=ink.left&&candidate[0]<=ink.right&&candidate[1]>=ink.top&&candidate[1]<=ink.bottom;
      return {...ink,anchor:within?support:{kind:'body',point:[(ink.left+ink.right)/2,(ink.top+ink.bottom)/2]}};
    },
    error: () => notice('操作未确认，请重试。'),
    edit: async value => { revokeOrdinaryIdle('edit');editing = value; if(value && edgeSource)await edgeSource.close(); if (!verifying||idlePackageObserver) await visibility(); },
    visible: async value => {
      if (hidden === !value) return;
      hidden = !value;
      if (!value) {editing = false; if(edgeSource) await edgeSource.close();}
      if (!verifying||measureIdle) await visibility();
    },
    prepareLeafHold:point=>{
      if(!active()||loading||!caudalLimiter?.supportsLeafPressure)return null;
      const leaf=renderer.pickElasticLeaf(point.x,point.y);if(!leaf)return null;
      return {epoch:touchEpoch,owner:renderer,limiter:caudalLimiter,leaf,yaw:frame?.rootYaw??0,pressAt:performance.now()};
    },
    beginLeafHold:(initial,point)=>{
      wakeIdle('leaf-hold');
      if(!active()||loading||initial?.epoch!==touchEpoch||initial.owner!==renderer||initial.limiter!==caudalLimiter)return null;
      const next=renderer.pickElasticLeaf(point.x,point.y);if(!next)return null;
      const ticket=caudalLimiter.beginElasticHold(initial.leaf,.65,initial.yaw);if(!ticket)return null;
      if(!caudalLimiter.refreshElasticHold(ticket,next,frame?.rootYaw??0)){caudalLimiter.releaseElasticHold(ticket);return null;}
      // Local transient feedback only. The duration is an explicit press,
      // not measured mouse force or a second relationship/touch receipt.
      const region=heldLeafRegion(initial.leaf.surface,next.surface);
      if(region)
        engine.passiveTouch({...region,gesture:'hold',dwellMs:Math.max(0,performance.now()-initial.pressAt)});
      const attention=leafAttentionToken(point,next);
      if(attention&&bodyTouchGate.preview(attention,bodyTouchContext(),cue=>startTouchSight(cue.target,cue.raisedFromBook,attention))&&gestureCheck)gestureCheck.attentionPulses=(gestureCheck.attentionPulses??0)+1;
      if(gestureCheck&&"leafHolds" in gestureCheck)gestureCheck.leafHolds++;return {...initial,ticket,attention};
    },
    refreshLeafHold:(entry,point)=>!!(active()&&!loading&&entry.epoch===touchEpoch&&entry.owner===renderer&&entry.limiter===caudalLimiter&&caudalLimiter.refreshElasticHold(entry.ticket,renderer.pickElasticLeaf(point.x,point.y),frame?.rootYaw??0)),
    releaseLeafHold:entry=>{if(entry?.attention){bodyTouchGate.discard(entry.attention);clearTouchSight(entry.attention);}const released=entry?.limiter.releaseElasticHold(entry.ticket);if(released&&gestureCheck&&"leafReleases" in gestureCheck)gestureCheck.leafReleases++;return released;},
    contactDetail:ownedDetail,
    canPassiveGesture:passiveEligible,
    passiveFixture:previewStatus?.anatomicalPassiveLivePath===true,
    passiveDiagnostic:previewStatus?.anatomicalPassiveDiagnostic===true?e=>ordinaryAnatomicalTiming?.(e):undefined,
    passiveEligibilityState:previewStatus?.anatomicalPassiveDiagnostic===true?()=>({eligible:passiveEligible(),active:!!active(),documentHidden:document.hidden,loading,manual,finishing,feedBlocked,lively:$('#lively').checked,controlsHidden:$('#controls').hidden,moving:!!nav?.moving(),currentLife,currentPosture,toy:!!toyLayer?.active(),air:!!airBall?.active(),desk:!!deskController?.active,edgeSight:!!edgeSight,toySight:!!toySight,touchSight:!!touchSight,bubble:flukeBubble.phase()}):undefined,
    onPassiveGesture:async event=>{
      const {detail,kind,dwellMs,point,continuation,tempo}=event,rendererAtHit=renderer,epoch=touchEpoch,nativeRevision=grant;
      const measured=performance.now();
      if(!detail||!passiveEligible())return;
      const witness=previewStatus?.anatomicalPassiveLivePath===true?ordinaryAnatomicalTiming:null;
      witness?.({kind:'passiveRecognized',at:measured,gesture:kind,region:detail.region,side:detail.side,continuation:continuation===true,dwellMs,tempo});
      const allowed=await invoke('desktop_passive_attention');
      witness?.({kind:'passivePermission',at:performance.now(),gesture:kind,allowed:allowed===true});
      if(!allowed)return;
      if(renderer!==rendererAtHit||epoch!==touchEpoch||nativeRevision!==grant||performance.now()-measured>200||!passiveEligible())return;
      const now=ownedDetail(point);
      if(now?.region!==detail.region||now?.side!==detail.side)return;
      if(engine.passiveTouch({...detail,gesture:kind,dwellMs,continuation,tempo,mood})){
        witness?.({kind:'passiveActuator',at:performance.now(),gesture:kind,region:detail.region,side:detail.side,continuation:continuation===true,dwellMs});
        wakeIdle('skin-gesture');
        if(gestureCheck)gestureCheck.passive=(gestureCheck.passive??0)+1;
      }
    },
    prepareTouch:(point,trustedRelease=false)=>{
      if(confirmedHeadRegion(point)){
        // No cursor-directed glance here: a face flinch, a fin stroke and a
        // crown tilt have distinct directions and keep any current book grip.
        // The release preview is reversible and spends no mood or chat credit.
        const token=bodyTouchGate.capture(point,bodyTouchContext(),null);
        return token?{...point,bodyAttention:token,trustedRelease}:point;
      }
      if(point.part==='body'){
        const context=bodyTouchContext();
        const cue=context.eligible&&!edgeSight&&!toySight?renderer.bodyTouchSight([point.x,point.y],[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]],form==='mature'&&currentPosture==='read'):null;
        const token=bodyTouchGate.capture(point,context,cue);return token?{...point,bodyAttention:token,trustedRelease}:point;
      }
      if(point.part!=='tail')return point;
      const owner=renderer,limiter=caudalLimiter,yaw=frame?.rootYaw??0;
      const leaf=limiter?.supportsLeafPressure?owner?.pickElasticLeaf?.(point.x,point.y):null;
      const bodyAttention=leafAttentionToken(point,leaf);
      return {...point,localTouch:{epoch:touchEpoch,owner,limiter,yaw,leaf},...(bodyAttention?{bodyAttention}:{})};
    },
    touch: async (kind,point) => {
      wakeIdle('native-touch');
      const saved=point?.localTouch,body=point?.bodyAttention;
      if(saved&&(saved.epoch!==touchEpoch||saved.owner!==renderer||saved.limiter!==caudalLimiter))return;
      if(body&&!bodyTouchGate.claim(body,bodyTouchContext())){cancelTouchReflex(body);clearTouchSight(body);return;}
      if(gestureCheck)gestureCheck.attempts++;
      ordinaryAnatomicalTiming?.({kind:'attempt',at:performance.now()});
      if(!body){touchSequence++;attention.interruptPrivate();if(ownBubble)clearBubble();}
      const beforeTouch=touchSequence;
      const epoch=touchEpoch,owner=renderer,sample=contactCheck?.current;
      const limiter=caudalLimiter,yaw=saved?.yaw??frame?.rootYaw??0;
      // Use the hit tested at release, rather than raycasting the moved tail
      // again after the platform's double-click window has elapsed.
      const leaf=saved?saved.leaf:kind==='tail'&&point&&limiter?.supportsLeafPressure?owner?.pickElasticLeaf?.(point.x,point.y):null;
      if(sample)sample.kind=kind;
      let result;
      try{result=await invoke('desktop_touch',body?{kind,revision:body.revision}:{kind});}
      catch(error){if(body){bodyTouchGate.finish(body,bodyTouchContext(),false);cancelTouchReflex(body);clearTouchSight(body);}throw error;}
      if(gestureCheck){gestureCheck.receipts++;if(result.accepted)gestureCheck.accepted++;}
      ordinaryAnatomicalTiming?.({kind:'receipt',at:performance.now(),accepted:result.accepted===true});
      if(sample){sample.returned=true;sample.accepted=result.accepted;}
      const currentBody=!body||bodyTouchGate.finish(body,bodyTouchContext(),result.accepted&&beforeTouch===touchSequence);
      if(body)clearTouchSight(body);
      if(!currentBody||!result.accepted||epoch!==touchEpoch||owner!==renderer||loading||hidden||paused||editing||dragging){cancelTouchReflex(body);return;}
      // Record the mood for the next deliberate action; keep the currently carried
      // book, seated support, attention contract and current route intact.
      if(leaf&&limiter===caudalLimiter)limiter.noteElasticHit(leaf,.65,yaw);
      mood=result.mood;toyGlance.cancel();
      const local=point?.detail?{...point.detail,gesture:point.gesture??'tap',dwellMs:point.dwellMs,mood:result.mood}:undefined;
      if(body){
        touchSequence++;attention.interruptPrivate();if(ownBubble)clearBubble();
        const previewToken=touchReflexOwner===body?body:undefined;
        const accepted=engine.noteTouch(kind,{...local,previewToken,attentionOnly:true,side:local?local.side??null:body.cue?.side??null});
        if(previewToken){if(!accepted)cancelTouchReflex(body);else touchReflexOwner=null;}
        if(accepted){ordinaryAnatomicalTiming?.({kind:'actuator',at:performance.now()});wakeIdle("native-feedback");
          if(gestureCheck)gestureCheck.directedTouches=(gestureCheck.directedTouches??0)+1;
          // The owned release-time cue is never re-launched on settlement.
        }
      }else if(engine.noteTouch(kind,local)){ordinaryAnatomicalTiming?.({kind:'actuator',at:performance.now()});wakeIdle("native-feedback");}
      if(result.woke) await poll();
    },
    drag: async () => {
      if (dragging || ($('#lock').checked && !editing)) return;
      releaseDesk('drag');
      // The prop lives at the stationary stage anchor; dragging the avatar does not carry a table.
      if(deskController?.active)dismissHiddenDesk();
      // This isolated synthetic DOM fixture proves the normal drag route was
      // selected, not an OS drag on the user's active input desktop.
      if(gestureCheck){gestureCheck.dragRequests++;return;}
      dragging = true;
      const resume=async()=>{dragging=false;await visibility();await bubble('follow');};
      try {
        // Cancel the original navigation generation and wait for its pending
        // position write before taking the physical pointer anchor.
        await interrupt(false,true);
        const started=await invoke('desktop_drag',{action:'begin',token:null,probePoint:null});
        if(!Number.isSafeInteger(started?.token))throw Error('拖动未确认。');
        const token=started.token;
        return {
          move:()=>invoke('desktop_drag',{action:'move',token,probePoint:null}),
          end:async()=>{try{await invoke('desktop_drag',{action:'end',token,probePoint:null});}finally{await resume();}}
        };
      }catch(error){await resume();throw error;}
    },
    inkRow:(xs,y)=>renderer.contactsOnRow(xs,y).map(hit=>hit.part==='prop'?null:hit.part),
    ink: (x,y) => {
      const hit=surfaceAt(x,y);
      if(contactCheck?.current)contactCheck.current.alpha.push(hit.alpha);
      return hit.part==='prop'?null:hit.part;
    },
  });
  // This is the only explicit off-character feeding target; its enclosing
  // details/section remains hidden until the user opens the files panel.
  const feed=document.createElement('div');
  feed.dataset.stomachFeedTarget='';feed.className='stomach-feed';
  feed.textContent='投喂区：把文件拖到这里（原件留在原处）';
  $('#items').before(feed);
  const files = connectStomach(window.__TAURI__, items => {
    $('#count').textContent = items.length;
    $('#items').replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.textContent = '退回 · ' + item.name;
      button.onclick = () => files.release(item.id);
      return button;
    }));
  }, notice, position=>{
    const canvas=$('canvas'),dpr=devicePixelRatio;
    const rendered=canvas&&canvas.width===Math.round(innerWidth*Math.min(dpr,2))&&
      canvas.height===Math.round(innerHeight*Math.min(dpr,2));
    const enabled=Boolean(renderer&&rendered&&!loading&&!hidden&&!paused&&!editing&&!dragging&&!feedBlocked&&
      (verifying||!document.hidden));
    return resolveStomachDrop(position,{enabled,dpr,width:innerWidth,height:innerHeight,canvas,
      elementAt:(x,y)=>document.elementFromPoint(x,y),hit:(x,y)=>renderer.contactAt(x,y)});
  });
  files.refresh();
  for (const option of ['jetson', 'lock', 'lively']) {
    const input = $('#' + option);
    input.onchange = () => {
      if(option==='lock' && input.checked && edgeSource)edgeSource.close().catch(()=>{});
      if (!verifying) localStorage.setItem('aqua.' + option, String(input.checked));
      controls.sync();
      if (!verifying||idlePackageObserver||walkOwnerCheck) visibility().catch(() => notice('桌面状态未同步。'));
    };
  }
  $('#undo').onclick = files.undo;
  $('#close').onclick = async () => {
    paused = true;
    try { await interrupt(); }
    finally { await invoke('desktop_close'); }
  };
  window.addEventListener('pagehide', () => files.dispose(), { once: true });
  window.addEventListener('resize', () => {
    revokeOrdinaryIdle('resize');
    if (!active() && renderer) render(renderer, $('canvas'));
    requestAnimationFrame(groundCalibration.refresh);
  });
  $('#form').onclick = () => switchForm(form === 'chibi' ? 'mature' : 'chibi')
    .catch(() => notice(walking.ordinary?'形态或移动准备未确认。':'切换失败，已保留当前形态。'));
  $('#pause').disabled = false;
  $('#pause').onclick = () => {
    paused = !paused;
    $('#pause').textContent = paused ? '继续' : '暂停';
    controls.sync();
    visibility().catch(() => notice('位置未同步。'));
  };
  document.addEventListener('visibilitychange', () => visibility().catch(() => notice('位置未同步。')));
  $('#map').onclick = async event => {
    if (!active() || $('#lock').checked || !event.detail) return;
    const rect = $('#map').getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    $('#controls').hidden = true;
    await manualMove([Math.max(0, Math.min(1, x)), y > 0.9 ? 1 : Math.max(0, y)], 'move');
  };
  $('#gift').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData($('#gift'));
    const book = { key: { id: crypto.randomUUID(), edition: '1' }, title: data.get('title').trim(),
      units: data.get('text').split(/\r?\n/).map(line => line.trim()).filter(Boolean) };
    try {
      await invoke('desktop_read', { revision: shelfVersion, action: { kind: 'gift_book', book } });
      notice('已加入本机书架。');
      $('#gift').reset();
      await poll();
    } catch { notice('赠书未确认，请检查内容和书架。'); }
  };
  return files;
}

// These capabilities lead back to the live host, not a diagnostic copy of the body.
let diagnosticModule;
function diagnostics() {
  return diagnosticModule ??= import('./desktop_diagnostics.mjs');
}
function diagnosticHost() {
  return {$,invoke,notice,permit,posture,bubble,engine,wire,switchForm,finishMovement,tailSpan,
    activitySupport:()=>({floor:floorSitOwner.enabled(),revision:shelfVersion,posture:currentPosture}),
    get nav(){return nav;},get renderer(){return renderer;},get form(){return form;},
    get stroll(){return stroll;},get grant(){return grant;},get generation(){return generation;},
    get frame(){return frame;},set frame(value){frame=value;},get stage(){return stage;},set stage(value){stage=value;}
  };
}

try {
  const status = await bootStatus;
  doubleClickMs=status.doubleClickMs??500;
  if (status.observeMotion) observeMotion = (await diagnostics()).observeBodyMotion(diagnosticHost());
  deskEnabled=status.ownDeskCandidate===true;matureDeskTrial=deskEnabled&&status.matureDeskTrial===true;
  combinedQDeskTrial=deskEnabled&&status.ownDeskCheck===true&&status.verifying===true&&status.combinedQDeskTrial===true&&!matureDeskTrial;
  combinedQDeskPackage=deskEnabled&&status.combinedQDeskPackage===true&&!matureDeskTrial&&!combinedQDeskTrial;
  if(deskEnabled)deskBridge=createDeskTicketBridge({invoke,context:deskRegistration,start:startDeskFromTicket,release:releaseDeskLocal,onRecovered:status.deskReloadCheck===true?w=>{deskRecoverProof=w;}:undefined});
  if(deskBridge&&supportTrial)deskApproach=createDeskApproach({
    snapshot:()=>({owner:deskController,model:deskModelEpoch,gesture:touchSequence,eligible:deskEligible(),pose:frame}),
    face:yaw=>engine.requestRestFacing(yaw),abort:()=>engine.cancelRestFacing(),offer:()=>deskBridge.toggle(),changed:deskLabel,
  });
  awakeSitCheck=status.awakeSitCheck===true;resourceCheck=status.resourceCheck===true;resourceSampledTextures=resourceCheck&&status.resourceSampledTextures===true;resourceIdle30=resourceCheck&&status.resourceIdle30===true;
  const idleSelection=selectOrdinaryIdle(status);idlePackageObserver=idleSelection.observer;ordinaryIdleProfile=idleSelection.enabled;idlePolicyName=ordinaryIdleProfile?status.idleProfile:null;measureIdle=resourceCheck||idlePackageObserver;
  if(resourceIdle30||ordinaryIdleProfile){
    try{
      await window.__TAURI__.event.listen('aqua:idle-interaction-changed',()=>{idleAdmission?.invalidate();wakeIdle('bubble-state');});
      idleClock=createIdleCadence();idleAdmission=createIdleAdmission();
      document.addEventListener('pointerdown',()=>wakeIdle('pointer-down'),true);
      if(ordinaryIdleProfile)for(const name of ['click','keydown'])document.addEventListener(name,()=>revokeOrdinaryIdle('owner-menu'),true);
    }catch(error){if(resourceIdle30)throw error;ordinaryIdleProfile=false;idleClock=idleAdmission=null;}
  }
  verifying = status.verifying;cranialNativeTrial=status.anatomicalTouchCheck===true;traceSurface=status.ledgeTraceCheck===true||status.ownDeskCheck===true||!!status.groundWalkCheck||status.awakeSitCheck===true||status.idleActivityCheck===true||status.anatomicalTouchLivePath===true;surfacePipeSource=status.ledgePipeCheck===true?String(status.ledgePipeSource??''):null;leafHoldCheck=status.leafHoldCheck===true;gestureSupportRig=status.gestureSupportRig===true;airBallAvailable=status.airBallAvailable===true;airBallCheck=status.airBallCheck===true;
  if(airBallAvailable){if(airBallCheck)airBallReview=[];const {createAirBallInteraction}=await import('./air_ball_interaction.mjs');airBall=createAirBallInteraction({onChange:spent=>{const b=$('[data-action=air-ball]');if(b){b.textContent=spent==null?'放个浮泡':spent?'收起浮泡':'把浮泡拨开';b.title=b.textContent;}},observe:e=>{if(airBallReview&&airBallReview.length<200)airBallReview.push(e);},request:action=>{
      // Only the isolated journey check can install this callback. Capture the
      // already drawn visible skin frame before its verified receipt crosses IPC.
      if(airBallReview&&captureAirReceipt&&action.kind==='contact')captureAirReceipt(action,$('canvas'),renderer.projectPoint(action.point));
      return invoke('desktop_air_ball',{action:action.kind==='self_offer'?{...action,pointer_quiet:!privatePointerBusy}:action});
    },ready:()=>!!renderer&&!document.hidden&&!paused&&!hidden&&!loading&&!editing&&!dragging&&!manual&&!feedBlocked&&!nav?.moving()&&!$('#lock').checked&&flukeBubble.phase()==='idle'&&currentPosture==='idle'&&!toyLayer?.active(),notice});}
  if (status.imageCheck || status.voiceCheck || status.readbackCheck || status.recordingCheck) {
    stage = 'hidden chat composer';
    if(status.readbackCheck) await window.__TAURI__.event.listen('aqua:readback-close-check',async({payload})=>{
      try {if(!(await invoke('desktop_status')).readbackActive)throw Error('no active reader before close');
        await bubble('close');
        if((await invoke('desktop_status')).readbackActive)throw Error('closing the bubble kept its reader');
        await invoke('desktop_verify',{passed:true,stage:payload+'; closing original WebView revoked active reader'});
      } catch(e){await invoke('desktop_verify',{passed:false,stage:String(e)});}
    });
    await bubble('compact');
    // The bubble owns this verifier. No model loading, sensor poll or autonomous movement.
    await new Promise(() => {});
  }
  if(status.texturePixelsCheck===true){
    stage='isolated actual texture pixel comparison';const {checkTexturePixels}=await import('./check_texture_pixels.mjs');
    const result=await checkTexturePixels(invoke);await invoke('desktop_verify',{passed:result.passed,stage:JSON.stringify(result)});await new Promise(()=>{});
  }
  nav = createNavigation(engine, target => {
    if(!ordinaryWalkProbe||!target)return invoke('window_location',{target,stroll});
    const seq=++ordinaryPlacementSeq;ordinaryWalkProbe.event({kind:'placement-send',seq,at:performance.now(),target,revision:nav.revision()});
    return invoke('window_location',{target,stroll}).then(actual=>{
      ordinaryWalkProbe?.event({kind:'placement-ack',seq,at:performance.now(),actual});return actual;
    },error=>{ordinaryWalkProbe?.event({kind:'placement-error',seq,at:performance.now(),error:String(error)});throw error});
  }, notice, status.arrivalTolerance);
  $('#jetson').checked = verifying ? status.liveCheck
    : status.chat.connection !== 'local' && localStorage.getItem('aqua.jetson') !== 'false';
  $('#lively').checked = verifying || localStorage.getItem('aqua.lively') !== 'false';
  $('#lock').checked = !verifying && localStorage.getItem('aqua.lock') === 'true';
  showChat(status.chat);
  const savedScale = Number(localStorage.getItem('aqua.scale'));
  if (!verifying && savedScale >= 40 && savedScale <= 220)
    await invoke('desktop_scale', { percent: savedScale });
  await nav.sync();
  frame = engine.getState().frame;
  let checkRig;
  if(status.edgeCheck||status.toyCheck||status.gestureCheck||status.ownDeskCheck||status.idleActivityCheck||status.groundWalkCheck||status.awakeSitCheck||status.cranialCostCheck)captureRig=asset=>{checkRig=asset;};
  await switchForm(!verifying && localStorage.getItem('aqua.form') === 'mature' ? 'mature' : 'chibi');
  if(measureIdle){
    stage=idlePackageObserver?'ordinary package idle observer':'private actual idle desktop resource windows';const idleTrace={reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,directedTouches:0,attentionPulses:0};let menuReceipt;
    wire(status.awakeSitCheck?(action=>menuReceipt=posture(action)):posture,null,resourceIdle30||idlePackageObserver||status.awakeSitCheck?idleTrace:null);$('#lively').checked=false;
    const menu=async action=>{menuReceipt=null;$('[data-action=actions]').click();if($('#actions').hidden)throw Error('actual action menu did not open');$('[data-posture='+action+']').click();if(!menuReceipt)throw Error('no menu receipt');return menuReceipt;};
    const counts=()=>({raf:resourceRaf,draws:resourceDraws,polls:resourcePolls,nonIdlePolls:resourceNonIdle,bodySteps:resourceBodySteps,paired:idlePaired,steps:idleSteps,skips:idleSkips});
    const visibleState=()=>({documentHidden:document.hidden,hidden,active:!!active(),visibilityPending:resourceVisibilityPending,posture:currentPosture,moving:nav.moving(),toy:!!toyLayer?.active(),desk:!!deskController?.active});
    const quietEvidence=()=>({eligible:quietIdle(),idleModelBound,idlePermitKnown,ordinaryIdleProfile,expressing:expressingNow(),mood,clock:idleClock?.diagnostics(),active:!!active(),form,loading,manual,finishing,feedBlocked,navMoving:nav?.moving(),stroll:stroll!==null,currentPosture,currentLife,loc:frame?.locomotion,speed:Math.hypot(...(frame?.rootVelocity??[Infinity])),activity:frame?.activityPose,tailSupport:!!frame?.tailSupport,elastic:!!frame?.caudalElastic,touch:!!touchSight,edge:!!edgeSight,toy:!!toySight,cue:!!attention.observe().cue,near:idleNear,admission:idleAdmission?.state(),dockHidden:$('.pet-dock').hidden,controlsHidden:$('#controls').hidden,ticket:!!deskBridge?.ticket,pending:!!deskBridge?.pending,desk:!!deskController?.active,air:!!airBall?.active(),toyActive:!!toyLayer?.active(),bubble:flukeBubble.phase(),edgeSource:!!edgeSource,jaw:frame?.blendShapes?.jawOpen,blink:frame?.blendShapes?.blink});
    // Only the exact isolated resource verifier may change cranial admission
    // in place. No asset, renderer, window, texture, or UI configuration changes.
    const cranialCost=status.cranialCostCheck===true?{
      select(on){
        if(!active()||loading||!checkRig||nav.moving()||currentPosture!=='idle')throw Error('private cranial selection refused');
        const softHemTrial=walking.ordinary&&walkReview?.softHem===true&&form==='chibi';
        cranialNativeTrial=on===true;
        caudalLimiter=createCaudalFrameLimiter(checkRig,{cranial:cranialNativeTrial,swingSoleClearance,...(softHemTrial?{cloth:true}:{})});
        frame=caudalLimiter.apply(engine.getState().frame,0);
        lastTime=null;
        return deskModelEpoch;
      },
      gaze(side){
        const p=frame.rootPosition,yaw=frame.rootYaw??0,theta=yaw+side*.64;
        engine.setGazeTarget(side?[p[0]+1.6*Math.sin(theta),p[1]+EYE_HEIGHT,p[2]+1.6*Math.cos(theta)]:null);
      }
    }:null;
    const {checkIdleResources}=await import('./check_idle_resources.mjs');
    await checkIdleResources({cranialCost,invoke,controls,idleTrace,resourceIdle30,resourceSampledTextures,idlePackageObserver,ordinaryIdleProfile,idleProfile:status.idleProfile??null,rearHairQuietIdleTrial,rearHairReceipt:rearHairStatus?rearHairReceipt:null,idleClock,idleWakes,doubleClickMs,active,counts,quietEvidence,visibleState,switchForm,posture,permit,poll,visibility,idleLifecycleCheck:status.idleLifecycleCheck,idleActivityCheck:status.idleActivityCheck,awakeSitCheck:status.awakeSitCheck,observeDraw:fn=>{awakeSitDraw=fn;},menu,syncNav:()=>nav.sync(),bodyTimestamp:()=>frame?.timestampMs,rig:()=>renderer,rigAsset:()=>checkRig,pose:()=>frame,navigationState:()=>({moving:nav.moving(),arrived:nav.arrived(),measured:nav.measured(),grant}),form:()=>form,floorSitCheck:floorSitTrial,matureFloorRestExpected:status.matureFloorRest?.enabled===true,floorSitState:()=>floorSitOwner.state(),setStage:name=>{stage=name;}});
  }else if(status.ownDeskCheck){deskCheckTrace=[];
    stage='private packaged desk and supported interruption';const trace={reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,directedTouches:0,attentionPulses:0};
    wire(posture,null,trace);await permit(false);
    // Only the named, verified non-input desktop starts with a mock floating HWND at (70,70).
    // Test a naturally grounded resting gesture; subsequent selection, withdrawal and chat must never move it.
    await invoke('window_location',{target:[.5,1],stroll:null});await nav.sync();
    const {checkOwnDesk}=await import('./check_own_desk.mjs');
    const sampledSwitches=[],measureSwitches=!matureDeskTrial&&!status.deskReloadCheck&&!status.deskChatCheck;
    async function checkedSwitch(next){await switchForm(next);if(measureSwitches){const view=renderer;await view.whenTexturesReady();if(view!==renderer||form!==next)throw Error('desk form changed during texture completion');sampledSwitches.push({form,...view.textureUploadInfo(),...(rearHairStatus?{rearHair:rearHairReceipt()}:{})});}}
    const evidence=await checkOwnDesk({invoke,canvas:()=>$('canvas'),controls,render:()=>render(renderer,$('canvas')),pose:()=>frame,rig:()=>checkRig,
      drawn:p=>renderer.readDrawnSurface(p),deskState:()=>deskFrame&&{...deskFrame,active:!!deskController?.active},deskDiagnostics:()=>deskCheckTrace.slice(),deskTicketDiagnostics:()=>({id:deskBridge?.ticket,phase:deskBridge?.phase,registration:deskRegistration()}),trace,switchForm:checkedSwitch,posture,
      step:dt=>stepBody(dt),project:p=>renderer.projectPoint(p),hit:(x,y)=>renderer.contactAt(x,y).part,doubleClickMs,closeBubble:()=>bubble('close'),
      matureDeskTrial,combinedQDeskTrial,combinedQDeskPackage,supportSide:matureDeskTrial?'R':null,deskReloadCheck:status.deskReloadCheck===true,deskReloadEvidence:()=>deskRecoverProof,deskChatCheck:status.deskChatCheck===true,openBubble:()=>bubble('details'),ask:id=>window.__TAURI__.event.emit('aqua:desk-chat-ask',id)});
    if(measureSwitches){
      // The real table fixture finishes on Mature after retiring Q's ticket. Re-load Q
      // so the optional texture must attach to the new model epoch, with no table grant.
      if(rearHairStatus&&form==='mature'){
        await checkedSwitch('chibi');
        const now=await invoke('desktop_status');
        if(form!=='chibi'||now.combinedQDeskTicket||deskController?.active)
          throw Error('paint owner returned with stale desk support');
      }
      evidence.sampledSwitches=sampledSwitches;
    }
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(evidence)});
  }else if(airBallCheck){
    stage='private native air ball';wire();await permit(true);await poll();
    const {checkAirBall}=await import('./check_air_ball.mjs');
    const result=await checkAirBall({form:()=>form,offerStatus:()=>({ready:airBall.canOffer(),next:nextAirSide,locked:$('#lock').checked,blocked:feedBlocked,posture:currentPosture,moving:nav.moving(),manual,grant,shelfVersion,life:currentLife,fluke:flukeBubble.phase(),toys:toyLayer?.active(),paused,hidden}),saveSheet:status.airBallLocalSheet===true,ownJourney:status.ownAirJourneyCheck===true,privatePointerOutside:()=>!privatePointerBusy,captureContact:fn=>{captureAirReceipt=fn;},followTravel:async()=>{if(nav.moving())await nav.follow(frame);if(!nav.moving()&&stroll!=null&&!finishing)return finishMovement();return null;},invoke,posture,switchForm,nav,poll,step:(dt=1/60)=>stepBody(dt),render:()=>render(renderer,$('canvas')),project:p=>renderer.projectPoint(p),trace:()=>airBallReview.splice(0),view:()=>airBall.view(),active:()=>airBall.active(),frame:()=>frame,controls,state:()=>airBall.state(),cancel:()=>airBall.cancel(),chat:()=>controls.command('chat'),close:()=>bubble('close')});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
  }else if(status.stomachDropCheck){
    stage='private visible stomach drop';const files=wire();await permit(false);await files.ready;await files.refresh();
    const {checkStomachDrop}=await import('./check_contact_surface.mjs');
    const result=await checkStomachDrop({invoke,files,nav,switchForm,posture,rig:()=>checkRig,
      settle:()=>{for(let i=0;i<180;i++)stepBody(1/60);render(renderer,$('canvas'));},
      draw:(p,yaw=0)=>renderer.render(p,yaw),readPose:()=>frame,
      canvas:()=>$('canvas'),hit:(x,y)=>renderer.contactAt(x,y),
      unready:value=>{loading=value;},
      panel:value=>{$('#controls').hidden=!value;$('#files').open=value;}});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
  }else if(leafHoldCheck){
    stage="private native leaf hold";const trace={reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,leafHolds:0,leafReleases:0,attentionPulses:0,directedTouches:0};
    wire(posture,null,trace);await permit(false);const {checkLeafHold}=await import("./check_leaf_hold.mjs");
    const result=await checkLeafHold({trace,invoke,doubleClickMs,switchForm,posture,nav,rig:()=>checkRig,canvas:()=>$("canvas"),view:()=>renderer,readPose:()=>frame,
      advance:(n,yaw)=>{for(let i=0;i<n;i++)stepBody(1/60);renderer.render(frame,yaw);},probe:p=>controls.probe(p),closeBubble:()=>bubble("close"),
      previewActive:()=>!!touchSightOwner,cue:hit=>renderer.leafTouchSight(hit,[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]],true),
      prepareReadingPair:async yaw=>{
        clearTouchSight();const twin=await loadEngine(),limiter=createCaudalFrameLimiter(checkRig,{elastic:true,cloth:true,shaftTissue:true});
        caudalLimiter.reset();for(const e of [engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt:'read',mood:'calm',spatialTarget:[0,0,0]});}
        let quiet;function step(dt,draw=true){frame=stepBody(dt);const m=presentSupportedActivity(presentEmptyArms(twin.step(dt),emptyArmReady));quiet=limiter.apply(readingAnchorReady&&m.activityPose?.read>.15?{...m,readingAnchor:true}:m,dt);if(draw)renderer.render(frame,yaw);return {pose:frame,quiet};}
        for(let i=0;i<180;i++)step(1/60,false);renderer.render(frame,yaw);return {step};
      }});
    await invoke("desktop_verify",{passed:true,stage:JSON.stringify(result)});
  }else if(status.gestureCheck){
    stage='private WebView2 pointer gestures';
    const trace={reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,directedTouches:0,attentionPulses:0};
    wire(posture,null,trace);await permit(false);
    const {checkPointerGestures}=await import('./check_contact_surface.mjs');
    const result=gestureSupportRig||status.packagedBodyCheck?{}:await checkPointerGestures({trace,invoke,doubleClickMs,switchForm,posture,
      settle:()=>{for(let i=0;i<180;i++)stepBody(1/60);render(renderer,$('canvas'));},
      nav,canvas:()=>$('canvas'),hit:(x,y)=>renderer.contactAt(x,y).part,hitRow:(xs,y)=>renderer.contactsOnRow(xs,y).map(hit=>hit.part),
      lock:value=>{if($('#lock').checked!==value)$('#lock').click();},
      closeBubble:()=>bubble('close')});
    if(status.anatomicalTouchCheck){
      const {checkAnatomicalTouch}=await import('./check_anatomical_touch.mjs');
      const live=status.anatomicalTouchLivePath===true?{
        passiveOnly:status.anatomicalPassiveLivePath===true,passiveDiagnostic:status.anatomicalPassiveDiagnostic===true,passiveBrowser:status.anatomicalPassiveBrowser===true,refreshLife:poll,
        verifiedReadProfile:status.anatomicalRestProfile??null,
        placeGround:async()=>{await invoke('window_location',{target:[.5,1],stroll:null});await nav.sync();},
        start:(probe,timing)=>{ordinaryAnatomicalDraw=probe;ordinaryAnatomicalTiming=timing;ordinaryEmbodiedWitness=null;cancelAnimationFrame(animation);lastTime=null;groundPresentation.reset();animation=requestAnimationFrame(tick);},
        stop:()=>{cancelAnimationFrame(animation);ordinaryAnatomicalDraw=null;ordinaryAnatomicalTiming=null;ordinaryEmbodiedWitness=null;lastTime=null;groundPresentation.reset();clearTimeout(pollTimer);}
      }:null;
      const anatomical=await checkAnatomicalTouch({live,invoke,trace,controls,doubleClickMs,switchForm,posture,canvas:()=>$('canvas'),rig:()=>checkRig,pose:()=>frame,draw:p=>renderer.render(p),
        hit:(x,y)=>renderer.contactAt(x,y),hitRow:(xs,y)=>renderer.contactsOnRow(xs,y),
        preparePair:async(prompt,_supported,heading=0)=>{
          clearTouchSight();const twin=await loadEngine(),twinLimiter=createCaudalFrameLimiter(checkRig,{cranial:cranialNativeTrial,swingSoleClearance});
          caudalLimiter.reset();for(const e of [engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt,mood:'calm',spatialTarget:[0,0,0]});}
          // A matched stationary actual-body heading fixture, not a substituted
          // screen map or replay of old pixels. The original renderer continues
          // to draw and pick each actual pose through the same depth buffer.
          function advance(dt,draw=false){
            frame={...stepBody(dt),rootYaw:heading};
            const matched=presentSupportedActivity(presentEmptyArms(twin.step(dt),emptyArmReady));
            const quiet={...twinLimiter.apply(readingAnchorReady&&matched.activityPose?.read>.15?{...matched,readingAnchor:true}:matched,dt),rootYaw:heading};
            if(draw)render(renderer,$('canvas'));return {pose:frame,quiet};
          }
          for(let i=0;i<180;i++)advance(1/60);
          render(renderer,$('canvas'));return {step:dt=>advance(dt,true)};
        }});
      await invoke('desktop_verify',{passed:anatomical.passed,stage:JSON.stringify(anatomical)});
    }else{
    const {checkBodyAttention}=await import('./check_body_attention.mjs');
    const body=await checkBodyAttention({supportRig:gestureSupportRig,trace,invoke,doubleClickMs,switchForm,posture,canvas:()=>$('canvas'),rig:()=>checkRig,pose:()=>frame,previewActive:()=>!!touchSightOwner,draw:p=>renderer.render(p),
      hit:(x,y)=>renderer.contactAt(x,y).part,hitRow:(xs,y)=>renderer.contactsOnRow(xs,y).map(q=>q.part),
      cue:point=>renderer.bodyTouchSight(point,[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]],form==='mature'&&currentPosture==='read'),
      closeBubble:()=>bubble('close'),
      preparePair:async(prompt,supported)=>{
        clearTouchSight();const twin=await loadEngine(),twinLimiter=createCaudalFrameLimiter(checkRig,{cranial:walking.ordinary||cranialNativeTrial,swingSoleClearance,...(gestureSupportRig?{elastic:true,cloth:true,shaftTissue:true}:{})});
        caudalLimiter.reset();for(const e of [engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt,mood:'calm',spatialTarget:[0,0,0]});}
        let quiet,receipt;
        function advance(dt,draw=false){
          frame=stepBody(dt);
          const matched=presentSupportedActivity(presentEmptyArms(twin.step(dt),emptyArmReady));
          quiet=twinLimiter.apply(readingAnchorReady&&matched.activityPose?.read>.15?{...matched,readingAnchor:true}:matched,dt);
          if(supported)receipt=caudalLimiter.support(frame,evaluatePoseWorldMatrices(checkRig.nodes,frame));
          if(draw)render(renderer,$('canvas'));
          return {pose:frame,quiet,receipt};
        }
        for(let i=0;i<180;i++)advance(1/60);
        if(supported){for(const e of [engine,twin])if(!e.setTailSupport(true))throw Error('support fixture request rejected');for(let i=0;i<210;i++)advance(1/60);}
        render(renderer,$('canvas'));return {before:receipt,step:dt=>advance(dt,true)};
      }});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify({...result,body})});
    }
  }else if(status.editorRoutingCheck){
    stage='real private Win32 editor routing';wire();await permit(false);
    await (await diagnostics()).checkEditorRouting(diagnosticHost(),{
      controls,stepBody,drawCurrent:c=>render(renderer,c,null,frame),pointerBusy:()=>privatePointerBusy,ownDragProbe:status.ownDeskCandidate===true,
    });
  }else if(status.ledgeSupportCheck){
    stage='isolated native ledge and skinned soles';wire();await permit(true);
    const {checkLedgeSupport,checkLedgeCadence}=await import('./check_ledge_support.mjs');
    const run=status.ledgeCadenceCheck?checkLedgeCadence:checkLedgeSupport;
    const result=await run({invoke,doubleClickMs,posture,switchForm,certifiedSource:surfacePipeSource!==null,certifiedModel:status.ledgePipeModel??null,measureFlow:status.ledgeFlowCheck===true,ownBubbleFlow:status.bubbleLeanFlowCheck===true,deskState:()=>deskFrame&&{...deskFrame,active:!!deskController?.active},openBubble:()=>controls.command("settings"),stageSurface:(p,visible)=>renderer.stageSurface(p,visible),currentForm:()=>form,canvas:()=>$('canvas'),rig:()=>checkRig,draw:p=>renderer.render(p,0,false,'#10244a',false),drawNative:()=>render(renderer,$('canvas')),readDrawnSurface:traceSurface?p=>renderer.readDrawnSurface(p):null,viewProjection:traceSurface?()=>renderer.viewProjection():null,project:p=>renderer.projectPoint(p),step:()=>stepBody(1/60),pose:()=>frame,touches:()=>touchSequence});
    await invoke('desktop_verify',{passed:!status.ledgeFlowCheck||result.forearmFlow?.passed===true,stage:status.ledgeFlowCheck?JSON.stringify(result,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v):JSON.stringify(result)});
  }else if(status.contactSurfaceCheck){
    stage='visible skinned contact';
    await (await diagnostics()).checkNativeContact(diagnosticHost(),{
      rig:()=>checkRig,stepBody,loadEngine,flukeBubble,bubbleLabel,doubleClickMs,
      bubbleFrame:dt=>bubbleInFrame(renderer,dt),getControls:()=>controls,
    });
  }else if(status.toyCheck){
    stage='virtual toy play';wire();await permit(true);
    const {checkPlayToys}=await import('./check_play_toys.mjs');
    const result=await checkPlayToys({invoke,posture,nav,poll,autonomous:status.selfPlayCheck,interrupt:status.interruptPlayCheck,
      bubblePhase:()=>flukeBubble.phase(),bubbleFrame:dt=>render(renderer,$('canvas'),dt),
      flukeTip:()=>{const v=renderer.flukeLaunch(1);return v&&renderer.projectPoint(v.point);},step:()=>stepBody(1/60),render:()=>render(renderer,$('canvas')),
      probe:p=>controls.probe(p),paint:()=>toyLayer.paint(),finish:finishMovement,glancing:()=>toyGlance.active(),
      canvas:()=>$('canvas'),rig:()=>checkRig,readPose:()=>frame,draw:p=>renderer.render(p),switchForm,
      refresh:async()=>{const s=await invoke('desktop_status');await applyLife({life:s.chat.world_state.life,mood:s.chat.world_state.mood,blocked:false},attention.observe());}});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
  }else if(status.memoryEditCheck){
    stage='private actual memory card edit and native reopen';wire();
    const {checkMemoryEditHost}=await import('./check_memory_edit.mjs');
    const result=await checkMemoryEditHost({invoke,open:()=>controls.command('chat')});
    await invoke('desktop_verify',{passed:result.passed===true,stage:JSON.stringify(result)});
  }else if(status.bubbleGeometryCheck){
    stage='private desktop, own bubble geometry';wire();await permit(false);await poll();
    const {checkBubbleGeometryHost}=await import('./check_bubble_edge.mjs');
    const result=await checkBubbleGeometryHost({open:()=>controls.command('settings'),follow:()=>bubble('follow'),refreshLife:poll,getLife:async()=>(await invoke('desktop_status')).chat.world_state.life});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
  }else if(status.edgeCheck){
    stage='hidden owned-window attention';
    await (await diagnostics()).checkOwnedEdge(diagnosticHost(),{
      status,eyeHeight:EYE_HEIGHT,doubleClickMs,rig:()=>checkRig,refreshLife:poll,
      installSource:s=>{edgeSource=s;},setTarget:p=>sight('edge',p),revision:()=>shelfVersion,
      step:()=>stepBody(1/60),drawCurrent:()=>render(renderer,$('canvas')),
      adoptLife:life=>applyLife({life,mood,blocked:false},attention.observe()),
    });
  } else if (status.groundWalkCheck) {
    stage='private matched actual native walking';
    const {runNativeWalk}=await import('./check_native_walk.mjs');
    const result=await runNativeWalk({$,invoke,wire,posture,permit,switchForm,nav,finishMovement,sourceSteps:walking.contactPhase,form:()=>form,asset:()=>checkRig,renderer:()=>renderer,stroll:()=>stroll,frame:()=>frame,step:stepBody,drawCurrent:()=>render(renderer,$('canvas')),
      startOrdinaryRaf:probe=>{if(!walkReview?.rafMode||!nav.physicalTravelPx())throw Error('ordinary RAF fixture or physical chart not admitted');ordinaryWalkProbe=probe;cancelAnimationFrame(animation);lastTime=null;groundPresentation.reset();animation=requestAnimationFrame(tick);},
      stopOrdinaryRaf:()=>{cancelAnimationFrame(animation);ordinaryWalkProbe=null;groundPresentation.reset();lastTime=null;clearTimeout(pollTimer);},
      probe:p=>controls.probe(p),rearHairReceipt:rearHairStatus?rearHairReceipt:null,ownerState:()=>({form,loading,paused,active:!!active(),grant,allowed:lastPermitAllowed,epoch:ownerControlEpoch,modelEpoch:deskModelEpoch,ready:walkingRigReady,moving:nav.moving()}),deskLocal:()=>({turning:!!deskApproach?.pending,active:!!deskController?.active,id:deskBridge?.ticket,phase:deskBridge?.phase,contact:deskFrame?.contact===true,clear:deskFrame?.sampleWitness?.clear===true,bands:deskFrame?.sampleWitness?.bands}),
    });
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
  } else if (status.actionCheck) {
    await (await diagnostics()).checkActions(diagnosticHost());
  } else if (status.poseCheck) {
    await (await diagnostics()).capturePoses(diagnosticHost());
  } else if (status.roam) {
    stage='live autonomous session';
    wire();showChat(status.chat);await permit(true);
    await (await diagnostics()).checkRoam(diagnosticHost(),{
      poll,interrupt,tickAttention:now=>attention.tick(now),observer:()=>observeMotion,
      drawCurrent:()=>render(renderer,$('canvas')),
    });
  } else if (verifying) {
    await (await diagnostics()).checkDesktop(diagnosticHost(),{
      status,showChat,showShelf,poll,getControls:()=>controls,
      drawCurrent:()=>render(renderer,$('canvas')),
    });
  } else {
    wire();
    showChat(status.chat);
    await permit(true);
    animation = requestAnimationFrame(tick);
    await poll();
  }
} catch (error) {
  notice('启动失败，请检查本机模型及 WebGL 2。');
  if (verifying) await invoke('desktop_verify', { passed: false, stage: stage + ' ' + String(error) });
}
