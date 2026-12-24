// The sole local consumer of a native desk ticket. Manual and approved chat invites meet here.
export function createDeskTicketBridge({invoke,context,start,release,onRecovered,now=()=>performance.now()}){
 const call=req=>invoke('desktop_desk',{req});let ticket=null,busy=false,owner=0,last=-Infinity,stopped=false,phase=null,draw=null,requested=false,offering=false,claiming=null,blockedUntil=-Infinity,bare=false;
 const cleanup=new Set();let bareWitness=null;
 const profile=c=>c.profile??(c.repaired_q===true?'q_repaired_dual_arm':null);
 const same=(a,b)=>a.epoch===b.epoch&&a.model_epoch===b.model_epoch&&profile(a)===profile(b);
 const eligible=c=>c.enabled&&['q_repaired_dual_arm','q_combined_dual_arm','mature_single_arm'].includes(profile(c))&&c.visible&&c.grounded_idle&&!c.conflict;
 async function register(){return call({op:'register',...context()});}
 const current=(c,serial)=>owner===serial&&same(c,context())&&eligible(context());
 async function discard(id){cleanup.add(id);await call({op:'cancel',ticket:id});await call({op:'scene_gone',ticket:id});cleanup.delete(id);}
 async function advance(view,c,serial){
  if(ticket){if(!stopped&&(!view||view.id!==ticket||view.phase==='retreating')){stopped=true;release('native desk withdrawn');}return false;}
  if(view?.phase!=='offered'||!current(c,serial)||now()<blockedUntil)return false;
  const id=view.id;if(!Number.isSafeInteger(id)||id<1)return false;
  claiming=id;
  let accepted=false;try{accepted=await call({op:'claim',ticket:id});}catch{await discard(id);return false;}finally{claiming=null;}
  if(!accepted){if(!current(c,serial))await discard(id);return false;}
  if(!current(c,serial)){await discard(id);return false;}
  ticket=id;requested=false;phase='starting';stopped=false;bare=false;
  try{if(start()===true)return true;}catch{}
  stopped=true;await discard(id);if(ticket===id){ticket=null;phase=null;stopped=false;}return false;
 }
 async function flush(){
  if(busy)return;busy=true;try{
    for(const id of cleanup){await discard(id);if(ticket===id){ticket=null;phase=null;stopped=false;draw=null;}}
    const c=context(),serial=owner;
    if(stopped&&ticket)await call({op:'cancel',ticket});
    const view=await register();last=now();
    if(owner!==serial)return;
    // A refresh loses the old JS bridge. Only its native retiring ticket and a newer, actually
    // drawn bare canvas can prove that exact old scene is gone; never cancel the current scene.
    if(!ticket&&view?.phase==='retreating'&&Number.isSafeInteger(view.id)&&view.id>0&&
       Number.isSafeInteger(view.model_epoch)&&view.model_epoch>0&&view.model_epoch<c.model_epoch&&
       bareWitness?.epoch===c.model_epoch&&context().model_epoch===c.model_epoch){
      const witness={oldTicket:view.id,oldModelEpoch:view.model_epoch,newModelEpoch:c.model_epoch,frameId:bareWitness.id,attached:false};
      const accepted=await call({op:'scene_gone',ticket:view.id});
      if(accepted)onRecovered?.({...witness,accepted:true});
      if(owner!==serial||context().model_epoch!==c.model_epoch)return;
    }
    if(requested&&!ticket){requested=false;if(eligible(context())&&now()>=blockedUntil){
      offering=true;let offer;
      try{offer=await call({op:'offer'});}catch{blockedUntil=now()+3100;return;}finally{offering=false;}
      if(offer?.phase==='offered'&&!current(c,serial)){await discard(offer.id);return;}
      await advance(offer,c,serial);
    }}else await advance(view,c,serial);
    if(draw&&ticket&&draw.ticket===ticket){const r=draw;draw=null;const id=ticket;
      const valid=await call({op:'receipt',ticket:id,frame:r.frame,draw:r.kind});
      if(r.kind==='retired'||r.kind==='failed'){if(!valid)await discard(id);if(ticket===id){ticket=null;phase=null;stopped=false;}}
      else if(valid){if(ticket===id&&!stopped)phase=r.kind==='sampled_held'?'held':'started';}
      else if(ticket===id&&!stopped){stopped=true;release('native desk receipt rejected');}
    }
  }catch{if(ticket&&!stopped){stopped=true;release('native desk unavailable');}}finally{busy=false;}
 }
 function toggle(){if(requested||offering||claiming||(ticket&&!bare)){stop();return;}if(now()<blockedUntil)return;requested=true;void flush();}
 function stop(){owner++;requested=false;if(ticket&&!stopped){stopped=true;release('explicit desk stop');}if(offering||claiming||ticket)void flush();}
 // Called only after a genuine rendered frame by the owning renderer. No IPC at frame rate.
 function frame({id,attached,held=false,failed=false}){
  if(Number.isSafeInteger(id)&&id>0)bareWitness=attached===false?{id,epoch:context().model_epoch}:null;
  if(ticket&&Number.isSafeInteger(id)&&id>0){let kind=null;
   if(!attached&&(stopped||failed||phase==='started'||phase==='held')){bare=true;kind=failed?'failed':'retired';}
   else if(attached&&!stopped&&phase==='starting')kind='started';
   else if(attached&&!stopped&&held&&phase==='started')kind='sampled_held';
   if(kind&&!draw)draw={ticket,frame:id,kind};
  }
  if(draw||requested||cleanup.size||now()-last>=600)void flush();
 }
 async function sceneGone(){owner++;requested=false;draw=null;if(ticket){stopped=true;cleanup.add(ticket);}await flush();}
 return {toggle,stop,frame,sceneGone,refresh:()=>flush(),get ticket(){return ticket;},get pending(){return requested||offering||claiming!==null;},get phase(){return phase;}};
}

// Only the owner's explicit menu action may request a turn toward the fixed
// desk. No prop/ticket is created until the measured final stance is ready.
const plantedDeskStand=p=>p?.locomotion==='ground'&&Number.isFinite(p.rootYaw)
  &&Math.hypot(...(p.rootVelocity??[Infinity]))<.03&&p.footContacts?.L?.planted===true
  &&p.footContacts?.R?.planted===true&&!p.routeSupport?.active&&!p.routeSupport?.failed;
export const deskFacingReady=p=>plantedDeskStand(p)&&Math.abs(Math.atan2(Math.sin(p.rootYaw),Math.cos(p.rootYaw)))<.075;
export function createDeskApproach({snapshot,face,abort,offer,changed=()=>{},now=()=>performance.now()}){
  let pending=null;
  function cancel(){
    if(!pending)return false;
    const owner=pending.owner;pending=null;
    if(snapshot().owner===owner)abort();
    changed();return true;
  }
  function request(){
    if(pending){cancel();return 'cancelled';}
    const c=snapshot();
    if(!c.owner||!c.eligible||!plantedDeskStand(c.pose))return 'unavailable';
    if(deskFacingReady(c.pose)){offer();return 'offered';}
    if(!face(0))return 'unavailable';
    pending={owner:c.owner,model:c.model,gesture:c.gesture,at:now()};changed();return 'turning';
  }
  function advance(){
    if(!pending)return;
    const c=snapshot();
    if(!c.eligible||c.owner!==pending.owner||c.model!==pending.model||c.gesture!==pending.gesture
      ||c.pose?.routeSupport?.failed||now()-pending.at>6500){cancel();return;}
    // Requiring the turn owner's successful handoff, not yaw alone, prevents
    // summoning a desk while a shoe is still in flight or the skirt is blocked.
    if(c.pose?.routeSupport?.handoffReady!==true||!deskFacingReady(c.pose))return;
    pending=null;changed();offer();
  }
  return {request,advance,cancel,get pending(){return pending!==null;}};
}
