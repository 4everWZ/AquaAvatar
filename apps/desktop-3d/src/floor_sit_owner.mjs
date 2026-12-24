import {createFloorSquatReviewController} from '../../../packages/aqua-avatar-runtime/src/floor_squat.mjs';

// The semantic owner may change before the displayed body has left the floor.
// Hold the standing motor underneath this private contact, then yield exactly once.
export function createFloorSitOwner({controller=createFloorSquatReviewController,timeoutMs=4500}={}){
  let rig=null, ctl=controller(), releaseTimeout=timeoutMs, wanted=false, leaving=false, timer=null, waiters=[], failures=0, lastReason=null;
  const settle=ok=>{if(timer!==null)clearTimeout(timer);timer=null;leaving=false;
    const w=waiters;waiters=[];for(const done of w)done(ok);};
  const reset=()=>{wanted=false;ctl.reset();settle(false);};
  const active=()=>ctl.state().active;
  function fail(reason){failures++;lastReason=reason;reset();}
  return {
    bind(readiness,{makeController=controller,releaseMs=timeoutMs}={}){reset();ctl=makeController();releaseTimeout=releaseMs;rig=typeof readiness==='function'?readiness:null;},
    reset, enabled:()=>!!rig, claimed:()=>!!rig&&(wanted||active()||leaving),
    request(){if(!rig||leaving)return false;wanted=true;return true;},
    release(){
      wanted=false;if(!active()){settle(true);return Promise.resolve(true);}
      leaving=true;
      if(timer===null)timer=setTimeout(()=>fail('no displayed release before owner handoff'),releaseTimeout);
      return new Promise(done=>waiters.push(done));
    },
    sample(raw,dt){
      if(!rig||(!wanted&&!active()))return raw;
      // An empty sit reached from a book/nap must first regain ordinary grounded
      // neutral. Never make a transition at the top of a previous chair.
      const a=raw?.activityPose;
      const valid=!!rig(raw);
      if(!active()&&(!a||a.seated>.001||!valid))return raw;
      const q=ctl.step(raw,dt,{admitted:valid,requested:wanted});
      if(q.failed||!q.pose){fail(q.reason??'invalid floor contact');return raw;}
      if(q.released)settle(true);
      return q.pose;
    },
    state:()=>({...ctl.state(),wanted,leaving,bound:!!rig,failures,lastReason}),
  };
}
