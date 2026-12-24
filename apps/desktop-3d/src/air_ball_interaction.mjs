const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
/**
 * Transient client of the same native Life lease. Run body() once per physics tick,
 * afterRender() once per visible frame. Adapter's inspect only consumes native
 * desktop_life.air_ball. Never let this controller own a conversation or a toy.
 */
export function createAirBallInteraction({request,ready,notice=()=>{},now=()=>performance.now(),observe=()=>{},onChange=()=>{},onLook=()=>{},captureMaterial=false}){
 let ball=null,proposal=null,quiet=false,pendingOwn=null,serial=0,phase='idle',started=0,weight=0,shownWeight=0,releaseAt=0,releaseWeight=0,previous=null,outside=null,submitted=false,fadeAt=0;
 // The optional gaze owner is tied to this offer and a real, current draw.
 let lookView=null,lookAt=-Infinity,looking=false,lookBlocked=false;
 let tapDraw=null,tapAt=-Infinity;
 function markDraw(pictured){tapDraw=lookView?.value===pictured?pictured:null;tapAt=now();}
 function pickable(){return ball&&!quiet&&!ball.spent&&!submitted&&ready()&&now()-started<=1800&&now()-tapAt<=200&&tapDraw===lookView?.value&&lookView?.serial===serial&&lookView?.revision===ball.revision?tapDraw:null;}
 function tapToken(){return pickable()?serial+':'+ball.lease+':'+ball.revision:null;}
 function clearLook(){lookView=null;lookAt=-Infinity;if(looking){looking=false;onLook(null);}}
 function interruptLook(){lookBlocked=true;clearLook();}
 function lookEligible(){return !!ball&&!lookBlocked&&ready()&&(ball.spent?now()-fadeAt<=500:now()-started<=1800);}
 function beforeStep(){if(looking&&(!lookEligible()||now()-lookAt>200))clearLook();}
 function afterDraw(pictured,project){
  if(!lookEligible()){clearLook();return false;}
  if(!lookView||lookView.value!==pictured||lookView.serial!==serial||lookView.revision!==ball.revision)return false;
  if(typeof project!=='function'){clearLook();return false;}
  try{
   const target=project(pictured);if(!finite3(target)){clearLook();return false;}
   looking=true;lookAt=now();onLook(target);return looking;
  }catch{clearLook();return false;}
 }
 function release(){if(phase==='reach'){releaseWeight=weight;releaseAt=now();phase='release';}previous=outside=null;}
 function cancel(){
  const old=ball;serial++;interruptLook();release();ball=null;proposal=null;pendingOwn=null;quiet=false;submitted=true;phase='idle';weight=0;if(old)onChange(null);
  if(old)Promise.resolve(request({kind:'cancel',lease:old.lease})).catch(()=>{});
 }
 async function offer(next,lifeRevision,ticket=null){
  if(ticket!=null&&(!Number.isSafeInteger(ticket)||ticket<=0))return false;
  if(ball||!ready()||!Number.isSafeInteger(lifeRevision)||!next||!['L','R'].includes(next.side)||!finite3(next.center)||!finite3(next.target)||!Number.isFinite(next.radius)||next.radius<=0)return false;
  const token=++serial;const action=ticket==null?{kind:'offer'}:{kind:'self_offer',ticket};
  if(ticket!=null)pendingOwn=token;
  let response;try{response=await request({...action,life:lifeRevision,center:next.center,radius:next.radius});}
  finally{if(pendingOwn===token)pendingOwn=null;}
  if(token!==serial||!ready()){if(response)await request({kind:'cancel',lease:response.lease}).catch(()=>{});return false;}
  if(!response||response.spent||!finite3(response.center)||dist(response.center,next.center)>.000001||response.radius!==next.radius){return false;}
  clearLook();lookBlocked=false;ball=response;proposal=next;quiet=ticket!=null;phase='reach';started=now();weight=shownWeight=0;submitted=false;previous=outside=null;onChange(ball.spent);return true;
 }
 function update(next){
  if(!ball)return; // a poll cannot start or resurrect an interaction
  if(!next||next.lease!==ball.lease||next.revision<ball.revision){if(!next||next.lease!==ball.lease)cancel();return;}
  if(next.revision>ball.revision){clearLook();release();fadeAt=now();ball=next;submitted=true;onChange(ball.spent);}
 }
 function body(raw){
  if(!ball||!proposal)return raw;
  if(!ready()||(!ball.spent&&now()-started>1800)||(ball.spent&&now()-fadeAt>1100)){cancel();return raw;}
  if(phase==='reach'){
   // Stop at the verified approach, not at full IK extension. After a slow draw,
   // do not jump through the toy on wall-clock time between two visible poses.
   const step=Number.isFinite(proposal.maxStep)?proposal.maxStep:.045;
   const bound=Number.isFinite(proposal.contactWeight)?Math.min(1,proposal.contactWeight+step*1.5):1;
   weight=Math.min(smooth((now()-started-80)/900),shownWeight+step,bound);
  }
  if(phase==='release'){weight=releaseWeight*(1-smooth((now()-releaseAt)/500));if(weight<=0)phase='idle';}
  return weight>0?{...raw,toyReach:{side:proposal.side,target:proposal.target,weight}}:raw;
 }
 async function afterRender(probe){
  if(!ball||!proposal||phase!=='reach'||submitted||!ready()||typeof probe!=='function')return false;
  // Renderer must return the exact mesh witness derived from its visible current
  // world, actual morph/skin arrays. Missing/unsupported geometry cannot authorize.
  const context=captureMaterial?{lease:ball.lease,revision:ball.revision,side:proposal.side}:null;
  const current=context?probe(ball.center,ball.radius,proposal.side,false,null,context):probe(ball.center,ball.radius,proposal.side,false);
  if(!current||!finite3(current.point)||!Number.isFinite(current.distance)){observe({stage:'no rendered witness',ms:now()-started});previous=null;return false;}
  if(current.frame&&current.frame===previous?.frame)return false;
  shownWeight=weight;
  previous=current;observe({stage:'sample',side:proposal.side,ms:now()-started,distance:current.distance,radius:ball.radius,weight});
  if(current.distance>ball.radius){outside=current;return false;}
  const prior=outside;if(!prior)return false;
  // Once at the first actual crossing, expensive clearance validation may run.
  const verified=context?probe(ball.center,ball.radius,proposal.side,true,prior.frame,{...context,priorDrawId:prior.materialDrawId}):probe(ball.center,ball.radius,proposal.side,true,prior.frame);
  // At first tangency the physical patch may be smaller than a visible pixel.
  // Keep the actual last outside pose, bounded travel and monotonic expiry.
  if(!verified){observe({stage:'no visible contact pixel',side:proposal.side,ms:now()-started});return false;}
  const token=serial,expected=ball,showNotices=!quiet;
  submitted=true;release();
  if(!finite3(verified.point)||(!verified.previous&&dist(verified.point,current.point)>.0005)||(verified.previous&&!finite3(verified.previous))||!Number.isFinite(verified.clearance)||verified.clearance<=ball.radius||!Number.isInteger(verified.mesh)||!Number.isInteger(verified.primitive)||!Number.isInteger(verified.triangle)){observe({stage:'obscured',ms:now()-started,clearance:verified?.clearance??null});if(showNotices)notice('浮泡被遮住了。');return false;}
  try{
   const result=await request({kind:'contact',lease:expected.lease,revision:expected.revision,point:verified.point,previous:verified.previous??prior.point,mesh:verified.mesh,primitive:verified.primitive,triangle:verified.triangle,clearance:verified.clearance});
   if(token!==serial||!ball||!ready())return false;
   const m=verified.materialEvidence;
   const receiptBound=captureMaterial&&m?.lease===expected.lease&&m?.offerRevision===expected.revision&&Number.isSafeInteger(current.materialDrawId)&&current.materialDrawId>0&&m?.current?.drawId===current.materialDrawId&&m.side===proposal?.side&&m.mesh===verified.mesh&&m.primitive===verified.primitive&&m.triangle===verified.triangle&&m.radius===expected.radius&&finite3(m.center)&&dist(m.center,expected.center)<1e-8&&finite3(m.current?.point)&&dist(m.current.point,verified.point)<1e-7&&
      (!m.previous||m.previous.drawId===prior.materialDrawId)&&result?.lease===expected.lease&&result?.revision===expected.revision+1&&result.spent===true&&finite3(result.from)&&dist(result.from,expected.center)<1e-8;
   update(result);if(result?.spent)observe({stage:'contact',side:proposal?.side,ms:now()-started,distance:verified.distance,radius:expected.radius,previous:verified.previous?dist(verified.previous,expected.center):prior.distance,visiblePixels:verified.visiblePixels??null,clearance:verified.clearance,mesh:verified.mesh,primitive:verified.primitive,triangle:verified.triangle,...(captureMaterial?{materialEvidence:receiptBound?{...m,receiptRevision:result.revision}:null}:{})});return !!result?.spent;
  }catch(error){observe({stage:'rejected',ms:now()-started,reason:String(error),distance:current.distance,old:prior.distance});if(showNotices&&token===serial)notice('浮泡已离开。');return false;}
 }
 async function nudge(expected=null){
  if(!ball||ball.spent||!ready()||(expected!==null&&expected!==tapToken()))return false;
  const old=ball,token=serial;release();submitted=true;
  const result=await request({kind:'nudge',lease:old.lease,revision:old.revision});
  if(token!==serial||!ball||!ready())return false;
  if(expected!==null&&result?.lease===old.lease&&result.revision===old.revision+1&&result.spent)observe({stage:'direct nudge',lease:result.lease,revision:result.revision,ms:now()-started});
  update(result);return !!result?.spent;
 }
 function view(){
  if(!ball)return null;
  if(!ready()){cancel();return null;}
  const value={center:ball.spent&&finite3(ball.from)?mix(ball.from,ball.center,smooth((now()-fadeAt)/900)):ball.center,radius:ball.radius,handToy:true};
  lookView={value,serial,revision:ball.revision};return value;
 }
 return {offer,update,body,afterRender,afterDraw,markDraw,pickable,tapToken,beforeStep,interruptLook,nudge,cancel,cancelOwn:()=>{if((ball&&quiet)||pendingOwn===serial)cancel();},view,canOffer:()=>!ball&&!!ready(),active:()=>!!ball,state:()=>ball?structuredClone(ball):null};
}
