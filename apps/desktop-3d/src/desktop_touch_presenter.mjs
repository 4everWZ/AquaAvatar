import {confirmedHeadRegion,heldLeafRegion} from './body_touch_attention.mjs';
import {editorInkSnapshot} from './pet_gesture.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';

import {installContactMotionPolicy} from '../../../packages/engine/contact_motion_policy.mjs';
import {regionalContact} from '../../../plugins/motion/regional_contact.mjs';

// Install this desktop's choice in the shared registry once; the motor still
// acquires and revalidates each actual social or contact capability.
export function installDesktopContactPolicy(hub,{visits=false}={}) {
  const id=regionalContact.meta.id,policy=installContactMotionPolicy(hub,[regionalContact],id);
  if(visits)hub.setConfig('motion_policy',id,{visit:'courtesy'});
  return policy;
}

// This presenter owns the short-lived surface read and the gesture-to-native
// receipt sequence. Model/scene epochs, activity, and permission remain with
// their original owners. A fresh snapshot is required after every awaited IPC.
export function createDesktopTouchPresenter({engine,invoke,read,surface,eligible,passive,gate,context,gaze,reflex,effects,flags,timing,contactCheck,gestureCheck}) {
  let lastSkin=null;
  const surfaceAt=(x,y)=>{
    const {renderer,frame,pickBall}=surface(),hit=renderer.contactAt(x,y,pickBall?.());
    lastSkin={x,y,owner:renderer,pose:frame,hit};return hit;
  };
  const ownedDetail=p=>{
    const snap=lastSkin,{renderer,frame}=surface();
    const hit=snap?.x===p.x&&snap.y===p.y&&snap.owner===renderer&&snap.pose===frame?snap.hit:surfaceAt(p.x,p.y);
    return hit.part===p.part?hit.detail:null;
  };
  return {
    reflect:(kind,point)=>{
      effects.wake('touch-reflect');
      // A release-time body token may anticipate the owner's touch with only
      // its existing visual cue. Native accounting still waits for single-click
      // arbitration. True tactile feedback remains on the accepted receipt.
      const body=point?.bodyAttention,s=read();
      timing({kind:'reflect',at:performance.now()});
      if(body){
        if(point.trustedRelease===true&&point.detail&&!s.edgeSight&&!s.toySight&&
           gate.pendingCurrent(body,context())&&!reflex.owner()&&engine.previewTouch(body,point.detail)){
          reflex.set(body);
          timing({kind:'reflexPreview',at:performance.now()});
        }
        if(gate.preview(body,context(),cue=>{const now=read();return !now.edgeSight&&!now.toySight&&gaze.start(cue.target,cue.raisedFromBook,body);})){
          if(gestureCheck)gestureCheck.attentionPulses=(gestureCheck.attentionPulses??0)+1;
          timing({kind:'preview',at:performance.now()});
        }
        return;
      }
      const shown=gaze.reflect(point);if(gestureCheck&&shown)gestureCheck.reflections++;
      if(shown)timing({kind:'preview',at:performance.now()});
    },
    cancelReflex:()=>reflex.cancel(reflex.owner()),
    validTouch:point=>!point?.bodyAttention||gate.pendingCurrent(point.bodyAttention,context()),
    discardTouch:point=>{const t=point?.bodyAttention;if(t){gate.discard(t);reflex.cancel(t);gaze.clear(t);}},
    prepareLeafHold:point=>{
      const {active,loading,limiter,renderer,epoch,frame}=read();
      if(!active||loading||!limiter?.supportsLeafPressure)return null;
      const leaf=renderer.pickElasticLeaf(point.x,point.y);if(!leaf)return null;
      return {epoch,owner:renderer,limiter,leaf,yaw:frame?.rootYaw??0,pressAt:performance.now()};
    },
    beginLeafHold:(initial,point)=>{
      effects.wake('leaf-hold');
      const {active,loading,epoch,renderer,limiter,frame}=read();
      if(!active||loading||initial?.epoch!==epoch||initial.owner!==renderer||initial.limiter!==limiter)return null;
      const next=renderer.pickElasticLeaf(point.x,point.y);if(!next)return null;
      const ticket=limiter.beginElasticHold(initial.leaf,.65,initial.yaw);if(!ticket)return null;
      if(!limiter.refreshElasticHold(ticket,next,frame?.rootYaw??0)){limiter.releaseElasticHold(ticket);return null;}
      // Local transient feedback only. The duration is an explicit press,
      // not measured mouse force or a second relationship/touch receipt.
      const region=heldLeafRegion(initial.leaf.surface,next.surface);
      if(region)
        engine.passiveTouch({...region,gesture:'hold',dwellMs:Math.max(0,performance.now()-initial.pressAt)});
      const attention=gaze.leafToken(point,next);
      if(attention&&gate.preview(attention,context(),cue=>gaze.start(cue.target,cue.raisedFromBook,attention))&&gestureCheck)gestureCheck.attentionPulses=(gestureCheck.attentionPulses??0)+1;
      if(gestureCheck&&"leafHolds" in gestureCheck)gestureCheck.leafHolds++;return {...initial,ticket,attention};
    },
    refreshLeafHold:(entry,point)=>{
      const {active,loading,epoch,renderer,limiter,frame}=read();
      return !!(active&&!loading&&entry.epoch===epoch&&entry.owner===renderer&&entry.limiter===limiter&&limiter.refreshElasticHold(entry.ticket,renderer.pickElasticLeaf(point.x,point.y),frame?.rootYaw??0));
    },
    releaseLeafHold:entry=>{if(entry?.attention){gate.discard(entry.attention);gaze.clear(entry.attention);}const released=entry?.limiter.releaseElasticHold(entry.ticket);if(released&&gestureCheck&&"leafReleases" in gestureCheck)gestureCheck.leafReleases++;return released;},
    contactDetail:ownedDetail,
    visitAcknowledgement:typeof effects.offerVisit==='function',
    cancelVisit:effects.cancelVisit,
    canPassiveGesture:eligible,
    passiveFixture:flags.anatomicalPassiveLivePath===true,
    passiveDiagnostic:flags.anatomicalPassiveDiagnostic===true?e=>timing(e):undefined,
    passiveEligibilityState:flags.anatomicalPassiveDiagnostic===true?()=>{const s=passive();return {eligible:eligible(),...s};}:undefined,
    onPassiveGesture:async event=>{
      const {detail,kind,dwellMs,point,continuation,tempo}=event,s=read();
      const measured=performance.now();
      if(!detail||!eligible())return;
      const witness=flags.anatomicalPassiveLivePath===true?timing:null;
      witness?.({kind:'passiveRecognized',at:measured,gesture:kind,region:detail.region,side:detail.side,continuation:continuation===true,dwellMs,tempo});
      const allowed=await invoke('desktop_passive_attention');
      witness?.({kind:'passivePermission',at:performance.now(),gesture:kind,allowed:allowed===true});
      if(!allowed)return;
      const now=read();
      if(now.renderer!==s.renderer||now.epoch!==s.epoch||now.grant!==s.grant||performance.now()-measured>200||!eligible())return;
      const hit=ownedDetail(point);
      if(hit?.region!==detail.region||hit?.side!==detail.side)return;
      // Only this accepted no-button surface route supplies the input fact;
      // model and generation admission belongs to the registered motor policy.
      const courtesy=kind==='hover'&&event.visit?.current?.()===true&&effects.offerVisit?.({kind:'visit',source:'passive-visit',gesture:'hover',serial:event.visit.serial,region:detail.region,side:detail.side,dwellMs,mood:now.mood})===true;
      if(courtesy)witness?.({kind:'socialVisitActuator',at:performance.now(),side:detail.side,region:detail.region,serial:event.visit.serial});
      if(courtesy||engine.passiveTouch({...detail,gesture:kind,dwellMs,continuation,tempo,mood:now.mood,source:'passive-skin',posture:now.currentPosture})){
        witness?.({kind:'passiveActuator',at:performance.now(),gesture:kind,region:detail.region,side:detail.side,continuation:continuation===true,dwellMs});
        effects.wake('skin-gesture');
        if(gestureCheck)gestureCheck.passive=(gestureCheck.passive??0)+1;
      }
    },
    prepareTouch:(point,trustedRelease=false)=>{
      // The platform settles singles after its double-click window. Even a
      // sleeping or otherwise unpreviewable surface belongs to that life revision.
      const c=context();
      point={...point,releaseLife:{owner:c.owner,epoch:c.epoch,revision:c.revision}};
      if(c.posture==='nap'&&trustedRelease===true&&point.detail){const cue=gaze.captureWake?.(point,trustedRelease);if(cue)point.wakeAttention=cue;}
      if(confirmedHeadRegion(point)){
        // No cursor-directed glance here: a face flinch, a fin stroke and a
        // crown tilt have distinct directions and keep any current book grip.
        // The release preview is reversible and spends no mood or chat credit.
        const token=gate.capture(point,c,null);
        return token?{...point,bodyAttention:token,trustedRelease}:point;
      }
      const s=read();
      if(point.part==='body'){
        const p=s.frame.rootPosition;
        const cue=c.eligible&&!s.edgeSight&&!s.toySight?s.renderer.bodyTouchSight([point.x,point.y],[p[0],p[1]+EYE_HEIGHT,p[2]],s.form==='mature'&&s.currentPosture==='read'):null;
        const token=gate.capture(point,c,cue);return token?{...point,bodyAttention:token,trustedRelease}:point;
      }
      if(point.part!=='tail')return point;
      const {renderer:owner,limiter,epoch,frame}=s,yaw=frame?.rootYaw??0;
      const leaf=limiter?.supportsLeafPressure?owner?.pickElasticLeaf?.(point.x,point.y):null;
      const bodyAttention=gaze.leafToken(point,leaf);
      return {...point,localTouch:{epoch,owner,limiter,yaw,leaf},...(bodyAttention?{bodyAttention}:{})};
    },
    touch: async (kind,point) => {
      const c=context(),release=point?.releaseLife??c,revision=release.revision;
      if(!release.owner||!Number.isSafeInteger(revision)||revision<1||release.owner!==c.owner||release.epoch!==c.epoch||revision!==c.revision)return;
      effects.wake('native-touch');
      const saved=point?.localTouch,body=point?.bodyAttention,s=read();
      if(saved&&(saved.epoch!==s.epoch||saved.owner!==s.renderer||saved.limiter!==s.limiter))return;
      if(body&&!gate.claim(body,context())){reflex.cancel(body);gaze.clear(body);return;}
      if(gestureCheck)gestureCheck.attempts++;
      timing({kind:'attempt',at:performance.now()});
      const {sequence:beforeTouch,epoch,renderer:owner,limiter,frame}=read(),sample=contactCheck?.current;
      const yaw=saved?.yaw??frame?.rootYaw??0;
      // Use the hit tested at release, rather than raycasting the moved tail
      // again after the platform's double-click window has elapsed.
      const leaf=saved?saved.leaf:kind==='tail'&&point&&limiter?.supportsLeafPressure?owner?.pickElasticLeaf?.(point.x,point.y):null;
      if(sample)sample.kind=kind;
      let result;
      try{result=await invoke('desktop_touch',{kind,revision});}
      catch(error){if(body){gate.finish(body,context(),false);reflex.cancel(body);gaze.clear(body);}throw error;}
      if(gestureCheck){gestureCheck.receipts++;if(result.accepted)gestureCheck.accepted++;}
      timing({kind:'receipt',at:performance.now(),accepted:result.accepted===true});
      if(sample){sample.returned=true;sample.accepted=result.accepted;}
      const currentBody=!body||gate.finish(body,context(),result.accepted&&beforeTouch===read().sequence);
      if(body)gaze.clear(body);
      const now=read();
      if(!currentBody||!result.accepted||revision!==context().revision||epoch!==now.epoch||owner!==now.renderer||now.loading||now.hidden||now.paused||now.editing||now.dragging){reflex.cancel(body);return;}
      // Record the mood for the next deliberate action; keep the currently carried
      // book, supported stance, attention contract and current route intact.
      effects.interruptPrivateTouch();
      if(leaf&&limiter===now.limiter)limiter.noteElasticHit(leaf,.65,yaw);
      effects.acceptMood(result.mood);
      const local=point?.detail?{...point.detail,gesture:point.gesture??'tap',dwellMs:point.dwellMs,mood:result.mood}:undefined;
      if(body){
        const previewToken=reflex.owner()===body?body:undefined;
        const accepted=engine.noteTouch(kind,{...local,previewToken,attentionOnly:true,side:local?local.side??null:body.cue?.side??null});
        if(previewToken){if(!accepted)reflex.cancel(body);else reflex.set(null);}
        if(accepted){timing({kind:'actuator',at:performance.now()});effects.wake("native-feedback");
          if(gestureCheck)gestureCheck.directedTouches=(gestureCheck.directedTouches??0)+1;
          // The owned release-time cue is never re-launched on settlement.
        }
      }else if(engine.noteTouch(kind,local)){timing({kind:'actuator',at:performance.now()});effects.wake("native-feedback");}
      if(result.woke){if(point?.wakeAttention)gaze.claimWake?.(point.wakeAttention,result);await effects.poll();}
    },
    inkRow:(xs,y)=>surface().renderer.contactsOnRow(xs,y).map(hit=>hit.part==='prop'?null:hit.part),
    ink: (x,y) => {
      const hit=surfaceAt(x,y);
      if(contactCheck?.current)contactCheck.current.alpha.push(hit.alpha);
      return hit.part==='prop'?null:hit.part;
    },
  };
}

export function readEditorInk({renderer,frame,canvas,width,height,dpr}) {
  if(!renderer || !canvas) return null;
  // Exact submitted scene: the backend's same-pose contact mask keeps body
  // alpha and prop depth, but excludes non-body pixels from the editor bounds.
  const w=Math.round(width*Math.min(dpr,2)),h=Math.round(height*Math.min(dpr,2)),resized=canvas.width!==w||canvas.height!==h;
  if(resized){canvas.width=w;canvas.height=h;}
  if((resized||renderer.certifyFrame?.(frame)?.pose!==frame)&&renderer.render(frame)!==true)return null;
  const pixels=renderer.readBodyFrame?.(frame);
  if(pixels?.scope!=='body-layout'||pixels.pose!==frame||pixels.width!==w||pixels.height!==h||!["top-left","bottom-left"].includes(pixels.origin))return null;
  const ink=editorInkSnapshot(pixels.rgba,w,h,undefined,pixels.origin);
  if(!ink)return null;
  const support=renderer.editorScaleAnchor();
  const candidate=support?.point;
  // A projected support can be occluded or beyond the final picking pixel.
  // Keep the physical anchor independent of the visible/contact envelope.
  const normalized=Array.isArray(candidate)&&candidate.length===2&&candidate.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
  return {...ink,anchor:normalized?support:{kind:'body',point:[(ink.left+ink.right)/2,(ink.top+ink.bottom)/2]}};
}
export {createOwnedDrag} from './owned_drag_response.mjs';

// Observe the same current plan and submitted no-prop receipt before offering
// a side-directed visit. Recheck that lease, not the old screen point, once the
// character itself starts moving.
export function offerStableVisit(event,{snapshot,eligible,chart,offer}){
 const token=snapshot(),{plan,receipt,frame,geometry}=token;
 if(!eligible(token)||!receipt||receipt.plan!==plan||receipt.object!==null||!geometry)return false;
 const calibrated=chart(frame);
 return calibrated?.ready===true&&calibrated.rootCount===14&&offer(event,()=>eligible(token));
}
