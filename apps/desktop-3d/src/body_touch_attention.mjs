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
