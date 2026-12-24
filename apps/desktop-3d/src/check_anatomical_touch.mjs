// Private actual renderer/ordinary handlers, not a second touch implementation.
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {bindRotation,quatMul,quatInverse} from '../../../packages/aqua-avatar-runtime/src/pose_math.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),need=(v,s)=>{if(!v)throw Error(s);};
const key=q=>q?.detail? q.detail.region+':'+(q.detail.side??''):q?.part??'blank';
const wanted=[
 ['ear-L',q=>key(q)==='fin:L'],['ear-R',q=>key(q)==='fin:R'],
 ['face',q=>q.detail?.region==='face'],['hair',q=>q.detail?.region==='hair'],
 ['torso',q=>q.detail?.region==='torso'],['arm-L',q=>['hand','sleeve'].includes(q.detail?.region)&&q.detail.side==='L'],
 ['arm-R',q=>['hand','sleeve'].includes(q.detail?.region)&&q.detail.side==='R'],
 ['foot-L',q=>key(q)==='foot:L'],['foot-R',q=>key(q)==='foot:R'],
 ['leaf-L',q=>key(q)==='leaf:L'],['leaf-R',q=>key(q)==='leaf:R'],
];
const angles=[0,Math.PI/4,-Math.PI/4,Math.PI/2,-Math.PI/2,Math.PI];
const fields=['headYaw','headPitch','headRoll','chestYaw','chestPitch','armPitchL','armPitchR','shoulderYawL','shoulderYawR'];
const deg=x=>x*180/Math.PI;
const dist=(a,b)=>1000*Math.hypot(...a.map((v,i)=>v-b[i]));
const tally=(a,b)=>Object.fromEntries(['attempts','receipts','accepted','bubbleRequests','bubbleReceipts','dragRequests','attentionPulses','directedTouches','passive'].map(k=>[k,(b[k]??0)-(a[k]??0)]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// A freshly received, coordinate-matched event only; duplicate/coalesced
// messages may not use a saved move. Sequence is independent of ring length.
export function freshPointerEvent(events,after,type,p,size,trusted,buttons){
 return events.findLast(q=>q.seq>after&&q.type===type&&q.canvas&&q.trusted===trusted&&
   (buttons===undefined||q.buttons===buttons)&&q.p.every((v,i)=>Math.abs(v-p[i])<3/size[i]));
}
export function matchingTactile(detail,t){return !!t&&t.region===detail.region&&t.side===detail.side;}
export function hairResponseGate(side,delta,hairLocalDeg){
 const head=Math.abs(delta[side?'headRoll':'headPitch']??0);
 return head>.15&&hairLocalDeg>.1;
}
function capture(c){
 const copy=document.createElement('canvas');copy.width=c.width;copy.height=c.height;copy.getContext('2d').drawImage(c,0,0);return copy;
}
function changed(a,b){
 const A=a.getContext('2d').getImageData(0,0,a.width,a.height).data,B=b.getContext('2d').getImageData(0,0,b.width,b.height).data;
 let opaque=0,silhouette=0;for(let i=0;i<A.length;i+=4){if(A[i+3]>220&&B[i+3]>220&&Math.max(...[0,1,2].map(k=>Math.abs(A[i+k]-B[i+k])))>=8)opaque++;
  if(Math.abs(A[i+3]-B[i+3])>32) silhouette++;}
 return {opaque,silhouette};
}
export async function checkAnatomicalTouch(h){
 const rows=[],issues=[],receipts=[],events=[],photos=new Map(),trace=()=>({...h.trace});
 let inputMode='native-owned-child',transportError=null,observed=0,pointerId=71,downAttempt=null,relocations=0;
 const box=()=>h.canvas().getBoundingClientRect();
 const screen=p=>{const b=box();return [b.left+p[0]*b.width,b.top+p[1]*b.height];};
 const isCanvas=p=>document.elementFromPoint(...screen(p))===h.canvas();
 const viewport=p=>{const c=screen(p);return[c[0]/innerWidth,c[1]/innerHeight];};
 function listen(e){
  const b=box(),p=[(e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height];
  const canvas=e.target===h.canvas(),hit=canvas&&p.every(v=>v>=0&&v<1)?h.hit(...p):null;
  events.push({seq:++observed,type:e.type,trusted:e.isTrusted,canvas,p,hit:hit&&{part:hit.part,detail:hit.detail,alpha:hit.alpha},button:e.button,buttons:e.buttons});
  if(events.length>360)events.shift();
 }
 for(const t of ['pointermove','pointerdown','pointerup'])document.addEventListener(t,listen,true);
 function synthetic(type,p){
  const [clientX,clientY]=screen(p),down=type==='pointerdown';
  h.canvas().dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,pointerId,pointerType:'mouse',clientX,clientY,screenX:clientX,screenY:clientY,button:type==='pointermove'?-1:0,buttons:down?1:0}));
 }
 async function native(type,p){
  const action={pointermove:'move',pointerdown:'down',pointerup:'up'}[type];
  return h.invoke('verify_anatomical_mouse',{action,point:viewport(p)});
 }
 // Unlike pointerdown/up, Chromium can coalesce a move to the identical physical
 // pixel. Move to a verified distant *own canvas* blank and then back; no
 // buttons used, no old event counted, no fabricated event.
 async function rawEvent(type,p,buttons){
  const route=type==='pointermove'?await h.controls.probe(viewport(p)):null;
  const n=observed,at=performance.now(),size=[box().width,box().height];
  let routed=null;
  if(type==='pointerdown')downAttempt=p;
  if(inputMode==='native-owned-child')routed=await native(type,p);else synthetic(type,p);
  const find=()=>freshPointerEvent(events,n,type,p,size,inputMode==='native-owned-child',buttons);
  let ev=find();
  while(!ev&&performance.now()-at<380){await sleep(10);ev=find();}
  need(ev,'no fresh coordinate-matched '+type+' '+JSON.stringify({type,p,routed,after:n,tail:events.slice(-2)}));
  if(type==='pointerup')downAttempt=null;
  return {...ev,route};
 }
 const pixelDistance=(a,b)=>Math.hypot((a[0]-b[0])*box().width,(a[1]-b[1])*box().height);
 async function relocatePointer(p,reason){
  need(!downAttempt,'cannot reposition while a button is pressed');
  const last=events.at(-1)?.p??p;
  const safe=[[.025,.025],[.975,.025],[.025,.975],[.975,.975],[.5,.025],[.025,.5],[.975,.5],[.5,.975]]
   .filter(q=>isCanvas(q)&&h.hit(...q).part===null&&pixelDistance(q,p)>20&&pixelDistance(q,last)>20);
  need(safe.length,'no distant verified transparent own-canvas point for move separation');
  const before=trace(),away=await rawEvent('pointermove',safe[0],0),back=await rawEvent('pointermove',p,0);
  const counts=tally(before,trace());
  need(away.hit?.part===null&&away.route===true&&back.seq>away.seq&&Object.values(counts).every(n=>n===0),
    'pointer separation produced a nonblank route or unexpected interaction');
  relocations++;
  return {...back,relocation:{reason,point:away.p,seq:away.seq,trusted:away.trusted,route:away.route,counts}};
 }
 async function event(type,p,buttons){
  if(type!=='pointermove')return rawEvent(type,p,buttons);
  const last=events.at(-1);
  if(inputMode==='native-owned-child'&&last?.p&&pixelDistance(last.p,p)<6)
    return relocatePointer(p,'same physical cursor region');
  try{return await rawEvent(type,p,buttons);}
  catch(error){
   if(inputMode!=='native-owned-child'||downAttempt||!String(error).includes('no fresh coordinate-matched pointermove'))throw error;
   // A true new move to the target must still arrive; one bounded retry.
   return relocatePointer(p,'coalesced move: '+String(error).slice(0,160));
  }
 }
 async function tap(point){
  const move=await event('pointermove',point,0),down=await event('pointerdown',point,1),up=await event('pointerup',point,0);
  need(key(down.hit)===key(up.hit)&&key(move.hit)===key(up.hit),'contact changed during movement/press/release');
  return {move,down,up};
 }
 async function runCase(form,name,fn){
  try{return await fn();}
  catch(error){
   issues.push({form,name,reason:String(error)});rows.push({form,name,caseError:String(error),ok:false});
   // A partial real down must be released only after the ordinary pending
   // gesture is cancelled. No retry of an uncertain tactile request.
   h.controls.cancelInput();
   if(downAttempt){
    const p=downAttempt;
    try{await rawEvent('pointerup',p,0);}catch(releaseError){issues.push({form,name,reason:'owned pointer release failed: '+String(releaseError)});throw releaseError;}
   }
   await h.controls.probe(null);await sleep(2100);return null;
  }
 }
 // One render strip/readback per sampled row; candidates are selected using
 // depth-winning material/detail and surrounding matching pixels only.
 function scan(){
  const b=box(),dx=Math.max(3,Math.ceil(b.width/120)),dy=Math.max(3,Math.ceil(b.height/110));
  const xs=Array.from({length:Math.floor((b.width-2)/dx)},(_,i)=>(i*dx+1.5)/b.width),ys=Array.from({length:Math.floor((b.height-2)/dy)},(_,i)=>(i*dy+1.5)/b.height);
  const strips=ys.map(y=>h.hitRow(xs,y));const data=[];
  for(let j=0;j<ys.length;j++)for(let i=0;i<xs.length;i++){
   const q=strips[j][i],p=[xs[i],ys[j]];
   if(!q||(!q.detail&&q.part!=='prop'&&q.part!==null)||!isCanvas(p))continue;
   const k=key(q);let neighbors=0;
   for(const [a,b0]of [[i-1,j],[i+1,j],[i,j-1],[i,j+1],[i-1,j-1],[i+1,j+1]])if(strips[b0]?.[a]&&key(strips[b0][a])===k)neighbors++;
   if((q.detail&&q.alpha<100)||neighbors<2)continue;
   data.push({p,q,neighbors});
  }
  data.sort((a,b)=>b.neighbors-a.neighbors||b.q.alpha-a.q.alpha);
  return {data,rows:ys.length,columns:xs.length};
 }
 function pick(data,test){
  const found=data.find(z=>{if(!test(z.q)||!isCanvas(z.p))return false;const actual=h.hit(...z.p);return key(actual)===key(z.q)&&actual.alpha>=(z.q.part?100:0);});
  return found??null;
 }
 async function pairFor(posture,angle){h.controls.cancelInput();await h.controls.probe(null);return h.preparePair(posture,false,angle);}
 const anchors=(a,b)=>{
  const g=h.rig(),A=evaluatePoseWorldMatrices(g.nodes,a),B=evaluatePoseWorldMatrices(g.nodes,b),aa=getActivityAnchors(g.nodes,A,a),bb=getActivityAnchors(g.nodes,B,b);
  need(aa&&bb,'actual activity anchors unavailable');
  let hairLocal={bound:0,maxDeg:0,node:null};
  if(a.tactile?.region==='hair'&&a.cranialKinematic?.binding?.owner===g.nodes&&b.cranialKinematic?.binding?.owner===g.nodes){
   const q=(mat,i)=>quatMul(quatInverse(bindRotation(mat[g.nodes[i].parent]).q),bindRotation(mat[i]).q);
   for(const entry of a.cranialKinematic.binding.bindings){if(entry.isEar||g.nodes[entry.i].parent<0)continue;
    const qa=q(A,entry.i),qb=q(B,entry.i);
    const dot=Math.abs(qa.reduce((n,v,k)=>n+v*qb[k],0));
    const d=deg(2*Math.acos(Math.min(1,Math.max(0,dot))));
    hairLocal.bound++;if(d>hairLocal.maxDeg){hairLocal.maxDeg=d;hairLocal.node=g.nodes[entry.i].name;}
   }
  }
  return {hairLocal,hand:Math.max(...aa.hands.map((p,i)=>dist(p,bb.hands[i]))),seat:dist(aa.seat,bb.seat),root:dist(a.rootPosition,b.rootPosition),
   leaf:Object.fromEntries(['L','R'].map(s=>[s,Math.max(0,...g.nodes.flatMap((n,i)=>new RegExp('(?:Q fluke\\.|Aqua_fluke\\.|tail_fluke_)'+s+'$','i').test(n.name)?[dist([A[i][12],A[i][13],A[i][14]],[B[i][12],B[i][13],B[i][14]])]:[]))]))};
 };
 const deltaFields=(a,b)=>Object.fromEntries([...fields,...['finEarL','finEarR','hairL','hairR','hairBack'].map(k=>'secondary.'+k)].map(k=>{const get=t=>k.startsWith('secondary.')?t.secondary?.[k.slice(10)]??0:t[k]??0;return[k,deg(get(a)-get(b))]}));
 async function stepFor(pair,ms,fn){
  const t=performance.now();let prev=t;
  while(performance.now()-t<ms){
   const n=performance.now(),dt=Math.max(.001,Math.min(.05,(n-prev)/1000));prev=n;
   const result=pair.step(dt);fn?.(result,n-t);await sleep(16);
  }
 }
 async function trial(form,posture,name,angle,point,pair,photo=false){
  const before=trace(),world=(await h.invoke('desktop_status')).chat,raw=await tap(point.p),release=performance.now();
  const goal=key(point.q);need(key(raw.up.hit)===goal,'actual release hit did not match chosen detail');
  let peak=0,maxGuard=0,firstMs=null,peakDelta={},peakAnchors=null,maxHand=0,maxSeat=0,maxRoot=0,final=null,peakPic=null,peakQuiet=null;
  let activityStable=true,footStable=true,receiptSeen=false,away=0,counterturn=0,maxLateralMm=0,observedTactile=null,hairLocal={bound:0,maxDeg:0,node:null};
  await stepFor(pair,h.doubleClickMs+2350,({pose:a,quiet:b})=>{
   const t=a.tactile,matches=matchingTactile(point.q.detail,t);
   if(t&&(!observedTactile||t.amount>observedTactile.amount))observedTactile={region:t.region,side:t.side,gesture:t.gesture,amount:t.amount,atMs:performance.now()-release};
   const av=anchors(a,b);maxHand=Math.max(maxHand,av.hand);maxSeat=Math.max(maxSeat,av.seat);maxRoot=Math.max(maxRoot,av.root);
   if(matches&&av.hairLocal.bound>0){hairLocal.bound=av.hairLocal.bound;if(av.hairLocal.maxDeg>hairLocal.maxDeg)hairLocal=av.hairLocal;}
   activityStable&&=same(a.activityPose,b.activityPose);footStable&&=same(a.footContacts,b.footContacts);
   receiptSeen||=(trace().receipts>before.receipts);
   if(matches&&t.amount>.003){if(firstMs==null)firstMs=performance.now()-release;const sign=t.side==='L'?-1:t.side==='R'?1:0,turn=deg(a.headYaw-b.headYaw)*sign;away=Math.max(away,-turn);counterturn=Math.max(counterturn,turn);maxLateralMm=Math.max(maxLateralMm,Math.abs(t.lateral??0)*1000);}
   if(matches&&t.amount>peak){peak=t.amount;peakDelta=deltaFields(a,b);peakAnchors=av;peakPic=capture(h.canvas());peakQuiet=b;}
   maxGuard=Math.max(maxGuard,t?.guarded??0);final={amount:matches?t.amount:0,head:Math.abs(a.headYaw-b.headYaw),guard:t?.guarded??0};
  });
  const after=trace(),later=(await h.invoke('desktop_status')).chat,counts=tally(before,after);
  let pixels=null;
  if(peakPic&&peakQuiet){h.draw(peakQuiet);const quietPic=capture(h.canvas());h.draw(h.pose());pixels=changed(peakPic,quietPic);
   if(photo){photos.get(form).push({name,heading:Math.round(deg(angle)),point:point.p,raw:quietPic,response:peakPic});}}
  const kind=point.q.part==='head'?'pet':point.q.part==='tail'?'tail':'poke';
  const ledger=same(later.world_state.interactions,[...world.world_state.interactions,kind].slice(-3))&&later.messages.length===world.messages.length;
  const reading=posture!=='read'||(later.world_state.life.reading&&world.world_state.life.reading&&same(later.world_state.life.reading.book,world.world_state.life.reading.book)&&maxHand<3&&maxSeat<.1&&activityStable);
  const local=(Math.max(0,...Object.values(peakDelta).map(Math.abs))>.15||Math.max(0,...Object.values(peakAnchors?.leaf??{}))>.3);
  const fail=[];
  if(counts.attempts!==1||counts.receipts!==1||counts.accepted!==1||counts.bubbleRequests||counts.dragRequests||raw.move.route!==false)fail.push('not exactly one native receipt and opaque route');
  if(!ledger)fail.push('native ledger/chat changed unexpectedly');
  if(!receiptSeen||firstMs===null||peak<.025||!local||!pixels||pixels.opaque+pixels.silhouette<12)fail.push('no matching tactile/visible response');
  if(!reading)fail.push('reading hands/book/support changed');
  if(!activityStable||maxRoot>.1)fail.push('action/root changed');
  const region=point.q.detail.region,side=point.q.detail.side,other=side==='L'?'R':'L';
  const component=k=>Math.abs(peakDelta[k]??0);
  // A matching label and generic nod are insufficient evidence of regional response.
  let regional=true,regionalEvidence='visible matched tactile + pose';
  if(region==='fin'){regional=component('secondary.finEar'+side)>.15&&component('secondary.finEar'+side)>component('secondary.finEar'+other);regionalEvidence='preferential touched-side ear';}
  if(region==='face'&&side){regional=away>.15&&counterturn>.10;regionalEvidence='away and counter-turn';}
  if(region==='torso'){regional=component('chestPitch')>.15;regionalEvidence='trunk response';}
  if(region==='foot'){regional=component('chestPitch')>.1&&maxLateralMm>.15;regionalEvidence='lower-body lateral load/trunk, not a foot kick';}
  if(posture==='idle'&&['sleeve','hand'].includes(region)){regional=component('armPitch'+side)>.15;regionalEvidence='same-arm response';}
  if(region==='hair'){regional=hairResponseGate(side,peakDelta,hairLocal.maxDeg);regionalEvidence=(side?'sided head roll':'symmetric crown pitch')+' + actual parent-local weighted hair joint deformation';}
  if(region==='leaf'){regional=(peakAnchors?.leaf?.[side]??0)>.3;regionalEvidence='actual leaf anchor displacement; not proof of localized leaf bending';}
  if(!regional)fail.push('regional actuator not distinguished: '+regionalEvidence);
  if(final?.amount>.06||final?.guard>.06)fail.push('no short recovery');
  rows.push({form,posture,name,angleDeg:Math.round(deg(angle)),point:point.p,detail:point.q.detail,alpha:point.q.alpha,
   input:{down:raw.down.trusted,up:raw.up.trusted},move:{seq:raw.move.seq,route:raw.move.route,trusted:raw.move.trusted,relocation:raw.move.relocation??null},counts,firstMs,observedTactile,peak,maxGuard,peakDelta,peakAnchors,hairLocal,maxHand,maxSeat,maxRoot,activityStable,footStable,away,counterturn,maxLateralMm,regional,regionalEvidence,final,pixels,ledger,reading,fail});
  for(const f of fail)issues.push({form,name,reason:f});
 }
 async function negative(form,posture,angle,pair,point,name){
  const before=trace(),ledger=(await h.invoke('desktop_status')).chat;const click=await tap(point.p);await stepFor(pair,h.doubleClickMs+170);
  const counts=tally(before,trace()),after=(await h.invoke('desktop_status')).chat,ok=counts.attempts===0&&counts.receipts===0&&counts.accepted===0&&counts.bubbleRequests===0&&click.move.route===true&&same(ledger.world_state.interactions,after.world_state.interactions);
  rows.push({form,posture,name,angleDeg:Math.round(deg(angle)),point:point.p,hit:click.up.hit,clickThrough:click.move.route,move:{seq:click.move.seq,trusted:click.move.trusted,relocation:click.move.relocation??null},counts,ok});if(!ok)issues.push({form,name,reason:'non-skin produced accounting'});
 }
 try{
  // Verify transport on a depth-winning opaque own-canvas pixel before any tactile input.
  await h.switchForm('chibi');await h.posture('idle');await pairFor('idle',0);const probe=scan(),blank=pick(probe.data,q=>!!q.detail);
  need(blank,'no opaque owned-canvas pixel for transport calibration');
  try{await event('pointermove',blank.p,0);}catch(err){transportError=String(err);inputMode='synthetic-DOM-only';h.controls.cancelInput();await event('pointermove',blank.p,0);}
  for(const form of ['chibi','mature']){
   photos.set(form,[]);try{await h.switchForm(form);await h.posture('idle');
   // Cache only points from a settled, actual matched heading. Validate the
   // precise point anew on every trial; a lost or occluded target stays missing.
   const choices=new Map(),scans=new Map();let blankChoice=null;
   for(const angle of angles){
    await pairFor('idle',angle);const s=scan();scans.set(angle,s);
    for(const [name,test]of wanted){if(choices.has(name))continue;const p=pick(s.data,test);if(p)choices.set(name,{angle,p});}
    blankChoice??=pick(s.data,q=>q.part===null)&&{angle,p:pick(s.data,q=>q.part===null)};
    if(wanted.every(([name])=>choices.has(name)))break;
   }
   for(const [name,test]of wanted){
    const chosen=choices.get(name);if(!chosen){rows.push({form,posture:'idle',name,uncovered:true});issues.push({form,name,reason:'not visible under tested headings'});continue;}
    const pair=await pairFor('idle',chosen.angle),point=pick([chosen.p,...scans.get(chosen.angle).data],test);
    if(!point){rows.push({form,posture:'idle',name,uncovered:true});issues.push({form,name,reason:'actual region no longer exposed'});continue;}
    await runCase(form,name,()=>trial(form,'idle',name,chosen.angle,point,pair,['ear-R','face','hair','torso','arm-L','foot-L','leaf-L'].includes(name)));
   }
   // A genuinely exposed side lock is a distinct optional spatial sample.
   // Keep 'hair' as the central/ordinary stable sample, and never infer a side.
   const sideHair=[...scans].find(([angle,z])=>z.data.some(k=>k.q.detail?.region==='hair'&&['L','R'].includes(k.q.detail.side)));
   if(sideHair)await runCase(form,'hair-side',async()=>{
    const [angle,z]=sideHair,pair=await pairFor('idle',angle),p=pick(z.data,q=>q.detail?.region==='hair'&&['L','R'].includes(q.detail.side));
    if(p)await trial(form,'idle','hair-side',angle,p,pair,false);
    else rows.push({form,name:'hair-side',uncovered:true});
   });
   else rows.push({form,name:'hair-side',uncovered:true});
   await runCase(form,'blank',async()=>{
    if(!blankChoice)throw Error('no verified exposed blank');
    const pair=await pairFor('idle',blankChoice.angle),point=pick(scans.get(blankChoice.angle).data,q=>q.part===null);
    need(point,'blank moved out of view');await negative(form,'idle',blankChoice.angle,pair,point,'blank');
   });
   // Short repeats, within the native 2s cooldown but after the separate
   // double-click interval, must not turn into a new accepted event.
   const ear=choices.get('ear-R');
   await runCase(form,'short repeat native cooldown',async()=>{if(ear&&h.doubleClickMs<1200){
    await sleep(2100);let pair=await pairFor('idle',ear.angle),point=pick(scans.get(ear.angle).data,wanted[1][1]);
    if(point){const before=trace();await tap(point.p);await stepFor(pair,h.doubleClickMs+220);
     const one=trace(),fresh=pick(scans.get(ear.angle).data,wanted[1][1])??pick(scan().data,wanted[1][1]);
     if(fresh){await tap(fresh.p);await stepFor(pair,h.doubleClickMs+200);const two=trace(),a=tally(before,one),b=tally(one,two);
      await stepFor(pair,2200);const recovery=h.pose().tactile?.amount??0,ok=a.accepted===1&&b.attempts===1&&b.receipts===1&&b.accepted===0&&b.bubbleRequests===0&&recovery<.06;
      rows.push({form,name:'short repeat native cooldown',a,b,recovery,ok});if(!ok)issues.push({form,name:'short repeat',reason:'duplicate or recovery failed'});
     }else issues.push({form,name:'short repeat',reason:'ear moved behind another surface'});
    }
   }else issues.push({form,name:'short repeat',reason:'no ear or platform double click interval too long'});});
   // Real repeated *accepted* ear taps, spaced to obey the native 2s
   // accounting guard. The short rejection above tests the separate gate.
   await runCase(form,'guarded repeated accepted',async()=>{if(ear&&h.doubleClickMs<1200){
    await sleep(2100);const pair=await pairFor('idle',ear.angle),samples=[];let guard=0;
    for(let attempt=0;attempt<4;attempt++){
     const p=pick(scans.get(ear.angle).data,wanted[1][1])??pick(scan().data,wanted[1][1]);if(!p)break;
     const before=trace();await tap(p.p);
     // Preserve actual controller time across all accepted repeats.
     await stepFor(pair,2350,({pose:q})=>{guard=Math.max(guard,q.tactile?.guarded??0);});
     samples.push(tally(before,trace()));
    }
    await stepFor(pair,1900);const recovery=h.pose().tactile?.amount??0,ok=samples.length===4&&samples.every(s=>s.accepted===1&&s.receipts===1&&s.attempts===1)&&guard>.003&&recovery<.06;
    rows.push({form,name:'guarded repeated accepted',samples,guard,recovery,ok});
    if(!ok)issues.push({form,name:'guarded repeated accepted',reason:'missing accepted series, bounded guard or recovery'});
   }else issues.push({form,name:'guarded repeated accepted',reason:'not exposed or platform interval too long'});});
   // Movement from the real right ear to a face pixel, release on different
   // anatomical detail (same broad head) must not reinterpret it as a tap.
   await runCase(form,'right-ear then face mouse move',async()=>{const crossed=[...scans].find(([a,s])=>s.data.some(z=>wanted[1][1](z.q))&&s.data.some(z=>wanted[2][1](z.q)));
   if(crossed){const [angle,s]=crossed,pair=await pairFor('idle',angle),e=pick(s.data,wanted[1][1]),f=pick(s.data,wanted[2][1]);
    if(e&&f){const before=trace();
     const moveEar=await event('pointermove',e.p,0),moveFace=await event('pointermove',f.p,0);
     // Separate accepted trials above establish their different target actuators.
     // These two honest moves establish cursor target discrimination, not double hover.
     const counts=tally(before,trace()),ok=key(moveEar.hit)==='fin:R'&&moveFace.hit?.detail?.region==='face'&&counts.attempts===0;
     rows.push({form,name:'right-ear then face mouse move',ear:moveEar.hit,face:moveFace.hit,counts,ok});if(!ok)issues.push({form,name:'ear/face path',reason:'distinct visible targets not received'});
     await stepFor(pair,160);
    }else issues.push({form,name:'ear/face path',reason:'not exposed after reset'});
   }else issues.push({form,name:'ear/face path',reason:'not simultaneously exposed'});});
   await runCase(form,'reading and prop',async()=>{
   await h.posture('read');const readPair=await pairFor('read',0),readScan=scan(),hand=pick(readScan.data,q=>['sleeve','hand'].includes(q.detail?.region)),prop=pick(readScan.data,q=>q.part==='prop');
   need(h.pose().activityPose?.read>.95,'actual book posture missing');
   if(hand)await runCase(form,'reading sleeve/hand',()=>trial(form,'read','reading sleeve/hand',0,hand,readPair,true));
   else issues.push({form,name:'reading sleeve/hand',reason:'no exposed anatomical hand/sleeve'});
   if(prop)await runCase(form,'occluding book prop',async()=>{const pair=await pairFor('read',0),p=pick(readScan.data,q=>q.part==='prop');need(p,'book occlusion no longer visible');await negative(form,'read',0,pair,p,'occluding book prop');});
   else issues.push({form,name:'book prop',reason:'no depth-winning book sample exposed'});});
   }catch(error){issues.push({form,reason:'form setup/transport incomplete: '+String(error)});h.controls.cancelInput();if(downAttempt)throw error;}
   // Preserve valid visual witnesses even if another case failed.
   await runCase(form,'physical reaction sheet',async()=>{
   const frames=photos.get(form);
   if(frames.length){
    const w=frames[0].raw.width,ht=frames[0].raw.height,s=document.createElement('canvas');s.width=w*2+8;s.height=frames.length*(ht+32);
    const c=s.getContext('2d');c.fillStyle='#edf2f8';c.fillRect(0,0,s.width,s.height);c.font='18px sans-serif';c.fillStyle='#152337';
    for(let i=0;i<frames.length;i++){
     const {name,heading,point,raw,response}=frames[i],y=i*(ht+32);c.fillText(form+' '+name+' · quiet '+heading+'°',8,y+22);c.fillText('actual accepted response · '+inputMode,w+16,y+22);
     c.drawImage(raw,0,y+32);c.drawImage(response,w+8,y+32);c.strokeStyle='#b62f59';c.beginPath();c.arc(point[0]*w,y+32+point[1]*ht,5,0,Math.PI*2);c.stroke();
    }
    const blob=await new Promise(resolve=>s.toBlob(resolve,'image/png'));need(blob&&blob.size<8e6,'oversize real-size private reaction sheet');
    await h.invoke('desktop_pose_sheet',{kind:'anatomical_touch_'+form,png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
    receipts.push({form,rows:frames.length,panel:[w,ht],dpr:devicePixelRatio});
   }});
  }
  const gl=h.canvas().getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
  return {scope:'actual selected packaged WebView2 depth-winning anatomy + ordinary gesture/native accounting; fixed natural heading fixture, no external OS input',inputMode,transportError,
   adapter:gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),relocations,rows,issues,receipts,passed:inputMode==='native-owned-child'&&issues.length===0};
 }catch(error){issues.push({reason:'fixture aborted: '+String(error)});return {scope:'partial actual isolated anatomy replay',inputMode,transportError,relocations,rows,issues,receipts,passed:false};}finally{for(const t of ['pointermove','pointerdown','pointerup'])document.removeEventListener(t,listen,true);h.controls.cancelInput();await h.controls.probe(null);}
}
