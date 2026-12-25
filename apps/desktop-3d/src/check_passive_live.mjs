// Own-child no-button test. The private non-input desktop cannot own the
// system cursor: each real trusted native move is read back as the fixture's
// cursor sample at the same 45 ms period as ordinary controls.probe.
import {bindRotation} from '../../../packages/aqua-avatar-runtime/src/pose_math.mjs';
import {isMatureRoundedFamilyProfile} from './walking_profile.mjs';
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {withoutAnatomicalOverlay,readingBookFrame,readMeasurementDelta,standingReadSupported,standingReadSoles,readPelvis} from './check_anatomical_touch.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),need=(ok,msg)=>{if(!ok)throw Error(msg);};
const identity=q=>q?.detail?[q.detail.region,q.detail.side??null].join(':'):null;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const deg=x=>x*180/Math.PI;
const counts=(a,b)=>Object.fromEntries(['attempts','receipts','accepted','bubbleRequests','dragRequests','passive'].map(k=>[k,(b[k]??0)-(a[k]??0)]));
function snap(c){const b=c.getBoundingClientRect(),q=document.createElement('canvas');q.width=Math.round(b.width);q.height=Math.round(b.height);q.getContext('2d').drawImage(c,0,0,q.width,q.height);return q;}
function foreground(pic){
 const data=pic.getContext('2d').getImageData(0,0,pic.width,pic.height).data;let opaque=0,ink=0;
 for(let i=3;i<data.length;i+=4){if(data[i]>=128)opaque++;if(data[i]>12)ink++;}
 return {opaque,ink};
}
function changed(a,b){const A=a.getContext('2d').getImageData(0,0,a.width,a.height).data,B=b.getContext('2d').getImageData(0,0,b.width,b.height).data;let n=0;for(let i=0;i<A.length;i+=4)if((A[i+3]>12||B[i+3]>12)&&Math.max(...[0,1,2,3].map(k=>Math.abs(A[i+k]-B[i+k])))>12)n++;return n;}
const courtesyNames={hip:'J_Bip_C_Hips',waist:'J_Bip_C_Spine',chest:'J_Bip_C_Chest',head:'J_Bip_C_Head',wristL:'J_Bip_L_Hand',wristR:'J_Bip_R_Hand',footL:'J_Bip_L_Foot',footR:'J_Bip_R_Foot'};
const visitDist=(a,b)=>1000*Math.hypot(...a.map((v,i)=>v-b[i]));
const visitAngle=(a,b)=>{const q=bindRotation(a).q,r=bindRotation(b).q;return deg(2*Math.acos(Math.min(1,Math.abs(q.reduce((s,x,i)=>s+x*r[i],0)))));};
const visitBoneDelta=(a,b)=>Object.fromEntries(Object.keys(courtesyNames).map(k=>[k,{mm:visitDist(a.bones[k].slice(12,15),b.bones[k].slice(12,15)),deg:visitAngle(a.bones[k],b.bones[k])}]));
// Only the exact successful visible draw may mint this witness. The selected
// bone matrices are copied from the actual shader submission, not fresh FK.
export function courtesyFrame(d,rig){
 const p=d.pose,q=d.view.readDrawnSurface(p),cam=d.view.viewProjection();
 need(d.drew&&q&&cam&&q.id===cam.frameId&&q.meshEpoch===cam.meshEpoch&&Number.isSafeInteger(q.id)&&Number.isFinite(q.stamp)&&q.matrices?.length===rig.nodes.length*16&&(q.bodySurfaceLayers&1),'stale/unowned actual courtesy surface');
 const world=rig.nodes.map((_,i)=>q.matrices.subarray(i*16,i*16+16)),bones={};
 for(const [k,name]of Object.entries(courtesyNames)){const n=rig.nodes.filter(x=>x.name===name);need(n.length===1,'missing actual Q '+name);bones[k]=Array.from(world[n[0].i]);need(bones[k].every(Number.isFinite),'invalid actual matrix '+name);}
 const r=d.view.activityDrawReceipt(p);need(r&&r.plan===p.activityPlan&&q.activityDraws,'actual activity receipt missing');
 const plan={status:r.plan.status,activity:r.plan.activity,support:r.plan.support,object:r.object,revision:r.plan.revision,modelEpoch:r.plan.modelEpoch};
 return {id:q.id,meshEpoch:q.meshEpoch,stamp:q.stamp,t:performance.now(),bones,root:[...p.rootPosition],soles:standingReadSoles(rig,world),feet:p.footContacts,ground:p.locomotion==='ground'&&!p.routeSupport?.active&&!p.tailSupport&&!p.floorSquatReview,
   marker:p.qCourtesy?{...p.qCourtesy}:null,amount:p.tactile?.amount??0,other:!!(p.qAffection||p.cheekPhrase),read:p.activityPose?.read??0,plan,drawn:{...q.activityDraws},desk:!!q.deskAttached};
}
export function courtesyDwell(moves,probes,native){
 const ask=native.filter(x=>x.kind==='passiveRecognized'),allow=native.filter(x=>x.kind==='passivePermission'),act=native.filter(x=>x.kind==='socialVisitActuator'),legacy=native.filter(x=>x.kind==='passiveActuator');
 if(moves.length!==2||ask.length!==1||allow.length!==1||act.length!==1||legacy.length!==1)return {passed:false,reason:'not one actual hover transaction'};
 const [a,b]=moves,[r]=ask,[g]=allow,[s]=act,[l]=legacy,stable=probes.filter(x=>x.eventSeq===b.seq&&x.at>=b.probeAt&&x.at<=r.at),key=[r.region,r.side].join(':'),gap=stable.reduce((m,p,i)=>Math.max(m,i?p.at-stable[i-1].at:p.at-b.probeAt),0),tail=stable.length?r.at-stable.at(-1).at:Infinity;
 const moved=visitDist(a.client,b.client)/1000;
 const validMove=m=>m.trusted===true&&m.primary===true&&m.pointerType==='mouse'&&m.buttons===0&&m.canvas===true&&m.alpha>100&&m.identity===key&&m.probeRoute===false&&m.receipt?.action==='browser-move'&&m.receipt.class==='CoreWebView2.local'&&m.receipt.completed===true;
 return {passed:[a,b].every(validMove)&&a.seq<b.seq&&moved>=6&&r.gesture==='hover'&&r.dwellMs>=1200&&['L','R'].includes(r.side)&&['shoulder','sleeve','torso'].includes(r.region)&&r.at-b.probeAt>=1199&&stable.length>=6&&stable.every(p=>p.route===false)&&gap<=225&&tail<=225&&g.allowed===true&&g.at>=r.at&&s.at>=g.at&&l.at>=s.at&&s.side===r.side&&s.region===r.region&&Number.isSafeInteger(s.serial)&&l.gesture==='hover'&&l.side===r.side&&l.region===r.region,
   key,serial:s.serial,side:r.side,movedCssPx:moved,probeTimes:stable.map(p=>p.at),dwellMs:r.dwellMs,recognizedAt:r.at,allowedAt:g.at,actuatorAt:s.at,sameStationaryProbes:stable.length,maxProbeGapMs:gap,lastProbeGapMs:tail};
}
export function courtesyBodyGate({base,turn,peak,returned,frames,read,readRequestedAt,dwell,overlap}){
 const b=base,all=[b,...frames],active=frames.filter(f=>f.marker),first=active[0],release=active.find(f=>f.marker.phase==='release');
 if(!b||!turn||!peak||!returned||!first||!release||!read||!dwell?.passed)return {passed:false,reason:'missing actual visit/handoff frame'};
 const a=visitBoneDelta(b,peak),z=visitBoneDelta(b,returned),feet=['footL','footR'];
 const rootMm=Math.max(...all.map(f=>visitDist(f.root,b.root)));
 const footMm=Math.max(...all.flatMap(f=>feet.map(k=>visitDist(f.bones[k].slice(12,15),b.bones[k].slice(12,15)))));
 const footDeg=Math.max(...all.flatMap(f=>feet.map(k=>visitAngle(f.bones[k],b.bones[k]))));
 const sameOwner=f=>f.meshEpoch===b.meshEpoch&&Number.isSafeInteger(f.plan.modelEpoch)&&f.plan.modelEpoch===b.plan.modelEpoch&&f.plan.support==='feet'&&f.plan.status==='selected';
 const idle=f=>sameOwner(f)&&f.plan.revision===b.plan.revision&&f.plan.activity==='idle'&&f.plan.object===null&&f.drawn.book===0&&f.drawn.seat===0&&!f.desk&&f.read<.001;
 const planted=f=>f.ground&&f.soles?.valid&&['L','R'].every(k=>f.feet?.[k]?.planted===true&&Math.abs(f.feet[k].y)<.001);
 const token=active.every(f=>f.marker.serial===dwell.serial&&f.marker.side===dwell.side&&f.marker.policy==='regional_contact'&&Number.isSafeInteger(f.marker.policyGeneration)&&f.marker.policyGeneration===first.marker.policyGeneration);
 let starts=0,was=false;for(const f of frames){if(f.marker&&!was)starts++;was=!!f.marker;}
 const visibleProgress=turn.id<peak.id&&turn.marker?.turn>.25&&peak.marker?.bow>.85&&a.hip.mm>5&&a.waist.mm>5&&a.chest.deg>3&&a.head.deg>5&&Math.max(a.wristL.mm,a.wristR.mm)>12;
 const restored=z.hip.mm<=2&&z.waist.mm<=4&&z.chest.mm<=10&&z.head.mm<=20&&Math.max(z.wristL.mm,z.wristR.mm)<=18;
 const returnedMs=returned.t-readRequestedAt,firstDrawMs=first.t-dwell.actuatorAt;
 const ordered=all.every((f,i)=>i===0||f.id>all[i-1].id&&f.stamp>=all[i-1].stamp);
 const readOwner=sameOwner(read)&&read.plan.activity==='read'&&read.plan.object==='book'&&read.read>=.999&&read.drawn.book===11&&read.drawn.seat===0&&!read.marker;
 return {passed:ordered&&token&&starts===1&&all.every(f=>sameOwner(f)&&planted(f)&&f.amount<.01&&!f.other)&&active.every(idle)&&idle(b)&&idle(returned)&&!returned.marker&&rootMm<=2&&footMm<=2&&footDeg<=1&&visibleProgress&&restored&&!overlap&&readOwner&&firstDrawMs>=0&&firstDrawMs<300&&readRequestedAt>=peak.t&&release.t>=readRequestedAt&&returnedMs>0&&returnedMs<1600&&returned.id>release.id&&read.id>returned.id,
   starts,token,rootMm,footMm,footDeg,peakDelta:a,returnedDelta:z,firstDrawMs,returnedMs,readOwner,visibleProgress,restored,ordered,policyGeneration:first.marker.policyGeneration};
}



// Own-fixture only: distinguish a successful ordinary submission from a
// callback with drew=false and from a loop that never called the observer.
function idleSetupPose(p){
 if(!p)return null;
 const a=p.activityPose;
 return {timestampMs:p.timestampMs,locomotion:p.locomotion,root:p.rootPosition,velocity:p.rootVelocity,rootYaw:p.rootYaw,
   activity:a,feet:p.footContacts,route:p.routeSupport?.kind??null,routeActive:p.routeSupport?.active??false,phaseMotion:!!p.phaseMotion,
   floor:!!(p.floorSquatReview||p.matureFloorRest),tactile:p.tactile?.amount??0,courtesy:!!p.qCourtesy,
   checks:{ground:p.locomotion==='ground',slow:p.rootVelocity?.length===3&&Math.hypot(...p.rootVelocity)<.015,quietTouch:(p.tactile?.amount??0)<.005,
     emptyActivity:!!a&&Math.max(...Object.values(a))<.01}};
}
function idleSetupLife(life){
 return life?{revision:life.revision,posture:life.posture,displayPosture:life.display_posture??life.posture,outcome:life.outcome,step:life.step,
   changedAt:life.changed_at,nextAt:life.next_at,motion:life.motion??null,motionSource:life.motion_source??null,lastDecision:life.last_decision??null,
   toy:life.toys?.phase??null,book:life.book,reading:life.reading?.phase??null}:null;
}
export async function checkPassiveLive(h) {
 const live=h.live,results=[],issues=[],sheets=[],events=[],traceEvents=[],probes=[],diagnosticCases=[],win32Controls=[],affectionClips=[];let sample=null,pendingMove=null,lastRequest=null,captureRequest=null,seq=0,draw=null,active=null,probeBusy=false,probeTimer=null,buttonEvents=0,fault=null,lastHover=-Infinity,lastRub=-Infinity;
 const setup=live.qCourtesy?{stages:[],callbacks:0,successes:0,lastCallback:null,firstSuccess:null,lastSuccess:null}:null;
 const box=()=>h.canvas().getBoundingClientRect(),viewport=p=>{const b=box();return [(b.left+p[0]*b.width)/innerWidth,(b.top+p[1]*b.height)/innerHeight];};
 function listener(e){if(e.type!=='pointermove'){buttonEvents++;return;}const b=box(),p=[(e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height],q=e.target===h.canvas()&&p.every(v=>v>=0&&v<1)?h.hit(...p):null;const row={seq:++seq,t:performance.now(),trusted:e.isTrusted,buttons:e.buttons,primary:e.isPrimary,pointerType:e.pointerType,canvas:e.target===h.canvas(),p,client:[e.clientX,e.clientY],identity:identity(q),part:q?.part??null,alpha:q?.alpha??null};events.push(row);if(events.length>2500)events.shift();
  // Publish only the matching trusted event in its actual capture dispatch.
  // An older fixture sample cannot race a real newly received pointermove.
  if(pendingMove&&row.seq>pendingMove.after){
   const delta=Math.hypot((p[0]-pendingMove.p[0])*b.width,(p[1]-pendingMove.p[1])*b.height);
   const observed={seq:row.seq,p:row.p.map(v=>+v.toFixed(4)),deltaPx:+delta.toFixed(2),identity:row.identity,part:row.part,canvas:row.canvas,trusted:row.trusted,primary:row.primary,pointerType:row.pointerType,buttons:row.buttons};
   pendingMove.recent.push(observed);if(pendingMove.recent.length>12)pendingMove.recent.shift();
   // First identify the actual trusted coordinate event, independently of
   // whether the rendered surface moved under it. The real probe sees that
   // actual position; a changed region is a failed stroke, never a missing
   // native event nor an invented hit of the old region.
   if(row.trusted&&row.primary&&row.pointerType==='mouse'&&row.buttons===0&&delta<=3){
    sample={seq:row.seq,viewport:[row.client[0]/innerWidth,row.client[1]/innerHeight]};pendingMove.witness=row;markFixture('fixture-sample',[row.seq,row.identity]);
   }
  }
 }
 for(const t of ['pointermove','pointerdown','pointerup','click','dblclick'])document.addEventListener(t,listener,true);
 const lifecycle=e=>{if(['pointerout','pointerleave','pointerenter'].includes(e.type)&&e.target!==h.canvas())return;if(active?.win32Test&&e.type==='pointerout'&&e.isTrusted&&e.relatedTarget===null)active.departures++;markFixture('dom-'+e.type,[e.isTrusted,e.target===h.canvas(),e.relatedTarget===null?'null':e.relatedTarget===h.canvas()?'canvas':e.relatedTarget?.tagName??'other',e.buttons??null,document.hasFocus(),document.hidden]);};
 if(live.passiveDiagnostic||live.passiveBrowser){for(const t of ['pointerout','pointerleave','pointerenter','visibilitychange'])document.addEventListener(t,lifecycle,true);for(const t of ['blur','focus'])window.addEventListener(t,lifecycle,true);}
 const measure=(p,actualDraw=null)=>{const g=h.rig(),W=actualDraw?g.nodes.map((_,i)=>actualDraw.matrices.subarray(i*16,i*16+16)):evaluatePoseWorldMatrices(g.nodes,p),A=getActivityAnchors(g.nodes,W,p);need(standingReadSupported(p)&&standingReadSoles(g,W)?.valid,'standing read sole witness missing');if(actualDraw)need(actualDraw.activityDraws?.seat===0&&actualDraw.activityDraws.book===11,'actual book draw missing');return {...A,pelvis:readPelvis(g,W),book:readingBookFrame(A,p.activityPose?.read??0)};};
 const eventRecord=e=>{
  if(['rememberRejected','rememberDelta','rememberAccepted','passiveReset','probeBeforePointer','probeAfterPointer','passiveRejected','positionMismatch','detailRejected','passiveSample','routeRejected'].includes(e.kind)){
   if(!active)return;
   const d=active.diag,k=e.kind;d.counts[k]=(d.counts[k]??0)+1;
   if(k==='passiveReset'){
    const r=d.resetReasons[e.reason]??={count:0,withMouse:0};r.count++;r.withMouse+=e.hadMouse?1:0;
   }
   // Bounded relative sequence; no desktop-global coordinates. Preserve first
   // and most recent slices so the causative reset follows an accepted move.
   const entry=[Math.round((e.at??performance.now())-active.start),k,
    k==='passiveReset'?[e.reason,e.hadMouse,e.serial,e.used,e.eventType??null,e.related??null,e.trusted??null,e.buttons??null,e.mouseCanvasId,e.currentCanvasId]:k==='rememberAccepted'?[e.serial,e.used,e.canvasId]:
    k==='probeBeforePointer'?[e.mouse,e.ink,e.controls,e.point,e.delta===null?null:+e.delta.toFixed(2),e.mouseCanvasId,e.currentCanvasId,e.focused,e.hidden]:k==='probeAfterPointer'?[e.mouse]:
    k==='rememberDelta'?[e.prior,e.clientDelta===null?null:+e.clientDelta.toFixed(2),e.screenDelta===null?null:+e.screenDelta.toFixed(2),e.originDelta===null?null:+e.originDelta.toFixed(2),e.originReset]:
    k==='passiveSample'?[e.region,e.side,e.moved,e.result]:k==='routeRejected'?[e.pass,e.controls,e.ignore,e.ink]:k==='passiveRejected'?[e.mouse,e.canvas,e.host?.eligible]:[]];
   if(d.order.length<120)d.order.push(entry);else if(d.tail.length<80)d.tail.push(entry);else{d.tail.shift();d.tail.push(entry);}

   if(k==='rememberDelta'){
    if(e.prior)d.rememberPairs++;if(e.originReset)d.originResets++;
    for(const field of ['clientDelta','screenDelta','originDelta'])if(Number.isFinite(e[field])){const m=d.deltas[field]??={max:0,nonzero:0};m.max=Math.max(m.max,e[field]);m.nonzero+=e[field]>=1?1:0;}
    if(e.prior&&d.relative.length<12)d.relative.push([e.clientDelta,e.screenDelta,e.originDelta,e.originReset].map(v=>typeof v==='number'?+v.toFixed(2):v));
   }else if(k==='passiveSample'){if(e.moved)d.moved++;if(e.result)d.recognized++;d.thresholds[e.region]=e.threshold;}
   else if(k==='passiveRejected'||k==='routeRejected'||k==='rememberRejected'||k==='positionMismatch'||k==='detailRejected'){
    const reason=JSON.stringify(e);d.rejections[reason]=(d.rejections[reason]??0)+1;
   }
   return;
  }
  traceEvents.push({...e});if(active)active.native.push({...e});
 };
 function onDraw(d){
  if(setup){
   setup.callbacks++;setup.lastCallback={drew:d.drew===true,time:d.time,at:performance.now(),pose:d.pose,view:d.view,canvas:d.canvas};
   if(d.drew===true){setup.successes++;setup.lastSuccess=setup.lastCallback;setup.firstSuccess??=setup.lastCallback;}
  }
  if(!d.drew)return;try{
  draw={...d,id:d.view.viewProjection()?.frameId,t:performance.now()};
  if(captureRequest&&!captureRequest.result&&captureRequest.accept(d.pose)){
   const req=captureRequest,pic=snap(d.canvas),pixels=foreground(pic);need(pixels.opaque>=2500&&pixels.ink>=2500,'actual committed '+req.label+' foreground missing '+JSON.stringify(pixels));
   req.result={pic,pixels,id:draw.id,at:draw.t,root:[...d.pose.rootPosition],amount:d.pose.tactile?.amount??0,anchors:req.posture==='read'?measure(d.pose,d.view.readDrawnSurface(d.pose)):null,...(req.visit?{visit:courtesyFrame(d,h.rig())}:{})};
  }
  if(!active)return;const a=active,p=d.pose,t=p.tactile,q=withoutAnatomicalOverlay(p,d.embodiedWitness);
  if(a.visit){observeVisit(a,d);return;}
  if(a.affectionCase){
   const z=p.qAffection;
   if(z&&!a.affectionWas)a.affectionCount++;
   a.affectionWas=!!z;
   if(z){a.affectionPeak=Math.max(a.affectionPeak,z.weight);a.affectionBadSide ||=z.side!==a.key.split(':')[1];
     if(!a.affectionPolicy)a.affectionPolicy={id:z.policy,generation:z.policyGeneration};
     a.affectionBadPolicy ||= z.policy!=='regional_contact'||!Number.isSafeInteger(z.policyGeneration)||z.policyGeneration!==a.affectionPolicy.generation;
   }
   a.affectionFeet&&=p.locomotion==='ground'&&!p.routeSupport?.active&&p.footContacts?.L?.planted===true&&p.footContacts?.R?.planted===true;
   // Bound the capture to the same physically submitted frame. Sample at
   // actual elapsed time, not a new animation tick or an independent redraw.
   if(a.native.some(x=>x.kind==='passiveActuator')&&a.affFrames.length<35&&draw.t-(a.affFrames.at(-1)?.at??0)>=83){
    const actual=d.view.readDrawnSurface(p),W=actual&&h.rig().nodes.map((_,i)=>actual.matrices.subarray(i*16,i*16+16));
    a.affectionSoles&&=!!(W&&standingReadSoles(h.rig(),W)?.valid);
    const pic=snap(d.canvas),pixels=foreground(pic);need(pixels.opaque>=2500&&pixels.ink>=2500,'missing actual Q motion capture');
    a.affFrames.push({pic,pixels,id:draw.id,at:draw.t,phase:z?.phase??null,weight:z?.weight??0});
   }
  }
  if(a.name==='blocked-and-cancelled')a.anyTactile=Math.max(a.anyTactile,t?.amount??0);
  if(a.quiet){
   a.rootMm=Math.max(a.rootMm,1000*Math.hypot(...p.rootPosition.map((v,k)=>v-a.quiet.root[k])));
   if(a.posture==='read'&&q&&(draw.t-(a.measureAt??0)>100)){a.measureAt=draw.t;const actualDraw=d.view.readDrawnSurface(p);need(actualDraw,'actual standing readback missing');const m=measure(p,actualDraw),x=readMeasurementDelta(measure(q),m),actual=readMeasurementDelta(a.quiet.anchors,m);need(x&&actual,'read/book anchors unavailable');for(const k of Object.keys(x)){a.book[k]=Math.max(a.book[k]??0,x[k]);a.actualBook[k]=Math.max(a.actualBook[k]??0,actual[k]);}}
   if(a.posture==='read'){a.readMin=Math.min(a.readMin,p.activityPose?.read??0);a.standingRead&&=standingReadSupported(p);}
  }
  if(!t||[t.region,t.side??null].join(':')!==a.key)return;
  a.amount=Math.max(a.amount,t.amount??0);a.guard=Math.max(a.guard,t.guarded??0);
  if(!a.firstDraw&&a.native.some(x=>x.kind==='passiveActuator')&&(t.amount??0)>.003)a.firstDraw={at:draw.t,id:draw.id,gesture:t.gesture};
  if(!a.firstPic&&(t.amount??0)>.10){a.firstPic=snap(d.canvas);a.firstPicId=draw.id;a.firstGuard=t.guarded??0;}
  if((t.guarded??0)>(a.guardVisual??0)+.02){a.guardVisual=t.guarded;a.guardPic=snap(d.canvas);a.guardPicId=draw.id;}
  if(q){const delta=Math.max(...['headYaw','headPitch','headRoll','chestYaw','chestPitch','armPitchL','armPitchR'].map(k=>Math.abs(deg((p[k]??0)-(q[k]??0)))));
   a.regionalDeg=Math.max(a.regionalDeg,delta);}
  const score=(t.guarded??0)*1.5+(t.amount??0);if(score>a.score){a.score=score;a.peak=snap(d.canvas);a.peakAt=draw.t;a.peakId=draw.id;}
 }catch(e){fault=e;}}
 async function until(fn,ms,label){const t=performance.now();while(!fn()&&performance.now()-t<ms){if(fault)throw fault;await sleep(10);}if(fault)throw fault;need(fn(),label);}
 async function realShot(posture,label,accept=()=>true,visit=false){
  need(!captureRequest,'previous actual draw witness still pending');
  const q={posture,label,accept,visit,result:null};captureRequest=q;
  try{await until(()=>!!q.result,1200,'no next actual committed '+label+' draw');return q.result;}finally{captureRequest=null;}
 }
 async function probe(){if(probeBusy)return;probeBusy=true;const at=performance.now(),p=sample;try{const route=await h.controls.probe(p?.viewport??null);probes.push({at,finished:performance.now(),eventSeq:p?.seq??null,viewport:p?.viewport??null,route});if(probes.length>4000)probes.shift();}catch(e){fault=e;}finally{probeBusy=false;}}
 function markFixture(label,data){if(!live.passiveDiagnostic||!active)return;const d=active.diag,e=[Math.round(performance.now()-active.start),label,data];if(d.order.length<120)d.order.push(e);else if(d.tail.length<80)d.tail.push(e);else{d.tail.shift();d.tail.push(e);}}
 function actualSkin(p,key){const q=h.hit(...p);return identity(q)===key&&q?.alpha>100;}
 async function move(p,key=null,win32=false){
  need(!pendingMove,'prior expected native move still pending');
  const browser=live.passiveBrowser&&!win32,action=browser?'browser-move':'move',v=viewport(p),ticket={after:seq,p,key,action,witness:null,recent:[],receipt:null};
  lastRequest={action,p,key,status:'preflight'};
  if(key&&!actualSkin(p,key)){
   const q=h.hit(...p);lastRequest={...lastRequest,status:'planned-surface-moved-before-dispatch',actual:identity(q),part:q?.part??null};
   throw Error('planned actual same-region skin moved before native dispatch');
  }
  pendingMove=ticket;markFixture('fixture-post',[key,action]);
  let ev;
  try{
   const r=await h.invoke('verify_anatomical_mouse',{action,point:v});
   ticket.receipt=r?{action:r.action,class:r.class,completed:r.completed??null,posted:r.posted??null,cssViewport:r.cssViewport??null,cssClient:r.cssClient??null}:null;
   if(browser)need(r?.completed&&r.action===action&&r.class==='CoreWebView2.local'&&Math.abs(r.cssViewport[0]-innerWidth)<=3&&Math.abs(r.cssViewport[1]-innerHeight)<=3&&Math.hypot(r.cssClient[0]-v[0]*innerWidth,r.cssClient[1]-v[1]*innerHeight)<=3,'owned local browser move/actual CSS chart not established '+JSON.stringify(r));
   else need(r?.posted&&r.action==='move'&&r.class==='Chrome_RenderWidgetHostHWND','own child motion not posted');
   await until(()=>!!ticket.witness,420,'no fresh coordinate-matched trusted mousemove');ev=ticket.witness;
   need(sample?.seq===ev.seq,'matched trusted event did not own the current fixture sample');
  }catch(e){lastRequest={action,p,key,status:'native-or-coordinate-witness-failed',receipt:ticket.receipt,recent:ticket.recent};throw e;}
  finally{pendingMove=null;}
  const sameRegion=!key||ev.canvas&&ev.identity===key;
  let hitProbe;
  try{
   await until(()=>{hitProbe=probes.find(q=>q.eventSeq===ev.seq&&(!sameRegion||q.route===(key?false:true)));return !!hitProbe;},420,'no normal probe readback for matched native move');
  }catch(e){lastRequest={action,p,key,status:'probe-witness-failed',actual:ev.identity,part:ev.part,receipt:ticket.receipt,recent:ticket.recent};throw e;}
  lastRequest={action,p,key,status:sameRegion?'paired':'coordinate-matched-off-surface',actual:ev.identity,part:ev.part,route:hitProbe.route,receipt:ticket.receipt,recent:ticket.recent};
  if(active)active.moves.push({...ev,probeAt:hitProbe.at,probeRoute:hitProbe.route,receipt:ticket.receipt});markFixture('fixture-paired-probe',[ev.seq,hitProbe.route]);
  if(!sameRegion)throw Error('coordinate-matched trusted move reached different actual skin: '+JSON.stringify({want:key,got:ev.identity,part:ev.part,p,route:hitProbe.route}));
  await sleep(Math.max(0,65-(performance.now()-ev.t)));return ev;
 }
 function findChord(posture,affectionSide=null){
  const b=box(),step=3,xs=Array.from({length:Math.floor((b.width-8)/step)},(_,i)=>(4+i*step)/b.width),ys=Array.from({length:Math.floor((b.height-8)/step)},(_,i)=>(4+i*step)/b.height);
  const rows=ys.map(y=>h.hitRow(xs,y));
  // A held book keeps its forearms and hands in the existing fixed support
  // chain. Prefer real exposed sleeve/hand over a moving fringe while reading;
  // cranial regions remain eligible if no stable reachable patch fits.
  const kinds=affectionSide?['hair','crown']:posture==='read'?['sleeve','hand','torso','hair','face','crown']:['torso','hair','face','crown'];
  const dirs=[[1,0],[0,1],[1,1],[1,-1]],candidates=[],coverage={};
  const at=(x,y)=>rows[y]?.[x],xy=(x,y)=>[xs[x],ys[y]];
  for(const margin of [2,1]){
   const core=rows.map((row,y)=>row.map((q,x)=>{
    const key=identity(q);if(!kinds.includes(q?.detail?.region)||affectionSide&&q?.detail?.side!==affectionSide||!key||!(q.alpha>100))return null;
    for(let j=-margin;j<=margin;j++)for(let i=-margin;i<=margin;i++){const r=at(x+i,y+j);if(!(r?.alpha>100)||identity(r)!==key)return null;}
    return key;
   }));
   const valid=(x,y,key)=>core[y]?.[x]===key;
   for(const [dx,dy] of dirs)for(let y=1;y<ys.length-1;y++)for(let x=1;x<xs.length-1;x++){
    const q=at(x,y),key=core[y]?.[x];if(!key||valid(x-dx,y-dy,key))continue;
    const run=[];let i=x,j=y;while(valid(i,j,key)){run.push(xy(i,j));i+=dx;j+=dy;}
    if(run.length<5)continue;
    const from=run[1],to=run[run.length-2],length=Math.hypot((to[0]-from[0])*b.width,(to[1]-from[1])*b.height);
    const tag=key+'@'+margin*step;coverage[tag]=Math.max(coverage[tag]??0,length);
    candidates.push({key,detail:q.detail,from,to,length,marginPx:margin*step});
   }
  }
  candidates.sort((a,b)=>b.length-a.length);
  for(const kind of kinds)for(const marginPx of [6,3])for(const a of candidates.filter(q=>q.detail.region===kind&&q.marginPx===marginPx).slice(0,12)){
   const {from,to,detail,length}=a,raw=Array.from({length:5},(_,i)=>[from[0]+(to[0]-from[0])*i/4,from[1]+(to[1]-from[1])*i/4]);
   const estimates=[raw[0],raw[2],raw[4]].map(p=>h.controls.passiveThresholdAt(p,detail));
   const threshold=Math.max(...estimates.map(q=>q.threshold));
   if(length<threshold*1.35+4)continue;
   // Use the central sufficiently long portion, not the outermost tips of a
   // long material chord. Actual detector threshold remains unchanged.
   const ratio=Math.min(1,(threshold*2.5+6)/length),center=raw[2];
   const points=raw.map(p=>center.map((c,k)=>c+(p[k]-c)*ratio));
   const checked=[points[0],points[2],points[4]].map(p=>h.controls.passiveThresholdAt(p,detail)),realThreshold=Math.max(...checked.map(q=>q.threshold));
   if(length*ratio>=realThreshold*1.35+4&&points.every(p=>actualSkin(p,a.key)))return {...a,points,length:length*ratio,threshold:realThreshold,span:Math.max(...checked.map(q=>q.span)),coverage};
  }
  throw Error('no actual normal-size sufficiently interior same-side chord '+posture+' coverage '+JSON.stringify(coverage));
 }
 function otherSkin(ch){const b=box();for(let y=.13;y<.85;y+=.035){const xs=Array.from({length:20},(_,i)=>.2+i*.03),hits=h.hitRow(xs,y);for(let i=0;i<xs.length;i++){const p=[xs[i],y],k=identity(hits[i]);if(k&&hits[i].detail.region!==ch.detail.region&&hits[i].alpha>100&&Math.hypot((p[0]-ch.from[0])*b.width,(p[1]-ch.from[1])*b.height)>30)return {p,key:k};}}throw Error('no separate visible skin for one-way negative');}
 function blank(){for(const p of [[.03,.05],[.97,.05],[.03,.95],[.97,.95]])if(h.hit(...p).part===null&&(!events.length||Math.hypot((events.at(-1).p[0]-p[0])*box().width,(events.at(-1).p[1]-p[1])*box().height)>10))return p;throw Error('no transparent own corner');}
 async function away(){await move(blank());h.controls.cancelInput('fixture-away');sample=null;await sleep(410);}
 async function start(form,posture,name,key,visit=false){const before=(await h.invoke('desktop_status')).chat;need(before?.world_state,'missing owned state');const ownerBefore=before.world_state.life.display_posture??before.world_state.life.posture;need(ownerBefore===posture,'life owner changed before independent '+name+': '+ownerBefore);const quietShot=await realShot(posture,'quiet',p=>(p.tactile?.amount??0)<.005&&!p.qCourtesy,visit);const a={form,posture,name,key,ownerBefore,opportunities:[],anyTactile:0,start:performance.now(),before,beforeTrace:{...h.trace},native:[],moves:[],reprojections:[],amount:0,guard:0,regionalDeg:0,rootMm:0,diag:{counts:{},deltas:{},rememberPairs:0,originResets:0,moved:0,recognized:0,relative:[],thresholds:{},rejections:{},resetReasons:{},order:[],tail:[]},book:{},actualBook:{},readMin:1,standingRead:true,score:0,quiet:quietShot,probeStart:probes.length};active=a;return a;}
 async function finish(a,expected,visual=false,blockedNative=0){const recovery=await realShot(a.posture,'recovery',p=>!visual||(p.tactile?.amount??0)<.01);active=null;const after=(await h.invoke('desktop_status')).chat,c=counts(a.beforeTrace,h.trace),acts=a.native.filter(x=>x.kind==='passiveActuator'),asks=a.native.filter(x=>x.kind==='passiveRecognized'),permissions=a.native.filter(x=>x.kind==='passivePermission');
  const ledger=same(a.before.world_state.interactions,after.world_state.interactions)&&same(a.before.messages,after.messages)&&a.before.world_state.mood===after.world_state.mood,bookUnchanged=a.posture!=='read'||same(a.before.world_state.life.reading?.book,after.world_state.life.reading?.book),ownerAfter=after.world_state.life.display_posture??after.world_state.life.posture,ownerStable=a.ownerBefore===a.posture&&ownerAfter===a.posture;
  const framePics=visual&&a.peak?[a.quiet.pic,a.firstPic??a.peak,a.guardPic??a.peak,recovery.pic]:null;
  const frameIds=framePics?[a.quiet.id,a.firstPicId??a.peakId,a.guardPicId??a.peakId,recovery.id]:null;
  const framePixels=framePics?.map(foreground)??null,validPictures=!visual||!!(framePixels&&framePixels.every(p=>p.opaque>=2500&&p.ink>=2500)&&frameIds[0]<frameIds[1]&&frameIds[1]<=frameIds[2]&&frameIds[2]<frameIds[3]);
  const pixels=a.peak&&validPictures?changed(a.quiet.pic,a.peak):0,firstAct=acts[0]?.at,firstDrawMs=a.firstDraw&&Number.isFinite(firstAct)?a.firstDraw.at-firstAct:null,guardPixels=a.firstPic&&a.guardPic&&validPictures?changed(a.firstPic,a.guardPic):0,final=recovery.amount,passed=validPictures&&ledger&&bookUnchanged&&ownerStable&&(a.name!=='blocked-and-cancelled'||a.anyTactile<.01)&&buttonEvents===0&&a.rootMm<=2&&c.attempts===0&&c.receipts===0&&c.accepted===0&&c.bubbleRequests===0&&c.dragRequests===0&&c.passive===expected&&acts.length===expected&&asks.length===expected+blockedNative&&permissions.filter(x=>x.allowed).length===expected&&permissions.filter(x=>!x.allowed).length===blockedNative&&(!visual||a.amount>.025&&a.regionalDeg>.15&&pixels>=12&&final<.01&&firstDrawMs!==null&&firstDrawMs>=0&&firstDrawMs<300)&&
   (a.posture!=='read'||a.readMin>=.999&&a.standingRead&&Object.keys(a.book).length>0&&a.book.hand<=3&&a.book.pelvis<=.5&&a.book.bookSpine<=3&&a.book.bookWidth<=3&&a.book.bookLocal<=3&&a.actualBook.hand<=3&&a.actualBook.pelvis<=.5&&a.actualBook.bookSpine<=3&&a.actualBook.bookWidth<=3&&a.actualBook.bookLocal<=3);
  const row={form:a.form,posture:a.posture,name:a.name,key:a.key,chord:a.chord??null,reprojections:a.reprojections,expected,blockedNative,counts:c,ledger,bookUnchanged,ownerStable,ownerBefore:a.ownerBefore,ownerAfter,ownerWindow:{revision:a.before.world_state.life.revision,changedAt:a.before.world_state.life.changed_at,nextAt:a.before.world_state.life.next_at},opportunities:a.opportunities,anyTactile:a.anyTactile,rootMm:a.rootMm,book:a.book,actualBook:a.actualBook,moodBefore:a.before.world_state.mood,moodAfter:after.world_state.mood,readMin:a.readMin,standingRead:a.standingRead,moves:a.moves.map(e=>[e.seq,Math.round(e.t-a.start),e.p.map(v=>+v.toFixed(4)),e.identity,e.trusted,e.buttons,Math.round(e.probeAt-a.start),e.probeRoute]),native:a.native.map(e=>({...e,at:Math.round(e.at-a.start)})),amount:a.amount,guard:a.guard,regionalDeg:a.regionalDeg,pixels,firstDrawMs,guardPixels,firstGuard:a.firstGuard??0,final,probeCount:probes.length-a.probeStart,quietId:a.quiet.id,peakId:a.peakId,frameIds,framePixels,recoveryId:recovery.id,passed};
  results.push(row);if(!passed)issues.push({form:a.form,name:a.name,reason:'passive receipt / actual body / owner gate',actual:{counts:row.counts,amount:row.amount,guard:row.guard,regionalDeg:row.regionalDeg,pixels:row.pixels,book:row.book}});
  if(visual&&framePics&&validPictures)sheets.push({form:a.form,name:a.name,pics:framePics,frameIds,framePixels});return row;
 }
 async function quiet(posture){await until(()=>draw?.pose?.locomotion==='ground'&&Math.hypot(...draw.pose.rootVelocity)<.015&&(draw.pose.tactile?.amount??0)<.005&&(posture==='read'?standingReadSupported(draw.pose):Math.max(...Object.values(draw.pose.activityPose))<.01),9000,'ordinary settled '+posture);}
 // Each independent idle experiment starts from the same real menu owner after
 // waiting for its global gesture cooldown. No renewal during an input bout:
 // a real transition or loss of permission inside the measured bout still fails.
 async function beginIdleCase(){
  const o=await h.posture('idle');need((o?.display_posture??o?.posture)==='idle'&&Number.isFinite(o.next_at)&&o.next_at-o.changed_at>=20,'ordinary standing owner did not grant the bounded experiment');
  await live.refreshLife();await quiet('idle');
 }
 const permission=()=>h.invoke('desktop_passive_attention');
 const care=(blocked,typing=false)=>h.invoke('care_tick',{signal:{app_category:'other',continuous_typing_secs:typing?600:0,dnd_active:blocked,fullscreen_active:false,privacy_paused:false}});
 async function sweep(chord,legs=10,stop=null){
  let points=chord.points.map(p=>p.slice()),current=points[0],shift=[0,0];
  await move(current,chord.key);
  if(stop&&await stop())return true;
  for(let k=0;k<legs;k++){
   if(stop&&await stop())return true;
   // In a moving material patch, re-anchor only at an actual reversal, with
   // at most six CSS pixels total translation of this same-side stroke. The
   // current real pointer must still be on the same material. If the patch
   // leaves the pointer, report leave rather than manufacture a continuation.
   if(!actualSkin(current,chord.key)){const q=h.hit(...current);lastRequest={status:'surface-moved-away-from-stationary-actual-pointer',key:chord.key,actual:identity(q),part:q?.part??null,p:current};throw Error('actual same-region surface moved away before next reversal');}
   if(!points.every(p=>actualSkin(p,chord.key))){
    const b=box(),options=[[3,0],[-3,0],[0,3],[0,-3],[3,3],[3,-3],[-3,3],[-3,-3],[6,0],[-6,0],[0,6],[0,-6]];
    let candidate=null;
    for(const d of options){if(Math.hypot(shift[0]+d[0],shift[1]+d[1])>6.01)continue;const p=points.map(v=>[v[0]+d[0]/b.width,v[1]+d[1]/b.height]);const next=k%2?p[p.length-2]:p[1];
     if(p.every(v=>actualSkin(v,chord.key))&&[.25,.5,.75].every(q=>actualSkin(current.map((v,i)=>v+(next[i]-v)*q),chord.key))){candidate={p,d};break;}}
    if(!candidate){lastRequest={status:'no-safe-same-region-reversal-reprojection',key:chord.key,p:current,shift};throw Error('no safe same-region reversal after measured skin motion');}
    points=candidate.p;shift=shift.map((v,i)=>v+candidate.d[i]);if(active)active.reprojections.push({leg:k,deltaPx:candidate.d,totalPx:shift.slice(),key:chord.key});
   }
   const path=k%2?[...points].reverse():points;
   for(const p of path.slice(1)){if(stop&&await stop())return true;await move(p,chord.key);current=p;if(stop&&await stop())return true;}
  }
  return false;
 }
 // Two independent permission opportunities. A recognized, denied rub is
 // complete at the native receipt; there is nothing to continue or replay.
 // After care-context changes, the next trajectory starts from freshly drawn
 // actual skin rather than retaining an obsolete, differently shaped chord.
 async function blockedCase(form){
  await sleep(Math.max(0,8100-(performance.now()-lastRub)));await beginIdleCase();
  await care(false,true);need(await permission()===false,'native busy permission did not deny');await live.refreshLife();await quiet('idle');
  const ch=findChord('idle'),a=await start(form,'idle','blocked-and-cancelled',ch.key);
  a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx};
  const busy={phase:'busy-native-denial',key:ch.key,chord:a.chord,permission:false,startMs:0,moveStart:a.moves.length};a.opportunities.push(busy);
  const stopOnDenied=async()=>{
   const recognized=a.native.find(e=>e.kind==='passiveRecognized');
   if(!recognized)return false;
   need(recognized.gesture==='rub'&&recognized.region===ch.detail.region&&recognized.side===ch.detail.side,'unexpected busy gesture identity');
   await until(()=>a.native.some(e=>e.kind==='passivePermission'),350,'recognized busy gesture lacked native receipt');
   const reply=a.native.find(e=>e.kind==='passivePermission');need(reply.allowed===false&&!a.native.some(e=>e.kind==='passiveActuator'),'busy gesture was not denied');
   busy.recognizedMs=Math.round(recognized.at-a.start);busy.deniedMs=Math.round(reply.at-a.start);lastRub=recognized.at;
   return true;
  };
  need(await sweep(ch,6,stopOnDenied),'busy gesture did not reach its denied native permission');
  busy.moves=a.moves.length-busy.moveStart;busy.stoppedAtDenial=true;await away();h.controls.cancelInput('fixture-busy-leave');
  await care(true);need(await permission()===false,'native privacy did not deny');await live.refreshLife();await quiet('idle');
  const fresh=findChord('idle'),dnd={phase:'privacy-cancel',key:fresh.key,chord:{length:fresh.length,threshold:fresh.threshold,span:fresh.span,marginPx:fresh.marginPx},permission:false,startMs:Math.round(performance.now()-a.start),moveStart:a.moves.length};a.opportunities.push(dnd);
  // Fresh short actual same-surface sweep, then deliberately leave to another
  // visible anatomical region. A real moving edge that leaves before the
  // requested next point is also a cancellation, not a continued old bout.
  for(const p of [fresh.points[1],fresh.points[3],fresh.points[1],fresh.points[3]]){
   if(!actualSkin(p,fresh.key)){const q=h.hit(...p);dnd.cancelledAt={kind:'preflight-surface-changed',actual:identity(q),part:q?.part??null};break;}
   try{await move(p,fresh.key);}catch(error){if(lastRequest?.status!=='coordinate-matched-off-surface')throw error;dnd.cancelledAt={kind:'actual-trusted-off-surface',actual:lastRequest.actual,part:lastRequest.part};break;}
  }
  need(a.moves.length>dnd.moveStart,'privacy control lacked a fresh actual paired move');
  if(!dnd.cancelledAt){const other=otherSkin(fresh);await move(other.p,other.key);dnd.cancelledAt={kind:'actual-trusted-cross-region',actual:other.key};}
  dnd.moves=a.moves.length-dnd.moveStart;
  dnd.nativeDenied=a.native.filter(e=>e.kind==='passivePermission'&&!e.allowed&&e.at>=a.start+dnd.startMs).length;
  need(dnd.nativeDenied<=1,'unexpected extra privacy recognition');
  h.controls.cancelInput('fixture-privacy-cancel');
  const beforeRestore=seq;await care(false);await live.refreshLife();need(await permission(),'native privacy did not restore');await sleep(1500);
  dnd.restoredPermission=true;dnd.freshMovesAfterRestore=seq-beforeRestore;
  // No new trusted move is dispatched after the cancellation; ambient events,
  // if present, must not stand in for a fresh accepted gesture.
  const row=await finish(a,0,false,1+dnd.nativeDenied);await away();return row;
 }
 async function readingCase(form){
  await sleep(Math.max(0,8100-(performance.now()-lastRub)));await h.posture('read');await live.refreshLife();await quiet('read');
  const ch=findChord('read'),a=await start(form,'read','reading-stroke-bout',ch.key);a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx};
  await sweep(ch);lastRub=performance.now();await away();await sleep(2000);return finish(a,3,true);
 }
 async function win32Departure(form){
  if(!live.passiveBrowser)return;
  const ch=findChord('idle'),a=await start(form,'idle','win32-departure-negative',ch.key);a.win32Test=true;a.departures=0;
  await move(ch.points[1],ch.key,true);await move(ch.points[2],ch.key,true);await sleep(1450);
  const c=counts(a.beforeTrace,h.trace),after=(await h.invoke('desktop_status')).chat,ledger=same(a.before.world_state.interactions,after.world_state.interactions)&&same(a.before.messages,after.messages)&&a.before.world_state.mood===after.world_state.mood;
  const passed=a.departures>=2&&a.moves.length===2&&a.amount===0&&c.passive===0&&c.attempts===0&&c.receipts===0&&c.accepted===0&&buttonEvents===0&&ledger&&a.native.filter(e=>e.kind==='passiveRecognized'||e.kind==='passiveActuator').length===0;
  win32Controls.push({form,key:ch.key,departures:a.departures,actualTrustedMoves:a.moves.length,counts:c,ledger,passiveAmount:a.amount,passed});
  if(!passed)issues.push({form,name:a.name,reason:'Win32 departure rejection not reproduced'});
  active=null;h.controls.cancelInput('fixture-win32-leave');sample=null;await away();await quiet('idle');
 }

 // Probe only this already-rendered skin. Pick a real interior point with
 // another point on the same side at least 8 CSS px away (no reversal/rub).
 function visitPair(){
  const b=box(),step=3,xs=Array.from({length:Math.floor((b.width-8)/step)},(_,i)=>(4+i*step)/b.width),ys=Array.from({length:Math.floor((b.height-8)/step)},(_,i)=>(4+i*step)/b.height);
  const rows=ys.map(y=>h.hitRow(xs,y)),at=(x,y)=>rows[y]?.[x],valid=q=>q?.alpha>100&&['shoulder','sleeve','torso'].includes(q.detail?.region)&&['L','R'].includes(q.detail?.side);
  const matches=(x,y,key)=>valid(at(x,y))&&identity(at(x,y))===key;
  const margin=(x,y,key,r)=>{for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++)if(!matches(x+i,y+j,key))return false;return true;};
  for(const r of [3,2,1])for(let y=r;y<ys.length-r;y++)for(let x=r;x<xs.length-r;x++){
   const q=at(x,y);if(!valid(q))continue;const key=identity(q);if(!margin(x,y,key,r))continue;
   for(const [dx,dy]of [[4,0],[-4,0],[0,4],[0,-4],[3,3],[-3,3],[3,-3],[-3,-3],[3,0],[-3,0],[0,3],[0,-3]]){
    const i=x+dx,j=y+dy;if(!margin(i,j,key,1))continue;
    if(![.25,.5,.75].every(t=>matches(Math.round(x+dx*t),Math.round(y+dy*t),key)))continue;
    const points=[[xs[i],ys[j]],[xs[x],ys[y]]];if(points.every(p=>actualSkin(p,key)))return {key,points,marginCssPx:r*step};
   }
  }
  throw Error('no genuinely sided visible Q shoulder/sleeve/torso dwell patch');
 }
 function observeVisit(a,d){
  const v=a.visit,p=d.pose,z=p.qCourtesy,shown=d.view.activityDrawReceipt(p);
  if(z||v.seen){need(shown&&shown.plan===p.activityPlan,'actual courtesy activity owner missing');
   if(v.view!==d.view||v.canvas!==d.canvas)throw Error('courtesy renderer/canvas replaced');
   if(z&&(shown.object==='book'||p.activityPose.read>=.001))v.overlap=true;
   const stage=z?.phase??'clear',transition=stage!==v.previous;v.previous=stage;
   if(z)v.seen=true;
   if(v.seen&&(transition||draw.t-v.lastAt>=72)&&v.frames.length<100){
    const f=courtesyFrame(d,h.rig());v.lastAt=draw.t;v.frames.push(f);
    if(!z&&!v.returned){const pic=snap(d.canvas);v.returned={visit:f,pic,pixels:foreground(pic),id:f.id,at:f.t};}
   }
   if(!z&&shown.object==='book'&&!v.firstBook)v.firstBook=courtesyFrame(d,h.rig());
  }
 }
 async function courtesyCase(){
  need(live.passiveBrowser&&!live.passiveDiagnostic&&!live.qAffection&&isMatureRoundedFamilyProfile(live.verifiedReadProfile),'exact private native courtesy browser lane only');
  // runGestures already revoked positional autonomy with permit(false).
  // Passive permission is independent of movement, and enabling it on this
  // QA lane would cause desktop_life's verify_autonomy_due scheduler branch.
  live.stop();sample=null;draw=null;await h.switchForm('chibi');
  setup.stages.push({name:'form',pose:idleSetupPose(h.pose()),nav:live.navState?.()});
  await live.placeGround();setup.stages.push({name:'ground',pose:idleSetupPose(h.pose()),nav:live.navState?.()});
  const menu=await h.posture('idle');setup.stages.push({name:'idle-menu',life:idleSetupLife(menu),pose:idleSetupPose(h.pose()),nav:live.navState?.()});
  const polled=await live.refreshLife();setup.stages.push({name:'poll',life:idleSetupLife(polled),pose:idleSetupPose(h.pose()),nav:live.navState?.()});
  live.start(onDraw,eventRecord);probeTimer=setInterval(probe,45);
  await quiet('idle');need(await permission(),'native passive visit permission blocked');
  // Clear the already-aligned fixture input; never manufacture a movement
  // sample. The two real native moves below alone establish the hover.
  await away();await quiet('idle');await until(()=>draw?.pose?.locomotion==='ground'&&Math.hypot(...draw.pose.rootVelocity)<.008&&Math.abs(draw.pose.navigation?.yawRate??0)<.035&&!draw.pose.routeSupport?.active&&!draw.pose.tactile&&['L','R'].every(k=>draw.pose.footContacts?.[k]?.planted),5000,'ordinary Q fully settled for actual visit');
  const ch=visitPair(),a=await start('chibi','idle','real-sided-courtesy-then-read',ch.key,true);
  a.visit={view:draw.view,canvas:draw.canvas,frames:[],lastAt:-Infinity,seen:false,previous:null,overlap:false,returned:null,firstBook:null};
  const v=a.visit;
  need(a.quiet.visit.plan.activity==='idle'&&a.quiet.visit.plan.support==='feet'&&a.quiet.visit.plan.status==='selected'&&a.quiet.visit.plan.object===null,'actual initial idle feet owner not ready');
  a.chord={points:ch.points,marginCssPx:ch.marginCssPx};await move(ch.points[0],ch.key);await move(ch.points[1],ch.key);
  const finalSeq=seq;await until(()=>a.native.some(x=>x.kind==='passiveRecognized'),2000,'actual stable sided dwell not recognized');
  await until(()=>a.native.some(x=>x.kind==='passiveActuator'),500,'actual visit lacked native permission / actuator');
  const dwell=courtesyDwell(a.moves,probes,a.native);
  need(dwell.passed&&seq===finalSeq,'actual same-side stationary dwell / accepted visit gate '+JSON.stringify(dwell));
  const turn=await realShot('idle','actual turning courtesy',p=>p.qCourtesy?.turn>.30&&p.qCourtesy.turn<.90,true);
  const peak=await realShot('idle','actual full-body bow',p=>p.qCourtesy?.bow>.86,true);
  const during=(await h.invoke('desktop_status')).chat;
  const ledger=same(a.before.world_state.interactions,during.world_state.interactions)&&same(a.before.messages,during.messages)&&a.before.world_state.mood===during.world_state.mood;
  need(a.before.world_state.form==='q'&&during.world_state.form==='q'&&h.form()==='chibi','world or renderer changed Q form during the visit');
  need(ledger,'passive visit changed relationship/chat');
  need(seq===finalSeq,'additional pointer move during passive visit');
  // Same ordinary menu function, no second owner, and no pointer trick to
  // cancel. The live courtesy must explicitly release before book ownership.
  const requestedAt=performance.now(),readPromise=h.posture('read');
  const life=await readPromise;need((life?.display_posture??life?.posture)==='read','actual read menu receipt rejected');
  await until(()=>v.returned&&v.firstBook,3000,'no actual release-before-book draw');
  await quiet('read');const held=await realShot('read','actual supported book',p=>standingReadSupported(p)&&!p.qCourtesy,true);const heldState=(await h.invoke('desktop_status')).chat;
  await sleep(700);const heldAfter=await realShot('read','actual book remains owned',p=>standingReadSupported(p)&&!p.qCourtesy,true);
  const after=(await h.invoke('desktop_status')).chat,c=counts(a.beforeTrace,h.trace);
  const unchanged=same(a.before.world_state.interactions,after.world_state.interactions)&&same(a.before.messages,after.messages)&&same(heldState.world_state.life.reading?.book,after.world_state.life.reading?.book);
  const heldDelta=readMeasurementDelta(held.anchors,heldAfter.anchors),body=courtesyBodyGate({base:a.quiet.visit,turn:turn.visit,peak:peak.visit,returned:v.returned.visit,frames:v.frames,read:held.visit,readRequestedAt:requestedAt,dwell,overlap:v.overlap});
  const captures=[a.quiet,turn,peak,v.returned],pixels=changed(a.quiet.pic,peak.pic);
  const reading={receipt:{posture:life.display_posture??life.posture,revision:life.revision},firstBook:v.firstBook,held:held.visit,after:heldAfter.visit,delta:heldDelta,stable:!!(heldDelta&&heldDelta.hand<=3&&heldDelta.pelvis<=.5&&heldDelta.bookSpine<=3&&heldDelta.bookWidth<=3&&heldDelta.bookLocal<=3&&heldAfter.visit.plan.activity==='read'&&heldAfter.visit.plan.object==='book'&&heldAfter.visit.drawn.book===11&&heldAfter.visit.drawn.seat===0&&heldAfter.visit.id>held.visit.id&&held.visit.id>=v.firstBook.id&&v.firstBook.id>v.returned.id&&v.firstBook.t>=v.returned.at&&!heldAfter.visit.marker)};
  const row={name:a.name,form:a.form,key:ch.key,dwell,body,ledger,unchanged,counts:c,reading,quiet:a.quiet.visit,turn:turn.visit,peak:peak.visit,returned:v.returned.visit,sampleFields:['id','stamp','t','meshEpoch','serial','phase','turn','bow','activity','revision','book','seat','soleLmm','soleRmm','rootMm','boneDeltaMmDegInOrder'],boneOrder:Object.keys(courtesyNames),frames:v.frames.map(f=>{const d=visitBoneDelta(a.quiet.visit,f),n=x=>+x.toFixed(3);return [f.id,f.stamp,f.t,f.meshEpoch,f.marker?.serial??null,f.marker?.phase??null,f.marker?.turn??null,f.marker?.bow??null,f.plan.activity,f.plan.revision,f.drawn.book,f.drawn.seat,f.soles?.L??null,f.soles?.R??null,n(visitDist(a.quiet.visit.root,f.root)),Object.values(d).map(x=>[n(x.mm),n(x.deg)])];}),moves:a.moves.map(m=>({seq:m.seq,t:m.t,client:m.client,p:m.p,identity:m.identity,alpha:m.alpha,probeAt:m.probeAt,route:m.probeRoute,receipt:m.receipt,trusted:m.trusted,buttons:m.buttons})),native:a.native,changedPixels:pixels};
  row.passed=dwell.passed&&body.passed&&ledger&&unchanged&&reading.stable&&heldState.world_state.life.reading?.book!=null&&pixels>=30&&seq===finalSeq&&buttonEvents===0&&c.passive===1&&['attempts','receipts','accepted','bubbleRequests','dragRequests'].every(k=>c[k]===0)&&a.native.filter(e=>e.kind==='socialVisitActuator').length===1&&a.native.filter(e=>e.kind==='passiveRecognized').length===1;
  results.push(row);active=null;clearInterval(probeTimer);probeTimer=null;live.stop();
  const w=captures[0].pic.width,ht=captures[0].pic.height,sheet=document.createElement('canvas');sheet.width=w*2;sheet.height=(ht+26)*2;const ctx=sheet.getContext('2d');ctx.fillStyle='#edf2f8';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.font='14px sans-serif';ctx.fillStyle='#152337';
  captures.forEach((f,i)=>{need(f.pic.width===w&&f.pic.height===ht&&f.pixels.opaque>=2500,'actual normal-size courtesy tile missing');const x=(i%2)*w,y=Math.floor(i/2)*(ht+26);ctx.fillText(['quiet','turn','bow','released before book'][i]+' #'+f.id,x+5,y+18);ctx.drawImage(f.pic,x,y+26);});
  const blob=await new Promise(ok=>sheet.toBlob(ok,'image/png'));need(blob&&blob.size<8e6,'bounded actual four-panel witness');
  await h.invoke('desktop_pose_sheet',{kind:'anatomical_live_chibi',png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  const capture={panel:[w,ht],rows:2,cols:2,bytes:blob.size,frameIds:captures.map(f=>f.id),foreground:captures.map(f=>f.pixels)};
  return {scope:'own private CoreWebView2 software mouse movement, ordinary native passive permission, actual successful draws and matrix readback; no physical system cursor, button, chat or displayed-FPS claim',qCourtesy:true,inputMode:'native-webview2-local-move',buttonEvents,results,issues,capture,passed:row.passed&&issues.length===0};
 }



 async function affectionCase(side,posture){
  await sleep(Math.max(0,8100-(performance.now()-lastRub)));await h.posture(posture);await live.refreshLife();await quiet(posture);
  const ch=findChord(posture,side),a=await start('chibi',posture,'Q-head-rub-'+side+'-'+posture,ch.key);
  a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx};a.affectionCase=true;a.affectionCount=0;a.affectionPeak=0;a.affectionFeet=true;a.affectionSoles=true;a.affectionBadSide=false;a.affectionBadPolicy=false;a.affectionPolicy=null;
  a.affFrames=[{pic:a.quiet.pic,pixels:foreground(a.quiet.pic),id:a.quiet.id,at:a.quiet.at,phase:'quiet',weight:0}];
  const stop=async()=>{
   const r=a.native.find(x=>x.kind==='passiveRecognized');if(!r)return false;
   need(r.gesture==='rub'&&r.region===ch.detail.region&&r.side===side&&r.dwellMs>=220&&r.tempo<=.65,'no genuinely gentle confirmed head rub');
   await until(()=>a.native.some(x=>x.kind==='passiveActuator'),500,'gentle actual rub lacked native permission and actuator');
   return true;
  };
  need(await sweep(ch,9,stop),'actual sided head rub not recognized');lastRub=performance.now();await away();
  if(posture==='idle'){
   const peak=await realShot('idle','Q actual relaxed peak',p=>p.qAffection?.side===side&&p.qAffection.weight>.85);
   a.guardPic=peak.pic;a.guardPicId=peak.id;
   need(a.affectionCount===1&&!a.affectionBadSide&&!a.affectionBadPolicy&&a.affectionPolicy?.id==='regional_contact'&&a.affectionPeak>.85,'not one confirmed sided Q phrase');
  }
  await sleep(1800);
  const rest=await realShot(posture,'Q actual release',p=>!p.qAffection&&(p.tactile?.amount??0)<.01);
  a.affFrames.push({pic:rest.pic,pixels:foreground(rest.pic),id:rest.id,at:rest.at,phase:'recovered',weight:0});
  const r=await finish(a,1,true);
  r.affection={count:a.affectionCount,peak:a.affectionPeak,badSide:a.affectionBadSide,policy:a.affectionPolicy,badPolicy:a.affectionBadPolicy,feet:a.affectionFeet,soles:a.affectionSoles,
    frames:a.affFrames.length,side,posture,firstAct:a.native.find(x=>x.kind==='passiveActuator')?.at??null};
  r.passed=r.passed&&a.affectionFeet&&a.affectionSoles&&!a.affectionBadSide&&!a.affectionBadPolicy&&
    (posture==='idle'?a.affectionCount===1&&a.affectionPeak>.85&&a.affectionPolicy?.id==='regional_contact':a.affectionCount===0&&a.affectionPeak===0&&r.bookUnchanged&&r.actualBook.hand<=3);
  if(!r.passed)issues.push({form:'chibi',name:a.name,reason:'actual Q affection / preserved reading gate',affection:r.affection});
  const frames=a.affFrames.map(({pic,...meta})=>({...meta,pic}));
  affectionClips.push({name:a.name,frames});
 }
 async function diagCase(form,posture,name,ch,action){
  const a=await start(form,posture,name,ch.key);a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx,coverage:ch.coverage};
  await action(ch);await away();await sleep(300);active=null;
  diagnosticCases.push({form,posture,name,key:ch.key,frame:{top:window.top===window,focused:document.hasFocus(),hidden:document.hidden},chord:a.chord,reprojections:a.reprojections,moves:a.moves.length,matchedMoves:a.moves.filter(e=>Number.isFinite(e.probeAt)).length,diag:a.diag,native:a.native,counts:counts(a.beforeTrace,h.trace),rootMm:a.rootMm,amount:a.amount});
 }
 try{
 if(live.qCourtesy){
   return await courtesyCase();
 }else if(live.qAffection){
   need(live.passiveBrowser&&isMatureRoundedFamilyProfile(live.verifiedReadProfile),'exact existing native passive Q lane');
   live.stop();sample=null;draw=null;await h.switchForm('chibi');await live.placeGround();await h.posture('idle');await live.refreshLife();live.start(onDraw,eventRecord);probeTimer=setInterval(probe,45);
   await quiet('idle');need(await permission(),'native passive permission unexpectedly blocked');
   await affectionCase('L','idle');await affectionCase('R','idle');await affectionCase('L','read');
   clearInterval(probeTimer);probeTimer=null;live.stop();
 }else if(live.passiveDiagnostic){
  for(const form of ['chibi','mature']){
   live.stop();sample=null;draw=null;await h.switchForm(form);await live.placeGround();await h.posture('idle');await live.refreshLife();live.start(onDraw,eventRecord);probeTimer=setInterval(probe,45);
   await quiet('idle');need(await permission(),'native passive permission unexpectedly blocked');
   await win32Departure(form);const blocked=await blockedCase(form),reading=await readingCase(form);
   // Previous independent positive short compatibility run is archived. This
   // bounded diagnostic focuses on the new cancellation/read opportunities,
   // and deliberately does not consume another hover cooldown or replay it.
   diagnosticCases.push({form,name:'blocked-and-cancelled',passed:blocked.passed,key:blocked.key,opportunities:blocked.opportunities,native:blocked.native,amount:blocked.amount});
   diagnosticCases.push({form,name:'reading-stroke-bout',passed:reading.passed,key:reading.key,chord:reading.chord,counts:reading.counts,amount:reading.amount,guard:reading.guard,book:reading.book,actualBook:reading.actualBook,native:reading.native});
   clearInterval(probeTimer);probeTimer=null;live.stop();
  }
 }else for(const form of ['chibi','mature']){
  live.stop();sample=null;draw=null;await h.switchForm(form);await live.placeGround();await h.posture('idle');await live.refreshLife();live.start(onDraw,eventRecord);probeTimer=setInterval(probe,45);
  await quiet('idle');need(await permission(),'native passive permission unexpectedly blocked');
  await win32Departure(form);let ch=findChord('idle');
  // Already-aligned sample with no trusted movement must not start dwell.
  h.controls.cancelInput('fixture-stationary');let a=await start(form,'idle','stationary-no-entry',ch.key);sample={seq:null,viewport:viewport(ch.points[2])};await sleep(1500);await finish(a,0);await away();
  await quiet('idle');ch=findChord('idle');a=await start(form,'idle','blank-and-one-way',ch.key);await move(blank());for(const p of ch.points)await move(p,ch.key);const other=otherSkin(ch);await move(other.p,other.key);await move(blank());await finish(a,0);await away();
  // Global cooldown is real, never reset or accelerated for this test.
  await sleep(Math.max(0,45100-(performance.now()-lastHover)));await beginIdleCase();ch=findChord('idle');
  a=await start(form,'idle','one-dwell',ch.key);await move(ch.points[1],ch.key);await move(ch.points[2],ch.key);await sleep(1550);lastHover=performance.now();await away();await sleep(1900);await finish(a,1,true);await beginIdleCase();
  ch=findChord('idle');a=await start(form,'idle','actual-stroke-bout',ch.key);a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx};await sweep(ch);lastRub=performance.now();await away();await sleep(2000);const r=await finish(a,3,true);if(r.guard<.12||r.guardPixels<12||r.native.filter(x=>x.kind==='passiveActuator'&&x.continuation===true).length!==2){issues.push({form,name:a.name,reason:'no bounded continuation / guarded response'});}
  await blockedCase(form);await readingCase(form);
  clearInterval(probeTimer);probeTimer=null;live.stop();
 }
 }catch(error){
  let diagnostic=null;
  if(setup){
   const summarize=(x,submitted=false)=>{
    if(!x)return null;
    const p=x.pose;let cam=null,r=null,q=null,readError=null;
    // Only query actual surface once on failure. Exact pose identity is
    // enforced by readDrawnSurface; a later successful draw cannot mint it.
    try{cam=x.view.viewProjection?.();r=x.view.activityDrawReceipt?.(p);if(submitted)q=x.view.readDrawnSurface?.(p);}catch(e){readError=String(e);}
    return {drew:x.drew,time:x.time,at:x.at,pose:idleSetupPose(p),connected:x.canvas.isConnected,
      sameCanvas:x.canvas===h.canvas(),readError,camera:cam?{frameId:cam.frameId,meshEpoch:cam.meshEpoch,width:cam.width,height:cam.height}:null,
      receipt:r?{samePlan:r.plan===p.activityPlan,activity:r.plan.activity,support:r.plan.support,status:r.plan.status,revision:r.plan.revision,modelEpoch:r.plan.modelEpoch,object:r.object}:null,
      plan:p.activityPlan??null,submitted:submitted?(q?{id:q.id,meshEpoch:q.meshEpoch,stamp:q.stamp,bodyLayers:q.bodySurfaceLayers,activityDraws:q.activityDraws,deskAttached:q.deskAttached}:null):undefined};
   };
   diagnostic={stages:setup.stages,callbacks:setup.callbacks,successfulDraws:setup.successes,firstSuccessAt:setup.firstSuccess?.at??null,
     page:{hidden:document.hidden,focused:document.hasFocus(),canvasConnected:h.canvas()?.isConnected},nav:live.navState?.(),engineFrame:idleSetupPose(h.pose()),
     lastCallback:summarize(setup.lastCallback),lastSuccessful:summarize(setup.lastSuccess,true)};
   // Read the own window/life only. Never run another desktop_life poll,
   // set a target, change activity or modify the real scheduler on failure.
   try{const x=await h.invoke('desktop_status');diagnostic.native={life:idleSetupLife(x.chat?.world_state?.life),form:x.chat?.world_state?.form,mood:x.chat?.world_state?.mood,profile:x.anatomicalRestProfile,admitted:x.qCourtesyCandidate===true,position:await h.invoke('window_location',{target:null,stroll:null})};}
   catch(e){diagnostic.nativeError=String(e);}
  }
  issues.push({reason:String(error),diagnostic,active:active?.name,form:active?.form,key:active?.key,lastMoves:active?.moves.slice(-10),native:active?.native,lastRequest,lastProbe:probes.at(-1),chord:active?.chord,reprojections:active?.reprojections,...(active?.visit?{visit:{seen:active.visit.seen,overlap:active.visit.overlap,frames:active.visit.frames.length,last:active.visit.frames.at(-1),returned:active.visit.returned?.visit??null}}:{})});}
 finally{clearInterval(probeTimer);sample=null;captureRequest=null;active=null;h.controls.cancelInput();try{await care(false);await h.controls.probe(null);}catch{}live.stop();for(const t of ['pointermove','pointerdown','pointerup','click','dblclick'])document.removeEventListener(t,listener,true);if(live.passiveDiagnostic||live.passiveBrowser){for(const t of ['pointerout','pointerleave','pointerenter','visibilitychange'])document.removeEventListener(t,lifecycle,true);for(const t of ['blur','focus'])window.removeEventListener(t,lifecycle,true);}}
 if(live.qCourtesy)return {qCourtesy:true,inputMode:'native-webview2-local-move',buttonEvents,issues,results,passed:false};
 if(live.qAffection){
  // Keep the actual source captures, but bound transport by selecting
  // observed timestamps: a 12Hz three-scene board can exceed the existing
  // 8MB native IPC. No rescaling, model redraw or invented interpolants.
  function selected(c,limit){
    const f=c.frames,keep=new Set([0,f.length-1]);
    let peak=1;for(let i=1;i<f.length;i++)if(f[i].weight>f[peak].weight)peak=i;
    keep.add(peak);
    const duration=f.at(-1).at-f[1].at;
    for(let i=0;i<limit-3;i++){
      const t=f[1].at+duration*i/Math.max(1,limit-4);
      let k=1;for(let j=2;j<f.length;j++)if(Math.abs(f[j].at-t)<Math.abs(f[k].at-t))k=j;keep.add(k);
    }
    return [...keep].sort((a,b)=>a-b).map(i=>({...f[i],name:c.name}));
  }
  let capture=null;
  try{
   for(const limit of [14,8]){
    const frames=affectionClips.flatMap(c=>selected(c,c.name.endsWith('-read')?Math.min(limit,6):limit)),cols=6;
    if(!frames.length)break;
    const w=frames[0].pic.width,hp=frames[0].pic.height,rows=Math.ceil(frames.length/cols),c=document.createElement('canvas');c.width=cols*w;c.height=rows*hp;const ctx=c.getContext('2d');
    frames.forEach((f,i)=>{need(f.pixels.opaque>=2500&&f.pic.width===w&&f.pic.height===hp,'refuse invalid actual clip tile');ctx.drawImage(f.pic,(i%cols)*w,Math.floor(i/cols)*hp);});
    const blob=await new Promise(ok=>c.toBlob(ok,'image/png'));if(!blob||blob.size>=8e6){c.width=c.height=1;continue;}
    await h.invoke('desktop_pose_sheet',{kind:'anatomical_live_chibi',png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
    capture={panel:[w,hp],cols,rows,sourceFrames:affectionClips.reduce((n,c)=>n+c.frames.length,0),bytes:blob.size,frames:frames.map(({pic,...f},i)=>({...f,index:i}))};break;
   }
   if(!capture)issues.push({reason:'actual Q capture pack exceeds existing IPC bound; semantic receipts retained'});
  }catch(error){issues.push({reason:'actual Q capture pack: '+String(error)});}
  return {scope:'native Q ordinary existing passive permission and own WebView2 local trusted move input; no physical cursor or button; actual timed committed capture frames',qAffection:true,inputMode:'native-webview2-local-move',buttonEvents,results,issues,capture,passed:results.length===3&&results.every(r=>r.passed)&&issues.length===0&&buttonEvents===0&&!!capture};
 }
 if(live.passiveDiagnostic)return {scope:live.passiveBrowser?'short local CoreWebView2 software browser move plus real Win32 departure control, no semantic acceptance':'short owned-child actual no-button origin/probe/eligibility diagnostic, no semantic acceptance',diagnosticOnly:true,targetedCancellationRead:true,inputMode:live.passiveBrowser?'native-webview2-local-move':'native-owned-child',buttonEvents,diagnosticCases,results,win32Controls,issues,probeSummary:{count:probes.length,matchedSamples:probes.filter(p=>p.eventSeq!==null).length},passed:diagnosticCases.length===4&&diagnosticCases.every(x=>x.passed)&&(!live.passiveBrowser||win32Controls.length===2&&win32Controls.every(x=>x.passed))&&issues.length===0&&buttonEvents===0};
 const receipts=[];for(const form of ['chibi','mature']){const rows=sheets.filter(s=>s.form===form);if(!rows.length)continue;const w=rows[0].pics[0].width,ht=rows[0].pics[0].height,c=document.createElement('canvas');c.width=w*4;c.height=rows.length*(ht+30);const ctx=c.getContext('2d');ctx.fillStyle='#edf2f8';ctx.fillRect(0,0,c.width,c.height);ctx.font='14px sans-serif';ctx.fillStyle='#152337';rows.forEach((r,i)=>r.pics.forEach((p,k)=>{need(foreground(p).opaque>=2500,'refuse empty saved actual frame');const y=i*(ht+30);ctx.fillText(form+' '+r.name+' '+['quiet','first','guard/peak','recovery'][k],k*w+5,y+18);ctx.drawImage(p,k*w,y+30);}));const blob=await new Promise(ok=>c.toBlob(ok,'image/png'));need(blob&&blob.size<8e6,'bounded live passive witness');await h.invoke('desktop_pose_sheet',{kind:'anatomical_live_'+form,png:Array.from(new Uint8Array(await blob.arrayBuffer()))});receipts.push({form,panel:[w,ht],rows:rows.length});}
 return {scope:live.passiveBrowser?'local CoreWebView2 software browser move of this owned private WebView, trusted DOM and existing 45ms probe/native permission/ordinary RAF; real Win32 departure negative; no OS cursor travel':'own-child Win32 posted move only, trusted WebView2; matched native-event CSS client sample on existing 45ms probe, non-input desktop no system cursor travel; actual native passive permission and ordinary RAF',inputMode:live.passiveBrowser?'native-webview2-local-move':'native-owned-child',buttonEvents,results,win32Controls,issues,receipts,probeSummary:{count:probes.length,periodP50:probes.slice(1).map((p,i)=>p.at-probes[i].at).sort((a,b)=>a-b)[Math.floor((probes.length-1)/2)]??null,matchedSamples:probes.filter(p=>p.eventSeq!==null).length},passed:results.length===12&&(!live.passiveBrowser||win32Controls.length===2&&win32Controls.every(x=>x.passed))&&issues.length===0&&buttonEvents===0&&receipts.length===2};
}
