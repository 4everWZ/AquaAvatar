import {createFloorSquatReviewController} from '../../../packages/aqua-avatar-runtime/src/floor_squat.mjs';

// A semantic task may still ask its original motor to sit. Physical presentation
// honors only the current actual floor owner; otherwise retain the real two-foot
// posture and independently held read/eat props. Never change any motor state.
export function presentSupportedActivity(pose,floorOwned=false){
 const task=pose?.activityPose;
 if(!task)return pose;
 const supported=floorOwned&&(!!pose.floorSquatReview||!!pose.matureFloorRest);
 if(supported)return pose;
 if(!(task.seated>0)&&!(task.nap>0))return pose;
 return {...pose,activityPose:{...task,seated:0,nap:0}};
}
// The semantic owner may change before the displayed body has left the floor.
// Hold the standing motor underneath this private contact, then yield exactly once.
export function createFloorSitOwner({controller=createFloorSquatReviewController,timeoutMs=4500}={}){
  let rig=null, ctl=controller(), releaseTimeout=timeoutMs, wanted=false, leaving=false, timer=null, waiters=[], failures=0, lastReason=null, releaseProgress=null, lastFailure=null, needsDraw=false, waitingDraw=false, activity='sit', sleep=0, prepareSupport=null,cancelSupport=null,preparing=null,preparationFailure=null;
  const settle=ok=>{if(timer!==null)clearTimeout(timer);timer=null;leaving=false;releaseProgress=null;waitingDraw=false;
    const w=waiters;waiters=[];for(const done of w)done(ok);};
  const reset=()=>{if(preparing?.issued)cancelSupport?.();preparing=null;preparationFailure=null;wanted=false;activity='sit';sleep=0;ctl.reset();settle(false);};
  const active=()=>ctl.state().active;
  function fail(reason,keepReturning=false){failures++;lastReason=reason;lastFailure={controller:{...ctl.state()},waitingDraw,release:releaseProgress?{...releaseProgress}:null};if(keepReturning){if(preparing?.issued)cancelSupport?.();preparing=null;wanted=false;settle(false);}else reset();}
  function failPreparation(reason){fail(reason);preparationFailure=reason;}
  function release(){
      wanted=false;activity='sit';if(!active()&&!waitingDraw&&!preparing?.issued){preparing=null;settle(true);return Promise.resolve(true);}
      if(!leaving)releaseProgress={startTime:ctl.state().time??null,samples:0,elapsedMs:0};
      leaving=true;
      if(timer===null)timer=setTimeout(()=>fail('no displayed release before owner handoff',true),releaseTimeout);
      return new Promise(done=>waiters.push(done));
  }
  return {
    bind(readiness,{makeController=controller,releaseMs=timeoutMs,requireRestoredDraw=false,prepareGround=null,cancelGround=null}={}){reset();ctl=makeController();releaseTimeout=releaseMs;needsDraw=requireRestoredDraw===true;rig=typeof readiness==='function'?readiness:null;prepareSupport=typeof prepareGround==='function'?prepareGround:null;cancelSupport=typeof cancelGround==='function'?cancelGround:null;},
    reset, enabled:()=>!!rig, claimed:()=>!!rig&&(wanted||active()||leaving),
    held:()=>!!rig&&wanted&&!leaving&&ctl.state().held===true,
    request(mode='sit'){if(!rig||leaving||!['sit','nap'].includes(mode))return false;if(!wanted)preparationFailure=null;activity=mode;wanted=true;return true;},
    release,
    sample(raw,dt,floorAuthorised=true){
      if(wanted&&!floorAuthorised)void release(); // Continues through the real return pose; never teleports to standing.
      if(!rig)return raw;
      const route=raw?.routeSupport;
      if(!wanted&&!active()){
        // If cancellation arrived while preparing, finish the real single-foot
        // replant before granting another supported action. Never enter the floor.
        if(preparing?.issued&&leaving){
          if(releaseProgress){releaseProgress.samples++;releaseProgress.elapsedMs+=Number.isFinite(dt)?dt*1000:0;}
          if(route?.restSupport&&route.failed){failPreparation('rest support failed during handoff');return raw;}
          if(route?.restSupport&&route.active)return raw;
          preparing=null;if(needsDraw)waitingDraw=true;else settle(true);
        }
        return raw;
      }
      // An empty sit reached from a book/nap must first regain ordinary grounded
      // neutral. Never make a transition at the top of a previous chair.
      const a=raw?.activityPose;
      const valid=!!rig(raw);
      if(!active()&&(!a||a.seated>.001||!valid)){
        if(wanted&&prepareSupport){
          preparing??={issued:false,seen:false,elapsedMs:0};
          preparing.elapsedMs+=Number.isFinite(dt)?Math.min(Math.max(dt,0),.1)*1000:0;
          if(preparing.issued){
            if(route?.restSupport){preparing.seen=true;if(route.failed||route.settled) {failPreparation('rest support did not satisfy floor geometry');return raw;}}
            else if(preparing.seen){failPreparation('rest support owner replaced');return raw;}
          }else if(a&&a.seated<=.001&&!route?.active)preparing.issued=prepareSupport()===true;
          if(preparing.elapsedMs>=6000)failPreparation('floor support preparation timed out');
        }
        return raw;
      }
      if(!active())preparing=null; // the exact current material chart now owns the lower body.
      if(leaving&&releaseProgress){releaseProgress.samples++;releaseProgress.elapsedMs+=Number.isFinite(dt)?dt*1000:0;}
      const q=ctl.step(raw,dt,{admitted:valid,requested:wanted});
      if(q.failed||!q.pose){fail(q.reason??'invalid floor contact');return raw;}
      if(q.released&&leaving){if(needsDraw)waitingDraw=true;else settle(true);}
      // Keep the certified lower-body floor chart unchanged. Sleep is an
      // independent upper-only presentation weight, admitted only after the
      // actual feet/pelvis controller is held. It never alters floor IK.
      const target=wanted&&activity==='nap'&&q.held?1:0;
      sleep=Math.max(0,Math.min(1,sleep+(target?1:-1)*Math.min(Math.max(dt,0),.1)/.65));
      if(q.released)sleep=0;
      if(sleep<=0)return q.pose;
      const z=sleep*sleep*(3-2*sleep);
      return {...q.pose,certifiedFloorNap:z,headPitch:(q.pose.headPitch??0)+.10*z,
        blendShapes:{...q.pose.blendShapes,blink:Math.max(q.pose.blendShapes?.blink??0,.96*z)}};

    },
    takePreparationFailure(){const reason=preparationFailure;preparationFailure=null;return reason;},
    needsRestoredDraw:()=>waitingDraw,
    restoredDraw(confirmed){if(!waitingDraw||confirmed!==true)return false;settle(true);return true;},
    state:()=>({...ctl.state(),wanted,leaving,waitingDraw,bound:!!rig,failures,lastReason,lastFailure,activity,sleep,preparation:preparing?{...preparing}:null}),
  };
}

// Both local support return plans use the same caller's action serial and
// existing body clock. No additional schedule, owner or activity revision.
export async function releaseDesktopBodyAction({serial,kind,read,begin,clear,release,notice,ownerState}){
 const epoch=read().epoch;begin();
 let released=false;
 try{released=await release();}finally{clear();}
 const currentState=read(),current=serial===currentState.serial&&epoch===currentState.epoch;
 if(kind==='courtesy')return !!(released&&current&&currentState.active&&!currentState.blocked);
 if(!released||!current){
   if(currentState.verifying)throw Error('floor-sit handoff: '+JSON.stringify({released,serial,current:currentState.serial,epoch,now:currentState.epoch,owner:ownerState()}));
   if(current)notice('她正在重新站稳。');
   return false;
 }
 return true;
}
