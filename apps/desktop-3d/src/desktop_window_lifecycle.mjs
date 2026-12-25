// Window drawing and the native movement grant have independent lifetimes.
// Choosing an activity can supersede a life poll, but does not invalidate an
// acknowledged desktop_control request or hide a live character.
export function createDesktopWindowLifecycle(permission, presentation) {
  let permitSerial=0, viewSerial=0;

  async function permit(allowed) {
    const serial=++permitSerial;
    const request=permission.prepare(allowed);
    const value=await permission.send(request.body);
    if(serial!==permitSerial || !request.owns())return false;
    if(!Number.isSafeInteger(value)||value<=0)throw Error('桌面许可回执无效。');
    request.accept(value);
    return request.current(); // Only the original action may run its continuation.
  }

  async function visibility(keepDragReturn=false, externalPlacement=false) {
    const serial=++viewSerial;
    presentation.suspend(keepDragReturn===true);
    try {
      const revoked=await presentation.interrupt(externalPlacement===true);
      if(serial!==viewSerial)return;
      if(!presentation.active()){presentation.clearHidden();return;}
      const owns=presentation.owner();
      const refresh=await permit(presentation.allowMovement());
      if(serial!==viewSerial || !presentation.active() || !owns())return;
      presentation.resume(externalPlacement===true&&revoked===true&&refresh===true); // A newer menu still needs drawing.
      if(refresh)await presentation.poll();
    } finally {
      presentation.done();
    }
  }
  return {permit,visibility};
}

// A successful external placement can preserve planted logical feet which are
// not neutral in the actual model's ankle chart. This is a one-shot receipt,
// not the social gesture owner and not a request to move the native window.
export function createExternalGroundRest({now=()=>performance.now()}={}){
  let ticket=null;
  function clear(){const prior=ticket;ticket=null;if(prior?.issued)prior.cancel();}
  function arm(binding){
    clear();
    if(!binding?.valid()||!binding.chart)return false;
    ticket={...binding,until:now()+3000,issued:false,plan:null,seen:false};return true;
  }
  function observe({pose,plan,receipt,eligible}){
    const p=ticket;
    if(!p)return;
    if(!p.valid()||now()>p.until){clear();return;}
    // EMPTY_ACTIVITY immediately after the native position sync is not a
    // submitted idle receipt. The next ordinary life poll supplies the plan.
    if(!plan?.revision&&!p.issued)return;
    if(!plan||plan.modelEpoch!==p.modelEpoch||plan.status!=='selected'||plan.activity!=='idle'||
        plan.support!=='feet'||plan.object!==null||!eligible||p.plan&&p.plan!==plan){clear();return;}
    if(p.issued){
      const r=pose?.routeSupport;
      if(r?.restSupport){p.seen=true;if(r.failed){clear();return;}if(r.settled){ticket=null;return;}}
      else if(p.seen){ticket=null;return;}
      return;
    }
    if(receipt?.plan!==plan||receipt.object!==null)return;
    p.plan??=plan;
    if(pose?.locomotion!=='ground'||pose.routeSupport?.active||pose.tailSupport||
       pose.floorSquatReview||pose.matureFloorRest||pose.tactile||pose.qCourtesy||pose.qAffection||pose.cheekPhrase||
       !Number.isFinite(pose.rootYaw)||!pose.rootPosition?.every(Number.isFinite)||Math.abs(pose.rootPosition[1])>.001||
       !pose.rootVelocity?.every(Number.isFinite)||Math.hypot(...pose.rootVelocity)>=.008||
       !['L','R'].every(side=>pose.footContacts?.[side]?.planted===true&&['x','y','z'].every(k=>Number.isFinite(pose.footContacts[side][k]))&&Math.abs(pose.footContacts[side].y)<.001)||
       !['seated','read','eat','nap','bite'].every(k=>(pose.activityPose?.[k]??0)<.001))return;
    let value;try{value=p.chart(pose);}catch{ticket=null;return;}
    // No retries/oscillation, no use of the receipt to admit a social act.
    if(value?.rootCount!==14||value.ready!==false){ticket=null;return;}
    try{if(!p.request()){ticket=null;return;}}catch{ticket=null;return;}
    p.plan=plan;p.issued=true;p.until=now()+6000;
  }
  return {arm,observe,clear,pending:()=>ticket!==null};
}
