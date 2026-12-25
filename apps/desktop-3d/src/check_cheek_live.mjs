// Private ordinary RAF witness. Reuses the exact existing non-input native
// mouse transport, picker, and tap arbiter; never steps or draws a pose itself.
import {getAirBallArmBindings} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {standingReadSoles} from './check_anatomical_touch.mjs';
import {isMatureRoundedFamilyProfile} from './walking_profile.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),need=(ok,msg)=>{if(!ok)throw Error(msg);};
const faceR=q=>q?.detail?.broadPart==='head'&&q.detail.region==='face'&&q.detail.side==='R'&&(q.alpha??0)>=100;
const mm=(a,b)=>1000*Math.hypot(...a.map((x,i)=>x-b[i]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const expected=(raw)=>Math.max(100,Math.min(5000,Number(raw)||500))+40;

export async function checkCheekLive(h,tools){
 const {live}=h,{tap,scan,pick,trace,tally,changed,runCase,box}=tools;
 const report={scope:'ordinary actual RAF + existing isolated owned Win32 RenderWidget down/up; no synthetic touch or manual redraw',inputMode:'native-owned-child',form:'mature',side:'R',doubleClickMs:h.doubleClickMs,issues:[],clicks:[],normal:{},generation:{},passed:false};
 const picture=[];let last=null,fault=null,request=null,watch=null,draws=0,recording=[],adapter=null;
 const awaitIt=async(fn,ms,label)=>{const t=performance.now();while(!fn()&&performance.now()-t<ms){if(fault)throw fault;await sleep(10);}if(fault)throw fault;need(fn(),'actual RAF timeout: '+label);};
 const ground=p=>p&&p.locomotion==='ground'&&Math.hypot(...p.rootVelocity)<.008&&p.footContacts?.L?.planted&&p.footContacts?.R?.planted&&['seated','read','nap','eat','bite'].every(k=>(p.activityPose?.[k]??0)<.001)&&!p.routeSupport?.active&&!p.cheekPhrase;
 const load=async form=>{const s=await h.invoke('desktop_status'),l=s.cheekPhraseLoad;need(s.cheekPhraseCheck===true&&l?.form===form&&Number.isSafeInteger(l.epoch),'exact committed cheek fixture model generation unavailable '+JSON.stringify(l));return l;};
 function shot(d,withHand=false){
  const p=d.pose,read=d.view.readDrawnSurface(p),v=d.view.viewProjection(),rig=h.rig();
  need(read&&read.id===v.frameId&&read.meshEpoch===v.meshEpoch&&d.id===read.id,'same actual submitted pose/readback missing');
  const W=rig.nodes.map((_,i)=>read.matrices.subarray(i*16,i*16+16)),pos=i=>Array.from(W[i].slice(12,15));
  const arm=getAirBallArmBindings(rig.nodes);need(arm?.L&&arm?.R,'actual arm chart missing');
  const ids=rig.nodes.filter(n=>/^(?:foot\.[LR]|J_Bip_[LR]_Foot)$/.test(n.name)).map(n=>n.i).sort((a,b)=>W[a][12]-W[b][12]);need(ids.length===2,'actual shoe bones missing');
  const hip=rig.nodes.findIndex(n=>/^(?:hips|J_Bip_C_Hips)$/.test(n.name)),b=d.canvas.getBoundingClientRect(),c=document.createElement('canvas');c.width=Math.round(b.width);c.height=Math.round(b.height);c.getContext('2d').drawImage(d.canvas,0,0,c.width,c.height);
  const rec={pic:c,t:d.t,id:d.id,meshEpoch:d.meshEpoch,policy:p.cheekPhrase?.policy??null,policyGeneration:p.cheekPhrase?.policyGeneration??null,phase:p.cheekPhrase?.phase??null,weight:p.cheekPhrase?.weight??0,gaze:p.gaze?.yaw??null,root:[...p.rootPosition],feet:p.footContacts,ankles:ids.map(pos),soles:standingReadSoles(rig,W),wrist:{L:pos(arm.L[2]),R:pos(arm.R[2])},wristName:{L:rig.nodes[arm.L[2]].name,R:rig.nodes[arm.R[2]].name},hip:hip>=0?pos(hip):null,activityDraws:read.activityDraws,tactile:p.tactile?{region:p.tactile.region,side:p.tactile.side,amount:p.tactile.amount,provisional:p.tactile.provisional===true}:null,panel:[c.width,c.height],physical:[d.canvas.width,d.canvas.height]};
  // Actual hand pixels near the projected skin/skeletal chain for this exact
  // draw, not an unoccluded wrist guess. Printed Mature hand.L is model +X.
  if(withHand){
   const id=arm.R[2],desc=rig.nodes.filter(n=>{let i=n.i;while(i>=0&&i!==id)i=rig.nodes[i].parent;return i===id;}),ps=desc.map(n=>d.view.projectPoint(pos(n.i))).filter(x=>x?.every(Number.isFinite));
   need(ps.length>2,'actual near-hand projection missing');
   const min=k=>Math.max(0,Math.min(...ps.map(x=>x[k]))-8/(k===0?c.width:c.height)),max=k=>Math.min(.999,Math.max(...ps.map(x=>x[k]))+8/(k===0?c.width:c.height));
   const lo=[min(0),min(1)],hi=[max(0),max(1)],xs=Array.from({length:13},(_,i)=>lo[0]+(hi[0]-lo[0])*i/12),samples=[];
   const printed=rig.nodes[id].name.match(/(?:[._])([LR])(?:$|_)/i)?.[1]?.toUpperCase();
   for(let j=0;j<13;j++){const y=lo[1]+(hi[1]-lo[1])*j/12;const hits=h.hitRow(xs,y);for(let i=0;i<xs.length;i++){const q=hits[i];if(q?.detail?.region==='hand'&&q.detail.side===printed&&q.alpha>=100)samples.push({p:[xs[i],y],alpha:q.alpha,side:q.detail.side});}}
   rec.visibleHand={count:samples.length,first:samples[0]??null,sourcePrintedSide:printed,range:[lo,hi],projectedWrist:d.view.projectPoint(pos(id))};
   need(d.view.viewProjection()?.frameId===d.id,'picking changed actual draw generation');
  }
  return rec;
 }
 const pub=({pic,...s})=>s;
 function probe(d){try{
  if(!d.drew)return;
  const v=d.view.viewProjection();need(v&&Number.isSafeInteger(v.frameId),'actual render generation missing');
  if(last)need(d.view===last.view&&v.meshEpoch===last.meshEpoch&&v.frameId>last.id&&d.time>last.raf,'ordinary draw stale/replaced');
  last={...d,t:performance.now(),raf:d.time,id:v.frameId,meshEpoch:v.meshEpoch};draws++;
  if(request){const r=request;request=null;r.result=shot(last,r.withHand);}
  if(!watch)return;
  const p=d.pose,c=p.cheekPhrase,phase=c?.phase??null;
  if(phase!==watch.lastPhase){watch.phases.push({phase,t:last.t,id:last.id,weight:c?.weight??0,accepted:trace().accepted-watch.startAccepted});watch.lastPhase=phase;}
  if(c){need(c.side==='R','non-right cheek marker');watch.seen=true;watch.peak=Math.max(watch.peak,c.weight??0);if(watch.forbid)throw Error('unaccepted or old-generation cheek marker');}
  if(watch.firstTap&&!watch.firstTap.shot&&p.tactile?.region==='face'&&p.tactile.side==='R'&&!p.tactile.provisional&&p.tactile.amount>.01&&trace().accepted===watch.startAccepted+1)watch.firstTap.shot=shot(last);
  if(c?.phase==='notice'&&!watch.notice&&(p.gaze?.yaw??0)>.055&&c.weight===0)watch.notice=shot(last);
  if(c?.phase==='hold'&&(c.weight??0)>=.98&&!watch.hold)watch.hold=shot(last,true);
  if(watch.seen&&!c&&!watch.recovered&&ground(p)&&(p.tactile?.amount??0)<.02)watch.recovered=shot(last);
 }catch(e){fault=e;}};
 const record=e=>{if(recording.length<160)recording.push({...e});};
 const start=()=>{last=null;fault=null;request=null;live.start(probe,record);};
 async function next(label,withHand=false){need(!request,'pending actual draw');const r={result:null,withHand};request=r;await awaitIt(()=>!!r.result,450,label);return r.result;}
 async function stable(label){await awaitIt(()=>last&&ground(last.pose)&&(last.pose.tactile?.amount??0)<.02,9000,label);}
 function newWatch(){return {startAccepted:trace().accepted,lastPhase:null,phases:[],seen:false,peak:0,forbid:false,firstTap:null,notice:null,hold:null,recovered:null};}
 let points=null;
 const choose=()=>{let q=points&&pick(points,faceR);if(!q){points=scan().data;q=pick(points,faceR);}need(q,'no depth-winning real side R face now exposed');return q;};
 async function rawTap(label,pendingTarget=null){
  const p=pendingTarget??choose(),r=await runCase('mature',label,()=>tap(p.p));need(r,'native tap failed '+label);
  const a=[r.move,r.down,r.up],x=a.map(e=>({seq:e.seq,t:e.at,p:e.p,part:e.hit?.part??null,alpha:e.hit?.alpha??null,region:e.hit?.detail?.region??null,side:e.hit?.detail?.side??null,trusted:e.trusted,route:e.route,native:e.routed}));
  const receipt={label,point:p.p,events:x,up:r.up.at,down:r.down.at};
  // The pending tap only proves revoked input ownership. Do not chase a
  // moving cheek after the old arm begins; choose an independently exposed
  // torso patch on that same old rig and keep all three native event witnesses.
  const matched=pendingTarget? q=>q?.part==='body'&&q.detail?.region==='torso'&&q.detail.side===p.q.detail.side&&(q.alpha??0)>=100:faceR;
  if(pendingTarget){receipt.expected={part:'body',region:'torso',side:p.q.detail.side??null,neighbors:p.neighbors,selectedAlpha:p.q.alpha};report.generation.pending=receipt;}
  need(a.every(e=>e.trusted&&e.canvas&&matched(e.hit)&&e.routed?.posted===true&&e.routed.class==='Chrome_RenderWidgetHostHWND'),'required actual trusted owner child '+(pendingTarget?'old-torso':'face')+' sample '+JSON.stringify(x));need(r.move.route===false,'chosen depth-winning hit must be opaque, not click-through');
  return receipt;
 }
 async function settledTap(label,accepted,after=null,earliest=null){
  if(earliest!==null)await sleep(Math.max(0,earliest-performance.now()));
  const before=trace(),i=recording.length,raw=await rawTap(label);if(after)need(raw.down-after.up>=expected(h.doubleClickMs)-5,'fell inside real OS double-click arbitration');
  await awaitIt(()=>trace().receipts>before.receipts&&recording.slice(i).some(e=>e.kind==='receipt')&&(!accepted||recording.slice(i).some(e=>e.kind==='actuator')),expected(h.doubleClickMs)+1500,label+' native receipt');
  const counts=tally(before,trace()),timeline=recording.slice(i),attempt=timeline.find(e=>e.kind==='attempt'),receipt=timeline.find(e=>e.kind==='receipt'),actuator=timeline.find(e=>e.kind==='actuator');
  const row={...raw,counts,timing:{attempt:attempt?.at,receipt:receipt?.at,actuator:actuator?.at??null,accepted:receipt?.accepted===true,interval:after?raw.up-after.up:null,receiptInterval:after?.timing?receipt?.at-after.timing.receipt:null}};report.clicks.push(row);
  need(counts.attempts===1&&counts.receipts===1&&counts.accepted===(accepted?1:0)&&counts.bubbleRequests===0&&counts.bubbleReceipts===0&&counts.dragRequests===0,'not exactly the intended native accounting '+label+JSON.stringify(counts));
  need(attempt&&receipt&&attempt.at-raw.up>=expected(h.doubleClickMs)-5&&receipt.at>=attempt.at&&receipt.accepted===accepted&&(accepted?actuator?.at>=receipt.at:!actuator),'receipt/arbiter/actuator sequence invalid '+label);
  return row;
 }
 async function series(name,shortNegative){
  let accepted=[];watch=newWatch();watch.firstTap={shot:null};const base=trace(),chat=(await h.invoke('desktop_status')).chat;
  let a=await settledTap(name+' first',true);accepted.push(a);await awaitIt(()=>!!watch.firstTap.shot,600,'original first-tap displayed');need(!watch.seen,'first accepted tap borrowed a hand');
  if(shortNegative){
   const b=await settledTap(name+' short owner cooldown rejection',false,a,a.up+expected(h.doubleClickMs)+180);need(b.timing.receipt-a.timing.receipt<2000,'short rejection not inside native owner cooldown');need(!watch.seen,'rejected receipt recruited a hand');report.normal.shortRejected=true;
  }
  for(let n=2;n<=4&&!watch.seen;n++){
   const prior=accepted.at(-1),next=await settledTap(name+' accepted '+n,true,prior,prior.up+2350);accepted.push(next);
   need(next.timing.receipt-prior.timing.receipt>=2000&&next.up-prior.up>=2300&&next.up-prior.up<=2800,'actual accepted spacing outside bounded measured cadence');
   await awaitIt(()=>last&&last.t>=next.timing.actuator,500,'actual accepted frame');await sleep(100);
  }
  await awaitIt(()=>watch.seen,600,'confirmed same-side repeated phrase');need(accepted.length>=3&&accepted.length<=4,'phrase not attributable to three/four actual accepted contacts');
  const ledger=(await h.invoke('desktop_status')).chat,counts=tally(base,trace());
  need(counts.accepted===accepted.length&&counts.receipts===accepted.length+(shortNegative?1:0)&&counts.attempts===counts.receipts&&counts.bubbleRequests===0&&counts.dragRequests===0&&same(ledger.world_state.interactions,[...chat.world_state.interactions,...accepted.map(()=> 'pet')].slice(-3))&&ledger.messages.length===chat.messages.length,'accepted burst ledger mismatch');
  return {acceptedCount:accepted.length,last:accepted.at(-1),counts,ledger:true};
 }
 async function switchGround(form,forbid=false){live.stop();last=null;watch=null;request=null;await h.switchForm(form);need(!forbid||!h.pose()?.cheekPhrase,'initial new-model draw inherited old marker');await live.placeGround();await h.posture('idle');const l=await load(form);if(forbid){watch=newWatch();watch.forbid=true;}start();await stable(form+' committed ground');adapter??=last.canvas.getContext('webgl2').getParameter(last.canvas.getContext('webgl2').getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??last.canvas.getContext('webgl2').RENDERER);return l;}
 try{
  need(live.cheekOnly===true&&isMatureRoundedFamilyProfile(live.verifiedReadProfile),'private exact rounded packaged pair only');
  need(Number.isFinite(h.doubleClickMs)&&h.doubleClickMs<1200,'platform double-click interval too long for reviewed accepted/rejected click series; no system change');
  const M=await switchGround('mature');const quiet=await next('original un-touched stance');picture.push(['quiet current actual draw',quiet]);report.normal.start=M;points=scan().data;
  const normal=await series('normal',true);Object.assign(report.normal,normal);
  await awaitIt(()=>watch.notice&&watch.hold,2600,'eye-first notice and real held hand');const notice=watch.notice,hold=watch.hold,first=watch.firstTap.shot;picture.push(['first ordinary accepted tap',first],['eyes first (w=0)',notice],['actual held near-face hand',hold]);
  const actual={firstWristMm:Math.max(mm(first.wrist.R,quiet.wrist.R),mm(first.wrist.L,quiet.wrist.L)),firstPixels:changed(quiet.pic,first.pic),raiseMm:1000*(hold.wrist.R[1]-quiet.wrist.R[1]),rightWristMm:mm(hold.wrist.R,quiet.wrist.R),otherWristMm:mm(hold.wrist.L,quiet.wrist.L),rootMm:mm(hold.root,quiet.root),ankleMm:Math.max(...hold.ankles.map((p,i)=>mm(p,quiet.ankles[i]))),hipMm:mm(hold.hip,quiet.hip),contactStable:same(hold.feet,quiet.feet),pixels:changed(quiet.pic,hold.pic),visibleHand:hold.visibleHand};
  report.normal.actual=actual;report.normal.first=pub(first);report.normal.notice=pub(notice);report.normal.hold=pub(hold);
  need(hold.policy==='regional_contact'&&Number.isSafeInteger(hold.policyGeneration)&&first.phase===null&&first.tactile?.provisional===false&&actual.firstWristMm<35&&notice.weight===0&&notice.gaze>.055&&notice.id<hold.id&&hold.id>quiet.id&&hold.visibleHand.count>0&&actual.raiseMm>180&&actual.rightWristMm>180&&actual.otherWristMm<45&&actual.ankleMm<2&&actual.rootMm<2&&actual.contactStable&&hold.soles?.valid&&hold.activityDraws?.book===0&&hold.activityDraws?.seat===0&&actual.pixels.opaque+actual.pixels.silhouette>=80,'real near-side hand/face gesture or standing preservation not witnessed');
  await awaitIt(()=>watch.recovered,2800,'full ordinary return');const recovered=watch.recovered;picture.push(['returned original free hands',recovered]);report.normal.recovered=pub(recovered);report.normal.phases=watch.phases;
  need(watch.phases.filter(q=>q.phase==='notice').length===1&&watch.phases.some(q=>q.phase==='return')&&recovered.phase===null&&mm(recovered.wrist.R,quiet.wrist.R)<30&&mm(recovered.wrist.L,quiet.wrist.L)<30&&same(recovered.feet,quiet.feet),'not one full reversible phrase');
  // One second same-region episode only for generation cancellation; not a
  // second visual acceptance or a new fixture. Wait for the prior bout to end.
  await sleep(Math.max(0,normal.last.up+Math.max(4300,expected(h.doubleClickMs)+600)-performance.now()));await stable('before second bout');points=scan().data;
  const second=await series('generation cancel',false);report.generation.accepted=second.acceptedCount;report.generation.acceptedCounts=second.counts;await awaitIt(()=>last?.pose.cheekPhrase?.phase==='approach'&&last.pose.cheekPhrase.weight>.04&&last.pose.cheekPhrase.weight<.30,850,'active old model phrase');report.generation.oldFrame={id:last.id,phase:last.pose.cheekPhrase.phase,weight:last.pose.cheekPhrase.weight};
  const pendingBefore=trace(),isTorso=q=>q?.part==='body'&&q.detail?.region==='torso'&&(q.alpha??0)>=100;
  // Find a broad interior torso sample on the CURRENT rendered pose. Prefer
  // the lower screen-left side opposite the raised model-R hand, but the
  // actual anatomical label is still the real material/depth pick, not X/Y.
  const torso=scan().data.filter(z=>isTorso(z.q));
  torso.sort((a,b)=>b.neighbors-a.neighbors||Number(b.p[0]<.5)-Number(a.p[0]<.5)||b.p[1]-a.p[1]||b.q.alpha-a.q.alpha);
  const pendingTarget=pick(torso,isTorso);need(pendingTarget,'no stable exposed old-model torso for generation cancellation');
  const pending=await rawTap('old generation pending torso',pendingTarget);need(pending.down-second.last.up>=expected(h.doubleClickMs)-5,'pending tap collided with OS double-click');
  // Switch immediately after release; old arbitration and the active arm are
  // invalidated by the real model replacement, not a direct pose reset.
  need(tally(pendingBefore,trace()).attempts===0,'old release already submitted');const Q=await switchGround('chibi',true);need(Q.epoch>M.epoch,'new native model generation did not commit');await sleep(expected(h.doubleClickMs)+350);await awaitIt(()=>!!last,500,'new Q actual draw');if(fault)throw fault;const q=await next('new Q without old gesture');picture.push(['new Q generation: no old gesture',q]);
  const qCounts=tally(pendingBefore,trace());need(Object.values(qCounts).every(x=>x===0)||qCounts.attempts===0&&qCounts.receipts===0&&qCounts.accepted===0&&qCounts.bubbleRequests===0&&qCounts.bubbleReceipts===0&&qCounts.dragRequests===0&&qCounts.directedTouches===0&&qCounts.passive===0,'stale input accounted on replacement');
  const back=await switchGround('mature',true);need(back.epoch>Q.epoch,'M generation not replaced');await sleep(780);if(fault)throw fault;const ret=await next('returned M no resurrection');need(!ret.phase&&qCounts.attempts===0&&tally(pendingBefore,trace()).accepted===0&&tally(pendingBefore,trace()).receipts===0,'old gesture or receipt revived');
  report.generation={...report.generation,old:M,newQ:Q,restoredM:back,qDraw:pub(q),restoredDraw:pub(ret),counts:tally(pendingBefore,trace()),cancelled:true};report.passed=true;
 }catch(e){report.issues.push(String(e));}finally{
  live.stop();watch=null;request=null;h.controls.cancelInput();await h.controls.probe(null);report.draws=draws;report.adapter=adapter;
  if(picture.length){try{
   const w=Math.max(...picture.map(x=>x[1].pic.width)),ht=Math.max(...picture.map(x=>x[1].pic.height)),s=document.createElement('canvas');s.width=2*w;s.height=Math.ceil(picture.length/2)*(ht+27);const ctx=s.getContext('2d');ctx.fillStyle='#edf2f8';ctx.fillRect(0,0,s.width,s.height);ctx.font='15px sans-serif';ctx.fillStyle='#152337';
   picture.forEach(([name,p],i)=>{const x=(i%2)*w,y=Math.floor(i/2)*(ht+27);ctx.fillText(name+' · draw '+p.id,x+6,y+18);ctx.drawImage(p.pic,x,y+27);});
   const png=await new Promise(r=>s.toBlob(r,'image/png'));need(png&&png.size<8e6,'private witness image size');await h.invoke('desktop_pose_sheet',{kind:'anatomical_live_mature',png:Array.from(new Uint8Array(await png.arrayBuffer()))});report.sheet={panels:picture.length,panel:[w,ht]};
  }catch(e){report.issues.push('sheet: '+String(e));report.passed=false;}}
 }
 return report;
}
