// The existing activity owner requests a book; an ordinary, successful,
// same-generation hand-and-support draw can acknowledge preparation only.
// Actual text consumption is a different domain action: this bridge has
// deliberately no timer, page-faking or Progress operation.
export function readingPreparation({plan,receipt,pose,eligible}){
  if(eligible!==true||plan?.status!=='selected'||plan.motor!=='read'||plan.support!=='feet'||
    receipt?.plan!==plan||receipt.object!=='book'||pose?.activityPlan!==plan||
    pose.readingAnchor!==true||!(pose.activityPose?.read>=.95)||pose.locomotion!=='ground'||
    pose.tailSupport||!pose.rootVelocity?.every(Number.isFinite)||Math.hypot(...pose.rootVelocity)>=.015||
    !['L','R'].every(s=>{const p=pose.footContacts?.[s];return p?.planted===true&&['x','y','z'].every(k=>Number.isFinite(p[k]))&&Math.abs(p.y)<.003;}))return null;
  if(plan.readingPhase==='awaiting_book')return {kind:'take_book'};
  if(plan.readingPhase==='awaiting_seat')return {kind:'begin_reading',support:'standing'};
  return null;
}

export function createReadingPresentation({send,accept,report=()=>{}}){
  let last=null,pending=false;
  function observe(snapshot,owns){
    const action=readingPreparation(snapshot);if(!action||pending||!owns())return false;
    const {modelEpoch,revision,readingPhase}=snapshot.plan,key=modelEpoch+':'+revision+':'+readingPhase;
    if(last===key)return false;
    last=key;pending=true;
    Promise.resolve().then(()=>owns()?send({action,revision,modelEpoch}):null)
      .then(life=>life&&owns()?accept(life):undefined).catch(err=>{if(owns())report(err);}).finally(()=>{pending=false;});
    return true;
  }
  return {observe};
}
