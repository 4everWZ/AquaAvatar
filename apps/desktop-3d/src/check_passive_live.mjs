// Own-child no-button test. The private non-input desktop cannot own the
// system cursor: each real trusted native move is read back as the fixture's
// cursor sample at the same 45 ms period as ordinary controls.probe.
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {withoutAnatomicalOverlay,readingBookFrame,readMeasurementDelta} from './check_anatomical_touch.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),need=(ok,msg)=>{if(!ok)throw Error(msg);};
const identity=q=>q?.detail?[q.detail.region,q.detail.side??null].join(':'):null;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const deg=x=>x*180/Math.PI;
const counts=(a,b)=>Object.fromEntries(['attempts','receipts','accepted','bubbleRequests','dragRequests','passive'].map(k=>[k,(b[k]??0)-(a[k]??0)]));
function snap(c){const b=c.getBoundingClientRect(),q=document.createElement('canvas');q.width=Math.round(b.width);q.height=Math.round(b.height);q.getContext('2d').drawImage(c,0,0,q.width,q.height);return q;}
function changed(a,b){const A=a.getContext('2d').getImageData(0,0,a.width,a.height).data,B=b.getContext('2d').getImageData(0,0,b.width,b.height).data;let n=0;for(let i=0;i<A.length;i+=4)if((A[i+3]>12||B[i+3]>12)&&Math.max(...[0,1,2,3].map(k=>Math.abs(A[i+k]-B[i+k])))>12)n++;return n;}
export async function checkPassiveLive(h) {
 const live=h.live,results=[],issues=[],sheets=[],events=[],traceEvents=[],probes=[],diagnosticCases=[],win32Controls=[];let sample=null,pendingMove=null,lastRequest=null,seq=0,draw=null,active=null,probeBusy=false,probeTimer=null,buttonEvents=0,fault=null,lastHover=-Infinity,lastRub=-Infinity;
 const box=()=>h.canvas().getBoundingClientRect(),viewport=p=>{const b=box();return [(b.left+p[0]*b.width)/innerWidth,(b.top+p[1]*b.height)/innerHeight];};
 function listener(e){if(e.type!=='pointermove'){buttonEvents++;return;}const b=box(),p=[(e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height],q=e.target===h.canvas()&&p.every(v=>v>=0&&v<1)?h.hit(...p):null;const row={seq:++seq,t:performance.now(),trusted:e.isTrusted,buttons:e.buttons,primary:e.isPrimary,pointerType:e.pointerType,canvas:e.target===h.canvas(),p,client:[e.clientX,e.clientY],identity:identity(q),part:q?.part??null};events.push(row);if(events.length>2500)events.shift();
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
 const measure=p=>{const g=h.rig(),W=evaluatePoseWorldMatrices(g.nodes,p),A=getActivityAnchors(g.nodes,W,p);return {...A,book:readingBookFrame(A,p.activityPose?.read??0)};};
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
 function onDraw(d){if(!d.drew)return;try{
  draw={...d,id:d.view.viewProjection()?.frameId,t:performance.now()};
  if(!active)return;const a=active,p=d.pose,t=p.tactile,q=withoutAnatomicalOverlay(p,d.embodiedWitness);
  if(a.quiet){
   a.rootMm=Math.max(a.rootMm,1000*Math.hypot(...p.rootPosition.map((v,k)=>v-a.quiet.root[k])));
   if(a.posture==='read'&&q&&(draw.t-(a.measureAt??0)>100)){a.measureAt=draw.t;const m=measure(p),x=readMeasurementDelta(measure(q),m),actual=readMeasurementDelta(a.quiet.anchors,m);need(x&&actual,'read/book anchors unavailable');for(const k of Object.keys(x)){a.book[k]=Math.max(a.book[k]??0,x[k]);a.actualBook[k]=Math.max(a.actualBook[k]??0,actual[k]);}}
   if(a.posture==='read'){a.readMin=Math.min(a.readMin,p.activityPose?.read??0);a.seatMin=Math.min(a.seatMin,p.activityPose?.seated??0);}
  }
  if(!t||[t.region,t.side??null].join(':')!==a.key)return;
  a.amount=Math.max(a.amount,t.amount??0);a.guard=Math.max(a.guard,t.guarded??0);
  if(!a.firstDraw&&a.native.some(x=>x.kind==='passiveActuator')&&(t.amount??0)>.003)a.firstDraw={at:draw.t,id:draw.id,gesture:t.gesture};
  if(!a.firstPic&&(t.amount??0)>.10){a.firstPic=snap(d.canvas);a.firstGuard=t.guarded??0;}
  if((t.guarded??0)>(a.guardVisual??0)+.02){a.guardVisual=t.guarded;a.guardPic=snap(d.canvas);}
  if(q){const delta=Math.max(...['headYaw','headPitch','headRoll','chestYaw','chestPitch','armPitchL','armPitchR'].map(k=>Math.abs(deg((p[k]??0)-(q[k]??0)))));
   a.regionalDeg=Math.max(a.regionalDeg,delta);}
  const score=(t.guarded??0)*1.5+(t.amount??0);if(score>a.score){a.score=score;a.peak=snap(d.canvas);a.peakAt=draw.t;a.peakId=draw.id;}
 }catch(e){fault=e;}}
 async function until(fn,ms,label){const t=performance.now();while(!fn()&&performance.now()-t<ms){if(fault)throw fault;await sleep(10);}if(fault)throw fault;need(fn(),label);}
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
  if(active)active.moves.push({...ev,probeAt:hitProbe.at,probeRoute:hitProbe.route});markFixture('fixture-paired-probe',[ev.seq,hitProbe.route]);
  if(!sameRegion)throw Error('coordinate-matched trusted move reached different actual skin: '+JSON.stringify({want:key,got:ev.identity,part:ev.part,p,route:hitProbe.route}));
  await sleep(Math.max(0,65-(performance.now()-ev.t)));return ev;
 }
 function findChord(posture){
  const b=box(),step=3,xs=Array.from({length:Math.floor((b.width-8)/step)},(_,i)=>(4+i*step)/b.width),ys=Array.from({length:Math.floor((b.height-8)/step)},(_,i)=>(4+i*step)/b.height);
  const rows=ys.map(y=>h.hitRow(xs,y));
  // A held book keeps its forearms and hands in the existing fixed support
  // chain. Prefer real exposed sleeve/hand over a moving fringe while reading;
  // cranial regions remain eligible if no stable reachable patch fits.
  const kinds=posture==='read'?['sleeve','hand','torso','hair','face','crown']:['torso','hair','face','crown'];
  const dirs=[[1,0],[0,1],[1,1],[1,-1]],candidates=[],coverage={};
  const at=(x,y)=>rows[y]?.[x],xy=(x,y)=>[xs[x],ys[y]];
  for(const margin of [2,1]){
   const core=rows.map((row,y)=>row.map((q,x)=>{
    const key=identity(q);if(!kinds.includes(q?.detail?.region)||!key||!(q.alpha>100))return null;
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
 async function start(form,posture,name,key){const before=(await h.invoke('desktop_status')).chat;need(before?.world_state,'missing owned state');const a={form,posture,name,key,start:performance.now(),before,beforeTrace:{...h.trace},native:[],moves:[],reprojections:[],amount:0,guard:0,regionalDeg:0,rootMm:0,diag:{counts:{},deltas:{},rememberPairs:0,originResets:0,moved:0,recognized:0,relative:[],thresholds:{},rejections:{},resetReasons:{},order:[],tail:[]},book:{},actualBook:{},readMin:1,seatMin:1,score:0,quiet:{pic:snap(draw.canvas),root:[...draw.pose.rootPosition],id:draw.id,anchors:posture==='read'?measure(draw.pose):null},probeStart:probes.length};active=a;return a;}
 async function finish(a,expected,visual=false,blockedNative=0){active=null;const after=(await h.invoke('desktop_status')).chat,c=counts(a.beforeTrace,h.trace),acts=a.native.filter(x=>x.kind==='passiveActuator'),asks=a.native.filter(x=>x.kind==='passiveRecognized'),permissions=a.native.filter(x=>x.kind==='passivePermission');
  const ledger=same(a.before.world_state.interactions,after.world_state.interactions)&&same(a.before.messages,after.messages)&&a.before.world_state.mood===after.world_state.mood,bookUnchanged=a.posture!=='read'||same(a.before.world_state.life.reading?.book,after.world_state.life.reading?.book);
  const pixels=a.peak?changed(a.quiet.pic,a.peak):0,firstAct=acts[0]?.at,firstDrawMs=a.firstDraw&&Number.isFinite(firstAct)?a.firstDraw.at-firstAct:null,guardPixels=a.firstPic&&a.guardPic?changed(a.firstPic,a.guardPic):0,final=draw.pose.tactile?.amount??0,passed=ledger&&bookUnchanged&&buttonEvents===0&&a.rootMm<=2&&c.attempts===0&&c.receipts===0&&c.accepted===0&&c.bubbleRequests===0&&c.dragRequests===0&&c.passive===expected&&acts.length===expected&&asks.length===expected+blockedNative&&permissions.filter(x=>x.allowed).length===expected&&permissions.filter(x=>!x.allowed).length===blockedNative&&(!visual||a.amount>.025&&a.regionalDeg>.15&&pixels>=12&&final<.01&&firstDrawMs!==null&&firstDrawMs>=0&&firstDrawMs<300)&&
   (a.posture!=='read'||a.readMin>=.999&&a.seatMin>=.999&&Object.keys(a.book).length>0&&a.book.hand<=3&&a.book.seat<=.5&&a.book.bookSpine<=3&&a.book.bookWidth<=3&&a.book.bookLocal<=3&&a.actualBook.hand<=3&&a.actualBook.seat<=.5&&a.actualBook.bookSpine<=3&&a.actualBook.bookWidth<=3&&a.actualBook.bookLocal<=3);
  const row={form:a.form,posture:a.posture,name:a.name,key:a.key,chord:a.chord??null,reprojections:a.reprojections,expected,blockedNative,counts:c,ledger,bookUnchanged,rootMm:a.rootMm,book:a.book,actualBook:a.actualBook,moodBefore:a.before.world_state.mood,moodAfter:after.world_state.mood,readMin:a.readMin,seatMin:a.seatMin,moves:a.moves.map(e=>[e.seq,Math.round(e.t-a.start),e.p.map(v=>+v.toFixed(4)),e.identity,e.trusted,e.buttons,Math.round(e.probeAt-a.start),e.probeRoute]),native:a.native.map(e=>({...e,at:Math.round(e.at-a.start)})),amount:a.amount,guard:a.guard,regionalDeg:a.regionalDeg,pixels,firstDrawMs,guardPixels,firstGuard:a.firstGuard??0,final,probeCount:probes.length-a.probeStart,quietId:a.quiet.id,peakId:a.peakId,passed};
  results.push(row);if(!passed)issues.push({form:a.form,name:a.name,reason:'passive receipt / actual body / owner gate',actual:{counts:row.counts,amount:row.amount,guard:row.guard,regionalDeg:row.regionalDeg,pixels:row.pixels,book:row.book}});
  if(visual&&a.peak)sheets.push({form:a.form,name:a.name,pics:[a.quiet.pic,a.firstPic??a.peak,a.guardPic??a.peak,snap(draw.canvas)]});return row;
 }
 async function quiet(posture){await until(()=>draw?.pose?.locomotion==='ground'&&Math.hypot(...draw.pose.rootVelocity)<.015&&(draw.pose.tactile?.amount??0)<.005&&(posture==='read'?draw.pose.activityPose.read>=.999&&draw.pose.activityPose.seated>=.999:Math.max(...Object.values(draw.pose.activityPose))<.01),9000,'ordinary settled '+posture);}
 const permission=()=>h.invoke('desktop_passive_attention');
 const care=(blocked,typing=false)=>h.invoke('care_tick',{signal:{app_category:'other',continuous_typing_secs:typing?600:0,dnd_active:blocked,fullscreen_active:false,privacy_paused:false}});
 async function sweep(chord,legs=10){
  let points=chord.points.map(p=>p.slice()),current=points[0],shift=[0,0];
  await move(current,chord.key);
  for(let k=0;k<legs;k++){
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
   for(const p of path.slice(1)){await move(p,chord.key);current=p;}
  }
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
 async function diagCase(form,posture,name,ch,action){
  const a=await start(form,posture,name,ch.key);a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx,coverage:ch.coverage};
  await action(ch);await away();await sleep(300);active=null;
  diagnosticCases.push({form,posture,name,key:ch.key,frame:{top:window.top===window,focused:document.hasFocus(),hidden:document.hidden},chord:a.chord,reprojections:a.reprojections,moves:a.moves.length,matchedMoves:a.moves.filter(e=>Number.isFinite(e.probeAt)).length,diag:a.diag,native:a.native,counts:counts(a.beforeTrace,h.trace),rootMm:a.rootMm,amount:a.amount});
 }
 try{
 if(live.passiveDiagnostic){
  for(const form of ['chibi','mature']){
   live.stop();sample=null;draw=null;await h.switchForm(form);await live.placeGround();await h.posture('idle');await live.refreshLife();live.start(onDraw,eventRecord);probeTimer=setInterval(probe,45);
   await quiet('idle');need(await permission(),'native passive permission unexpectedly blocked');
   await win32Departure(form);let ch=findChord('idle');
   if(form==='chibi')await diagCase(form,'idle','short-dwell',ch,async c=>{await move(c.points[1],c.key);await move(c.points[2],c.key);await sleep(1450);});
   await quiet('idle');ch=findChord('idle');await diagCase(form,'idle','short-reversal',ch,c=>sweep(c,3));
   if(form==='mature'){await h.posture('read');await live.refreshLife();await quiet('read');ch=findChord('read');await diagCase(form,'read','short-read-reversal',ch,c=>sweep(c,3));}
   clearInterval(probeTimer);probeTimer=null;live.stop();
  }
 }else for(const form of ['chibi','mature']){
  live.stop();sample=null;draw=null;await h.switchForm(form);await live.placeGround();await h.posture('idle');await live.refreshLife();live.start(onDraw,eventRecord);probeTimer=setInterval(probe,45);
  await quiet('idle');need(await permission(),'native passive permission unexpectedly blocked');
  await win32Departure(form);let ch=findChord('idle');
  // Already-aligned sample with no trusted movement must not start dwell.
  h.controls.cancelInput('fixture-stationary');let a=await start(form,'idle','stationary-no-entry',ch.key);sample={seq:null,viewport:viewport(ch.points[2])};await sleep(1500);await finish(a,0);await away();
  a=await start(form,'idle','blank-and-one-way',ch.key);await move(blank());for(const p of ch.points)await move(p,ch.key);const other=otherSkin(ch);await move(other.p,other.key);await move(blank());await finish(a,0);await away();
  // Global cooldown is real, never reset or accelerated for this test.
  await sleep(Math.max(0,45100-(performance.now()-lastHover)));await quiet('idle');ch=findChord('idle');
  a=await start(form,'idle','one-dwell',ch.key);await move(ch.points[1],ch.key);await move(ch.points[2],ch.key);await sleep(1550);lastHover=performance.now();await away();await sleep(1900);await finish(a,1,true);await quiet('idle');
  ch=findChord('idle');a=await start(form,'idle','actual-stroke-bout',ch.key);a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx};await sweep(ch);lastRub=performance.now();await away();await sleep(2000);const r=await finish(a,3,true);if(r.guard<.12||r.guardPixels<12||r.native.filter(x=>x.kind==='passiveActuator'&&x.continuation===true).length!==2){issues.push({form,name:a.name,reason:'no bounded continuation / guarded response'});}
  // Real blocked native permission and cancelled trajectory, then restoration
  // with no fresh physical movement. Do not sample anyone else's desktop.
  await sleep(Math.max(0,8100-(performance.now()-lastRub)));await quiet('idle');ch=findChord('idle');a=await start(form,'idle','blocked-and-cancelled',ch.key);
  // A real care-context typing busy gate denies a recognized gesture even
  // though the visible ordinary body remains eligible for local testing.
  await care(false,true);need(await permission()===false,'native busy permission did not deny');await live.refreshLife();
  await sweep(ch,3);lastRub=performance.now();await away();h.controls.cancelInput('fixture-busy-leave');
  await care(true);need(await permission()===false,'native privacy did not deny');await live.refreshLife();
  await sweep(ch,3);h.controls.cancelInput('fixture-privacy-cancel');await care(false);await live.refreshLife();need(await permission(),'native privacy did not restore');await sleep(1500);await finish(a,0,false,1);await away();
  await sleep(Math.max(0,8100-(performance.now()-lastRub)));await h.posture('read');await live.refreshLife();await quiet('read');ch=findChord('read');a=await start(form,'read','reading-stroke-bout',ch.key);a.chord={length:ch.length,threshold:ch.threshold,span:ch.span,marginPx:ch.marginPx};await sweep(ch);lastRub=performance.now();await away();await sleep(2000);await finish(a,3,true);
  clearInterval(probeTimer);probeTimer=null;live.stop();
 }
 }catch(error){issues.push({reason:String(error),active:active?.name,form:active?.form,key:active?.key,lastMoves:active?.moves.slice(-10),native:active?.native,lastRequest,lastProbe:probes.at(-1),chord:active?.chord,reprojections:active?.reprojections});}
 finally{clearInterval(probeTimer);sample=null;active=null;h.controls.cancelInput();try{await care(false);await h.controls.probe(null);}catch{}live.stop();for(const t of ['pointermove','pointerdown','pointerup','click','dblclick'])document.removeEventListener(t,listener,true);if(live.passiveDiagnostic||live.passiveBrowser){for(const t of ['pointerout','pointerleave','pointerenter','visibilitychange'])document.removeEventListener(t,lifecycle,true);for(const t of ['blur','focus'])window.removeEventListener(t,lifecycle,true);}}
 if(live.passiveDiagnostic)return {scope:live.passiveBrowser?'short local CoreWebView2 software browser move plus real Win32 departure control, no semantic acceptance':'short owned-child actual no-button origin/probe/eligibility diagnostic, no semantic acceptance',diagnosticOnly:true,inputMode:live.passiveBrowser?'native-webview2-local-move':'native-owned-child',buttonEvents,diagnosticCases,win32Controls,issues,probeSummary:{count:probes.length,matchedSamples:probes.filter(p=>p.eventSeq!==null).length},passed:diagnosticCases.length===4&&(!live.passiveBrowser||win32Controls.length===2&&win32Controls.every(x=>x.passed))&&issues.length===0&&buttonEvents===0};
 const receipts=[];for(const form of ['chibi','mature']){const rows=sheets.filter(s=>s.form===form);if(!rows.length)continue;const w=rows[0].pics[0].width,ht=rows[0].pics[0].height,c=document.createElement('canvas');c.width=w*4;c.height=rows.length*(ht+30);const ctx=c.getContext('2d');ctx.fillStyle='#edf2f8';ctx.fillRect(0,0,c.width,c.height);ctx.font='14px sans-serif';ctx.fillStyle='#152337';rows.forEach((r,i)=>r.pics.forEach((p,k)=>{const y=i*(ht+30);ctx.fillText(form+' '+r.name+' '+['quiet','first','guard/peak','recovery'][k],k*w+5,y+18);ctx.drawImage(p,k*w,y+30);}));const blob=await new Promise(ok=>c.toBlob(ok,'image/png'));need(blob&&blob.size<8e6,'bounded live passive witness');await h.invoke('desktop_pose_sheet',{kind:'anatomical_live_'+form,png:Array.from(new Uint8Array(await blob.arrayBuffer()))});receipts.push({form,panel:[w,ht],rows:rows.length});}
 return {scope:live.passiveBrowser?'local CoreWebView2 software browser move of this owned private WebView, trusted DOM and existing 45ms probe/native permission/ordinary RAF; real Win32 departure negative; no OS cursor travel':'own-child Win32 posted move only, trusted WebView2; matched native-event CSS client sample on existing 45ms probe, non-input desktop no system cursor travel; actual native passive permission and ordinary RAF',inputMode:live.passiveBrowser?'native-webview2-local-move':'native-owned-child',buttonEvents,results,win32Controls,issues,receipts,probeSummary:{count:probes.length,periodP50:probes.slice(1).map((p,i)=>p.at-probes[i].at).sort((a,b)=>a-b)[Math.floor((probes.length-1)/2)]??null,matchedSamples:probes.filter(p=>p.eventSeq!==null).length},passed:results.length===12&&(!live.passiveBrowser||win32Controls.length===2&&win32Controls.every(x=>x.passed))&&issues.length===0&&buttonEvents===0&&receipts.length===2};
}
