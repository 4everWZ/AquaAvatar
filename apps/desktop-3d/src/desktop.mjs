import {createDesktopWindowLifecycle,createExternalGroundRest} from './desktop_window_lifecycle.mjs';
import {PluginHub} from '../../../packages/engine/plugin_hub.mjs';
import {installDesktopActivityPresentation} from '../../../packages/engine/activity_presentation.mjs';
import {createReadingPresentation} from './reading_presentation.mjs';
import {createMatureFloorRestController} from '../../../packages/aqua-avatar-runtime/src/mature_floor_rest.mjs';
import {prepareOptionalModelArt,prepareDeskModelBinding,prepareModelDynamics,createModelDeformer,drawFormCandidate,createFormSwitch} from './desktop_model_presentation.mjs';
import {getMatureFloorRestReadiness} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import {evaluatePoseWorldMatrices,getGroundStepReference,getGroundNeutralFootCalibration,getWalkingDrapeReadiness,getFloorSquatReadiness} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createFloorSitOwner,presentSupportedActivity,releaseDesktopBodyAction} from './floor_sit_owner.mjs';
import {bindSoleRocker} from '../../../packages/aqua-avatar-runtime/src/sole_rocker_binding.mjs';
import {makeRockerProfile,createStrideProgression} from '../../../packages/motion-engine/stride_progression.mjs';
import {createPhasePrior} from '../../../packages/aqua-avatar-runtime/src/contact_phase_prior.mjs';
import {contactPhaseCoefficients} from '../../../packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs';
import { tailSpan } from '../../../packages/motion-engine/tail_control.mjs';
import { createTailAttention } from './tail_attention.mjs';
import {createBodyTouchGate,createDesktopTouchSight} from './body_touch_attention.mjs';
import { parseGlbBrowser, createBrowserGlRenderer } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { followLife } from './autonomous_motion.mjs';
import { installControls } from './pet_controls.mjs';
import {createFormWindowLayout,formToggleLabel} from './desktop_window_layout.mjs';
import {displayForm} from './desktop_layout_config.mjs';
import {installDesktopContactPolicy,createDesktopTouchPresenter,readEditorInk,offerStableVisit} from './desktop_touch_presenter.mjs';
import {createDesktopDragStage,createOwnedDrag} from './owned_drag_response.mjs';
import {combinedDeskModelSha} from '../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';
import {paintShelf,wireDesktopPanels,createDesktopNotice,paintMotionStatus,paintDeskLabel} from './desktop_panels.mjs';
import {createToyLayer,createToyGlance} from './play_toys.mjs';
import {advanceFlukeScene,createFlukeBubble,bodyStepElapsed,presentFlukePop} from './fluke_bubble.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';
import { createNavigation } from './navigation.mjs';
import {desktopGroundActivity} from './desktop_motion_route.mjs';
import {createGroundPresentation,groundPresentationDts} from './ground_presentation.mjs';
import { createGroundCalibration,desktopGroundTravelReady } from './ground_scale.mjs';
import {canResumeWalkingForm,selectWalking,selectRestProfile,standingTailBound,WALKING_PROFILE} from './walking_profile.mjs';
import {matchedRig,hasRigFeature} from '../../../packages/aqua-avatar-runtime/src/rig_sources.mjs';

import {createDeskTicketBridge,createDeskApproach,deskFacingReady} from './desk_ticket_bridge.mjs';
import {createIdleCadence,createIdleAdmission,pairedBodyDts,selectOrdinaryIdle,ordinaryIdleBody,ordinaryIdleObservation,ordinaryFloorSitBody,quietBodyTask,idleModelDigest} from './idle_cadence.mjs';
const $ = selector => document.querySelector(selector);
const invoke = window.__TAURI__.core.invoke;
const notice=createDesktopNotice($,()=>renderer);
const bootStatus = invoke('desktop_status');
const previewStatus = await bootStatus.catch(()=>null);
const walkReview = previewStatus?.groundWalkCheck;
const desktopPlugins=new PluginHub();
const activityDisplay=installDesktopActivityPresentation(desktopPlugins);
const readingPresentation=createReadingPresentation({send:request=>invoke('desktop_read',request),accept:life=>applyLife({life,mood,blocked:feedBlocked},attention.observe()),report:()=>notice('阅读准备尚未确认。')});
const attachActivity=p=>{const plan=activityDisplay.current();return p.activityPlan===plan?p:{...p,activityPlan:plan};};
let lastActivityMotor='',neutralFootChart=null,courtesyChart=null;
const placedGroundRest=createExternalGroundRest();
const floorSitOwner=createFloorSitOwner(),floorSitTrial=previewStatus?.floorSitCheck===true;
let floorActionSerial=0,pendingFloorAction=0,readingAnchorReady=false,readingPageReady=false,emptyArmReady=false;
const presentEmptyArms=(p,enabled)=>enabled?{...p,emptyHandLayout:1}:p;
const rearHairStatus=previewStatus?.rearHairPaint;
const rearHairQuietIdleTrial=rearHairStatus?.quietIdleTrial===true;
let currentRearHairOwner=null;
const walking=selectWalking(previewStatus),qCruiseMode=walking.qCruiseMode,supportTrial=walking.support;
const courtesyVisits=walking.ordinaryVisits||previewStatus?.qCourtesyCandidate===true;
const contactPolicy=installDesktopContactPolicy(desktopPlugins,{visits:courtesyVisits});
const walkOwnerCheck=walking.ordinary&&(walkReview?.deskHandoff===true||!!walkReview?.rafMode);
// Preserve the ordinary default until the native matched gate admits this trial.
const groundCommitTrial=walking.ordinary&&walkReview?.rafMode==='commit';
const groundPresentation=createGroundPresentation();let ordinaryWalkProbe=null,ordinaryPlacementSeq=0,ordinaryAnatomicalDraw=null,ordinaryAnatomicalTiming=null,ordinaryEmbodiedWitness=null;
const swingSoleClearance = walkReview?.mode !== 'baseline'; // isolate the owner-tested 3886b02 foot policy in this single control
let drapeOwned = false, failedHandoff = false, walkingRigReady=false;
const travelReady=()=>desktopGroundTravelReady(walking.ordinary,walkingRigReady,groundCalibration.verified());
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
let caudalLimiter,modelDynamics;
const groundCalibration=createGroundCalibration(()=>({view:renderer,nav,halfWidth:frame?.footReferenceHalfWidth,physicalWidth:innerWidth*devicePixelRatio}),
  async()=>{const chart=await invoke('toy_scale',{physical:true});return [chart.ratios,chart.point,chart.travelPx];});
let nav, controls, formLayout, editing = false, hidden = false;
let currentPosture = 'idle', mood;
let renderer, form, verifying, loading = false, paused = false, dragging = false, cranialNativeTrial=false,leafHoldCheck=false,gestureSupportRig=false,traceSurface=false,surfacePipeSource=null,airBallAvailable=false,airBallCheck=false,airBall,airBallReview,nextAirSide='L',privatePointerBusy=true,privatePointerEpoch=0;
let frame = attachActivity(engine.getState().frame);
let shelfVersion, currentLife, stroll = null, pollTimer, lastTime, toyLayer;
let stage = 'startup', feedBlocked=false,resourceCheck=false,resourceSampledTextures=false,resourceRaf=0,resourceDraws=0,resourcePolls=0,resourceNonIdle=0,resourceVisibilityPending=0,resourceBodySteps=0;
let resourceIdle30=false,ordinaryIdleProfile=false,idlePolicyName=null,idlePackageObserver=false,measureIdle=false,idleModelBound=false,idlePermitKnown=false,idleClock=null,idlePaired=0,idleSkips=0,idleSteps=0,idleNear=false,idleAdmission=null,idleWakePending=[],idleWakes=[];
function wakeIdle(reason){if(!idleClock)return;const at=performance.now(),wasReduced=idleClock.reduced;idleClock.wake(at);if(measureIdle&&idleWakePending.length<12)idleWakePending.push({reason,at,wasReduced,rafAt:resourceRaf});}
function revokeOrdinaryIdle(reason){if(!ordinaryIdleProfile)return;idleAdmission?.invalidate();wakeIdle(reason);}
function expressingNow(){const b=frame?.blendShapes;return Math.abs(b?.jawOpen??0)>=.02||Math.abs(b?.blink??0)>=.1;}
function floorQuietPlan(){if(!ordinaryIdleProfile||!walking.ordinary||pendingFloorAction||currentPosture!=='sit'||currentLife!=='sit')return null;const plan=activityDisplay.current();return ordinaryFloorSitBody(frame,{form,floor:floorSitOwner.state(),plan,receipt:activityDisplay.receipt(),modelEpoch:deskModelEpoch,modelBound:idleModelBound,permitKnown:idlePermitKnown,geometryKnown:groundCalibration.verified()})?plan:null;}
function quietIdle(){if(!idleClock)return false;if(ordinaryIdleProfile&&!ordinaryIdleBody(frame,{modelBound:idleModelBound,permitKnown:idlePermitKnown,geometryKnown:!walking.ordinary||groundCalibration.verified()}))return false;if(form==='chibi'&&rearHairQuietIdleTrial&&(!rearHairReceipt().ready||rearHairReceipt().stale))return false;const plan=floorQuietPlan();return !!(active()&&(form==='chibi'||ordinaryIdleProfile&&idleModelDigest(idlePolicyName,form)!==null)&&!loading&&!manual&&!finishing&&!feedBlocked&&!nav?.moving()&&stroll==null&&quietBodyTask(frame,currentPosture,currentLife,plan)&&!frame.tailSupport&&!frame.caudalElastic&&!frame.cheekPhrase&&!frame.qAffection&&!engine.qCourtesyActive()&&!touchSight&&!edgeSight&&!toySight&&!attention.observe().cue&&!idleNear&&!idleAdmission?.busy(performance.now(),plan)&&$('.pet-dock').hidden&&$('#controls').hidden&&!deskBridge?.ticket&&!deskBridge?.pending&&!deskApproach?.pending&&!deskController?.active&&!airBall?.active()&&!toyLayer?.active()&&flukeBubble.phase()==='idle'&&!edgeSource);}
const active = () => renderer && (!walking.ordinary||(!loading&&walkingRigReady)) && !paused && !dragging && !editing && !hidden && !document.hidden;
let openBodyDrag;
const dragBody=createDesktopDragStage(()=>({view:renderer,limiter:caudalLimiter,pose:frame,canvas:$('canvas'),form,epoch:deskModelEpoch,posture:currentPosture,life:currentLife,ready:!editing&&!loading&&!paused&&!hidden&&!document.hidden&&!feedBlocked&&!$('#lock').checked&&!nav?.moving()&&!deskController?.active&&!deskFrame?.desk&&!airBall?.active()&&!toyLayer?.active()&&flukeBubble.phase()==='idle'}));
const attention = createTailAttention(engine);
// A granted window glance takes priority over an optional toy look.
let toySight=null,edgeSight=null,airSight=null,touchSight=null,touchSightOwner=null,doubleClickMs=500;
function updateSight(){engine.setGazeTarget(edgeSight??toySight??touchSight??airSight);}
function sight(owner,p){if(p)airBall?.interruptLook();if(owner==='edge')edgeSight=p;else toySight=p;if(p&&touchSightOwner)clearTouchSight(touchSightOwner);else updateSight();}
let touchReflexOwner=null;
function cancelTouchReflex(token){
  if(!token||touchReflexOwner!==token)return;
  engine.cancelPreviewTouch(token);touchReflexOwner=null;
}
function refreshBodyPreview(){
  if(touchReflexOwner&&(!bodyTouchGate.reflexCurrent(touchReflexOwner,bodyTouchContext())||edgeSight||toySight))cancelTouchReflex(touchReflexOwner);
  if(touchSightOwner&&(!touchGaze.current(touchSightOwner)||edgeSight||toySight))clearTouchSight(touchSightOwner);
}
const toyGlance=createToyGlance({set:p=>sight('toy',p),project:(uv,root)=>renderer?.gazeTarget(uv,[root[0],root[1]+EYE_HEIGHT,root[2]])});
let touchEpoch=0, touchSequence=0, ownBubble=false;
let matureDeskTrial=false,combinedQDeskTrial=false,combinedQDeskPackage=false,deskEnabled=false,deskController=null,deskFrame=null,deskTouch=0,deskBridge=null,deskApproach=null,deskModelEpoch=0;
let deskCheckTrace=null,deskLastPhase=null,deskRecoverProof=null;
function deskDiagnostic(event,detail={}){if(deskCheckTrace&&deskCheckTrace.length<40)deskCheckTrace.push({event,...detail});}
function deskDiagnosticPose(p){return {locomotion:p?.locomotion,root:p?.rootPosition,velocity:p?.rootVelocity,yaw:p?.rootYaw,activity:p?.activityPose,elastic:!!p?.caudalElastic,toy:!!p?.toyReach};}
function deskLabel(){paintDeskLabel($,{controller:deskController,approaching:deskApproach?.pending,pending:deskBridge?.pending});}
function deskEligible(){
 return !!deskController&&(active()||verifying)&&(form==='chibi'||(matureDeskTrial&&form==='mature'))&&!loading&&!hidden&&!paused&&!document.hidden&&!editing&&!dragging&&!manual&&!finishing&&!nav?.moving()&&!feedBlocked&&currentPosture==='idle'&&!toyLayer?.active()&&!airBall?.active()&&flukeBubble.phase()==='idle';
}
function releaseDeskLocal(reason){if(deskController?.active)deskDiagnostic('release',{reason,phase:deskFrame?.phase});deskController?.release(reason);if(deskFrame?.contact)deskFrame={...deskFrame,contact:false};}
function releaseDesk(reason){deskApproach?.cancel();releaseDeskLocal(reason);deskBridge?.stop();}
function deskRegistration(){const p=frame;return {epoch:touchEpoch,model_epoch:deskModelEpoch,profile:deskController?.profile??null,repaired_q:deskController?.profile==='q_repaired_dual_arm',visible:!!(active()||verifying)&&!hidden&&!paused&&!document.hidden,grounded_idle:p?.locomotion==='ground'&&Math.hypot(...(p.rootVelocity??[Infinity]))<.03&&currentPosture==='idle'&&(!deskApproach||deskFacingReady(p)),conflict:!deskEligible()||deskApproach?.pending===true,enabled:deskEnabled};}
function dismissHiddenDesk(){if(!deskController?.active)return;deskController.hide();deskFrame=null;renderer?.setOwnDesk(null);if(renderer){frame=caudalLimiter.apply(presentEmptyArms(engine.getState().frame,emptyArmReady),0);render(renderer,$('canvas'));}deskLabel();if(hidden||document.hidden)void deskBridge?.sceneGone();}
async function deskToggle(){
  if(engine.qCourtesyActive()){const serial=++floorActionSerial;if(!await releaseCourtesyForAction(serial))return;}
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
const touchGaze=createDesktopTouchSight({gate:bodyTouchGate,context:bodyTouchContext,eyeHeight:EYE_HEIGHT,
  read:()=>({renderer,frame,form,posture:currentPosture,competing:!!(edgeSight||toySight),
    reflectAvailable:!!renderer&&!loading&&!hidden&&!paused&&!editing&&!dragging&&!edgeSight&&!toySight&&currentPosture!=='read'}),
  wakeContext:()=>({owner:renderer,frame,epoch:touchEpoch,modelEpoch:deskModelEpoch,serial:floorActionSerial,revision:shelfVersion,sequence:touchSequence,form,posture:currentPosture,
    plan:activityDisplay.current(),receipt:activityDisplay.receipt(),held:floorSitOwner.held()&&(frame.certifiedFloorNap??0)>.90,
    live:!!(walking.ordinary&&form==='mature'&&active()&&!loading&&!manual&&!finishing&&!feedBlocked&&!nav?.moving()&&!deskController?.active&&!deskBridge?.ticket&&!deskBridge?.pending&&!airBall?.active()&&!toyLayer?.active()&&!edgeSight&&!toySight&&!airSight&&flukeBubble.phase()==='idle'&&$('#controls').hidden)}),
  apply:(target,owner)=>{touchSight=target;touchSightOwner=owner;updateSight();},interruptLook:()=>airBall?.interruptLook()});
const clearTouchSight=touchGaze.clear;
const flukeBubble=createFlukeBubble();
function bubbleLabel(){const b=$('[data-action=fluke-bubble]');if(b)b.textContent=flukeBubble.phase()==='idle'?'吹个泡泡':'收起泡泡';}
function clearBubble(){ownBubble=false;if(flukeBubble.phase()!=='idle'){flukeBubble.clear();bubbleLabel();}}
function clearTouch(preserveDrag=false){if(!active()||loading||editing||dragging||hidden||paused||document.hidden)engine.resetQCourtesy();else engine.cancelQCourtesy();releaseDesk("touch/input reset");airBall?.cancel();touchEpoch++;controls?.cancelInput('host-clearTouch',preserveDrag);cancelTouchReflex(touchReflexOwner);clearTouchSight();engine.clearTouch({hard:true});clearBubble();}
function launchBubble(quiet){
  if(engine.qCourtesyActive())return; // automatic play cannot borrow a live greeting
  revokeOrdinaryIdle('bubble-action');
  if(deskController?.active)return;
  if(flukeBubble.phase()!=='idle')return;
  if((!active()&&!verifying)||paused||hidden||editing||dragging||loading||manual||nav.moving()){
    if(!quiet)notice('等她停下来再吹泡泡吧。');return;
  }
  const launch=renderer.flukeLaunch(flukeBubble.side());
  if(!launch){if(!quiet)notice('当前绑定没有可用的尾叶。');return;}
  if(flukeBubble.release(launch.point,launch.height,performance.now()))ownBubble=quiet;
  bubbleLabel();
}
async function placeHandBall(revision,ticket=null){
  if(engine.qCourtesyActive()){if(ticket!=null)return 'unavailable';const serial=++floorActionSerial;if(!await releaseCourtesyForAction(serial)||revision!==shelfVersion)return 'changed';}
  revokeOrdinaryIdle('ball-action');
  if(deskController?.active){if(ticket==null)releaseDesk('another toy requested');return 'unavailable';}
  if(!airBall?.canOffer()||(ticket!=null&&privatePointerBusy))return 'unavailable';
  const other=nextAirSide==='L'?'R':'L',proposal=renderer.airBallProposal(nextAirSide)??renderer.airBallProposal(other);
  if(!proposal)return 'unreachable';
  try{if(await airBall.offer(proposal,revision,ticket)){nextAirSide=proposal.side==='L'?'R':'L';return 'placed';}}
  catch(error){if(ticket==null)throw error;} // A revoked private play opportunity is silently skipped.
  return 'changed';
}
async function offerBubble(){
  if(engine.qCourtesyActive()){const serial=++floorActionSerial;if(!await releaseCourtesyForAction(serial))return;}
  if(deskController?.active){releaseDesk('another toy requested');return;}
  if(flukeBubble.phase()!=='idle'){clearBubble();return;}
  launchBubble(false);
}
const onFlukePop=(view,event)=>presentFlukePop(event,{engine,current:view===renderer&&!!active()&&!loading&&!manual&&!finishing&&!feedBlocked&&!nav?.moving()});
function bubbleInFrame(view,dt){
  if(flukeBubble.phase()==='idle')return null;
  if(manual||nav?.moving()){clearBubble();return null;}
  if(dt!=null){const phase=flukeBubble.phase();flukeBubble.tick(dt,(p,r)=>view.flukeContact(p,r),event=>onFlukePop(view,event));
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
  const pictured=attachActivity(displayPose);
  if(displayPose===frame)frame=pictured;
  displayPose=pictured;
  const scale = Math.min(devicePixelRatio, 2);
  const width = Math.round(innerWidth * scale), height = Math.round(innerHeight * scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  view.setOwnDesk(deskFrame?.desk??null);
  let drew;
  if(airBall?.active()){
    const ball=airBall.view();drew=view.render(displayPose,0,false,'#10244a',true,ball);
    if(view===renderer&&canvas.isConnected){airBall.markDraw(drew===true?ball:null);airBall.afterDraw(ball,p=>drew===true?view.handBallGazeTarget(p,[displayPose.rootPosition[0],displayPose.rootPosition[1]+EYE_HEIGHT,displayPose.rootPosition[2]]):null);}
    airBall.afterRender((...args)=>view.airBallWitness(...args)).catch(()=>{});
  }
  else if(flukeBubble.phase()==='idle')drew=view.render(displayPose);
  else drew=view.render(displayPose,0,false,'#10244a',true,()=>bubbleInFrame(view,seconds));
  if(drew===true&&view===renderer&&canvas.isConnected){
    dragBody.normalDraw(displayPose,view,canvas,form);const plan=displayPose.activityPlan;
    const acknowledged=activityDisplay.observeDraw(plan,view.activityDrawReceipt(displayPose),{rendered:true,floorHeld:plan.support==='floor'&&floorSitOwner.held()});
    // Explicit verification fixtures own their staged receipts; ordinary draws
    // alone may acknowledge the actual source book preparation.
    if(acknowledged&&!verifying&&walking.ordinary&&readingAnchorReady&&displayPose===frame){
      const owner=generation,owns=()=>view===renderer&&canvas.isConnected&&activityDisplay.current()===plan&&owner===generation&&active()&&!manual&&!finishing&&!feedBlocked&&!nav.moving()&&travelReady();
      readingPresentation.observe({plan,receipt:activityDisplay.receipt(),pose:displayPose,eligible:owns()},owns);}
    if(acknowledged&&displayPose===frame&&placedGroundRest.pending())placedGroundRest.observe({pose:frame,plan,receipt:activityDisplay.receipt(),
      eligible:freeStandingBody()&&!touchReflexOwner&&!airSight&&!pendingFloorAction&&$('.pet-dock').hidden});
  }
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

const switchForm=createFormSwitch({available:()=>!loading&&!formLayout?.busy(),inspect:()=>renderer?{form,view:renderer,layout:formLayout?.snapshot(form,formLayout.measure(renderer,frame,$('canvas')))}:null,isCurrent:old=>renderer===old.view&&form===old.form,attempt:loadFormAttempt,recovered:()=>notice('切换未完成，已恢复原形态。')});
async function loadFormAttempt(next,{old,recovering}) {
  groundPresentation.reset();
  loading = $('#form').disabled = true;
  engine.setCheekPhraseEnabled(false);engine.setQAffectionEnabled(false);engine.setQCourtesyEnabled(false);neutralFootChart=courtesyChart=null;engine.setReadingPageTarget(null,next);readingPageReady=false;idleModelBound=false;idleAdmission?.reset();wakeIdle("form");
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
    const wantsRestBinding=walking.ordinary||floorSitTrial||verifyEmptyArms||previewStatus?.heldDragResponseCheck===true&&!!previewStatus?.anatomicalRestProfile;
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
    const shoeModelSha=previewStatus?.groundWalkCheck?.shoeMaterials===true&&next==='mature'?await modelDigest():null;
    const {matureRest,qRearHairPaint,paintSource,cheekSides}=await prepareOptionalModelArt({form:next,asset,raw,modelDigest,digestAvailable:!!crypto.subtle,deskEnabled,matureFloorStatus:previewStatus?.matureFloorRest,rearHairStatus,ordinaryProfile:walking.profile,witnessedProfile:previewStatus?.anatomicalRestProfile,
      readMatureChart:()=>invoke('avatar_mature_floor_rest_chart',{modelEpoch:nextEpoch}),readRearHairChart:()=>invoke('avatar_q_rear_hair_chart',{modelEpoch:nextEpoch})});
    const cal=supportTrial?getGroundNeutralFootCalibration(asset.nodes,undefined,qCruiseMode!==undefined?asset:undefined):null;
    if(supportTrial&&(!cal||next==='chibi'&&cal.drapeRoots!==14))throw Error('Measured rig unavailable.');
    const nextDesk=await prepareDeskModelBinding({form:next,asset,modelDigest,digestAvailable:!!crypto.subtle,deskEnabled,matureDeskTrial,combined:combinedQDeskTrial||combinedQDeskPackage});
    // Model-owned feature binding is independent of life state, window placement
    // and render admission. A new author's qualified asset declares its capabilities.
    const nextDynamics=prepareModelDynamics({form:next,digest,walking,witnessedProfile:previewStatus?.anatomicalRestProfile,
      cranialTrial:cranialNativeTrial,dragWitness:previewStatus?.heldDragResponseCheck===true,clothTrial:walking.ordinary&&walkReview?.softHem===true&&next==='chibi',
      materialTrial:leafHoldCheck||gestureSupportRig,swingSoleClearance});
    const nextLimiter=createModelDeformer(asset,nextDynamics);
    const nextFrame=nextLimiter.apply(presentEmptyArms(engine.getState().frame,nextRest.emptyArms),0);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Aqua');
    canvas.tabIndex = 0;
    stage = 'render ' + next;
    view = createBrowserGlRenderer(canvas,{figureFinish:figureFinish==='skin-only'&&next!=='mature'?'painted':figureFinish,swingSoleClearance,desktopFramingScale:displayForm(next).framingScale,airBallCheck:airBallAvailable,airMaterialIdentity:airBallCheck&&crypto.subtle&&deskEnabled?{form:next,modelSha256:await modelDigest(),modelOwnerEpoch:nextEpoch}:null,traceSurface:traceSurface||(previewStatus?.ownAirJourneyCheck===true&&previewStatus?.ownDeskCandidate===true),deskTracking:deskEnabled,texturePolicy:resourceCheck&&!resourceSampledTextures&&!awakeSitCheck?'all':'sampled',qRearHairPaint,matureFloorRear:matureRest?.rear??null});
    view.setAsset(asset);
    await view.whenTexturesReady();
    const paint=verify=>drawFormCandidate(view,canvas,attachActivity(nextFrame),{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,verify});
    const covered=paint(verifying);if(covered!==null)stage+=' '+covered;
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
    if(formLayout){const visual=formLayout.measure(view,nextFrame,canvas);if(recovering&&old?.layout)await formLayout.restore(old.layout,visual);else await formLayout.switchTo(next,visual,old?.layout?.visual??null);paint(false);}
    const life = await invoke('avatar_form', { form: next,modelEpoch:nextEpoch });

    if (stroll != null && life.motion) {
      generation++;
      stroll = followLife(nav, life, stroll);
      schedulePoll();
    }
    const previousView = renderer;
    renderer = view;
    modelDynamics=nextDynamics;caudalLimiter=nextLimiter;frame=nextFrame;
    captureRig?.(asset,previewStatus?.heldDragResponseCheck===true?{form:next,sourceSha256:digest,modelEpoch:nextEpoch}:null,shoeModelSha?Object.freeze({asset,renderer:view,form:next,sourceSha256:shoeModelSha,modelEpoch:nextEpoch}):null);
    view = null;
    $('canvas').replaceWith(canvas);
    previousView?.dispose();if(deskBridge?.ticket)void deskBridge.sceneGone();
    form=next;deskModelEpoch=nextEpoch;
    const restSupport=walking.ordinary&&cal?{prepareGround:()=>engine.requestRestSupport(),cancelGround:()=>engine.cancelRestSupport()}:{};
    floorSitOwner.bind(nextRest.floor?(pose=>getFloorSquatReadiness(asset.nodes,pose)):matureRest?(pose=>getMatureFloorRestReadiness(asset.nodes,pose)):null,
      {...restSupport,...(matureRest?{makeController:()=>createMatureFloorRestController(matureRest.route),releaseMs:6000,requireRestoredDraw:true}:{})});
    readingAnchorReady=nextRest.reading;readingPageReady=next==='mature'&&nextRest.reading&&standingTailBound(next,await modelDigest(),walking.profile,previewStatus?.anatomicalRestProfile);emptyArmReady=nextRest.emptyArms;
    currentRearHairOwner={view:renderer,form:next,epoch:nextEpoch,sourceSha256:paintSource,chartSha256:qRearHairPaint?rearHairStatus.chartSha256:null};
    if(walkReview?.mode!=='baseline')await groundCalibration.setRig(getGroundStepReference(asset.nodes));
    // Geometry may be temporarily unavailable after a real form swap. The
    // committed view remains live; movement is separately fail-closed.
    walkingRigReady=committed=true;engine.setCheekPhraseEnabled(cheekSides,contactPolicy.acquire);
    // Verified source identity binds a declared anatomical capability; a
    // recorder cannot grant a pose strategy or replace the measured skin.
    const authored=walking.binding(next,digest)??(verifyEmptyArms?matchedRig(WALKING_PROFILE,next,digest):null);
    const qAffectionReady=nextRest.emptyArms&&hasRigFeature(authored,'groom');
    engine.setQAffectionEnabled(qAffectionReady,()=>contactPolicy.acquire('contact:groom'));
    neutralFootChart=hasRigFeature(authored,'groundDrape')?p=>getWalkingDrapeReadiness(asset.nodes,p):null;
    courtesyChart=courtesyVisits&&qAffectionReady?neutralFootChart:null;engine.setQCourtesyEnabled(!!courtesyChart,()=>contactPolicy.acquire('social:acknowledge_visit'));
    idleModelBound=nextIdleBound&&(next!=='chibi'||!rearHairQuietIdleTrial||rearHairReceipt().ready&&!rearHairReceipt().stale);

    nextAirSide='L';deskController=nextDesk;deskLabel();
    attention.restore(performance.now());
    $('#form').textContent=formToggleLabel(form);$('#form').title=form==='chibi'?'当前 Q 版 · 切换常规版':'当前常规版 · 切换 Q 版';$('#form').setAttribute('aria-label',$('#form').title);
    if (!verifying) localStorage.setItem('aqua.form', form);
    controls?.sync();
    controls?.refreshEditorBounds();if(formLayout)await bubble('follow').catch(()=>{});
    notice(travelReady()?'':'当前工作区量尺未确认，暂不能移动。');
  } finally {
    view?.dispose();
    if(walking.ordinary&&!committed){engine.setRouteSupportFeet(null);drapeOwned=false;failedHandoff=false;}
    loading = $('#form').disabled = false;
    if(rebind&&committed&&active()&&(!verifying||walkOwnerCheck)){
      if(!walkOwnerCheck){cancelAnimationFrame(animation);animation=requestAnimationFrame(tick);}
      if(recovering?await permit(false):canResumeWalkingForm(previous,{epoch:ownerControlEpoch,revoked,committed,live:!!active(),locked:$('#lock').checked})&&await permit(true))await poll();
    }else if(rebind&&committed&&active()&&idlePackageObserver){
      // Controlled observer never grants autonomous motion on reload.
      if(await permit(false)){cancelAnimationFrame(animation);animation=requestAnimationFrame(tick);await poll();}
    }
  }
}

function stepBody(dt) {
  if(measureIdle)resourceBodySteps++;
  if(deskController?.active){
    engine.setReadingPageTarget(null,form);
    const allowed=deskEligible()&&touchSequence===deskTouch;
    const base=presentEmptyArms(engine.step(dt,null,{footHeld:true}),emptyArmReady);deskFrame=deskController.step(base,dt,allowed);
    if(deskCheckTrace&&(deskFrame.phase!==deskLastPhase||deskFrame.failed||!allowed)){deskDiagnostic('step',{allowed,phase:deskFrame.phase??null,failed:!!deskFrame.failed,reason:deskFrame.failedReason??null,touchChanged:touchSequence!==deskTouch,base:deskDiagnosticPose(base)});deskLastPhase=deskFrame.phase;}
    frame=attachActivity(deskFrame.pose);
    deskLabel();
    if(deskFrame.failed)notice('小桌动作未确认，已收起。');
    return frame;
  }
  deskFrame=null;
  refreshBodyPreview();
  airBall?.beforeStep();
  if(toyLayer?.active())toyGlance.advance(toyLayer.target(),frame.rootPosition);
  edgeSource?.advance(frame.rootPosition);
  // Advance the caudal clock only at this body tick. Drawing, hit tests and
  // contact subframe queries consume these same immutable physical offsets.
  const floorCanBegin=floorSitOwner.claimed()&&!engine.cheekPhraseBlocksActivity()&&!engine.qCourtesyActive();
  const footHeld=floorCanBegin||!!airBall?.active()||!!toyLayer?.active();
  // Same last body submission, same current activity owner. Revoke on a
  // model/plan change or a missing page; never replace an explicit glance.
  const plan=activityDisplay.current(),receipt=activityDisplay.receipt();
  const page=readingPageReady&&form==='mature'&&active()&&!manual&&!finishing&&!feedBlocked&&!nav.moving()&&!footHeld&&currentLife==='read'&&currentPosture==='read'&&
    plan.modelEpoch===deskModelEpoch&&receipt?.plan===plan&&receipt.object==='book'&&frame?.readingAnchor===true&&frame.locomotion==='ground'&&
    frame.activityPose?.seated<.001&&['L','R'].every(side=>frame.footContacts?.[side]?.planted&&Math.abs(frame.footContacts[side].y)<.001)&&
    Math.hypot(...frame.rootVelocity)<.015?renderer.readingPageTarget(plan,[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]]):null;
  engine.setReadingPageTarget(page??null,form);
  const step=engine.step(dt,ordinaryAnatomicalDraw?w=>{ordinaryEmbodiedWitness=w;}:null,{footHeld}), stepSupport=step.routeSupport;
  // All Q garment roots share one pelvis frame from preparation until a single
  // measured, geometrically continuous release. No per-piece fade or extra clock.
  const standing=presentEmptyArms(step,emptyArmReady);
  const raw=supportTrial&&drapeOwned&&stepSupport?.active?{...standing,walkPelvisDrape:{mode:'owned'}}:standing;
  const floorPose=floorCanBegin?floorSitOwner.sample(raw,dt,activityDisplay.current().support==='floor'):raw;
  const supported=presentSupportedActivity(floorPose,floorSitOwner.claimed());
  // In a held read the authored grip follows the current pelvis while shoulders,
  // gaze and the upper arm solve remain free. Blend in/out with the real action.
  const bounded=readingAnchorReady&&supported.activityPose?.read>.15?{...supported,readingAnchor:true}:supported;
  // A stationary hand toy owns its wrist and optional gaze, not the tail.
  // The limiter still rejects moving feet, tail contact and tail-borne load.
  const standingRest=form==='mature'&&active()&&!floorCanBegin&&!toyLayer?.active()&&!manual&&!finishing&&!feedBlocked&&!nav.moving()&&stroll==null&&
    !edgeSource&&!deskBridge?.ticket&&!deskBridge?.pending&&!deskApproach?.pending&&flukeBubble.phase()==='idle'&&!stepSupport?.active&&
    currentLife===currentPosture&&['idle','read'].includes(currentPosture)&&
    plan.status==='selected'&&plan.modelEpoch===deskModelEpoch&&plan.activity===currentPosture&&plan.support==='feet';
  frame=attachActivity(caudalLimiter.apply(airBall?.body(bounded)??bounded,dt,{standingRest,dragLoad:dragBody.returnLoad()}));
  const restFailure=floorSitOwner.takePreparationFailure();
  if((restFailure||supportTrial&&stepSupport?.failed)&&!failedHandoff&&!nav.moving()&&currentPosture!=='idle'){
    failedHandoff=true;
    const token=generation,serial=floorActionSerial;
    queueMicrotask(async()=>{if(!active()||generation!==token||floorActionSerial!==serial||activityDisplay.current()!==plan)return;
      const result=await posture('idle');if(result&&floorActionSerial===serial+1)notice(restFailure?'还没站稳，先休息一下再坐。':'这一步没站稳，先歇一下。');});
  }else if(!restFailure&&!stepSupport?.failed)failedHandoff=false;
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
  ordinaryWalkProbe?.draw({drew,time,pose:frame,elapsed,held,mode:'commit',view:renderer,canvas:$('canvas'),measured:nav.measured(),desired:nav.presentedWindowPoint(frame),physicalTravelPx:nav.physicalTravelPx(),revision:nav.revision(),committed:committed?.accepted??null});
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
    const [x,y]=nav.presentedWindowPoint(frame);$('#map i').style.left=x*100+'%';$('#map i').style.top=y*100+'%';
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
      else advanceFlukeScene(elapsed,stepBody,flukeBubble,(pose,c,r)=>renderer.flukeContactAt(pose,c,r),(_pose,event)=>onFlukePop(renderer,event),time);
      lastTime=time;
    }else if(lastTime!==null&&time<lastTime)lastTime=time;
    if(flukeBubble.phase()!==before){if(flukeBubble.phase()==='idle')ownBubble=false;bubbleLabel();}
    const drew=render(renderer,$('canvas'));
    ordinaryAnatomicalDraw?.({drew,time,pose:frame,view:renderer,canvas:$('canvas'),previewActive:!!touchSightOwner,embodiedWitness:ordinaryEmbodiedWitness});
    ordinaryWalkProbe?.draw({drew,time,pose:frame,elapsed,held:placementHeld,mode:'legacy',view:renderer,canvas:$('canvas'),measured:nav.measured(),desired:nav.presentedWindowPoint(frame),physicalTravelPx:nav.physicalTravelPx(),revision:nav.revision()});
    observeMotion?.frame(time);
    nav.follow(frame);
    if(toyLayer?.active())toyLayer.paint();
    if (!nav.moving() && (stroll != null || manual) && !finishing && !loading) {
      finishMovement().catch(() => notice('移动结果尚未确认。'));
    }
    if (!$('#controls').hidden) {
      const [x, y] = nav.presentedWindowPoint(frame);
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
  paintShelf($,{catalog,life},currentPosture);
}

let generation = 0, animation, grant = 0;
let manual = false, finishing = false;
function describeMotion(life,blocked){paintMotionStatus($,{life,blocked,manual,source:engine.metadata.navigation?.source});}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!pendingFloorAction && active() && (!verifying||measureIdle||!!walkReview?.rafMode)) pollTimer = setTimeout(poll, 1000);
}

const {permit,visibility}=createDesktopWindowLifecycle({
  prepare(allowed){
    if(ordinaryIdleProfile){idlePermitKnown=false;revokeOrdinaryIdle('permission');}
    const token=++generation,owner=ownerControlEpoch;clearTimeout(pollTimer);
    const visible=()=>!paused&&!hidden&&(verifying||!!active()),move=()=>allowed&&!$('#lock').checked&&travelReady();
    const body={visible:visible(),allowed:move(),lively:$('#lively').checked,jetson:$('#jetson').checked&&!$('#jetson').disabled};
    if(!body.visible||!body.allowed)lastPermitAllowed=false;
    return {body,owns:()=>owner===ownerControlEpoch&&body.visible===visible()&&body.allowed===move(),
      accept(value){grant=value;lastPermitAllowed=!!(body.visible&&body.allowed);if(ordinaryIdleProfile)idlePermitKnown=body.visible;},
      current:()=>token===generation};
  },
  send:body=>invoke('desktop_control',body),
},{
  suspend(keepDrag){if(!keepDrag)dragBody.clear();if(measureIdle)resourceVisibilityPending++;
    idleClock?.reset();idleAdmission?.reset();idleWakePending=[];idleNear=false;cancelAnimationFrame(animation);lastTime=null;},
  interrupt:placed=>interrupt(false,false,placed),active,allowMovement:()=>!measureIdle,
  clearHidden(){caudalLimiter?.reset();if(hidden||document.hidden)dismissHiddenDesk();},
  owner(){const view=renderer,epoch=ownerControlEpoch;return()=>view===renderer&&epoch===ownerControlEpoch;},
  resume(externalPlacement){
    if(externalPlacement&&walking.ordinary&&drapeOwned&&neutralFootChart&&lastPermitAllowed&&nav.atSupportLine()){
      const view=renderer,modelEpoch=deskModelEpoch,owner=ownerControlEpoch,revision=nav.revision(),permit=grant,serial=floorActionSerial,gesture=touchSequence,pointer=privatePointerEpoch,epoch=touchEpoch;
      placedGroundRest.arm({modelEpoch,chart:neutralFootChart,valid:()=>!!(lastPermitAllowed&&renderer===view&&deskModelEpoch===modelEpoch&&ownerControlEpoch===owner&&nav.revision()===revision&&grant===permit&&Number.isSafeInteger(permit)&&permit>0&&floorActionSerial===serial&&touchSequence===gesture&&privatePointerEpoch===pointer&&touchEpoch===epoch&&active()&&groundCalibration.verified()),
        request:()=>{const ok=engine.requestRestSupport();if(ok)wakeIdle('ground-rest');return ok;},cancel:()=>engine.cancelRestSupport()});
    }
    cancelAnimationFrame(animation);if(!walkOwnerCheck)animation=requestAnimationFrame(tick);
  },
  poll:()=>poll(),done(){if(measureIdle)resourceVisibilityPending--;},
});

async function applyLife(result, observation) {
  const { life, blocked } = result;
  // The domain still reports the previous sit while the feet are returning.
  // Its routine poll is not an owner action and must not restart that sit.
  if(pendingFloorAction&&!blocked)return;
  const plan=activityDisplay.accept(life,{modelEpoch:deskModelEpoch??0,floor:floorSitOwner.enabled(),blocked});
  if(!plan)return; // A stale or malformed life snapshot cannot restart a motor or expose a prop.
  if(blocked||plan.activity!=='idle'||plan.support!=='feet'||life.motion||life.toys)placedGroundRest.clear();
  if(blocked)engine.resetQCourtesy();else if(engine.qCourtesyActive()&&(plan.activity!=='idle'||plan.support!=='feet'||life.motion||life.toys)){const owner=generation,serial=floorActionSerial;wakeIdle('courtesy-release');if(!await engine.releaseQCourtesy()||owner!==generation||serial!==floorActionSerial||plan!==activityDisplay.current())return;}
  feedBlocked=Boolean(blocked);
  if(floorSitOwner.claimed()&&plan.support!=='floor'){
    const owner=generation;
    if(!await floorSitOwner.release()||owner!==generation||plan!==activityDisplay.current())return;
  }
  if(deskController?.active){if(blocked||life.motion||(life.posture&&life.posture!=='idle')||life.toys)releaseDesk('scene/life changed');return;}
  if('air_ball' in result)airBall?.update(result.air_ball);else airBall?.cancel();
  if(blocked && edgeSource){await edgeSource.close();if(plan!==activityDisplay.current())return;}
  showShelf(result);
  if(blocked){clearTouch();toyGlance.cancel();toyLayer?.clear();}
  describeMotion(life, blocked);
  if (manual || (!active() && !verifying)) return;
  if(walking.ordinary&&!life.motion&&!nav.moving()&&plan.status==='selected'&&desktopGroundActivity(plan.activity)&&(!nav.atSupportLine()||engine.getState().frame.locomotion!=='ground')){
    await nav.sync({finishGroundSupport:true,anchorGround:true});if(plan!==activityDisplay.current())return;
  }
  if (mood !== result.mood) {
    mood = result.mood;
    currentLife = null;
  }
  if(life.motion&&!blocked&&!$('#lock').checked&&!travelReady()){
    const stopped=await invoke('motion_receipt',{revision:life.revision,outcome:'blocked'});
    if(plan!==activityDisplay.current()||stopped.motion)return;
    await applyLife({life:stopped,mood:result.mood,blocked:false},observation);return;
  }
  if (life.motion && !blocked && !$('#lock').checked) {
    currentLife = null;
    stroll = followLife(nav, life, stroll);
  } else {
    if (stroll != null) {
      stroll = null;
      await nav.sync({finishGroundSupport:true});
      if(plan!==activityDisplay.current())return;
    }
    const motorKey=plan.support+'/'+plan.motor;
    if (!nav.moving() && (currentLife !== currentPosture||lastActivityMotor!==motorKey)) {
      if(plan.support==='floor'){engine.releaseCheekPhrase();floorSitOwner.request(plan.activity);}
      engine.setIntent({ prompt: plan.motor, ...(mood && { mood }), spatialTarget: [...engine.getState().frame.rootPosition] });
      currentLife = currentPosture;lastActivityMotor=motorKey;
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
    const idleProof=ordinaryIdleProfile?ordinaryIdleObservation(result,deskModelEpoch,idleModelBound,idlePermitKnown,walking.ordinary?{plan:activityDisplay.current(),receipt:activityDisplay.receipt(),moodChanged:mood!==result.mood}:null):{busy:result.idleInteraction,scope:null};
    idleAdmission?.observe(idleTicket,idleProof.busy,sent,performance.now(),idleProof.scope);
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
        if (!life.motion) {
          stroll=null;currentLife=null;
          await applyLife({life,mood,blocked:feedBlocked},attention.observe());
          if(token===generation)attention.restore(performance.now());
        }else describeMotion(life,feedBlocked);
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

async function interrupt(rebinding=false,preserveDrag=false,externalPlacement=false) {
  placedGroundRest.clear();
  ++floorActionSerial;pendingFloorAction=0;floorSitOwner.reset();activityDisplay.reset();engine.setReadingPageTarget(null,form);lastActivityMotor='';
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
  const measured = nav.sync({anchorGround:externalPlacement});
  if (old != null) await invoke('motion_receipt', { revision: old, outcome: 'cancelled' }).catch(() => {});
  const revoked=await permit(false);
  await measured;
  return revoked;
}

const bubble = action => invoke('desktop_bubble', { action });
const prefs = () => ({ lock: $('#lock').checked, lively: $('#lively').checked, jetson: $('#jetson').checked,
  connected: !$('#jetson').disabled, paused, form });

const releaseBodyAction=(serial,kind)=>releaseDesktopBodyAction({serial,kind,read:()=>({epoch:ownerControlEpoch,serial:floorActionSerial,active:active(),blocked:feedBlocked,verifying}),begin:()=>{pendingFloorAction=serial;if(kind==='floor'){++generation;clearTimeout(pollTimer);}else wakeIdle('courtesy-release');},clear:()=>{if(pendingFloorAction===serial)pendingFloorAction=0;},release:()=>kind==='floor'?floorSitOwner.release():engine.releaseQCourtesy(),notice,ownerState:()=>floorSitOwner.state()});
const releaseFloorForAction=serial=>releaseBodyAction(serial,'floor'),releaseCourtesyForAction=serial=>releaseBodyAction(serial,'courtesy');
async function manualMove(point, prompt) {
  if (!active() || $('#lock').checked) return;
  if(!travelReady())return notice('当前工作区量尺未确认，暂不能移动。');
  wakeIdle('manual-navigation');
  const serial=++floorActionSerial;
  if(engine.qCourtesyActive()&&!await releaseCourtesyForAction(serial))return;
  if(floorSitOwner.claimed()&&!await releaseFloorForAction(serial))return;
  await interrupt();
  if (!active() || $('#lock').checked || !travelReady()) return;
  manual = true;
  nav.move(point, { prompt });
  currentLife = null;
  await poll();
}
async function posture(action) {
  placedGroundRest.clear();wakeIdle('posture');
  const serial=++floorActionSerial;
  if(engine.qCourtesyActive()&&!await releaseCourtesyForAction(serial))return;
  if((!['sit','nap'].includes(action)||floorSitOwner.state().leaving)&&floorSitOwner.claimed()&&!await releaseFloorForAction(serial))return;
  if(action==='nap'&&!floorSitOwner.enabled())return notice('她没有可确认的地面休息姿势，先保持清醒。');
  if(action==='own-desk')return deskToggle();
  if(deskController?.active){
    releaseDesk('another activity requested');
    return notice('正在收起小桌，收手后可继续。');
  }
  deskApproach?.cancel();
  if (!active() && !verifying) return notice('请先恢复活动。');
  if(action==='stroll'&&!travelReady())return notice('当前工作区量尺未确认，暂不能移动。');
  if ((manual||walking.ordinary&&action==='stroll'&&!lastPermitAllowed) && !await permit(true)) return;
  clearTimeout(pollTimer);
  const token = ++generation;
  attention.reset();
  stroll = null;
  manual = false;
  currentLife = null;
  try {
    if (walking.ordinary&&desktopGroundActivity(action,true))await nav.sync({finishGroundSupport:true,anchorGround:true});
    else if (nav.moving() || finishing) await nav.sync({finishGroundSupport:true});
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
  if(engine.qCourtesyActive()){const serial=++floorActionSerial;if(!await releaseCourtesyForAction(serial)||revision!==shelfVersion)return;}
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

const freeStandingBody=()=>!!(active()&&!loading&&!manual&&!finishing&&!feedBlocked&&$('#controls').hidden&&!nav?.moving()&&stroll===null&&currentLife==='idle'&&currentPosture==='idle'&&!floorSitOwner.claimed()&&!deskController?.active&&!deskBridge?.ticket&&!deskBridge?.pending&&!deskApproach?.pending&&!airBall?.active()&&!toyLayer?.active()&&!edgeSource&&!edgeSight&&!toySight&&!touchSight&&flukeBubble.phase()==='idle');
const courtesyVisit=event=>offerStableVisit(event,{snapshot:()=>({plan:activityDisplay.current(),receipt:activityDisplay.receipt(),owner:renderer,epoch:touchEpoch,permit:grant,frame,geometry:groundCalibration.verified()}),eligible:({plan,owner,epoch,permit})=>!!(courtesyChart&&renderer===owner&&touchEpoch===epoch&&Number.isSafeInteger(permit)&&permit>0&&grant===permit&&groundCalibration.verified()&&$('#lively').checked&&freeStandingBody()&&plan===activityDisplay.current()&&plan.status==='selected'&&plan.support==='feet'&&plan.object===null),chart:p=>courtesyChart(p),offer:(v,valid)=>engine.offerQCourtesy(v,valid)});
function wire(onPosture = posture, contactCheck = null, gestureCheck=null) {
  if(deskEnabled&&!$('[data-posture=own-desk]')){
    const b=document.createElement('button');b.type='button';b.dataset.posture='own-desk';b.textContent='小桌边歇会儿';b.hidden=true;$('#actions').append(b);deskLabel();
  }
  if(airBallAvailable&&!$('[data-action=air-ball]')){const b=document.createElement('button');b.type='button';b.dataset.action='air-ball';b.textContent='放个浮泡';b.title='把浮泡放在她手边';$('[data-action=fluke-bubble]').after(b);}
  toyLayer??=createToyLayer({invoke,measured:()=>nav.measured(),request:playAction,report:e=>notice(String(e))});
  const touch=createDesktopTouchPresenter({
    engine,invoke,gate:bodyTouchGate,context:bodyTouchContext,
    surface:()=>({renderer,frame,pickBall:()=>airBall?.pickable()}),eligible:()=>!!(active()&&!loading&&!manual&&!finishing&&!feedBlocked&&$('#lively').checked&&$('#controls').hidden&&!nav?.moving()&&currentLife===currentPosture&&['idle','sit','read'].includes(currentPosture)&&!toyLayer?.active()&&!airBall?.active()&&!deskController?.active&&!edgeSight&&!toySight&&!touchSight&&flukeBubble.phase()==='idle'),
    read:()=>({renderer,frame,limiter:caudalLimiter,epoch:touchEpoch,sequence:touchSequence,grant,active:!!active(),loading,hidden,paused,editing,dragging,mood,edgeSight,toySight,form,currentPosture}),
    passive:()=>({active:!!active(),documentHidden:document.hidden,loading,manual,finishing,feedBlocked,lively:$('#lively').checked,controlsHidden:$('#controls').hidden,moving:!!nav?.moving(),currentLife,currentPosture,toy:!!toyLayer?.active(),air:!!airBall?.active(),desk:!!deskController?.active,edgeSight:!!edgeSight,toySight:!!toySight,touchSight:!!touchSight,bubble:flukeBubble.phase()}),
    gaze:touchGaze,
    reflex:{owner:()=>touchReflexOwner,set:value=>{touchReflexOwner=value;},cancel:cancelTouchReflex},
    effects:{wake:wakeIdle,...(courtesyVisits?{offerVisit:courtesyVisit,cancelVisit:()=>engine.cancelQCourtesy()}:{}),interruptPrivateTouch:()=>{touchSequence++;airBall?.interruptLook();attention.interruptPrivate();if(ownBubble)clearBubble();},acceptMood:value=>{mood=value;toyGlance.cancel();},poll},
    flags:previewStatus??{},timing:e=>ordinaryAnatomicalTiming?.(e),contactCheck,gestureCheck,
  });
  openBodyDrag=createOwnedDrag({allowed:()=>!dragging&&(!$('#lock').checked||editing),before:()=>{releaseDesk('drag');if(deskController?.active)dismissHiddenDesk();},
    gestureCheck,begin:()=>{dragging=true;},resume:async ok=>{dragging=false;await visibility(ok,ok);await bubble('follow');},interrupt:()=>interrupt(false,true),invoke,presentation:dragBody,privateAllowed:()=>previewStatus?.heldDragResponseCheck===true});
  controls = installControls({
    toys:()=>playAction({kind:toyLayer.active()?'put_away':'offer'}),flukeBubble:offerBubble,airBall:async()=>{if(!airBallAvailable)return;if(airBall.active()){if(airBall.state()?.spent)return airBall.cancel();return airBall.nudge();}if(!airBall.canOffer())return notice($('#lock').checked?'位置已锁定，浮泡暂时收起。':'等她闲下来、站稳了再放吧。');const result=await placeHandBall(shelfVersion);if(result!=='placed')notice(result==='unreachable'?'眼前没有可安全碰到的浮泡。':'她刚换了动作，等站稳再放吧。');},
    verifying, prefs, formLayout, doubleClickMs, posture:action=>action==="own-desk"?Promise.resolve(deskToggle()):onPosture(action),
    bubble:async action=>{if(['chat-open','details','settings'].includes(action))touchGaze.cancelWake();if(idleClock){idleAdmission.invalidate();wakeIdle('chat');}releaseDesk("chat");airBall?.cancel();if(gestureCheck&&action==='chat-open')gestureCheck.bubbleRequests++;await bubble(action);if(gestureCheck&&action==='chat-open')gestureCheck.bubbleReceipts++;},
    ...touch,ballToken:()=>airBall?.tapToken(),nudgeBall:key=>airBall?.nudge(key),
    onBodyPress:()=>{placedGroundRest.clear();touchGaze.cancelWake();wakeIdle('body-press');releaseDesk('body press');},
    pointer:trackPointer,idlePointerTicket:idleAdmission?()=>idleAdmission.ticket():undefined,
    editorInk:()=>{frame=attachActivity(frame);return readEditorInk({renderer,frame,canvas:$('canvas'),width:innerWidth,height:innerHeight,dpr:devicePixelRatio});},
    error: () => notice('操作未确认，请重试。'),
    edit: async value => { revokeOrdinaryIdle('edit');editing = value; if(value && edgeSource)await edgeSource.close(); if (!verifying||idlePackageObserver) await visibility(false,!value); },
    visible: async value => {
      if (hidden === !value) return;
      hidden = !value;
      if (!value) {editing = false; if(edgeSource) await edgeSource.close();}
      if (!verifying||measureIdle) await visibility();
    },
    // The prop lives at the stationary stage anchor; dragging the avatar never carries a table.
    drag:openBodyDrag,
  });
  return wireDesktopPanels({$,tauri:window.__TAURI__,notice,controls:()=>controls,
    dropState:()=>({renderer,loading,hidden,paused,editing,dragging,feedBlocked,verifying}),
    preferences:{verifying:()=>verifying,beforeChange:(option,checked)=>{if(option==='lock'&&checked&&edgeSource)edgeSource.close().catch(()=>{});},syncAllowed:()=>!verifying||idlePackageObserver||walkOwnerCheck},
    windowOwner:{visibility,active,move:manualMove,close:async()=>{paused=true;try{await interrupt();}finally{await invoke('desktop_close');}},
      resize:()=>{revokeOrdinaryIdle('resize');if(!active()&&renderer)render(renderer,$('canvas'));requestAnimationFrame(groundCalibration.refresh);},
      toggleForm:()=>switchForm(form==='chibi'?'mature':'chibi'),formFailure:()=>walking.ordinary?'形态或移动准备未确认。':'切换失败，已保留当前形态。',
      togglePause:()=>{paused=!paused;return paused;}},
    shelf:{gift:book=>invoke('desktop_read',{revision:shelfVersion,action:{kind:'gift_book',book}}),refresh:poll},
  });
}

// These capabilities lead back to the live host, not a diagnostic copy of the body.
function diagnosticHost() {
  return {$,invoke,notice,permit,posture,bubble,engine,wire,switchForm,finishMovement,tailSpan,
    activitySupport:()=>({floor:floorSitOwner.enabled(),held:floorSitOwner.held(),claimed:floorSitOwner.claimed(),revision:shelfVersion,posture:currentPosture}),
    activityPresentation:{
      advance(steps){for(let n=0;n<steps;n++)stepBody(1/60);},
      drive(steps){this.advance(steps);const ok=render(renderer,$('canvas'));
        return {ok,plan:activityDisplay.current(),shown:renderer.activityDrawReceipt(frame),accepted:activityDisplay.receipt(),rawRead:frame.activityPose?.read};},
      setHandEnabled:enabled=>desktopPlugins.setEnabled('activity','desktop_hand_activity',enabled),
      async refresh(){const life=(await invoke('desktop_status')).chat.world_state.life;await applyLife({life,mood,blocked:false},attention.observe());return life.revision;}
    },
    get nav(){return nav;},get renderer(){return renderer;},get form(){return form;},
    get stroll(){return stroll;},get grant(){return grant;},get generation(){return generation;},
    get frame(){return frame;},set frame(value){frame=value;},get stage(){return stage;},set stage(value){stage=value;}
  };
}

try {
  const status = await bootStatus;
  doubleClickMs=status.doubleClickMs??500;
  if (status.observeMotion) observeMotion = (await import('./desktop_diagnostics.mjs')).observeBodyMotion(diagnosticHost());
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
  verifying = status.verifying;cranialNativeTrial=status.anatomicalTouchCheck===true;traceSurface=status.heldDragResponseCheck===true||status.ledgeTraceCheck===true||status.ownDeskCheck===true||!!status.groundWalkCheck||status.awakeSitCheck===true||status.idleActivityCheck===true||status.walkReadHandoff===true||status.anatomicalTouchLivePath===true;surfacePipeSource=status.ledgePipeCheck===true?String(status.ledgePipeSource??''):null;leafHoldCheck=status.leafHoldCheck===true;gestureSupportRig=status.gestureSupportRig===true;airBallAvailable=status.airBallAvailable===true;airBallCheck=status.airBallCheck===true;
  if(airBallAvailable){if(airBallCheck)airBallReview=[];const {createAirBallInteraction}=await import('./air_ball_interaction.mjs');airBall=createAirBallInteraction({captureMaterial:airBallCheck,onLook:p=>{if(p&&(edgeSight||toySight||touchSight)){airBall.interruptLook();return;}airSight=p;updateSight();},onChange:spent=>{const b=$('[data-action=air-ball]');if(b){b.textContent=spent==null?'放个浮泡':spent?'收起浮泡':'把浮泡拨开';b.title=b.textContent;}},observe:e=>{if(airBallReview&&airBallReview.length<200)airBallReview.push(e);},request:action=>{
      // Only the isolated journey check can install this callback. Capture the
      // already drawn visible skin frame before its verified receipt crosses IPC.
      if(airBallReview&&captureAirReceipt&&action.kind==='contact')captureAirReceipt(action,$('canvas'),renderer.projectPoint(action.point));
      return invoke('desktop_air_ball',{action:action.kind==='self_offer'?{...action,pointer_quiet:!privatePointerBusy}:action});
    },ready:()=>!!renderer&&!document.hidden&&!paused&&!hidden&&!loading&&!editing&&!dragging&&!manual&&!feedBlocked&&!nav?.moving()&&!$('#lock').checked&&flukeBubble.phase()==='idle'&&currentPosture==='idle'&&!toyLayer?.active(),notice});}
  if(status.imageCheck||status.voiceCheck||status.readbackCheck||status.recordingCheck||status.texturePixelsCheck===true){
    const {runEarlyDesktopVerification}=await import('./desktop_verification_host.mjs');
    await runEarlyDesktopVerification(status,{invoke,bubble,setStage:value=>{stage=value;},listen:(...args)=>window.__TAURI__.event.listen(...args)});
  }
  nav = createNavigation(engine, target => {
    if(!ordinaryWalkProbe||!target)return invoke('window_location',{target,stroll});
    const seq=++ordinaryPlacementSeq;ordinaryWalkProbe.event({kind:'placement-send',seq,at:performance.now(),target,revision:nav.revision()});
    return invoke('window_location',{target,stroll}).then(actual=>{
      ordinaryWalkProbe?.event({kind:'placement-ack',seq,at:performance.now(),actual});return actual;
    },error=>{ordinaryWalkProbe?.event({kind:'placement-error',seq,at:performance.now(),error:String(error)});throw error});
  }, notice, status.arrivalTolerance,{localGround:walking.ordinary});
  $('#jetson').checked = verifying ? status.liveCheck
    : status.chat.connection !== 'local' && localStorage.getItem('aqua.jetson') !== 'false';
  $('#lively').checked = verifying || localStorage.getItem('aqua.lively') !== 'false';
  $('#lock').checked = !verifying && localStorage.getItem('aqua.lock') === 'true';
  showChat(status.chat);
  if(!verifying)formLayout=createFormWindowLayout({storage:localStorage,invoke,measure:(view,pose,canvas)=>readEditorInk({renderer:view,frame:pose,canvas,width:innerWidth,height:innerHeight,dpr:devicePixelRatio})});
  await nav.sync();
  frame = engine.getState().frame;
  let checkRig,dragModel,walkShoeModel;
  if(status.ownAirJourneyCheck||status.edgeCheck||status.toyCheck||status.gestureCheck||status.ownDeskCheck||status.idleActivityCheck||status.walkReadHandoff||status.groundWalkCheck||status.awakeSitCheck||status.cranialCostCheck||status.heldDragResponseCheck)captureRig=(asset,binding,shoe)=>{checkRig=asset;dragModel=binding;walkShoeModel=shoe;};
  await switchForm(!verifying && localStorage.getItem('aqua.form') === 'mature' ? 'mature' : 'chibi');
  const mode=[
    [measureIdle,'idle-resources'],[status.ownDeskCheck,'desk'],[airBallCheck,'air-ball'],[status.stomachDropCheck,'stomach'],
    [leafHoldCheck,'leaf-hold'],[status.gestureCheck,'gestures'],[status.editorRoutingCheck,'editor'],[status.ledgeSupportCheck,'ledge'],
    [status.contactSurfaceCheck,'contact'],[status.toyCheck,'toy'],[status.memoryEditCheck,'memory'],[status.bubbleGeometryCheck,'bubble'],
    [status.edgeCheck,'edge'],[status.groundWalkCheck,'walk'],[status.actionCheck,'actions'],[status.poseCheck,'poses'],[status.roam,'roam'],[verifying,'desktop'],
  ].find(([admitted])=>admitted)?.[1];
  if(mode){
    const {runDesktopVerification}=await import('./desktop_verification_host.mjs');
    const h={$,invoke,wire,posture,permit,switchForm,nav,poll,bubble,doubleClickMs,active,setStage:value=>{stage=value;},
      dragModel:()=>dragModel,openBodyDrag:(part,call)=>openBodyDrag(part,call),dragResponse:dragBody.state,observeDragDraw:dragBody.observe,
      controls:()=>controls,asset:()=>checkRig,renderer:()=>renderer,frame:()=>frame,form:()=>form,step:(dt=1/60)=>stepBody(dt),draw:(c=$('canvas'))=>render(renderer,c),
      report:(result,passed=true,replacer=undefined)=>invoke('desktop_verify',{passed,stage:JSON.stringify(result,replacer)})};
    const bodyPort=()=>({engine,loadEngine,clearTouchSight,resetLimiter:()=>caudalLimiter.reset(),setFrame:p=>{frame=p;},support:(p,w)=>caudalLimiter.support(p,w),
      presentQuiet:p=>{const m=presentSupportedActivity(presentEmptyArms(p,emptyArmReady),floorSitOwner.claimed());return attachActivity(readingAnchorReady&&m.activityPose?.read>.15?{...m,readingAnchor:true}:m);}});
    const deskState=()=>deskFrame&&{...deskFrame,active:!!deskController?.active};
    let p;
    switch(mode){
      case 'idle-resources':{
      const counts=()=>({raf:resourceRaf,draws:resourceDraws,polls:resourcePolls,nonIdlePolls:resourceNonIdle,bodySteps:resourceBodySteps,paired:idlePaired,steps:idleSteps,skips:idleSkips});
      const visibleState=()=>({documentHidden:document.hidden,hidden,active:!!active(),visibilityPending:resourceVisibilityPending,posture:currentPosture,moving:nav.moving(),toy:!!toyLayer?.active(),desk:!!deskController?.active});
      const quietEvidence=()=>({eligible:quietIdle(),idleModelBound,idlePermitKnown,ordinaryIdleProfile,expressing:expressingNow(),mood,clock:idleClock?.diagnostics(),active:!!active(),form,loading,manual,finishing,feedBlocked,navMoving:nav?.moving(),stroll:stroll!==null,currentPosture,currentLife,loc:frame?.locomotion,speed:Math.hypot(...(frame?.rootVelocity??[Infinity])),activity:frame?.activityPose,tailSupport:!!frame?.tailSupport,elastic:!!frame?.caudalElastic,touch:!!touchSight,edge:!!edgeSight,toy:!!toySight,cue:!!attention.observe().cue,near:idleNear,admission:idleAdmission?.state(),floorCadence:currentPosture==='sit'?{owner:floorSitOwner.state(),planRevision:activityDisplay.current().revision,receiptRevision:activityDisplay.receipt()?.revision??null,modelEpoch:deskModelEpoch,receiptModelEpoch:activityDisplay.receipt()?.modelEpoch??null,floorDrawn:activityDisplay.receipt()?.floorHeld===true,quietScopeReady:!!idleAdmission&&!idleAdmission.busy(performance.now(),activityDisplay.current()),bodyReady:!!floorQuietPlan()}:null,dockHidden:$('.pet-dock').hidden,controlsHidden:$('#controls').hidden,ticket:!!deskBridge?.ticket,pending:!!deskBridge?.pending,desk:!!deskController?.active,air:!!airBall?.active(),toyActive:!!toyLayer?.active(),bubble:flukeBubble.phase(),edgeSource:!!edgeSource,jaw:frame?.blendShapes?.jawOpen,blink:frame?.blendShapes?.blink});
      // Only the exact isolated resource verifier may change cranial admission
      // in place. No asset, renderer, window, texture, or UI configuration changes.
      const cranialCost=status.cranialCostCheck===true?{
      select(on){
        if(!active()||loading||!checkRig||nav.moving()||currentPosture!=='idle')throw Error('private cranial selection refused');
        if(!modelDynamics)throw Error('No current rig dynamics to observe');
        cranialNativeTrial=on===true;
        caudalLimiter=createModelDeformer(checkRig,{...modelDynamics,cranial:cranialNativeTrial});
        frame=caudalLimiter.apply(engine.getState().frame,0);
        lastTime=null;
        return deskModelEpoch;
      },
      gaze(side){
        const p=frame.rootPosition,yaw=frame.rootYaw??0,theta=yaw+side*.64;
        engine.setGazeTarget(side?[p[0]+1.6*Math.sin(theta),p[1]+EYE_HEIGHT,p[2]+1.6*Math.cos(theta)]:null);
      }
    }:null;

        p={counts,visibleState,quietEvidence,cranialCost,resourceIdle30,resourceSampledTextures,idlePackageObserver,ordinaryIdleProfile,rearHairQuietIdleTrial,rearHairReceipt:rearHairStatus?rearHairReceipt:null,idleClock,idleWakes,visibility,observeDraw:fn=>{awakeSitDraw=fn;},
          navigationState:()=>({moving:nav.moving(),arrived:nav.arrived(),measured:nav.measured(),grant}),floorSitCheck:floorSitTrial,floorSitState:()=>floorSitOwner.state()};break;
      }
      case 'desk':p={begin:()=>{deskCheckTrace=[];},deskState,deskDiagnostics:()=>deskCheckTrace.slice(),deskTicketDiagnostics:()=>({id:deskBridge?.ticket,phase:deskBridge?.phase,registration:deskRegistration()}),controllerActive:()=>!!deskController?.active,matureDeskTrial,combinedQDeskTrial,combinedQDeskPackage,deskReloadEvidence:()=>deskRecoverProof,rearHairReceipt:rearHairStatus?rearHairReceipt:null};break;
      case 'air-ball':p={pickBall:()=>airBall?.pickable(),lookState:status.ownAirJourneyCheck===true&&status.ownDeskCandidate===true?()=>({target:airSight?[...airSight]:null,modelEpoch:deskModelEpoch}):null,offerStatus:()=>({ready:airBall.canOffer(),next:nextAirSide,locked:$('#lock').checked,blocked:feedBlocked,posture:currentPosture,moving:nav.moving(),manual,grant,shelfVersion,life:currentLife,fluke:flukeBubble.phase(),toys:toyLayer?.active(),paused,hidden}),privatePointerOutside:()=>!privatePointerBusy,captureContact:fn=>{captureAirReceipt=fn;},
        followTravel:async()=>{if(nav.moving())await nav.follow(frame);if(!nav.moving()&&stroll!=null&&!finishing)return finishMovement();return null;},trace:()=>airBallReview.splice(0),view:()=>airBall.view(),active:()=>airBall.active(),state:()=>airBall.state(),cancel:()=>airBall.cancel()};break;
      case 'stomach':p={unready:value=>{loading=value;}};break;
      case 'leaf-hold':p={body:bodyPort(),previewActive:()=>!!touchSightOwner};break;
      case 'gestures':p={gestureSupportRig,body:bodyPort(),previewActive:()=>!!touchSightOwner,posture:()=>currentPosture,ordinaryWalking:walking.ordinary,cranialNativeTrial,swingSoleClearance,
        startAnatomical:(probe,timing)=>{ordinaryAnatomicalDraw=probe;ordinaryAnatomicalTiming=timing;ordinaryEmbodiedWitness=null;cancelAnimationFrame(animation);lastTime=null;groundPresentation.reset();animation=requestAnimationFrame(tick);},
        stopAnatomical:()=>{cancelAnimationFrame(animation);ordinaryAnatomicalDraw=null;ordinaryAnatomicalTiming=null;ordinaryEmbodiedWitness=null;lastTime=null;groundPresentation.reset();clearTimeout(pollTimer);}};break;
      case 'editor':p={legacy:diagnosticHost,pointerBusy:()=>privatePointerBusy};break;
      case 'ledge':p={surfacePipeSource,traceSurface,deskState,touches:()=>touchSequence};break;
      case 'contact':p={legacy:diagnosticHost,loadEngine,flukeBubble,bubbleLabel,bubbleInFrame};break;
      case 'toy':p={bubblePhase:()=>flukeBubble.phase(),bubbleFrame:dt=>render(renderer,$('canvas'),dt),paint:()=>toyLayer.paint(),finishMovement,glancing:()=>toyGlance.active(),
        refresh:async()=>{const s=await invoke('desktop_status');await applyLife({life:s.chat.world_state.life,mood:s.chat.world_state.mood,blocked:false},attention.observe());}};break;
      case 'edge':p={legacy:diagnosticHost,installSource:s=>{edgeSource=s;},setTarget:q=>sight('edge',q),revision:()=>shelfVersion,adoptLife:life=>applyLife({life,mood,blocked:false},attention.observe())};break;
      case 'walk':p={finishMovement,sourceSteps:walking.contactPhase,stroll:()=>stroll,shoeModel:()=>walkShoeModel,
        startOrdinaryRaf:probe=>{if(!walkReview?.rafMode||!nav.physicalTravelPx())throw Error('ordinary RAF fixture or physical chart not admitted');ordinaryWalkProbe=probe;cancelAnimationFrame(animation);lastTime=null;groundPresentation.reset();animation=requestAnimationFrame(tick);},
        stopOrdinaryRaf:()=>{cancelAnimationFrame(animation);ordinaryWalkProbe=null;groundPresentation.reset();lastTime=null;clearTimeout(pollTimer);},rearHairReceipt:rearHairStatus?rearHairReceipt:null,
        ownerState:()=>({form,loading,paused,active:!!active(),grant,allowed:lastPermitAllowed,epoch:ownerControlEpoch,modelEpoch:deskModelEpoch,ready:walkingRigReady,moving:nav.moving()}),
        deskLocal:()=>({turning:!!deskApproach?.pending,active:!!deskController?.active,id:deskBridge?.ticket,phase:deskBridge?.phase,contact:deskFrame?.contact===true,clear:deskFrame?.sampleWitness?.clear===true,bands:deskFrame?.sampleWitness?.bands})};break;
      case 'actions':case 'poses':p={legacy:diagnosticHost};break;
      case 'roam':p={legacy:diagnosticHost,showChat,interrupt,tickAttention:now=>attention.tick(now),observer:()=>observeMotion};break;
      case 'desktop':p={legacy:diagnosticHost,showChat,showShelf};break;
      default:p={};break;
    }
    await runDesktopVerification(mode,status,h,p);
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
