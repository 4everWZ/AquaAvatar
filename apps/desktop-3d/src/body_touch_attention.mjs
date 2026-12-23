// Release-time capability: no position, gaze or receipt is persisted or sent to a model.
// The normal pointer arbiter owns click/double-click/drag; this gate guards one
// completed visible body tap across its delayed native acceptance.
export function createBodyTouchGate(){
  const pending=new WeakSet(),inflight=new WeakSet();let latest=null;
  const current=(token,c)=>Boolean(token&&c?.eligible&&token.owner===c.owner&&token.limiter===c.limiter&&token.epoch===c.epoch&&token.revision===c.revision&&token.posture===c.posture);
  return {
    capture(point,c,cue){
      if(point?.part!=='body'||!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.x>=1||point.y<0||point.y>=1||!c?.eligible||!c.owner||!c.limiter||!Number.isSafeInteger(c.epoch)||!Number.isSafeInteger(c.revision)||c.revision<1)return null;
      const direction=cue&&['L','R'].includes(cue.side)&&Array.isArray(cue.target)&&cue.target.length===3&&cue.target.every(Number.isFinite)
        ?Object.freeze({side:cue.side,target:Object.freeze([...cue.target]),raisedFromBook:cue.raisedFromBook===true}):null;
      const token=Object.freeze({owner:c.owner,limiter:c.limiter,epoch:c.epoch,revision:c.revision,posture:c.posture,cue:direction});
      pending.add(token);return token;
    },
    claim(token,c){if(!token||!pending.delete(token)||!current(token,c))return false;latest=token;inflight.add(token);return true;},
    finish(token,c,accepted){if(!token||!inflight.delete(token))return false;const valid=latest===token&&accepted===true&&current(token,c);if(latest===token)latest=null;return valid;},
  };
}
