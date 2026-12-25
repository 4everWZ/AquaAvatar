// Release-time capability: no position, gaze or receipt is persisted or sent to a model.
// The normal pointer arbiter owns click/double-click/drag; this gate guards a
// completed visible skin tap across its delayed native acceptance.
const headRegions=new Set(['face','crown','hair','fin']);
export function confirmedHeadRegion(point){
  const d=point?.detail;
  return point?.part==='head'&&d?.broadPart==='head'&&headRegions.has(d.region)&&
    (d.side===null||d.side==='L'||d.side==='R');
}
export function heldLeafRegion(initial,current){
  const valid=d=>d?.broadPart==='tail'&&d.region==='leaf'&&['L','R'].includes(d.side);
  return valid(initial)&&valid(current)&&initial.side===current.side?current:null;
}
export function createBodyTouchGate({now=()=>performance.now(),cooldownMs=240}={}){
  const pending=new WeakSet(),inflight=new WeakSet(),previewAttempts=new WeakSet(),previewed=new WeakSet();
  const lastPreview=new WeakMap();let latest=null;
  const current=(token,c)=>Boolean(token&&c?.eligible&&token.owner===c.owner&&token.limiter===c.limiter&&token.epoch===c.epoch&&token.revision===c.revision&&token.posture===c.posture);
  return {
    capture(point,c,cue){
      if(!(point?.part==='body'||confirmedHeadRegion(point)||point?.part==='tail'&&c?.form==='chibi'&&cue?.leaf===true)||!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.x>=1||point.y<0||point.y>=1||!c?.eligible||!c.owner||!c.limiter||!Number.isSafeInteger(c.epoch)||!Number.isSafeInteger(c.revision)||c.revision<1)return null;
      const direction=!confirmedHeadRegion(point)&&cue&&['L','R'].includes(cue.side)&&Array.isArray(cue.target)&&cue.target.length===3&&cue.target.every(Number.isFinite)
        ?Object.freeze({side:cue.side,target:Object.freeze([...cue.target]),raisedFromBook:cue.raisedFromBook===true}):null;
      const token=Object.freeze({owner:c.owner,limiter:c.limiter,epoch:c.epoch,revision:c.revision,posture:c.posture,cue:direction});
      pending.add(token);return token;
    },
    pendingCurrent(token,c){return !!token&&pending.has(token)&&current(token,c);},
    preview(token,c,show){
      if(!token||!pending.has(token)||!current(token,c)||!token.cue||previewAttempts.has(token)||typeof show!=='function')return false;
      previewAttempts.add(token);
      const at=now(),last=lastPreview.get(token.owner);
      if(!Number.isFinite(at)||last&&last.epoch===token.epoch&&at-last.at<cooldownMs)return false;
      if(show(token.cue)!==true)return false;
      lastPreview.set(token.owner,{epoch:token.epoch,at});previewed.add(token);return true;
    },
    reflexCurrent(token,c){return !!token&&current(token,c)&&(pending.has(token)||inflight.has(token));},
    previewCurrent(token,c){return !!token&&previewed.has(token)&&current(token,c)&&(pending.has(token)||inflight.has(token));},
    discard(token){if(!token)return;pending.delete(token);inflight.delete(token);if(latest===token)latest=null;},
    claim(token,c){if(!token||!pending.delete(token)||!current(token,c))return false;latest=token;inflight.add(token);return true;},
    finish(token,c,accepted){if(!token||!inflight.delete(token))return false;const valid=latest===token&&accepted===true&&current(token,c);if(latest===token)latest=null;return valid;},
  };
}

// An accepted wake may retain the already visible side projection through the
// existing ~650ms lid opening. This is an attention lease, not another touch.
export const WAKE_ATTENTION_MS=1000;
const isWakeSide=p=>p?.part==='body'&&p.detail?.broadPart==='body'&&['sleeve','shoulder'].includes(p.detail.region)&&['L','R'].includes(p.detail.side);
const sameWake=(t,c)=>t&&c?.live===true&&t.owner===c.owner&&t.epoch===c.epoch&&t.modelEpoch===c.modelEpoch&&t.serial===c.serial&&t.form===c.form;
// Q uses its own actually held, drawn, certified floor chart; never a legacy chair or generic sleep.
const wakeFloorForm=c=>c?.form==='mature'||c?.form==='chibi'&&c.frame?.floorSquatReview?.version==='q-floor-squat-review-v1'&&(c.frame.certifiedFloorNap??0)>.90&&(c.frame.activityPose?.seated??0)>.95;
const boundNap=c=>c?.live===true&&!!c.owner&&[c.epoch,c.modelEpoch,c.serial,c.sequence,c.revision].every(Number.isSafeInteger)&&c.revision>0&&wakeFloorForm(c)&&c.held===true&&c.posture==='nap'&&c.plan?.activity==='nap'&&c.plan.support==='floor'&&c.plan.status==='selected'&&c.plan.revision===c.revision&&c.plan.modelEpoch===c.modelEpoch&&c.receipt?.plan===c.plan&&c.receipt.floorHeld===true&&c.receipt.object===null;
export function captureWakeAttention(point,c,cue,trustedRelease=false){
 if(trustedRelease!==true||!boundNap(c)||!isWakeSide(point)||cue?.side!==point.detail.side||!Array.isArray(cue.target)||cue.target.length!==3||!cue.target.every(Number.isFinite))return null;
 return Object.freeze({kind:'wake-candidate',owner:c.owner,epoch:c.epoch,modelEpoch:c.modelEpoch,serial:c.serial,sequence:c.sequence,revision:c.revision,form:c.form,plan:c.plan,side:cue.side,target:Object.freeze([...cue.target])});
}
export function claimWakeAttention(t,c,result){
 if(result?.accepted!==true||result.woke!==true||t?.kind!=='wake-candidate'||!boundNap(c)||!sameWake(t,c)||t.plan!==c.plan||t.revision!==c.revision||t.sequence+1!==c.sequence)return null;
 return Object.freeze({...t,kind:'accepted-wake',sequence:c.sequence});
}
export function wakeAttentionCurrent(t,c){
 if(t?.kind!=='accepted-wake'||!sameWake(t,c)||t.sequence!==c.sequence)return false;
 if(c.plan===t.plan)return c.revision===t.revision&&c.posture==='nap';
 // A real wake changes the one sleeping life to its immediate idle successor;
 // neither a later separate idle plan nor a read/toy/route can inherit this gaze.
 const p=c.plan;return p?.revision===t.revision+1&&p.modelEpoch===t.modelEpoch&&p.activity==='idle'&&p.support==='feet'&&p.object===null&&p.status==='selected'&&(c.revision===t.revision||c.revision===p.revision);
}

// The desktop owns which gaze wins; this presenter owns its one touch lease
// and timer. Both ordinary taps and accepted wake use the same output path.
export function createDesktopTouchSight({gate,context,read,wakeContext,eyeHeight,apply,interruptLook,schedule=setTimeout,unschedule=clearTimeout}){
  let owner=null,timer=null;
  function clear(expected){
    if(arguments.length&&owner!==expected)return false;
    unschedule(timer);timer=null;owner=null;apply(null,null);return true;
  }
  function start(target,raisedFromBook=false,next=null,duration=raisedFromBook?19*1000/60:230){
    interruptLook();unschedule(timer);owner=next;apply(target,owner);
    timer=schedule(()=>clear(next),duration);return true;
  }
  const eye=frame=>[frame.rootPosition[0],frame.rootPosition[1]+eyeHeight,frame.rootPosition[2]];
  function reflect(point){
    interruptLook();
    // The old short reflection remains independent of the native acceptance.
    const s=read();
    if(!s.reflectAvailable)return false;
    const target=s.renderer.gazeTarget([point.x,point.y],eye(s.frame));
    return !!target&&start(target);
  }
  function leafToken(point,leaf){
    const s=read();
    if(s.form!=='chibi')return null;
    const c={...context(),form:s.form};
    if(!c.eligible||s.competing||!leaf)return null;
    const cue=s.renderer.leafTouchSight(leaf,eye(s.frame),s.posture==='read');
    return gate.capture(point,c,cue??{leaf:true});
  }
  function captureWake(point,trusted){
    const c=wakeContext();
    if(trusted!==true||!boundNap(c)||!isWakeSide(point)||![point.x,point.y].every(x=>Number.isFinite(x)&&x>=0&&x<1))return null;
    return captureWakeAttention(point,c,c.owner.bodyTouchSight([point.x,point.y],eye(c.frame)),true);
  }
  function claimWake(candidate,result){
    const next=claimWakeAttention(candidate,wakeContext(),result);
    return !!next&&start(next.target,false,next,WAKE_ATTENTION_MS);
  }
  function current(which){
    return which?.kind==='accepted-wake'?wakeAttentionCurrent(which,wakeContext()):gate.previewCurrent(which,context());
  }
  function cancelWake(){
    if(owner?.kind==='accepted-wake')clear(owner);
  }
  return {start,clear,reflect,leafToken,captureWake,claimWake,current,cancelWake};
}
