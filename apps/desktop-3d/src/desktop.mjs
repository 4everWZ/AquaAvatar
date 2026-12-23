import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import { tailSpan } from '../../../packages/motion-engine/tail_control.mjs';
import { createTailAttention } from './tail_attention.mjs';
import {createBodyTouchGate} from './body_touch_attention.mjs';
import { parseGlbBrowser, createBrowserGlRenderer } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { followLife } from './autonomous_motion.mjs';
import { installControls } from './pet_controls.mjs';
import { editorInkSnapshot } from './pet_gesture.mjs';
import {prepareDeskCandidate,deskModelSha,matureDeskModelSha} from '../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';
import { connectStomach, resolveStomachDrop } from './stomach.mjs';
import {createToyLayer,createToyGlance} from './play_toys.mjs';
import {advanceFlukeScene,createFlukeBubble} from './fluke_bubble.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';
import { createNavigation, toWindow } from './navigation.mjs';

import {createDeskTicketBridge} from './desk_ticket_bridge.mjs';
import {createIdleCadence,createIdleAdmission} from './idle_cadence.mjs';
const $ = selector => document.querySelector(selector);
const invoke = window.__TAURI__.core.invoke;
let toast;
function notice(text) {
  clearTimeout(toast);
  $('#notice').textContent = text;
  if (renderer && text) toast = setTimeout(() => { $('#notice').textContent = ''; }, 3500);
}
async function loadEngine() {
  try {
    const navigationWeights = await invoke('navigation_weights');
    return createMotionEngine({ navigationWeights, restYaw: 0 });
  } catch {
    return createMotionEngine({ restYaw: 0 });
  }
}
const engine = await loadEngine();
let caudalLimiter;
let nav, controls, editing = false, hidden = false;
let currentPosture = 'idle', mood;
let renderer, form, verifying, loading = false, paused = false, dragging = false, leafHoldCheck=false,gestureSupportRig=false,traceSurface=false,surfacePipeSource=null,airBallAvailable=false,airBallCheck=false,airBall,airBallReview,nextAirSide='L',privatePointerBusy=true,privatePointerEpoch=0;
let frame = engine.getState().frame;
let shelfVersion, currentLife, stroll = null, pollTimer, lastTime, toyLayer;
let stage = 'startup', feedBlocked=false,resourceCheck=false,resourceSampledTextures=false,resourceRaf=0,resourceDraws=0,resourcePolls=0,resourceNonIdle=0,resourceVisibilityPending=0,resourceBodySteps=0;
let resourceIdle30=false,idleClock=null,idlePaired=0,idleSkips=0,idleSteps=0,idleNear=false,idleAdmission=null,idleWakePending=[],idleWakes=[];
function wakeIdle(reason){if(!idleClock)return;const at=performance.now(),wasReduced=idleClock.reduced;idleClock.wake(at);if(idleWakePending.length<12)idleWakePending.push({reason,at,wasReduced,rafAt:resourceRaf});}
function expressingNow(){const b=frame?.blendShapes;return Math.abs(b?.jawOpen??0)>=.02||Math.abs(b?.blink??0)>=.1;}
function quietIdle(){const a=frame?.activityPose;return !!(active()&&form==='chibi'&&!loading&&!manual&&!finishing&&!feedBlocked&&!nav?.moving()&&stroll==null&&currentPosture==='idle'&&currentLife==='idle'&&frame?.locomotion==='ground'&&Math.hypot(...(frame.rootVelocity??[Infinity]))<.008&&a&&Object.values(a).every(v=>Number.isFinite(v)&&Math.abs(v)<.01)&&!frame.tailSupport&&!frame.caudalElastic&&!touchSight&&!edgeSight&&!toySight&&!attention.observe().cue&&!idleNear&&!idleAdmission?.busy(performance.now())&&$('.pet-dock').hidden&&$('#controls').hidden&&!deskBridge?.ticket&&!deskBridge?.pending&&!deskController?.active&&!airBall?.active()&&!toyLayer?.active()&&flukeBubble.phase()==='idle'&&!edgeSource);}
const active = () => renderer && !paused && !dragging && !editing && !hidden && !document.hidden;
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
function refreshBodyPreview(){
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
let matureDeskTrial=false,deskEnabled=false,deskController=null,deskFrame=null,deskTouch=0,deskBridge=null,deskModelEpoch=0;
let deskCheckTrace=null,deskLastPhase=null,deskRecoverProof=null;
function deskDiagnostic(event,detail={}){if(deskCheckTrace&&deskCheckTrace.length<40)deskCheckTrace.push({event,...detail});}
function deskDiagnosticPose(p){return {locomotion:p?.locomotion,root:p?.rootPosition,velocity:p?.rootVelocity,yaw:p?.rootYaw,activity:p?.activityPose,elastic:!!p?.caudalElastic,toy:!!p?.toyReach};}
function deskLabel(){
 const b=$('[data-posture=own-desk]');if(!b)return;
 b.hidden=!deskController; const caption=(deskController?.active||deskBridge?.pending)?'收起小桌':'小桌边歇会儿';if(b.textContent!==caption)b.textContent=caption;
}
function deskEligible(){
 return !!deskController&&(active()||verifying)&&(form==='chibi'||(matureDeskTrial&&form==='mature'))&&!loading&&!hidden&&!paused&&!document.hidden&&!editing&&!dragging&&!manual&&!finishing&&!nav?.moving()&&!feedBlocked&&currentPosture==='idle'&&!toyLayer?.active()&&!airBall?.active()&&flukeBubble.phase()==='idle';
}
function releaseDeskLocal(reason){if(deskController?.active)deskDiagnostic('release',{reason,phase:deskFrame?.phase});deskController?.release(reason);if(deskFrame?.contact)deskFrame={...deskFrame,contact:false};}
function releaseDesk(reason){releaseDeskLocal(reason);deskBridge?.stop();}
function deskRegistration(){const p=frame;return {epoch:touchEpoch,model_epoch:deskModelEpoch,profile:deskController?.profile??null,repaired_q:!!deskController&&form==='chibi',visible:!!(active()||verifying)&&!hidden&&!paused&&!document.hidden,grounded_idle:p?.locomotion==='ground'&&Math.hypot(...(p.rootVelocity??[Infinity]))<.03&&currentPosture==='idle',conflict:!deskEligible(),enabled:deskEnabled};}
function dismissHiddenDesk(){if(!deskController?.active)return;deskController.hide();deskFrame=null;renderer?.setOwnDesk(null);if(renderer){frame=caudalLimiter.apply(engine.getState().frame,0);render(renderer,$('canvas'));}deskLabel();if(hidden||document.hidden)void deskBridge?.sceneGone();}
function deskToggle(){
  if(!deskBridge)return notice('小桌暂时不可用。');
  if(!deskController?.active&&!deskBridge.ticket&&!deskBridge.pending&&!deskEligible())return notice('等她落地站稳，再摆小桌。');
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
  // Only a stationary completed body tap in the two proven contexts uses the
  // attention-only route. Other gestures and active toys keep their old path.
  return {owner:renderer,limiter:caudalLimiter,epoch:touchEpoch,revision:shelfVersion,posture:currentPosture,
    eligible:Boolean((active()||verifying)&&renderer&&!loading&&!hidden&&!paused&&!editing&&!dragging&&!manual&&!finishing&&!nav?.moving()&&!feedBlocked&&currentLife===currentPosture&&['idle','read'].includes(currentPosture)&&!toyLayer?.active()&&!airBall?.active()&&flukeBubble.phase()==='idle')};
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
function clearTouch(){releaseDesk("touch/input reset");airBall?.cancel();touchEpoch++;controls?.cancelInput();clearTouchSight();engine.clearTouch();clearBubble();}
function launchBubble(quiet){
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
let observeMotion, edgeSource, captureRig, captureAirReceipt; // No ordinary startup source or watcher.

function trackPointer(point,busy=true) {
  if(idleClock){const near=!!point||busy;if(near&&!idleNear)wakeIdle('pointer-near');idleNear=near;idleAdmission.pointer(near);}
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
  if(resourceCheck&&drew===true&&view===renderer&&canvas.isConnected){resourceDraws++;if(idleClock&&idleWakePending.length){const t=performance.now();for(const event of idleWakePending)if(idleWakes.length<48)idleWakes.push({...event,firstDrawMs:t-event.at,rafOffset:resourceRaf-event.rafAt,drawCount:resourceDraws});idleWakePending=[];}}
  if(deskBridge&&view===renderer&&canvas.isConnected){
    const r=view.deskDrawReceipt(displayPose);
    if(r){
      const sw=deskFrame?.sampleWitness,b=sw?.bands;
      const bandsReady=deskController?.profile==='q_repaired_dual_arm'?b?.L?.valid===true&&b?.R?.valid===true
        :matureDeskTrial&&deskController?.profile==='mature_single_arm'&&b?.R?.valid===true;
      deskBridge.frame({...r,held:deskFrame?.contact===true&&sw?.clear===true&&bandsReady,failed:deskFrame?.failed===true});
    }
  }
}

async function switchForm(next) {
  if (loading) return;
  loading = $('#form').disabled = true;
  idleAdmission?.reset();wakeIdle("form");
  let view;
  try {
    clearTouch();deskController=null;deskFrame=null;deskLabel();toyGlance.cancel();attention.reset();
    if(edgeSource) await edgeSource.close();
    stage = 'read ' + next;
    const nextEpoch=deskEnabled?await invoke('avatar_begin_load',{form:next}):deskModelEpoch+1;
    const raw = await invoke('avatar_asset', {form:next,modelEpoch:nextEpoch});
    if(surfacePipeSource!==null){
      if(next!=='chibi'||!crypto.subtle||!/^[a-f0-9]{64}$/.test(surfacePipeSource))throw Error('Certified Chibi source unavailable.');
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw instanceof ArrayBuffer?raw:new Uint8Array(raw))),v=>v.toString(16).padStart(2,'0')).join('');
      if(digest!==surfacePipeSource)throw Error('Displayed asset does not match the surface certificate.');
    }
    const asset = parseGlbBrowser(raw);
    let nextDesk=null;
    if(deskEnabled&&(next==='chibi'||(matureDeskTrial&&next==='mature'))&&crypto.subtle){
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw instanceof ArrayBuffer?raw:new Uint8Array(raw))),v=>v.toString(16).padStart(2,'0')).join('');
      if(digest===(next==='chibi'?deskModelSha:matureDeskModelSha))nextDesk=prepareDeskCandidate(asset,digest,{matureTrial:matureDeskTrial});
    }
    // One rate history belongs to exactly this loaded rig; no state crosses forms.
    const nextLimiter=createCaudalFrameLimiter(asset,(leafHoldCheck||gestureSupportRig)?{elastic:true,cloth:true,shaftTissue:true}:undefined);
    const nextFrame=nextLimiter.apply(engine.getState().frame,0);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Aqua');
    canvas.tabIndex = 0;
    stage = 'render ' + next;
    view = createBrowserGlRenderer(canvas,{desktopFramingScale:next==='mature'?1.12:1,airBallCheck:airBallAvailable,traceSurface,deskTracking:deskEnabled,texturePolicy:resourceCheck&&!resourceSampledTextures?'all':'sampled'});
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
    form = next;deskModelEpoch=nextEpoch;nextAirSide='L';deskController=nextDesk;deskLabel();
    attention.restore(performance.now());
    $('#form').textContent = form === 'chibi' ? '常规版' : 'Q 版';
    if (!verifying) localStorage.setItem('aqua.form', form);
    controls?.sync();
    controls?.refreshEditorBounds();
    notice('');
  } finally {
    view?.dispose();
    loading = $('#form').disabled = false;
  }
}

function stepBody(dt) {
  if(resourceCheck)resourceBodySteps++;
  if(deskController?.active){
    const allowed=deskEligible()&&touchSequence===deskTouch;
    const base=engine.step(dt);deskFrame=deskController.step(base,dt,allowed);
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
  const raw=engine.step(dt);frame=caudalLimiter.apply(airBall?.body(raw)??raw,dt);
  return frame;
}
function tick(time) {
  if (active()) {
    if(resourceCheck)resourceRaf++;
    attention.tick(time);
    const elapsed=(time-(lastTime??time-16))/1000;
    const cadence=idleClock?.tick(time,quietIdle(),expressingNow())??'normal';
    if(cadence==='skip'){idleSkips++;animation=requestAnimationFrame(tick);return;}
    if(manual||nav.moving())clearBubble();
    const before=flukeBubble.phase();
    if(cadence==='paired'){stepBody(1/60);stepBody(1/60);idlePaired++;idleSteps+=2;}
    else advanceFlukeScene(elapsed,stepBody,flukeBubble,(pose,c,r)=>renderer.flukeContactAt(pose,c,r),()=>engine.noteTouch('tail'));
    if(flukeBubble.phase()!==before){if(flukeBubble.phase()==='idle')ownBubble=false;bubbleLabel();}
    render(renderer,$('canvas'));
    observeMotion?.frame(time);
    nav.follow(frame);
    if(toyLayer?.active())toyLayer.paint();
    if (!nav.moving() && (stroll != null || manual) && !finishing && !loading) {
      finishMovement().catch(() => notice('移动结果尚未确认。'));
    }
    if (!$('#controls').hidden) {
      const [x, y] = toWindow(frame.rootPosition);
      $('#map i').style.left = x * 100 + '%';
      $('#map i').style.top = y * 100 + '%';
    }
    lastTime = time;
  } else lastTime = null;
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
  if (active() && (!verifying||resourceCheck)) pollTimer = setTimeout(poll, 1000);
}

async function permit(allowed) {
  const token = ++generation;
  clearTimeout(pollTimer);
  const value = await invoke('desktop_control', {
    visible: !paused && !hidden && (verifying || !!active()),
    allowed: allowed && !$('#lock').checked,
    lively: $('#lively').checked,
    jetson: $('#jetson').checked && !$('#jetson').disabled,
  });
  if (token !== generation) return false;
  grant = value;
  return true;
}

async function applyLife(result, observation) {
  const { life, blocked } = result;feedBlocked=Boolean(blocked);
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
      await nav.sync();
    }
    if (!nav.moving() && currentLife !== currentPosture) {
      engine.setIntent({ prompt: currentPosture, ...(mood && { mood }), spatialTarget: [...engine.getState().frame.rootPosition] });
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
    if(resourceCheck){resourcePolls++;const l=result.life;if((l.display_posture??l.posture)!=='idle'||l.motion||l.toys)resourceNonIdle++;}
    if (token !== generation) return;
    idleAdmission?.observe(idleTicket,result.idleInteraction,sent,performance.now());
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
    if (token === generation) notice('生活状态未同步。');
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
          engine.setIntent({ prompt: currentPosture, ...(mood && { mood }), spatialTarget: [...frame.rootPosition] });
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

async function interrupt() {
  clearTouch();toyGlance.cancel();toyLayer?.clear();
  if(edgeSource) await edgeSource.close();
  attention.reset();
  const old = stroll;
  stroll = null;
  manual = false;
  ++generation;
  clearTimeout(pollTimer);
  const measured = nav.sync();
  if (old != null) await invoke('motion_receipt', { revision: old, outcome: 'cancelled' }).catch(() => {});
  await permit(false);
  await measured;
}

async function visibility() {
  if(resourceCheck)resourceVisibilityPending++;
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
    if (!await permit(!resourceCheck)) return;
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(tick);
    await poll();
  }
  }finally{if(resourceCheck)resourceVisibilityPending--;}
}

const bubble = action => invoke('desktop_bubble', { action });
const prefs = () => ({ lock: $('#lock').checked, lively: $('#lively').checked, jetson: $('#jetson').checked,
  connected: !$('#jetson').disabled, paused, form });

async function manualMove(point, prompt) {
  if (!active() || $('#lock').checked) return;
  await interrupt();
  if (!active() || $('#lock').checked) return;
  manual = true;
  nav.move(point, { prompt });
  currentLife = null;
  await poll();
}

async function posture(action) {
  wakeIdle('posture');
  if(action==='own-desk')return deskToggle();
  if(deskController?.active){
    releaseDesk('another activity requested');
    return notice('正在收起小桌，收手后可继续。');
  }
  if (!active() && !verifying) return notice('请先恢复活动。');
  if (manual && !await permit(true)) return;
  clearTimeout(pollTimer);
  const token = ++generation;
  attention.reset();
  stroll = null;
  manual = false;
  currentLife = null;
  try {
    if (nav.moving() || finishing) await nav.sync();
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
      if(body){
        if(bodyTouchGate.preview(body,bodyTouchContext(),cue=>!edgeSight&&!toySight&&startTouchSight(cue.target,cue.raisedFromBook,body))){
          if(gestureCheck)gestureCheck.attentionPulses=(gestureCheck.attentionPulses??0)+1;
        }
        return;
      }
      const shown=reflectTouch(point);if(gestureCheck&&shown)gestureCheck.reflections++;
    },
    validTouch:point=>!point?.bodyAttention||bodyTouchGate.pendingCurrent(point.bodyAttention,bodyTouchContext()),
    discardTouch:point=>{const t=point?.bodyAttention;if(t){bodyTouchGate.discard(t);clearTouchSight(t);}},
    onBodyPress:()=>{wakeIdle('body-press');releaseDesk('body press');},
    pointer: trackPointer,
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
    edit: async value => { editing = value; if(value && edgeSource)await edgeSource.close(); if (!verifying) await visibility(); },
    visible: async value => {
      if (hidden === !value) return;
      hidden = !value;
      if (!value) {editing = false; if(edgeSource) await edgeSource.close();}
      if (!verifying||resourceCheck) await visibility();
    },
    prepareLeafHold:point=>{
      if(!active()||loading||!caudalLimiter?.supportsLeafPressure)return null;
      const leaf=renderer.pickElasticLeaf(point.x,point.y);if(!leaf)return null;
      return {epoch:touchEpoch,owner:renderer,limiter:caudalLimiter,leaf,yaw:frame?.rootYaw??0};
    },
    beginLeafHold:(initial,point)=>{
      wakeIdle('leaf-hold');
      if(!active()||loading||initial?.epoch!==touchEpoch||initial.owner!==renderer||initial.limiter!==caudalLimiter)return null;
      const next=renderer.pickElasticLeaf(point.x,point.y);if(!next)return null;
      const ticket=caudalLimiter.beginElasticHold(initial.leaf,.65,initial.yaw);if(!ticket)return null;
      if(!caudalLimiter.refreshElasticHold(ticket,next,frame?.rootYaw??0)){caudalLimiter.releaseElasticHold(ticket);return null;}
      // Local transient feedback only. The duration is an explicit press,
      // not measured mouse force or a second relationship/touch receipt.
      const attention=leafAttentionToken(point,next);
      if(attention&&bodyTouchGate.preview(attention,bodyTouchContext(),cue=>startTouchSight(cue.target,cue.raisedFromBook,attention))&&gestureCheck)gestureCheck.attentionPulses=(gestureCheck.attentionPulses??0)+1;
      if(gestureCheck&&"leafHolds" in gestureCheck)gestureCheck.leafHolds++;return {...initial,ticket,attention};
    },
    refreshLeafHold:(entry,point)=>!!(active()&&!loading&&entry.epoch===touchEpoch&&entry.owner===renderer&&entry.limiter===caudalLimiter&&caudalLimiter.refreshElasticHold(entry.ticket,renderer.pickElasticLeaf(point.x,point.y),frame?.rootYaw??0)),
    releaseLeafHold:entry=>{if(entry?.attention){bodyTouchGate.discard(entry.attention);clearTouchSight(entry.attention);}const released=entry?.limiter.releaseElasticHold(entry.ticket);if(released&&gestureCheck&&"leafReleases" in gestureCheck)gestureCheck.leafReleases++;return released;},
    prepareTouch:point=>{
      if(point.part==='body'){
        const context=bodyTouchContext();
        const cue=context.eligible&&!edgeSight&&!toySight?renderer.bodyTouchSight([point.x,point.y],[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]],form==='mature'&&currentPosture==='read'):null;
        const token=bodyTouchGate.capture(point,context,cue);return token?{...point,bodyAttention:token}:point;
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
      if(body&&!bodyTouchGate.claim(body,bodyTouchContext())){clearTouchSight(body);return;}
      if(gestureCheck)gestureCheck.attempts++;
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
      catch(error){if(body){bodyTouchGate.finish(body,bodyTouchContext(),false);clearTouchSight(body);}throw error;}
      if(gestureCheck){gestureCheck.receipts++;if(result.accepted)gestureCheck.accepted++;}
      if(sample){sample.returned=true;sample.accepted=result.accepted;}
      const currentBody=!body||bodyTouchGate.finish(body,bodyTouchContext(),result.accepted&&beforeTouch===touchSequence);
      if(body)clearTouchSight(body);
      if(!currentBody||!result.accepted||epoch!==touchEpoch||owner!==renderer||loading||hidden||paused||editing||dragging)return;
      // Record the mood for the next deliberate action; keep the currently carried
      // book, seated support, attention contract and current route intact.
      if(leaf&&limiter===caudalLimiter)limiter.noteElasticHit(leaf,.65,yaw);
      mood=result.mood;toyGlance.cancel();
      if(body){
        touchSequence++;attention.interruptPrivate();if(ownBubble)clearBubble();
        if(engine.noteTouch(kind,{attentionOnly:true,side:body.cue?.side??null})){wakeIdle("native-feedback");
          if(gestureCheck)gestureCheck.directedTouches=(gestureCheck.directedTouches??0)+1;
          // The owned release-time cue is never re-launched on settlement.
        }
      }else if(engine.noteTouch(kind))wakeIdle("native-feedback");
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
      try {
        await interrupt();
        await window.__TAURI__.window.getCurrentWindow().startDragging();
      } finally {
        dragging = false;
        await visibility();
        await bubble('follow');
      }
    },
    inkRow:(xs,y)=>renderer.contactsOnRow(xs,y).map(hit=>hit.part==='prop'?null:hit.part),
    ink: (x,y) => {
      const hit=renderer.contactAt(x,y);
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
      if (!verifying) visibility().catch(() => notice('桌面状态未同步。'));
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
    if (!active() && renderer) render(renderer, $('canvas'));
  });
  $('#form').onclick = () => switchForm(form === 'chibi' ? 'mature' : 'chibi')
    .catch(() => notice('切换失败，已保留当前形态。'));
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
    get nav(){return nav;},get renderer(){return renderer;},get form(){return form;},
    get stroll(){return stroll;},get grant(){return grant;},get generation(){return generation;},
    get frame(){return frame;},set frame(value){frame=value;},set stage(value){stage=value;}
  };
}

try {
  const status = await invoke('desktop_status');
  doubleClickMs=status.doubleClickMs??500;
  if (status.observeMotion) observeMotion = (await diagnostics()).observeBodyMotion(diagnosticHost());
  deskEnabled=status.ownDeskCandidate===true;matureDeskTrial=deskEnabled&&status.matureDeskTrial===true;
  if(deskEnabled)deskBridge=createDeskTicketBridge({invoke,context:deskRegistration,start:startDeskFromTicket,release:releaseDeskLocal,onRecovered:status.deskReloadCheck===true?w=>{deskRecoverProof=w;}:undefined});
  resourceCheck=status.resourceCheck===true;resourceSampledTextures=resourceCheck&&status.resourceSampledTextures===true;resourceIdle30=resourceCheck&&status.resourceIdle30===true;if(resourceIdle30){idleClock=createIdleCadence();idleAdmission=createIdleAdmission();await window.__TAURI__.event.listen('aqua:idle-interaction-changed',()=>{idleAdmission.invalidate();wakeIdle('bubble-state');});document.addEventListener('pointerdown',()=>wakeIdle('pointer-down'),true);}
  verifying = status.verifying;traceSurface=status.ledgeTraceCheck===true||status.ownDeskCheck===true;surfacePipeSource=status.ledgePipeCheck===true?String(status.ledgePipeSource??''):null;leafHoldCheck=status.leafHoldCheck===true;gestureSupportRig=status.gestureSupportRig===true;airBallAvailable=status.airBallAvailable===true;airBallCheck=status.airBallCheck===true;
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
  nav = createNavigation(engine, target => invoke('window_location', { target, stroll }), notice, status.arrivalTolerance);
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
  if(status.edgeCheck||status.toyCheck||status.gestureCheck||status.ownDeskCheck)captureRig=asset=>{checkRig=asset;};
  await switchForm(!verifying && localStorage.getItem('aqua.form') === 'mature' ? 'mature' : 'chibi');
  if(resourceCheck){
    stage='private actual idle desktop resource windows';const idleTrace={reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,directedTouches:0,attentionPulses:0};wire(posture,null,resourceIdle30?idleTrace:null);$('#lively').checked=false;
    const control=action=>invoke('desktop_resource_probe',{action});const sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const require=(v,m)=>{if(!v)throw Error(m);};const counts=()=>({raf:resourceRaf,draws:resourceDraws,polls:resourcePolls,nonIdlePolls:resourceNonIdle,bodySteps:resourceBodySteps,paired:idlePaired,steps:idleSteps,skips:idleSkips});
    const visibleState=()=>({documentHidden:document.hidden,hidden,active:!!active(),visibilityPending:resourceVisibilityPending,posture:currentPosture,moving:nav.moving(),toy:!!toyLayer?.active(),desk:!!deskController?.active});
    const quietEvidence=()=>({eligible:quietIdle(),expressing:expressingNow(),mood,clock:idleClock?.diagnostics(),active:!!active(),form,loading,manual,finishing,feedBlocked,navMoving:nav?.moving(),stroll:stroll!==null,currentPosture,currentLife,loc:frame?.locomotion,speed:Math.hypot(...(frame?.rootVelocity??[Infinity])),activity:frame?.activityPose,tailSupport:!!frame?.tailSupport,elastic:!!frame?.caudalElastic,touch:!!touchSight,edge:!!edgeSight,toy:!!toySight,cue:!!attention.observe().cue,near:idleNear,admission:idleAdmission?.state(),dockHidden:$('.pet-dock').hidden,controlsHidden:$('#controls').hidden,ticket:!!deskBridge?.ticket,pending:!!deskBridge?.pending,desk:!!deskController?.active,air:!!airBall?.active(),toyActive:!!toyLayer?.active(),bubble:flukeBubble.phase(),edgeSource:!!edgeSource,jaw:frame?.blendShapes?.jawOpen,blink:frame?.blendShapes?.blink});
    const actual=()=>{const gl=$('canvas').getContext('webgl2');return {adapter:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),raster:[$('canvas').width,$('canvas').height],dpi:devicePixelRatio};};
    async function waitVisible(v){const until=performance.now()+10000;while(performance.now()<until){if(!!active()===v&&hidden===!v&&(!v||!document.hidden))return;await sleep(100);}throw Error('private background visibility refused '+JSON.stringify(visibleState()));}
    // Use existing native tray show/hide and production RAF, explicit lock on autonomy (not rendering).
    await control('show');await waitVisible(true);await invoke('window_location',{target:[.5,1],stroll:null});await nav.sync();await permit(false);await visibility();
    if(status.idleLifecycleCheck){
      const {checkIdleLifecycle}=await import('./check_idle_lifecycle.mjs');
      const life=await checkIdleLifecycle({invoke,control,controls,switchForm,posture,permit,poll,quietEvidence,counts,visibleState,waitVisible,idleClock});
      await invoke('desktop_verify',{passed:life.passed===true,stage:JSON.stringify({idleLifecycle:true,...life})});
    }else{
    const windows=[];
    for(const [name,visible] of [['a',true],['b',false],['a2',true]]){
      stage='isolated idle resource '+name;const warmFrom=counts();await control(visible?'show':'hide');await waitVisible(visible);
      // Give the real tray/visibility path time to resume before issuing the stand command; it shares the same life generation.
      await sleep(name==='a'?12000:5000);if(visible){const warm=counts();require(warm.draws>warmFrom.draws&&warm.polls>warmFrom.polls,'restore missing native draws or life polls '+JSON.stringify({warmFrom,warm,state:visibleState(),completed:windows}));await permit(false);await posture('idle');await sleep(1500);}
      if(visible&&resourceIdle30){await controls.probe(null);const samples=[];for(let i=0;i<18&&counts().paired===warmFrom.paired;i++){samples.push(quietEvidence());await sleep(250);}require(counts().paired>warmFrom.paired,'no paired idle after real stand, qualification: '+JSON.stringify(samples.slice(-4)));}
      const from=counts(),stateBefore=visibleState(),t0=performance.now(),nativeBefore=await control('begin-'+name);
      await sleep(31000);const nativeAfter=await control('end-'+name),t1=performance.now(),to=counts(),stateAfter=visibleState();
      const delta=Object.fromEntries(Object.keys(to).map(k=>[k,to[k]-from[k]]));
      require(stateBefore.active===visible&&stateAfter.active===visible&&nativeBefore.visible===visible&&nativeAfter.visible===visible&&!nativeBefore.minimized&&!nativeAfter.minimized,'native or page visibility not stable');
      require(!stateBefore.moving&&!stateAfter.moving&&!stateBefore.toy&&!stateAfter.toy&&!stateBefore.desk&&!stateAfter.desk&&stateBefore.posture==='idle'&&stateAfter.posture==='idle'&&delta.nonIdlePolls===0,'activity contaminated fixed idle '+JSON.stringify({stateBefore,stateAfter,delta}));
      require(visible?delta.raf>0&&delta.draws>0&&delta.polls>0:delta.raf===0&&delta.draws===0&&delta.polls===0,'production draw/poll visibility gate failed '+JSON.stringify({delta,stateBefore,stateAfter,completed:windows}));
      windows.push({name,visible,elapsedMs:t1-t0,nativeBefore,nativeAfter,stateBefore,stateAfter,...delta});
    }
    let idleTouch=null;
    if(resourceIdle30){
      require(windows.filter(w=>w.visible).every(w=>w.paired>0&&w.skips>0&&w.steps===2*w.paired),'no qualified paired cadence in actual visible windows');
      const end=performance.now()+12000;while(!idleClock.reduced&&performance.now()<end)await sleep(25);require(idleClock.reduced,'no actual quiescent opportunity to test wake');
      const canvas=$('canvas'),r=canvas.getBoundingClientRect();let point=null;
      for(let y=.30;y<=.62&&!point;y+=.025)for(let x=.30;x<=.70;x+=.025)if(renderer.contactAt(x,y).part==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===canvas){point=[x,y];break;}
      require(point,'no actual visible body hit in private frame');const old={...idleTrace},start=idleWakes.length;
      require(await controls.probe(point)===false,'native own body route not accepted');
      for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:71,clientX:r.left+point[0]*r.width,clientY:r.top+point[1]*r.height,button:0,buttons:type==='pointerup'?0:1}));
      await sleep(doubleClickMs+250);const events=idleWakes.slice(start),first=events.find(e=>e.wasReduced),press=events.find(e=>e.reason==='body-press'),reflect=events.find(e=>e.reason==='touch-reflect'),native=events.find(e=>e.reason==='native-feedback');
      const nextDraw=e=>e&&e.firstDrawMs>=0&&e.firstDrawMs<250&&e.rafOffset>=0&&e.rafOffset<=1;require(first?.reason==='pointer-near'&&first.wasReduced===true&&nextDraw(first)&&nextDraw(press)&&nextDraw(reflect)&&nextDraw(native),'first actual reduced wake or subsequent native body feedback missed next draw '+JSON.stringify(events));
      require(idleTrace.receipts===old.receipts+1&&idleTrace.accepted===old.accepted+1&&idleTrace.bubbleRequests===old.bubbleRequests&&idleTrace.attentionPulses+idleTrace.reflections>old.attentionPulses+old.reflections,'body feedback receipt not unique');
      require(!idleClock.reduced,'pointer interaction remained reduced');
      idleTouch={source:'actual visible body mesh hit; synthetic controls.probe point and DOM pointer events; native touch receipt, not physical mouse input',first,press,reflect,native,events,receipts:1,accepted:1,feedback:idleTrace.attentionPulses+idleTrace.reflections-old.attentionPulses-old.reflections};
      await controls.probe(null);
    }
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'private non-input native Q standing; same owner rest command at each visible start, normal quiet life cadence, no model or system pointer polling; DWM background',form,windows,resourceIdle30,resourceSampledTextures,textureUploadInfo:renderer.textureUploadInfo(),idleTouch,...actual(),counts:'successful WebGL render submissions; not compositor FPS'})});
    }
  }else if(status.ownDeskCheck){deskCheckTrace=[];
    stage='private packaged desk and supported interruption';const trace={reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,directedTouches:0,attentionPulses:0};
    wire(posture,null,trace);await permit(false);
    // Only the named, verified non-input desktop starts with a mock floating HWND at (70,70).
    // Test a naturally grounded resting gesture; subsequent selection, withdrawal and chat must never move it.
    await invoke('window_location',{target:[.5,1],stroll:null});await nav.sync();
    const {checkOwnDesk}=await import('./check_own_desk.mjs');
    const sampledSwitches=[],measureSwitches=!matureDeskTrial&&!status.deskReloadCheck&&!status.deskChatCheck;
    async function checkedSwitch(next){await switchForm(next);if(measureSwitches){const view=renderer;await view.whenTexturesReady();if(view!==renderer||form!==next)throw Error('desk form changed during texture completion');sampledSwitches.push({form,...view.textureUploadInfo()});}}
    const evidence=await checkOwnDesk({invoke,canvas:()=>$('canvas'),controls,render:()=>render(renderer,$('canvas')),pose:()=>frame,rig:()=>checkRig,
      drawn:p=>renderer.readDrawnSurface(p),deskState:()=>deskFrame&&{...deskFrame,active:!!deskController?.active},deskDiagnostics:()=>deskCheckTrace.slice(),deskTicketDiagnostics:()=>({id:deskBridge?.ticket,phase:deskBridge?.phase,registration:deskRegistration()}),trace,switchForm:checkedSwitch,posture,
      step:dt=>stepBody(dt),project:p=>renderer.projectPoint(p),hit:(x,y)=>renderer.contactAt(x,y).part,doubleClickMs,closeBubble:()=>bubble('close'),
      matureDeskTrial,supportSide:matureDeskTrial?'R':null,deskReloadCheck:status.deskReloadCheck===true,deskReloadEvidence:()=>deskRecoverProof,deskChatCheck:status.deskChatCheck===true,openBubble:()=>bubble('details'),ask:id=>window.__TAURI__.event.emit('aqua:desk-chat-ask',id)});
    if(measureSwitches)evidence.sampledSwitches=sampledSwitches;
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
        let quiet;function step(dt,draw=true){frame=stepBody(dt);quiet=limiter.apply(twin.step(dt),dt);if(draw)renderer.render(frame,yaw);return {pose:frame,quiet};}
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
    const {checkBodyAttention}=await import('./check_body_attention.mjs');
    const body=await checkBodyAttention({supportRig:gestureSupportRig,trace,invoke,doubleClickMs,switchForm,posture,canvas:()=>$('canvas'),rig:()=>checkRig,pose:()=>frame,previewActive:()=>!!touchSightOwner,draw:p=>renderer.render(p),
      hit:(x,y)=>renderer.contactAt(x,y).part,hitRow:(xs,y)=>renderer.contactsOnRow(xs,y).map(q=>q.part),
      cue:point=>renderer.bodyTouchSight(point,[frame.rootPosition[0],frame.rootPosition[1]+EYE_HEIGHT,frame.rootPosition[2]],form==='mature'&&currentPosture==='read'),
      closeBubble:()=>bubble('close'),
      preparePair:async(prompt,supported)=>{
        clearTouchSight();const twin=await loadEngine(),twinLimiter=createCaudalFrameLimiter(checkRig,gestureSupportRig?{elastic:true,cloth:true,shaftTissue:true}:undefined);
        caudalLimiter.reset();for(const e of [engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt,mood:'calm',spatialTarget:[0,0,0]});}
        let quiet,receipt;
        function advance(dt,draw=false){
          frame=stepBody(dt);quiet=twinLimiter.apply(twin.step(dt),dt);
          if(supported)receipt=caudalLimiter.support(frame,evaluatePoseWorldMatrices(checkRig.nodes,frame));
          if(draw)render(renderer,$('canvas'));
          return {pose:frame,quiet,receipt};
        }
        for(let i=0;i<180;i++)advance(1/60);
        if(supported){for(const e of [engine,twin])if(!e.setTailSupport(true))throw Error('support fixture request rejected');for(let i=0;i<210;i++)advance(1/60);}
        render(renderer,$('canvas'));return {before:receipt,step:dt=>advance(dt,true)};
      }});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify({...result,body})});
  }else if(status.editorRoutingCheck){
    stage='real private Win32 editor routing';wire();await permit(false);
    const rows=[];
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const verifyRoute=async(form,name,p,ignore)=>{
      await wait(100);
      const trace=await invoke('verify_editor_route',{point:p});
      rows.push({form,name,ignore,...trace});
      if(trace.transparent!==ignore || trace.destination!==(ignore?'bottom':'aqua') ||
          (ignore ? trace.bottomNativeHitTests<1 : trace.bottomNativeHitTests!==0) ||
          trace.actualMouseDown!==0)throw Error(form+' '+name+' native routing '+JSON.stringify(trace));
    };
    const test=async(form,name,p,ignore)=>{if(await controls.probe(p)!==ignore)throw Error(form+' '+name+' JS policy wrong');await verifyRoute(form,name,p,ignore);};
    const {checkCursorFailure}=await import('./desktop_diagnostics.mjs');
    const failure=(form,mode,point)=>checkCursorFailure({form,mode,point,probe:p=>controls.probe(p),test,verifyRoute,busy:()=>privatePointerBusy});
    const mid=e=>{const q=e.getBoundingClientRect();return [(q.left+q.width/2)/innerWidth,(q.top+q.height/2)/innerHeight];};
    for(const form of ['chibi','mature']){
      if(form==='mature')await switchForm(form);
      await controls.command('edit');
      if(!controls.editing())throw Error('editor missing');
      const c=$('canvas'),g=c.getContext('webgl2'),rgba=new Uint8Array(c.width*c.height*4);
      renderer.render(frame);g.readPixels(0,0,c.width,c.height,g.RGBA,g.UNSIGNED_BYTE,rgba);
      const snapshot=editorInkSnapshot(rgba,c.width,c.height);
      const box=$('.outline').getBoundingClientRect();
      let blanks=[],ink=null;
      for(let y=Math.ceil(box.top)+20;y<box.bottom-45;y+=5)for(let x=Math.ceil(box.left)+8;x<box.right-8;x+=5){
        const q=[x/innerWidth,y/innerHeight];
        if(document.elementFromPoint(x,y)!==c)continue;
        if(snapshot?.hit(q)){if(!ink)ink=q;}else if(blanks.length<3&&blanks.every(a=>Math.hypot((a[0]-q[0])*innerWidth,(a[1]-q[1])*innerHeight)>24))blanks.push(q);
      }
      if(!ink||blanks.length<2)throw Error(form+' editor fixture lacks real ink/interior blanks');
      await test(form,'opaque body',ink,false);
      for(const [i,p] of blanks.entries())await test(form,'inside-gap-'+i,p,true);
      for(const side of ['ne','nw','se','sw'])await test(form,'grip-'+side,mid($('.grip.'+side)),false);
      await test(form,'top-drawn-line',[(box.left+box.width/2)/innerWidth,box.top/innerHeight],false);
      await test(form,'outside-margin',[.01,.01],true);
      await test(form,'done-button',mid($('.done')),false);
      await failure(form,'edit',mid($('.grip.ne')));
      $('.done').click();await wait(50);
      if(controls.editing())throw Error('editor remained');
      await test(form,'exit-transparent',[.01,.01],true);
      renderer.render(frame);const body=[ink,...Array.from({length:12},(_,i)=>[.5,.25+i*.04])].find(p=>renderer.contactAt(...p).part&&document.elementFromPoint(p[0]*innerWidth,p[1]*innerHeight)===$('canvas'));
      if(!body)throw Error(form+' ordinary fixture lacks visible body');await failure(form,'ordinary',body);
      await test(form,'ordinary-transparent',[.01,.01],true);
      const s=await invoke('desktop_status');
      if(s.bubbleEdge?.session!=null)throw Error('unapproved window sensing session');
    }
    const anchors=[];
    const measure=async()=>{
      const c=$('canvas');render(renderer,c,null,frame);
      const support=renderer.editorScaleAnchor();
      if(!support?.point)throw Error('fixture support unavailable '+JSON.stringify({locomotion:frame.locomotion,feet:frame.footContacts,activity:frame.activityPose}));
      const native=await invoke('verify_editor_route',{point:[.5,.48]});
      if(!native.physicalOrigin)throw Error('private physical origin unavailable');
      return {kind:support.kind,point:support.point,size:native.physical,
        at:native.physicalOrigin.map((x,i)=>x+native.physical[i]*support.point[i])};
    };
    for(const form of ['chibi','mature']){
      await switchForm(form);
      for(const [action,fixture,position] of [['idle','upper',[.5,.25]],['idle','ground',[.5,1]],['sit','seat',[.5,.55]]]){
        await invoke('window_location',{target:position,stroll:null});await nav.sync();
        const life=await posture(action);
        if(life.display_posture!==action)throw Error(form+' '+action+' fixture posture did not settle');
        for(let i=0;i<180;i++)stepBody(1/60);
        render(renderer,$('canvas'),null,frame);
        await controls.command('edit');if(!controls.editing())throw Error('scaling editor unavailable');
        const before=await measure();
        const expected=fixture==='seat'?before.kind==='seat':fixture==='upper'?before.kind==='visible soles':before.kind==='both soles'||before.kind.startsWith('sole ');
        if(!expected)throw Error(form+' '+fixture+' wrong actual support '+JSON.stringify({before,locomotion:frame.locomotion,feet:frame.footContacts}));
        for(const percent of [85,100]){
          await controls.scale(percent);await wait(200);
          const after=await measure(),drift=Math.hypot(...after.at.map((v,i)=>v-before.at[i]));
          anchors.push({form,action,fixture,percent,before,after,drift});
          if(after.kind!==before.kind||drift>2)throw Error('native support drift '+JSON.stringify(anchors.at(-1)));
        }
        $('.done').click();await wait(50);
      }
    }
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'own private main + bottom',input:'OS hit-test only, no physical click',rows,anchors})});
  }else if(status.ledgeSupportCheck){
    stage='isolated native ledge and skinned soles';wire();await permit(true);
    const {checkLedgeSupport,checkLedgeCadence}=await import('./check_ledge_support.mjs');
    const run=status.ledgeCadenceCheck?checkLedgeCadence:checkLedgeSupport;
    const result=await run({invoke,doubleClickMs,posture,switchForm,certifiedSource:surfacePipeSource!==null,certifiedModel:status.ledgePipeModel??null,measureFlow:status.ledgeFlowCheck===true,ownBubbleFlow:status.bubbleLeanFlowCheck===true,deskState:()=>deskFrame&&{...deskFrame,active:!!deskController?.active},openBubble:()=>controls.command("settings"),stageSurface:(p,visible)=>renderer.stageSurface(p,visible),currentForm:()=>form,canvas:()=>$('canvas'),rig:()=>checkRig,draw:p=>renderer.render(p,0,false,'#10244a',false),drawNative:()=>render(renderer,$('canvas')),readDrawnSurface:traceSurface?p=>renderer.readDrawnSurface(p):null,viewProjection:traceSurface?()=>renderer.viewProjection():null,project:p=>renderer.projectPoint(p),step:()=>stepBody(1/60),pose:()=>frame,touches:()=>touchSequence});
    await invoke('desktop_verify',{passed:!status.ledgeFlowCheck||result.forearmFlow?.passed===true,stage:status.ledgeFlowCheck?JSON.stringify(result,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v):JSON.stringify(result)});
  }else if(status.contactSurfaceCheck){
    stage='visible skinned contact';const check={current:null};wire(posture,check);await permit(true);
    const {checkContactSurface}=await import('./check_contact_surface.mjs');
    const result=await checkContactSurface({invoke,posture,switchForm,canvas:()=>$('canvas'),rig:()=>checkRig,step:()=>stepBody(1/60),readPose:()=>frame,
      matchedReader:async()=>{
        const twin=await loadEngine();
        for(const e of [engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt:'read',mood:'calm',spatialTarget:[0,0,0]});}
        for(let i=0;i<170;i++){frame=engine.step(1/60);twin.step(1/60);}
        return ()=>[frame=stepBody(1/60),twin.step(1/60)];
      },
      lift:()=>{engine.setTailIntent({lift:1,extension:1});for(let i=0;i<155;i++)stepBody(1/60);const raised=frame;engine.setTailIntent(null);return raised;},
      bubblePhase:()=>flukeBubble.phase(),bubbleView:()=>flukeBubble.view(),bubbleSide:()=>flukeBubble.side(),
      // Isolated verification only: start a specified physical trajectory, using
      // the normal toy state and collision path. No UI/programmatic user entry.
      fixtureBubble:(landmark,side)=>{
        if(flukeBubble.phase()!=='idle')throw Error('fixture requires an idle bubble');
        if(flukeBubble.side()!==side){flukeBubble.release([0,0,0],checkRig.height);flukeBubble.clear();}
        if(!flukeBubble.release(landmark,checkRig.height))throw Error('invalid fixture landmark');
        bubbleLabel();
      },
      toyFrame:(p,yaw,dt)=>renderer.render(p,yaw,false,'#10244a',true,()=>bubbleInFrame(renderer,dt)),
      project:p=>renderer.projectPoint(p),flukeHit:(p,r)=>renderer.flukeContact(p,r),flukeAt:(f,p,r)=>renderer.flukeContactAt(f,p,r),probe:p=>controls.probe(p),
      draw:(p,yaw,ball=null)=>renderer.render(p,yaw,false,'#10244a',true,ball),capture:async fn=>{const e={alpha:[],kind:null,returned:false};check.current=e;try{fn();await new Promise(r=>setTimeout(r,doubleClickMs+100));for(let i=0;e.kind&&!e.returned&&i<60;i++)await new Promise(r=>setTimeout(r,15));}finally{check.current=null;}return e;}});
    await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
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
    const {createScopedEdgeSession,createWindowEdgeReview}=await import('./window_encounter.mjs');
    const {checkWindowHost,checkWindowChoices}=await import('./check_window_host.mjs');
    let review;
    edgeSource=createScopedEdgeSession({invoke:q=>invoke('verify_edge_fixture',q),
      setTarget:p=>sight('edge',p),now:()=>performance.now(),eyeHeight:EYE_HEIGHT,onOffer:cue=>review?.offer(cue)});
    if(status.edgeChoices)review=createWindowEdgeReview({source:edgeSource,revision:()=>shelfVersion,
      decide:q=>invoke('review_window_encounter',q),now:()=>performance.now()});
    const unsubscribe=await window.__TAURI__.event.listen('aqua:owned-edge-revoked',({payload})=>edgeSource.nativeRevoked(payload));
    try{
      const contactCheck=status.edgeContactPair?{current:null}:null;
      wire(posture,contactCheck);await permit(false);await poll();
      const host={doubleClickMs,captureTap:async fn=>{
        const evidence={alpha:[],kind:null,returned:false};contactCheck.current=evidence;
        try{fn();await new Promise(r=>setTimeout(r,doubleClickMs+100));for(let i=0;evidence.kind&&!evidence.returned&&i<60;i++)await new Promise(r=>setTimeout(r,15));}finally{contactCheck.current=null;}return evidence;
      },source:edgeSource,rig:()=>checkRig,invoke,posture,switchForm,refreshLife:poll,authorizeMotion:()=>permit(true),
        prepareContactFrame:()=>render(renderer,$('canvas')),readPose:()=>frame,step:()=>stepBody(1/60),canvas:()=>$('canvas'),draw:p=>renderer.render(p),
        body:()=>({grant,generation,stroll,target:[...engine.getState().target],moving:nav.moving()}),
        follow:()=>nav.follow(frame),adoptLife:life=>applyLife({life,mood,blocked:false},attention.observe())};
      const result=review?await checkWindowChoices(host,review,status.edgeModel,status.edgeTiming,status.edgeContactPair):await checkWindowHost(host);
      await invoke('desktop_verify',{passed:true,stage:JSON.stringify(result)});
    }finally{unsubscribe();await edgeSource.close();}
  } else if (status.actionCheck) {
    await (await diagnostics()).checkActions(diagnosticHost());
  } else if (status.poseCheck) {
    await (await diagnostics()).capturePoses(diagnosticHost());
  } else if (status.roam) {
    stage = 'live autonomous session';
    wire();
    showChat(status.chat);
    await permit(true);
    const start = performance.now();
    let nextPoll = start, last = start, waiting = false, failure, modelRevision;
    let previousPoint = await invoke('window_location', { target: null });
    const observed = { jetsonGoals: 0, completed: 0, frames: 0, forms: [], states: [], distances: [], peakSpeed: 0 };
    while (performance.now() - start < 125000 && observed.completed < 2) {
      if (failure) throw failure;
      const now = performance.now();
      if (!waiting && now >= nextPoll) {
        waiting = true;
        const previous = stroll;
        poll().then(life => {
          if (life?.motion_source === 'jetson' && stroll != null && previous !== stroll) {
            modelRevision = stroll;
            observed.jetsonGoals++;
          }
          if (life) {
            const state = [life.step, life.posture, life.last_decision?.source, life.last_decision?.action, life.reading?.phase].join('/');
            if (observed.states.at(-1)?.[1] !== state) observed.states.push([Math.round((performance.now() - start) / 1000), state]);
          }
          nextPoll = performance.now() + 1000;
        }).catch(error => { failure = error; }).finally(() => { waiting = false; });
      }
      if (stroll != null || observeMotion?.recording) {
        // The hidden WebView does not receive foreground animation callbacks.
        // Substep the same engine on actual elapsed time, without advancing the Life clock.
        attention.tick(now);
        let dt = Math.min((now - last) / 1000, 1);
        while (dt > 0.001) {
          frame = engine.step(Math.min(dt, 1 / 60));
          if (frame.navigation?.source !== 'neural') throw Error('neural policy unavailable');
          observed.peakSpeed = Math.max(observed.peakSpeed, Math.hypot(...frame.rootVelocity));
          dt -= 1 / 60;
        }
        render(renderer, $('canvas'));
        observeMotion?.frame(now);
      }
      if (stroll != null) {
        observed.frames++;
        await nav.follow(frame);
        if (!nav.moving() && !waiting) {
          const fromDevice = modelRevision === stroll;
          const receipt = await finishMovement();
          const record = receipt.recent_motion.at(-1);
          const point = await invoke('window_location', { target: null });
          if (record?.outcome !== 'arrived' || Math.hypot(point[0] - record.point[0], point[1] - record.point[1]) > .001)
            throw Error('unconfirmed position');
          if (fromDevice) {
            const distance = Math.hypot(point[0] - previousPoint[0], point[1] - previousPoint[1]);
            if (distance < .01) throw Error('no measured displacement');
            observed.distances.push(Number(distance.toFixed(3)));
            observed.completed++;
            observed.forms.push(form);
            if (observed.completed === 1) await switchForm('mature');
          }
          previousPoint = point;
        }
      }
      last = now;
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    await interrupt();
    await observeMotion?.saved();
    await invoke('desktop_verify', { passed: observed.completed >= 2 && observed.jetsonGoals >= 2,
      stage: JSON.stringify({ ...observed, elapsed: Math.round((performance.now() - start) / 1000) }) });
  } else if (verifying) {
    const checks = [stage];
    stage = 'wire';
    wire();
    showChat(status.chat);
    if (!$('.pet-dock').hidden || !$('.editor').hidden || !$('#controls').hidden || $('header')) throw Error('unexpected idle UI');
    if (!await controls.probe([.01,.01])) throw Error('transparent margin blocked');
    if (await controls.probe([.5,.48])) throw Error('avatar not interactive');
    await new Promise(resolve => setTimeout(resolve, 280));
    if ($('.pet-dock').hidden) throw Error('hover unavailable');
    if (await controls.probe([.5,.88])) throw Error('toolbar unreachable');
    $('[data-action=actions]').click();
    if ($('#actions').hidden) throw Error('missing action menu');
    $('[data-action=lock]').click();
    if (!$('#lock').checked || !$('[data-posture=stroll]').disabled) throw Error('lock not shared');
    $('#lock').click();
    if ($('[data-action=lock]').textContent !== '移') throw Error('unlock not shared');
    await controls.probe(null);
    await new Promise(resolve => setTimeout(resolve, 420));
    if (!$('.pet-dock').hidden) throw Error('toolbar failed to close');
    await controls.probe([.5,.48]);
    $('canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true,
      clientX:innerWidth*.5, clientY:innerHeight*.48, button:2 }));
    if (!controls.editing()) throw Error('edit unavailable');
    const editBox=$('.editor').getBoundingClientRect();
    if(!(editBox.width>0&&editBox.width<innerWidth-20&&editBox.height>0&&editBox.height<=innerHeight))throw Error('editor includes the whole transparent canvas');
    if(!await controls.probe([.01,.01]))throw Error('editor captured a blank margin');
    if(await controls.probe([.5,.48]))throw Error('visible body not reachable in edit');
    const interiorBlank=[(editBox.left+16)/innerWidth,(editBox.top+56)/innerHeight];
    if(!await controls.probe(interiorBlank))throw Error('editor captured interior transparent point');
    const outline=$('.outline').getBoundingClientRect();
    if(await controls.probe([(outline.left+outline.width/2)/innerWidth,outline.top/innerHeight]))throw Error('drawn editor border unreachable');
    const grip=$('.grip.ne').getBoundingClientRect();
    if(await controls.probe([(grip.left+grip.width/2)/innerWidth,(grip.top+grip.height/2)/innerHeight]))throw Error('editor corner unreachable');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }));
    if (controls.editing()) throw Error('edit remained');
    if(!await controls.probe([.01,.01]))throw Error('blank margin did not pass after edit exit');
    await controls.command('extras');
    if ($('#controls').hidden || $('#jetson').disabled === status.liveCheck) throw Error('offline controls');
    $('#panel').click();
    checks.push('alpha hit, hover/leave, actions, lock, edit, escape');
    if (!status.liveCheck) {
      stage = 'bubble';
      await (await diagnostics()).checkBubble(diagnosticHost());
      checks.push('compact, expanded, memory, settings sync, bubble send kept the same stroll, explicit stop cancelled it');
    }
    const home = await invoke('window_location', { target: null });
    const away = await invoke('window_location', { target: [home[0] < 0.5 ? 0.7 : 0.3, 0.5] });
    if (Math.abs(away[0] - home[0]) < 0.1) throw Error('no displacement');
    await nav.sync();
    stage = 'follow movement';
    nav.move([home[0], 1], { prompt: 'walk' });
    for (let i = 0; i < 600 && nav.moving(); i++) {
      frame = engine.step(1 / 60);
      if (i % 12 === 0) await nav.follow(frame);
    }
    if (!nav.arrived()) throw Error('unconfirmed movement');
    const landed = await invoke('window_location', { target: null });
    if (Math.abs(landed[1] - 1) > 0.01 || Math.abs(landed[0] - home[0]) > 0.01) throw Error('missed ground');
    await invoke('window_location', { target: home });
    await nav.sync();
    frame = engine.getState().frame;
    await switchForm('mature');
    checks.push(stage);
    await switchForm('chibi');
    checks.push(stage);
    stage = 'shelf';
    await permit(false);
    const params = { generation: grant };
    const { life } = await invoke('desktop_life', params);
    const book = { key: { id: 'verify', edition: '1' }, title: '验收读物', units: ['甲', '乙'] };
    await invoke('desktop_read', { revision: life.revision, action: { kind: 'gift_book', book } });
    const { catalog } = await invoke('desktop_life', params);
    showShelf({ catalog, life });
    if (!catalog.some(entry => entry.key.id === 'verify' && entry.bookmark.through === 0)
       || !$('#shelf').textContent.includes(book.title)) throw Error('shelf');
    await invoke('stomach_items');
    await permit(true);
    stage = 'autonomous decision';
    const start = await invoke('window_location', { target: null });
    const attempts = [];
    for (let i = 0; i < 6 && !nav.moving(); i++) {
      const offered = await poll();
      attempts.push((offered.last_decision?.source ?? 'none') + '/' + (offered.last_decision?.action ?? 'none'));
      if (status.liveCheck && offered.last_decision?.source !== 'jetson') throw Error('no verified model decision');
    }
    if (!nav.moving() || stroll == null) throw Error(attempts.join(', '));
    stage = 'autonomous movement ' + attempts.join(',');
    let neuralSteps = 0, peakSpeed = 0, switched = false;
    for (let i = 0; i < 900 && nav.moving(); i++) {
      frame = engine.step(1 / 60);
      if (frame.navigation?.source === 'neural') neuralSteps++;
      peakSpeed = Math.max(peakSpeed, Math.hypot(...frame.rootVelocity));
      if (i === 8 && nav.moving()) {
        const revision = stroll;
        const pose = engine.getState();
        await switchForm('mature');
        if (stroll == null || stroll <= revision || engine.getState().stepCount !== pose.stepCount
            || engine.getState().target.some((n, j) => n !== pose.target[j])) throw Error('motion lost across form change');
        switched = true;
        stage = 'autonomous movement ' + attempts.join(',') + ' chibi→mature';
      }
      if (i % 4 === 0) {
        render(renderer, $('canvas'));
        await nav.follow(frame);
      }
    }
    if (!switched || !nav.arrived() || (status.liveCheck && !neuralSteps)) throw Error('goal not reached with requested policy');
    const receipt = await finishMovement();
    const record = receipt.recent_motion.at(-1);
    const end = await invoke('window_location', { target: null });
    if (record?.outcome !== 'arrived' || Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.01
        || Math.hypot(end[0] - record.point[0], end[1] - record.point[1]) > 0.001) throw Error('receipt mismatch');
    checks.push(stage, 'neural steps ' + neuralSteps, 'peak m/s ' + peakSpeed.toFixed(3), 'arrived');
    await invoke('window_location', { target: home });
    await invoke('desktop_verify', { passed: true, stage: checks.join(', ') });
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
