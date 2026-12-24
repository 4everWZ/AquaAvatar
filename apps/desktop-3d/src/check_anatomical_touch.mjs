// Private actual renderer/ordinary handlers, not a second touch implementation.
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {footSkinSamples,skinSoleWitness} from '../../../packages/aqua-avatar-runtime/src/sole_probe.mjs';
import {activityBookPagePoint} from '../../../packages/aqua-avatar-runtime/src/activity_props.mjs';
import {bindRotation,quatMul,quatInverse,rotateVector,unit,subtract} from '../../../packages/aqua-avatar-runtime/src/pose_math.mjs';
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
// Actual rendered ankle and toe bone endpoints, measured against the same
// body step with the accepted anatomical overlay removed.
function footLocal(g,A,B){
 return Object.fromEntries(['L','R'].map(s=>{
  const ankle=g.nodes.findIndex(n=>new RegExp('^(?:J_Bip_'+s+'_Foot|foot\\.'+s+')$','i').test(n.name));
  const toe=g.nodes.findIndex(n=>n.parent===ankle&&/toe/i.test(n.name));need(ankle>=0&&toe>=0,'actual shoe bones unavailable');
  const q=(W,i)=>Array.from(W[i].slice(12,15));
  return [s,Math.max(dist(q(A,ankle),q(B,ankle)),dist(q(A,toe),q(B,toe)))];
 }));
}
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

// The actual book uses the current two hand anchors, root forward and read
// activation (activity_props.mjs). Relative offsets alone cannot establish
// that the book or both wrists stayed fixed in world space.
export function readingBookFrame(a,read){
 const {hands,forward:f,scale}=a;
 if(hands?.length!==2||f?.length!==3||!(scale>0&&read>.05))return null;
 const right=[f[2],0,-f[0]],vertical=[.6*f[0],.8,.6*f[2]],outward=[.8*f[0],-.6,.8*f[2]];
 const w=Math.max(scale*.158,Math.hypot(...hands[0].map((x,i)=>x-hands[1][i]))*.62)*read;
 const spine=hands[0].map((x,i)=>(x+hands[1][i])/2+outward[i]*w*.27);
 const axes=[right,vertical,outward],local=hands.map(v=>axes.map(axis=>axis.reduce((sum,x,i)=>sum+x*(v[i]-spine[i]),0)));
 return {spine,width:w,axes,local};
}
// Shared ordinary read support predicate: semantic held book and two true
// planted foot targets, never a generic chair or a residual floor/sleep marker.
export function standingReadSupported(p,min=.999){
 const a=p?.activityPose,v=p?.rootVelocity;
 return !!(a&&p.locomotion==='ground'&&v?.length===3&&v.every(Number.isFinite)&&Math.hypot(...v)<.015&&
  Number.isFinite(a.read)&&a.read>=min&&Number.isFinite(a.seated)&&a.seated<.001&&
  (a.nap??0)<.001&&(a.eat??0)<.001&&!p.floorSquatReview&&!p.matureFloorRest&&!p.certifiedFloorNap&&
  ['L','R'].every(side=>{const f=p.footContacts?.[side];return !!(f?.planted&&['x','y','z'].every(k=>Number.isFinite(f[k]))&&Math.abs(f.y)<.001);}));
}
export function readingStable(p){return standingReadSupported(p)&&(p.tactile?.amount??0)<.01;}
const readShoeCache=new WeakMap();
// A sampled actual drawn surface or same-step world-pose twin uses the actual
// weighted shoe skin. No rectangular feet or seat proxy can satisfy this gate.
export function standingReadSoles(asset,world){
 if(!asset||!world?.length)return null;
 let shoes=readShoeCache.get(asset);
 if(!shoes){
  const ids=asset.nodes.filter(n=>/^(?:J_Bip_[LR]_Foot|foot\.[LR])$/.test(n.name)).map(n=>n.i);
  if(ids.length!==2)return null;ids.sort((a,b)=>world[a][12]-world[b][12]);
  shoes=footSkinSamples(asset,{L:ids[0],R:ids[1]},m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??''));
  if(!shoes?.L?.length||!shoes?.R?.length)return null;readShoeCache.set(asset,shoes);
 }
 const mm=Object.fromEntries(['L','R'].map(side=>[side,1000*Math.min(...shoes[side].map(t=>skinSoleWitness(t,world)[1]))]));
 return {...mm,valid:Object.values(mm).every(y=>Number.isFinite(y)&&y>=-5&&y<=8)};
}
// Register once on this exact loaded Mature tail skin. Indices are real
// base mesh vertices near each fluke's bind-pose underside, not a proxy bone
// end or a projected silhouette. These six witnesses cannot prove the full
// surface minimum; reject morph/post-skin tail deformation for this gate.
const readTailCache=new WeakMap();
export function registerMatureTailRest(asset){
 if(!asset?.nodes||!asset?.meshes||!asset?.skins)return null;
 const cached=readTailCache.get(asset);if(cached)return cached;
 const owner=asset.nodes.filter(n=>n.name==='Aqua Mature | Pelvis-to-flukes');
 const o=owner[0],mesh=asset.meshes[o?.mesh],skin=asset.skins[o?.skin];
 if(owner.length!==1||!mesh||!skin?.ibms||mesh.primitives.length!==1||!/C2 S-curve twin flukes/.test(mesh.name??''))return null;
 const p=mesh.primitives[0],mat=asset.materials[p.mat]?.name;
 if(mat!=='Aqua Mature v2 | Sapphire whale tail'||!p.idx?.length||!p.pos?.length||!p.joints||!p.weights||p.targets?.length)return null;
 const leaf={};for(const side of ['L','R']){
  const nodes=asset.nodes.filter(n=>n.name==='Aqua_fluke.'+side);
  if(nodes.length!==1||!skin.joints.includes(nodes[0].i))return null;
  leaf[side]=nodes[0].i;
 }
 const pool={L:[],R:[]};
 for(const i of new Set(p.idx)){
  if(!Number.isInteger(i)||i<0||3*i+2>=p.pos.length)return null;
  const v=Array.from(p.pos.subarray(i*3,i*3+3));let total=0,L=0,R=0;const terms=[];
  for(let k=0;k<4;k++){
   const j=p.joints[4*i+k],w=p.weights[4*i+k];if(!w)continue;
   const b=skin.joints[j],m=skin.ibms[j];if(!Number.isInteger(b)||!m||!Number.isFinite(w)||w<0)return null;
   total+=w;if(b===leaf.L)L+=w;if(b===leaf.R)R+=w;
   terms.push([b,(m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+m[12])*w,(m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13])*w,(m[2]*v[0]+m[6]*v[1]+m[10]*v[2]+m[14])*w,w]);
  }
  if(!(total>1e-6))continue;
  const side=L/total>=.6?'L':R/total>=.6?'R':null;if(!side)continue;
  pool[side].push({i,bind:v,weight:(side==='L'?L:R)/total,terms:terms.map(([b,...t])=>[b,...t.map(x=>x/total)])});
 }
 const samples={};
 for(const side of ['L','R']){
  const a=pool[side].sort((x,y)=>x.bind[1]-y.bind[1]||x.i-y.i);if(!a.length)return null;
  const pick=[];for(const x of a){
   if(x.bind[1]>a[0].bind[1]+.012)break;
   if(pick.every(y=>Math.hypot(x.bind[0]-y.bind[0],x.bind[2]-y.bind[2])>=.004))pick.push(x);
   if(pick.length===3)break;
  }
  if(pick.length!==3)return null;samples[side]=pick;
 }
 const binding={asset,owner:o.i,mesh:o.mesh,primitive:0,material:mat,leaf,samples};
 readTailCache.set(asset,binding);return binding;
}
export function matureTailRestWitness(asset,draw,camera,pose){
 const b=registerMatureTailRest(asset);
 if(!b||!draw||!camera||!pose||pose.caudalElastic||!Array.isArray(draw.morphs)||draw.morphs.some(m=>m.mi===b.mesh&&m.pi===b.primitive)||
   !Number.isSafeInteger(draw.id)||draw.id!==camera.frameId||!Number.isSafeInteger(draw.meshEpoch)||draw.meshEpoch!==camera.meshEpoch||
   !Number.isFinite(draw.stamp)||!(draw.bodySurfaceLayers&1)||draw.matrices?.length!==asset.nodes.length*16||
   camera.vp?.length!==16||!camera.vp.every(Number.isFinite)||!(camera.width>0&&camera.height>0))return null;
 const world=asset.nodes.map((_,i)=>draw.matrices.subarray(i*16,i*16+16)),soles=standingReadSoles(asset,world);if(!soles?.valid)return null;
 const floor=Math.min(soles.L,soles.R),vp=camera.vp,leaves={};
 const project=p=>{const at=k=>vp[k]*p[0]+vp[k+4]*p[1]+vp[k+8]*p[2]+vp[k+12],w=at(3);return w>0?[.5+.5*at(0)/w,.5-.5*at(1)/w]:null;};
 for(const side of ['L','R']){
  const points=b.samples[side].map(x=>{const v=skinSoleWitness(x.terms,world);return {vertex:x.i,bind:x.bind,weight:x.weight,world:v,uv:project(v),clearanceMm:v[1]*1000-floor};});
  if(points.some(x=>!x.world.every(Number.isFinite)||!x.uv?.every(Number.isFinite)||!Number.isFinite(x.clearanceMm)))return null;
  leaves[side]={bone:asset.nodes[b.leaf[side]].name,points,minMm:Math.min(...points.map(p=>p.clearanceMm))};
 }
 const authoredRest=pose.caudalKinematic?.authoredRest===true;
 const feet=Object.fromEntries(['foot.L','foot.R'].map(n=>{const i=asset.nodes.findIndex(x=>x.name===n);return [n,i<0?null:Array.from(world[i].slice(12,15))];}));
 if(Object.values(feet).some(v=>!v?.every(Number.isFinite)))return null;
 return {ok:authoredRest&&['L','R'].every(s=>leaves[s].minMm>=0&&leaves[s].minMm<=30),authoredRest,drawId:draw.id,meshEpoch:draw.meshEpoch,stamp:draw.stamp,
   owner:b.owner,mesh:b.mesh,primitive:b.primitive,material:b.material,camera:{vp:[...vp],width:camera.width,height:camera.height},
   floorMm:floor,soles,feet,leaves};
}
function sameStandingTail(a,b){
 return !!(a?.ok&&b?.ok&&a.meshEpoch===b.meshEpoch&&a.owner===b.owner&&a.mesh===b.mesh&&a.primitive===b.primitive&&b.drawId>a.drawId&&
   ['L','R'].every(s=>same(a.leaves[s].points.map(p=>p.vertex),b.leaves[s].points.map(p=>p.vertex)))&&
   Object.keys(a.feet).every(k=>dist(a.feet[k],b.feet[k])<=2));
}

export function readPelvis(asset,world){
 const n=asset.nodes.findIndex(q=>/^(?:J_Bip_C_Hips|hips)$/i.test(q.name));
 return n>=0?Array.from(world[n].slice(12,15)):null;
}
const channels=['headYaw','headPitch','headRoll','chestYaw','chestPitch','armPitchL','armPitchR','shoulderYawL','shoulderYawR'];
export function withoutAnatomicalOverlay(p,w){
 if(!w||w.timestampMs!==p.timestampMs||!w.before||!w.after||
   channels.some(k=>p[k]!==w.after[k])||JSON.stringify(p.tactile??null)!==JSON.stringify(w.after.tactile??null))return null;
 const q={...p};for(const k of channels)q[k]=w.before[k];q.tactile=w.before.tactile;return q;
}
export function readMeasurementDelta(a,b){
 if(!a.book||!b.book||!a.pelvis||!b.pelvis)return null;
 return {hand:Math.max(...a.hands.map((x,i)=>dist(x,b.hands[i]))),pelvis:dist(a.pelvis,b.pelvis),
  bookSpine:dist(a.book.spine,b.book.spine),bookWidth:1000*Math.abs(a.book.width-b.book.width),
  bookLocal:Math.max(...a.book.local.map((x,i)=>dist(x,b.book.local[i])))};
}
export function readingOwnershipGate(q){
 const stable=z=>!!z&&z.hand<=3&&z.pelvis<=.5&&z.bookSpine<=3&&z.bookWidth<=3&&z.bookLocal<=3;
 return {control:stable(q.control),actual:stable(q.actual),samePhase:stable(q.samePhase)};
}
export function reactionTiming(up,events,firstDraw,firstThreshold,previewDraw,doubleMs){
 const first=k=>events.find(e=>e.kind===k),ref=first('reflect'),pre=first('preview'),attempt=first('attempt'),receipt=first('receipt'),actuator=first('actuator');
 const ms=e=>e==null?null:e.at-up,expected=Math.max(100,Math.min(5000,Number(doubleMs)||500))+40;
 const ok=!!(attempt&&receipt?.accepted===true&&actuator&&firstDraw&&
   attempt.at-up>=expected-5&&receipt.at>=attempt.at&&actuator.at>=receipt.at&&firstDraw.at>=actuator.at);
 return {expectedArbitrationMs:expected,reflectMs:ms(ref),previewAppliedMs:ms(pre),previewDrawMs:ms(previewDraw),attemptMs:ms(attempt),
   receiptMs:ms(receipt),actuatorMs:ms(actuator),tactileFirstDrawMs:ms(firstDraw),visibleThresholdDrawMs:ms(firstThreshold),ok};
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
 if(h.live?.passiveOnly===true)return (await import("./check_passive_live.mjs")).checkPassiveLive(h);
 const rows=[],issues=[],receipts=[],events=[],photos=new Map(),trace=()=>({...h.trace});
 let inputMode='native-owned-child',transportError=null,observed=0,pointerId=71,downAttempt=null,relocations=0;
 const box=()=>h.canvas().getBoundingClientRect();
 const screen=p=>{const b=box();return [b.left+p[0]*b.width,b.top+p[1]*b.height];};
 const isCanvas=p=>document.elementFromPoint(...screen(p))===h.canvas();
 const viewport=p=>{const c=screen(p);return[c[0]/innerWidth,c[1]/innerHeight];};
 function listen(e){
  const b=box(),p=[(e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height];
  const canvas=e.target===h.canvas(),hit=canvas&&p.every(v=>v>=0&&v<1)?h.hit(...p):null;
  events.push({seq:++observed,at:performance.now(),type:e.type,trusted:e.isTrusted,canvas,p,hit:hit&&{part:hit.part,detail:hit.detail,alpha:hit.alpha},button:e.button,buttons:e.buttons});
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
  return {...ev,route,...(h.live?.cheekOnly===true?{routed}:{})};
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
 async function tap(point,onDown=null){
  const move=await event('pointermove',point,0),down=await event('pointerdown',point,1);
  if(onDown)await onDown(down);
  const up=await event('pointerup',point,0);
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
  return {hairLocal,foot:a.tactile?.foot?footLocal(g,A,B):null,hand:Math.max(...aa.hands.map((p,i)=>dist(p,bb.hands[i]))),seat:dist(aa.seat,bb.seat),root:dist(a.rootPosition,b.rootPosition),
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
  let footPeak=0,footOther=0;let activityStable=true,footStable=true,receiptSeen=false,away=0,counterturn=0,maxLateralMm=0,observedTactile=null,hairLocal={bound:0,maxDeg:0,node:null};
  await stepFor(pair,h.doubleClickMs+2350,({pose:a,quiet:b})=>{
   const t=a.tactile,matches=matchingTactile(point.q.detail,t);
   if(t&&(!observedTactile||t.amount>observedTactile.amount))observedTactile={region:t.region,side:t.side,gesture:t.gesture,amount:t.amount,atMs:performance.now()-release};
   const av=anchors(a,b);maxHand=Math.max(maxHand,av.hand);maxSeat=Math.max(maxSeat,av.seat);maxRoot=Math.max(maxRoot,av.root);
   if(matches&&av.hairLocal.bound>0){hairLocal.bound=av.hairLocal.bound;if(av.hairLocal.maxDeg>hairLocal.maxDeg)hairLocal=av.hairLocal;}
   activityStable&&=same(a.activityPose,b.activityPose);footStable&&=same(a.footContacts,b.footContacts);
   receiptSeen||=(trace().receipts>before.receipts);
   if(matches&&t.amount>.003){if(firstMs==null)firstMs=performance.now()-release;const sign=t.side==='L'?-1:t.side==='R'?1:0,turn=deg(a.headYaw-b.headYaw)*sign;away=Math.max(away,-turn);counterturn=Math.max(counterturn,turn);maxLateralMm=Math.max(maxLateralMm,Math.abs(t.lateral??0)*1000);}
   if(matches&&av.foot&&t.side){const d=av.foot[t.side];footOther=Math.max(footOther,av.foot[t.side==='L'?'R':'L']);if(d>footPeak){footPeak=d;peakPic=capture(h.canvas());peakQuiet=b;}}
   if(matches&&t.amount>peak){peak=t.amount;peakDelta=deltaFields(a,b);peakAnchors=av;if(point.q.detail.region!=='foot'){peakPic=capture(h.canvas());peakQuiet=b;}}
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
  if(region==='foot'){regional=footPeak>3&&footOther<.5&&footStable;regionalEvidence='actual same-side shoe endpoint displacement, fixed opposite shoe and planner contacts';}
  if(posture==='idle'&&['sleeve','hand'].includes(region)){regional=component('armPitch'+side)>.15;regionalEvidence='same-arm response';}
  if(region==='hair'){regional=hairResponseGate(side,peakDelta,hairLocal.maxDeg);regionalEvidence=(side?'sided head roll':'symmetric crown pitch')+' + actual parent-local weighted hair joint deformation';}
  if(region==='leaf'){regional=(peakAnchors?.leaf?.[side]??0)>.3;regionalEvidence='actual leaf anchor displacement; not proof of localized leaf bending';}
  if(!regional)fail.push('regional actuator not distinguished: '+regionalEvidence);
  if(final?.amount>.06||final?.guard>.06)fail.push('no short recovery');
  rows.push({form,posture,name,angleDeg:Math.round(deg(angle)),point:point.p,detail:point.q.detail,alpha:point.q.alpha,
   input:{down:raw.down.trusted,up:raw.up.trusted},move:{seq:raw.move.seq,route:raw.move.route,trusted:raw.move.trusted,relocation:raw.move.relocation??null},counts,firstMs,observedTactile,peak,maxGuard,peakDelta,peakAnchors,hairLocal,maxHand,maxSeat,maxRoot,activityStable,footStable,footPeak,footOther,away,counterturn,maxLateralMm,regional,regionalEvidence,final,pixels,ledger,reading,fail});
  for(const f of fail)issues.push({form,name,reason:f});
 }
 async function negative(form,posture,angle,pair,point,name){
  const before=trace(),ledger=(await h.invoke('desktop_status')).chat;const click=await tap(point.p);await stepFor(pair,h.doubleClickMs+170);
  const counts=tally(before,trace()),after=(await h.invoke('desktop_status')).chat,ok=counts.attempts===0&&counts.receipts===0&&counts.accepted===0&&counts.bubbleRequests===0&&click.move.route===true&&same(ledger.world_state.interactions,after.world_state.interactions);
  rows.push({form,posture,name,angleDeg:Math.round(deg(angle)),point:point.p,hit:click.up.hit,clickThrough:click.move.route,move:{seq:click.move.seq,trusted:click.move.trusted,relocation:click.move.relocation??null},counts,ok});if(!ok)issues.push({form,name,reason:'non-skin produced accounting'});
 }

 // The ordinary RAF branch never advances, retimes or redraws a pose itself.
 // Capture witnesses only in the actual tick after the production render.
 async function livePath(){
  const live=h.live,pageOnly=live.readingPageOnly===true, cases=[], headCases=[], footCases=[], sheets=new Map();let last=null,request=null,area=null,fault=null,draws=0,readStableSince=null,pageExit=null,tailWatch=null;
  const restHead=new WeakMap();
  const awaitIt=async(fn,ms,label)=>{
   const t=performance.now();while(!fn()&&performance.now()-t<ms){if(fault)throw fault;await sleep(10)}
   if(fault)throw fault;need(fn(),'ordinary RAF timeout: '+label);
  };
  const shot=draw=>{
   const b=draw.canvas.getBoundingClientRect(),c=document.createElement('canvas');c.width=Math.round(b.width);c.height=Math.round(b.height);
   c.getContext('2d').drawImage(draw.canvas,0,0,c.width,c.height);
   const p=draw.pose;return {pic:c,t:draw.t,id:draw.id,meshEpoch:draw.meshEpoch,readingAnchor:p.readingAnchor===true,footContacts:p.footContacts,root:[...p.rootPosition],yaw:p.rootYaw,activity:{...p.activityPose},head:[p.headYaw,p.headPitch,p.headRoll],tactile:p.tactile?{...p.tactile}:null,anchors:measures(p,draw.view.readDrawnSurface(p),draw.view),shown:draw.view.activityDrawReceipt(p)};
  };
  function measures(p,actualDraw=null,view=null){
   const rig=h.rig(),W=actualDraw?rig.nodes.map((_,i)=>actualDraw.matrices.subarray(i*16,i*16+16)):evaluatePoseWorldMatrices(rig.nodes,p),A=getActivityAnchors(rig.nodes,W,p);
   if(p.activityPose?.read>=.999){need(standingReadSupported(p)&&standingReadSoles(rig,W)?.valid,'actual standing read feet missing');if(actualDraw)need(actualDraw.activityDraws?.seat===0&&actualDraw.activityDraws.book===11,'actual held book draw missing');}
   need(A&&A.hands?.length===2&&A.seat,'actual read/hand/seat anchor unavailable');
   const ids=rig.nodes.filter(n=>/^(?:J_Bip_[LR]_Hand|hand\.[LR])$/.test(n.name)).map(n=>n.i);
   need(ids.length===2,'two real wrist bones missing');
   const pos=(w,i)=>Array.from(w[i].slice(12,15));
   let pageLook=null;
   if(pageOnly&&actualDraw?.activityDraws?.book===11&&p.activityPose?.read>=.999){
    const head=rig.nodes.findIndex(n=>n.name==='head'),eyes=['L','R'].map(s=>rig.nodes.findIndex(n=>n.name==='eye.'+s));
    need(head>=0&&eyes.every(i=>i>=0),'actual Mature book/head pivot unavailable');
    let rest=restHead.get(rig);if(!rest){rest=bindRotation(evaluatePoseWorldMatrices(rig.nodes,{})[head]).q;restHead.set(rig,rest);}
    const origin=[12,13,14].map(k=>(W[eyes[0]][k]+W[eyes[1]][k])*.5),page=activityBookPagePoint(A,p.activityPose.read);
    const forward=rotateVector(quatMul(bindRotation(W[head]).q,quatInverse(rest)),[0,0,1]);
    const ray=unit(subtract(page,origin));
    pageLook={angleDeg:deg(Math.acos(Math.max(-1,Math.min(1,forward.reduce((x,v,k)=>x+v*ray[k],0))))),
      pitchDeg:deg(Math.atan2(-forward[1],Math.hypot(forward[0],forward[2]))),page,origin};
   }
   const tailRest=pageOnly&&actualDraw&&view?matureTailRestWitness(rig,actualDraw,view.viewProjection(),p):null;
   return {pageLook,tailRest,drawnBook:actualDraw?.activityDraws?.book??null,hands:A.hands.map(q=>[...q]),seat:[...A.seat],pelvis:readPelvis(rig,W),wrist:ids.map(i=>pos(W,i)),ids,book:readingBookFrame(A,p.activityPose?.read??0)};
  }
  function isolatedShelter(p,m){
   const q=p.tactile?{...p,tactile:{...p.tactile,shelter:0}}:p,
    Q=evaluatePoseWorldMatrices(h.rig().nodes,q),P=evaluatePoseWorldMatrices(h.rig().nodes,p),
    torso=h.rig().nodes.findIndex(n=>/^(?:J_Bip_C_Chest|chest)$/i.test(n.name));
   const r=[Math.cos(p.rootYaw),0,-Math.sin(p.rootYaw)];
   need(torso>=0,'actual chest center missing');const mid=Array.from(P[torso].slice(12,15));
   const center=v=>Math.abs(v.reduce((sum,x,k)=>sum+(x-mid[k])*r[k],0));
   return m.ids.map((i,k)=>{
    const a=m.wrist[k],b=Array.from(Q[i].slice(12,15));
    return {node:h.rig().nodes[i].name,actual:a,shelterZero:b,deltaMm:dist(a,b),raiseMm:(a[1]-b[1])*1000,inwardMm:(center(b)-center(a))*1000};
   });
  }
  const record=e=>{if(area&&area.timeline.length<24)area.timeline.push(e);};
  function probe(d){
   try{
    if(!d.drew)return;
    const v=d.view.viewProjection();need(v&&Number.isSafeInteger(v.frameId),'actual draw generation unavailable');
    if(last)need(v.meshEpoch===last.meshEpoch&&v.frameId>last.id&&d.time>last.raf,'ordinary draw replaced or stale');
    last={...d,t:performance.now(),raf:d.time,id:v.frameId,meshEpoch:v.meshEpoch};draws++;
    if(readingStable(d.pose))readStableSince??=d.time;else readStableSince=null;
    if(request){request.result=shot(last);request=null;}
    if(tailWatch?.released&&!tailWatch.claim&&trace().accepted>tailWatch.before.accepted){
     const p=d.pose,t=p.tactile,matched=matchingTactile(tailWatch.detail,t)&&(t.amount??0)>.003;
     if((p.tailMotionOwned===true||matched)&&p.caudalKinematic?.authoredRest!==true){
      const a=d.view.readDrawnSurface(p);need(a?.id===last.id&&a.meshEpoch===last.meshEpoch,'actual tail owner draw missing');
      tailWatch.claim={drawId:a.id,meshEpoch:a.meshEpoch,stamp:a.stamp,tailMotionOwned:p.tailMotionOwned===true,matchedTactile:!!matched,authoredRest:false,tactile:t?{region:t.region,side:t.side,amount:t.amount}:null};
     }
    }
    if(!area)return;
    const p=d.pose,t=p.tactile,matches=matchingTactile(area.detail,t);
    if(area.startEventSeq!==null&&!area.released){
     const up=events.findLast(e=>e.seq>area.startEventSeq&&e.type==='pointerup'&&e.trusted&&e.canvas);
     if(up)area.released=up.at;
    }
    if(pageOnly&&area.quiet&&area.released&&d.previewActive){
     const actual=d.view.readDrawnSurface(p);need(actual,'actual page cue surface absent');
     const m=measures(p,actual),angle=m.pageLook?.angleDeg;
     if(Number.isFinite(angle)&&angle>(area.pagePeak?.anchors.pageLook?.angleDeg??-1))area.pagePeak=shot(last);
    }
    if(area.released&&d.previewActive&&!area.firstPreviewDraw)area.firstPreviewDraw={at:last.t,id:last.id,head:[p.headYaw,p.headPitch,p.headRoll]};
    if(area.released&&matches&&area.cranial&&(t.amount??0)>.003){
     const q=withoutAnatomicalOverlay(p,d.embodiedWitness);
     if(q){
      const side=area.detail.side==='L'?-1:1,cv=area.cranial;
      const yaw=side*deg(p.headYaw-q.headYaw),roll=side*deg(p.headRoll-q.headRoll);
      const cue=area.detail.region==='face'?-yaw:-roll;
      if(t.provisional===true){
       if(d.previewActive)cv.unexpectedCursorLook=true;
       if(!area.fastShot&&cue>.20&&last.t-area.released<=160)area.fastShot=shot(last);
       cv.earlyRegionalDeg=Math.max(cv.earlyRegionalDeg,cue);
      }else if(t.amount>.025){
       cv.awayDeg=Math.max(cv.awayDeg,cue);
       if(area.detail.region==='face')cv.counterDeg=Math.max(cv.counterDeg,yaw);
      }
     }
    }
    if(area.released&&matches&&t.provisional===true&&(t.amount??0)>.003){
     if(!area.firstProvisionalDraw)area.firstProvisionalDraw={at:last.t,id:last.id,amount:t.amount,shelter:t.shelter??0};
     if(area.posture==='idle'&&last.t-area.released<=160&&(t.shelter??0)>(area.fastShelter??0)+.002){
      area.fastShelter=t.shelter;area.fastWrists=isolatedShelter(p,measures(p)).map(q=>q.deltaMm);
      area.fastShot=shot(last);
     }
    }
    if(area.released&&matches&&t.provisional!==true&&(t.amount??0)>0&&!area.firstTactileDraw)area.firstTactileDraw={at:last.t,id:last.id};
    if(area.released&&matches&&t.provisional!==true&&(t.amount??0)>.003&&!area.firstThresholdDraw)area.firstThresholdDraw={at:last.t,id:last.id};
    if(area.previous)area.maxGap=Math.max(area.maxGap,last.raf-area.previous);
    area.previous=last.raf;
    if(area.quiet&&last.t-area.measureAt>=90){
     const actualDraw=d.view.readDrawnSurface(p);need(actualDraw,'actual rendered readback unavailable');const m=measures(p,actualDraw);area.measureAt=last.t;
     area.maxHand=Math.max(area.maxHand,...m.hands.map((a,i)=>dist(a,area.quietMeasures.hands[i])));
     area.maxSeat=Math.max(area.maxSeat,dist(m.seat,area.quietMeasures.seat));
     area.maxRoot=Math.max(area.maxRoot,dist(p.rootPosition,area.quiet.root));
     if(area.posture==='read'){
      area.readMin=Math.min(area.readMin,p.activityPose?.read??0);area.standingRead&&=standingReadSupported(p);
      const actual=readMeasurementDelta(area.quietMeasures,m);need(actual,'actual rendered book frame missing');
      for(const k of Object.keys(actual))area.actual[k]=Math.max(area.actual[k],actual[k]);
      if(area.released&&matches){
       const quiet=withoutAnatomicalOverlay(p,d.embodiedWitness);need(quiet,'same actual body step anatomical overlay unavailable');
       const cmp=readMeasurementDelta(measures(quiet),m);need(cmp,'same phase book frame unavailable');
       for(const k of Object.keys(cmp))area.samePhase[k]=Math.max(area.samePhase[k],cmp[k]);area.samePhaseN++;
      }
     }
    }
    if(!area.released||!matches)return;
    const amount=t.amount??0,shelter=t.shelter??0;area.shelterMax=Math.max(area.shelterMax,shelter);
    if(t.provisional!==true&&amount>.003&&area.firstMs===null)area.firstMs=last.t-area.released;
    area.amountMax=Math.max(area.amountMax,amount);
    let score=area.posture==='idle'?shelter:amount;
    if(area.footSide){
     const q=withoutAnatomicalOverlay(p,d.embodiedWitness);need(q,'same actual body step foot overlay unavailable');
     const g=h.rig(),F=footLocal(g,evaluatePoseWorldMatrices(g.nodes,p),evaluatePoseWorldMatrices(g.nodes,q));
     const other=area.footSide==='L'?'R':'L';area.footOther=Math.max(area.footOther,F[other]);
     area.footStable&&=same(area.quiet.footContacts,p.footContacts);
     score=F[area.footSide];area.footPeak=Math.max(area.footPeak,score);
    }
    if(score>.005&&(!area.peak||score>area.peakScore+.004)){
     const m=measures(p);area.peak=shot(last);area.peakScore=score;area.peakCounterfactual=isolatedShelter(p,m);
    }
   }catch(e){fault=e;}
  }
  async function next(label){
   need(!request,'pending live frame');const q={label,result:null};request=q;
   await awaitIt(()=>!!q.result,350,label);return q.result;
  }
  const eligible=(p,posture)=>p&&p.locomotion==='ground'&&Math.hypot(...p.rootVelocity)<.015&&
   (posture==='idle'?Math.max(...Object.values(p.activityPose??{invalid:1}))<.01:standingReadSupported(p,.95))&&
   (p.tactile?.amount??0)<.01;
  const publicShot=({pic,...rest})=>rest;
  for(const form of pageOnly?['mature']:['chibi','mature']){
   const images=[];sheets.set(form,images);
   try{
    live.stop();last=null;fault=null;readStableSince=null;await h.switchForm(form);await live.placeGround();await h.posture('idle');
    live.start(probe,record);
    let lastPosture='idle',calibrationForBook=null;
    for(const [posture,region] of pageOnly?[['read','sleeve']]:[['idle','torso'],['idle','foot:L'],['idle','foot:R'],['read','sleeve'],['read','face'],['read','fin']]){
     const cranial=region==='face'||region==='fin',footSide=region.startsWith('foot:')?region.at(-1):null;
     area=null;await h.controls.probe(null);await sleep(2100);
     if(!cranial||lastPosture!==posture)await h.posture(posture);
     lastPosture=posture;
     await awaitIt(()=>last&&(posture==='idle'?eligible(last.pose,posture):readingStable(last.pose)&&readStableSince!==null&&last.raf-readStableSince>=600),9000,form+' '+posture+' stable');
     // Actual depth/material scan only; no fixed body yaw or saved target.
     const data=scan().data;
     const test=footSide?q=>q.detail?.region==='foot'&&q.detail.side===footSide:region==='torso'?q=>q.detail?.region==='torso'&&q.detail.side==null
        :region==='sleeve'?q=>pageOnly?q.detail?.region==='sleeve'&&['L','R'].includes(q.detail.side):['hand','sleeve'].includes(q.detail?.region)
        :q=>q.detail?.broadPart==='head'&&q.detail.region===region&&['L','R'].includes(q.detail.side);
     if(posture==='idle')data.sort((a,b)=>Math.abs(a.p[0]-.5)-Math.abs(b.p[0]-.5)||b.neighbors-a.neighbors);
     let point=pick(data,test);need(point,'no normal-camera exposed '+posture+' '+region+' on '+form);
     if(posture==='read')need(pick(data,q=>q.part==='prop'),'actual reading prop not visible');
     await sleep(120);point=pick([point,...data],test);need(point,'actual touch target moved out of view');
     if(posture==='idle'&&!footSide)need(Math.abs(point.p[0]-.5)<.1,'noncentral torso');
     let calibration=null;
     const newArea=()=>({posture,detail:point.q.detail,footSide,footPeak:0,footOther:0,footStable:true,cranial:cranial?{earlyRegionalDeg:0,awayDeg:0,counterDeg:0,unexpectedCursorLook:false}:null,quiet:null,quietMeasures:null,measureAt:0,previous:null,maxGap:0,maxHand:0,maxSeat:0,maxRoot:0,readMin:1,standingRead:true,firstMs:null,amountMax:0,shelterMax:0,peak:null,peakScore:0,released:null,startEventSeq:null,timeline:[],firstPreviewDraw:null,firstTactileDraw:null,firstThresholdDraw:null,samePhaseN:0,
       actual:{hand:0,pelvis:0,bookSpine:0,bookWidth:0,bookLocal:0},samePhase:{hand:0,pelvis:0,bookSpine:0,bookWidth:0,bookLocal:0}});
     if(posture==='read'&&!cranial){
      // Genuine no-touch ordinary RAF at fully settled read, equal measured
      // reaction-duration control. No reset, twin stepping or selected future labels.
      const c0=trace(),l0=(await h.invoke('desktop_status')).chat;area=newArea();
      area.quiet=await next('read no touch quiet');area.quietMeasures=area.quiet.anchors;area.measureAt=area.quiet.t;
      const until=area.quiet.t+h.doubleClickMs+2350;
      await awaitIt(()=>last?.t>=until,h.doubleClickMs+3000,'untouched equal-duration read');
      const end=await next('read no touch end');const endDelta=readMeasurementDelta(area.quietMeasures,end.anchors);need(endDelta,'control end book frame');for(const k of Object.keys(endDelta))area.actual[k]=Math.max(area.actual[k],endDelta[k]);const l1=(await h.invoke('desktop_status')).chat,counts=tally(c0,trace());
      calibration={durationMs:end.t-area.quiet.t,actual:area.actual,readMin:area.readMin,standingRead:area.standingRead,maxRoot:area.maxRoot,counts,
       bookUnchanged:same(l0.world_state.life.reading?.book,l1.world_state.life.reading?.book)&&same(l0.world_state.interactions,l1.world_state.interactions),
       start:publicShot(area.quiet),end:publicShot(end)};
      need(Object.values(counts).every(v=>v===0)&&calibration.bookUnchanged,'no-touch reading control changed ownership');
      calibrationForBook={book:l1.world_state.life.reading?.book,calibration,meshEpoch:last.meshEpoch};
      area=null;point=pick([point,...data],test)??pick(scan().data,test);need(point,'calibrated reading sleeve no longer exposed');
     }
     let state=(await h.invoke('desktop_status')).chat,before=trace();
     if(posture==='read')need(state.world_state.life.reading?.book,'actual reading book missing');
     if(cranial){
      need(calibrationForBook?.meshEpoch===last.meshEpoch&&same(calibrationForBook.book,state.world_state.life.reading.book),'same actual uninterrupted book/rig control is missing');
      calibration=calibrationForBook.calibration;
     }
     area=newArea();
     area.quiet=await next('quiet');area.quietMeasures=area.quiet.anchors;area.measureAt=area.quiet.t;
     let pressed=null;area.startEventSeq=observed;
     const raw=await tap(point.p,async()=>{pressed=await next('pressed true RAF');});
     area.released=raw.up.at;
     need(raw.move.trusted&&raw.down.trusted&&raw.up.trusted&&raw.move.route===false,'native trusted exact opaque contact required');
     await awaitIt(()=>area.peak&&trace().receipts>before.receipts, h.doubleClickMs+1500,'matched real touch reaction');
     await awaitIt(()=>performance.now()-area.released>=h.doubleClickMs+1900&&(last?.pose.tactile?.amount??0)<.06&&(last?.pose.tactile?.guarded??0)<.06, h.doubleClickMs+3500,'actual recovery');
     const recovered=await next('recovered');if(posture==='read'){const dm=readMeasurementDelta(area.quietMeasures,recovered.anchors);need(dm,'actual recovered book frame');for(const k of Object.keys(dm))area.actual[k]=Math.max(area.actual[k],dm[k]);}const after=trace(),later=(await h.invoke('desktop_status')).chat,counts=tally(before,after);
     const ledger=same(later.world_state.interactions,[...state.world_state.interactions,cranial?'pet':'poke'].slice(-3))&&later.messages.length===state.messages.length;
     const pixels=changed(area.quiet.pic,area.peak.pic),f=[];
     const timing=reactionTiming(raw.up.at,area.timeline,area.firstTactileDraw,area.firstThresholdDraw,area.firstPreviewDraw,h.doubleClickMs);
     if(!timing.ok)f.push('actual release arbitration/receipt/first draw not proved');
     const pv=area.firstProvisionalDraw,offered=area.timeline.find(e=>e.kind==='reflexPreview'),ms=pv?pv.at-raw.up.at:null;
     const provisional={offeredMs:offered?offered.at-raw.up.at:null,firstDrawMs:ms,drawId:pv?.id??null,
       peakShelter160ms:area.fastShelter??0,wristDelta160ms:area.fastWrists??[],pixels:area.fastShot?changed(area.quiet.pic,area.fastShot.pic):null};
     if(posture==='idle'&&!footSide&&(!offered||!pv||ms<0||ms>150||pv.at>=area.firstTactileDraw?.at||
       provisional.wristDelta160ms.length!==2||Math.min(...provisional.wristDelta160ms)<.7||
       !provisional.pixels||(provisional.pixels.opaque+provisional.pixels.silhouette)<4))
       f.push('free-torso release did not visibly begin on both wrists during the double-click wait');
     if(counts.attempts!==1||counts.receipts!==1||counts.accepted!==1||counts.bubbleRequests||counts.dragRequests||!ledger)f.push('not one actual accepted touch / ledger');
     if(area.amountMax<.025||pixels.opaque+pixels.silhouette<12)f.push('no real visible matching response');
     if(area.maxRoot>2)f.push('root changed');
     if(footSide){
      if(area.footPeak<3||area.footOther>.5||!area.footStable||!same(area.quiet.footContacts,recovered.footContacts))f.push('actual touched-side shoe movement / opposite shoe / contact recovery missing');
      footCases.push({form,side:footSide,point:point.p,trusted:raw.up.trusted,counts,ledger,pixels,footPeakMm:area.footPeak,oppositeMm:area.footOther,contactsStable:area.footStable,maxRoot:area.maxRoot,timing,fail:f});
     }else if(posture==='idle'){
      if(area.shelterMax<.025||area.peakCounterfactual.some(v=>v.deltaMm<2||Math.max(v.raiseMm,v.inwardMm)<.5))f.push('both free wrists did not shelter the central touch');
     }else{
      const g=readingOwnershipGate({control:calibration?.actual,actual:area.actual,samePhase:area.samePhaseN?area.samePhase:null});
      area.readingGates=g;
      if(!g.control||calibration.readMin<.999||!calibration.standingRead)f.push('untouched reading control is not stable at original 3mm gate');
      if(!g.actual)f.push('actual world hand/book/pelvis drift exceeds original gate');
      if(!g.samePhase)f.push('same actual step anatomical overlay changed reading ownership or lacked evidence');
      if(area.shelterMax!==0||area.peakCounterfactual.some(v=>v.deltaMm>.01)||area.readMin<.999||!area.standingRead||
       !same(later.world_state.life.reading?.book,state.world_state.life.reading?.book))f.push('actual read hand/pelvis/book ownership changed');
     }
     if(cranial){
      const c=area.cranial;
      if(!offered||!pv||ms<0||ms>150||pv.at>=area.firstTactileDraw?.at||!area.fastShot||c.unexpectedCursorLook||
         c.earlyRegionalDeg<.2||c.awayDeg<.5||(region==='face'&&c.counterDeg<.2))
       f.push('regional head/ear onset, direction or smooth single-click settlement missing');
      const local=area.fastShot?changed(area.quiet.pic,area.fastShot.pic):null;
      if(!local||local.silhouette+local.opaque<4)f.push('no first rendered mesh response');
      headCases.push({form,region,side:area.detail.side,point:point.p,trusted:raw.up.trusted,counts,ledger,firstDrawMs:ms,fullDrawMs:timing.tactileFirstDrawMs,
        ...c,earlyPixels:local,amountMax:area.amountMax,recoveredAmount:recovered.tactile?.amount??0,bookUnchanged:same(later.world_state.life.reading?.book,state.world_state.life.reading?.book),
        reading:area.readingGates,actualReading:area.actual,samePhaseReading:area.samePhase,maxRoot:area.maxRoot,fail:f});
     }
     let pageAttention=null;
     if(pageOnly){
      const drawBook=s=>s?.anchors.drawnBook===11&&s?.shown?.object==='book'&&s.shown.plan?.status==='selected'&&s.shown.plan.activity==='read'&&
        s.shown.plan.revision===area.quiet.shown?.plan?.revision&&s.shown.plan.modelEpoch===area.quiet.shown?.plan?.modelEpoch&&s.shown.plan.generation===area.quiet.shown?.plan?.generation;
      const q=area.quiet.anchors.pageLook,peak=area.pagePeak?.anchors.pageLook,back=recovered.anchors.pageLook;
      pageAttention={quiet:q,peak,back,drawIds:[area.quiet.id,area.pagePeak?.id??null,recovered.id],bookCurrent:[area.quiet,area.pagePeak,recovered].every(drawBook)};
      pageAttention.ok=!!(q&&peak&&back&&pageAttention.bookCurrent&&q.angleDeg<12&&peak.angleDeg-q.angleDeg>8&&q.pitchDeg-peak.pitchDeg>8&&back.angleDeg<12&&Math.abs(back.angleDeg-q.angleDeg)<5);
      if(!pageAttention.ok)f.push('Mature actual book aim, visible sleeve gaze priority or return to page missing');
      const a=area.quiet,b=area.pagePeak,c=recovered;
      pageAttention.tailRest={ok:sameStandingTail(a.anchors.tailRest,b?.anchors.tailRest)&&sameStandingTail(b?.anchors.tailRest,c.anchors.tailRest)&&same(a.footContacts,b?.footContacts)&&same(a.footContacts,c.footContacts)};
      if(!pageAttention.tailRest.ok)f.push('actual standing read tail underside or shoe support changed');
     }
     const pics=[area.quiet,cranial?(area.fastShot??pressed):pressed,pageOnly?(area.pagePeak??area.peak):area.peak,recovered];
     if(!pics.every((p,i)=>!i||p.id>pics[i-1].id))f.push('missing ordered actual drawn phases');
     if(!cranial&&!footSide)cases.push({form,posture,freeArmAtRecovery:h.pose()?.emptyHandLayout===1,point:point.p,detail:point.q.detail,counts,ledger,pixels,amountMax:area.amountMax,shelterMax:area.shelterMax,firstMs:area.firstMs,
      pageAttention,peakCounterfactual:area.peakCounterfactual,maxHand:area.maxHand,maxSeat:area.maxSeat,maxRoot:area.maxRoot,readMin:area.readMin,standingRead:area.standingRead,calibration,actualReading:area.actual,samePhaseReading:area.samePhaseN?area.samePhase:null,samePhaseN:area.samePhaseN,readingGates:area.readingGates,provisional,timing,timingEvents:area.timeline,firstPreviewDraw:area.firstPreviewDraw,
      raw:{move:raw.move.seq,down:raw.down.seq,up:raw.up.seq,trusted:raw.up.trusted,route:raw.move.route},maxDrawGapMs:area.maxGap,
      stages:pics.map(publicShot),fail:f});
     for(const why of f)issues.push({form,posture,region,reason:why});images.push({posture:posture+' '+region,cranial,pics});area=null;
    }
    if(pageOnly){
     await h.controls.probe(null);area=null;await h.posture('idle');
     await awaitIt(()=>last&&eligible(last.pose,'idle')&&Math.abs(last.pose.headPitch)<.08,6000,'Mature page owner release');
     const idle=await next('Mature book retired'),readback=idle.shown;
     pageExit={drawId:idle.id,meshEpoch:idle.meshEpoch,book:idle.anchors.drawnBook,selectedObject:readback?.object??null,headPitch:idle.head[1],read:idle.activity.read,tailRest:idle.anchors.tailRest};
     pageExit.ok=idle.anchors.drawnBook===0&&readback?.object!== 'book'&&idle.activity.read<.01&&Math.abs(idle.head[1])<.08;
     if(!pageExit.ok)issues.push({form,reason:'Mature retired book page carried into idle'});
     pageExit.ok&&=sameStandingTail(cases[0]?.stages?.[3]?.anchors.tailRest,idle.anchors.tailRest)&&same(cases[0]?.stages?.[3]?.footContacts,idle.footContacts);
     if(!pageExit.ok)issues.push({form,reason:'Mature authored tail not restored on actual idle draw'});
     if(pageExit.ok){
      await sleep(2100);
      const isTail=q=>q.part==='tail'&&['leaf','shaft','tail'].includes(q.detail?.region);
      let target=pick(scan().data,isTail);
      if(!target)pageExit.tailTouch={tested:false,reason:'no tail material exposed in normal idle camera'};
      else{
       const current=await next('Mature tail before touch');
       need(sameStandingTail(idle.anchors.tailRest,current.anchors.tailRest),'idle tail lost before contact');
       target=pick([target,...scan().data],isTail);need(target,'previously exposed tail target became unavailable');
       const before=trace();tailWatch={detail:target.q.detail,before,released:null,claim:null};
       const raw=await tap(target.p);tailWatch.released=raw.up.at;
       need(raw.move.trusted&&raw.down.trusted&&raw.up.trusted&&raw.move.route===false&&key(raw.up.hit)===key(target.q),'actual trusted tail hit missing');
       await awaitIt(()=>tailWatch.claim&&trace().receipts>before.receipts,h.doubleClickMs+1800,'tail ownership transfers on real ordinary draw');
       const claimed=tailWatch.claim;tailWatch=null;
       await awaitIt(()=>last&&eligible(last.pose,'idle')&&last.pose.caudalKinematic?.authoredRest===true,8500,'tail owner releases to authored rest');
       let restored=null;
       for(let i=0;i<8;i++){
        restored=await next('Mature tail restored');
        if(restored.anchors.tailRest?.ok)break;
        await sleep(250);
       }
       const counts=tally(before,trace()),ok=counts.attempts===1&&counts.receipts===1&&counts.accepted===1&&!counts.bubbleRequests&&!counts.dragRequests&&
         claimed.meshEpoch===current.meshEpoch&&restored.meshEpoch===current.meshEpoch&&claimed.drawId>current.id&&restored.id>claimed.drawId&&sameStandingTail(current.anchors.tailRest,restored.anchors.tailRest)&&
         same(current.footContacts,restored.footContacts)&&dist(current.root,restored.root)<=2&&restored.anchors.drawnBook===0;
       pageExit.tailTouch={tested:true,ok,detail:target.q.detail,point:target.p,trusted:raw.up.trusted,counts,before:current.anchors.tailRest,claim:claimed,restored:restored.anchors.tailRest};
       if(!ok){pageExit.ok=false;issues.push({form,reason:'Mature actual tail contact did not return to its authored neutral support'});}
      }
     }
    }
   }catch(error){issues.push({form,reason:String(error)});h.controls.cancelInput();if(downAttempt)await rawEvent('pointerup',downAttempt,0);}
   finally{live.stop();area=null;request=null;last=null;tailWatch=null;await h.controls.probe(null);}
   if(images.length){
    const w=images[0].pics[0].pic.width,ht=images[0].pics[0].pic.height,s=document.createElement('canvas');s.width=w*4;s.height=images.length*(ht+30);
    const ctx=s.getContext('2d');ctx.fillStyle='#edf2f8';ctx.fillRect(0,0,s.width,s.height);ctx.font='14px sans-serif';ctx.fillStyle='#152337';
    images.forEach(({posture,cranial,pics},i)=>pics.forEach((p,j)=>{const y=i*(ht+30);ctx.fillText(form+' '+posture+' '+['quiet',cranial?'early reflex':'press','peak','recovered'][j]+' '+Math.round(p.t-pics[0].t)+'ms · draw '+p.id,j*w+5,y+18);ctx.drawImage(p.pic,j*w,y+30);}));
    const blob=await new Promise(ok=>s.toBlob(ok,'image/png'));need(blob&&blob.size<8e6,'bounded actual live witness');
    await h.invoke('desktop_pose_sheet',{kind:'anatomical_live_'+form,png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
    receipts.push({form,rows:images.length,panel:[w,ht],dpr:devicePixelRatio});
   }
  }
  const gl=h.canvas().getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
  return {scope:'ordinary RAF tick/render + actual private owned native mouse, no forced yaw or manual step',verifiedReadProfile:live.verifiedReadProfile,inputMode,adapter:gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),draws,relocations,cases,headCases,footCases,issues,receipts,pageOnly,pageExit,passed:pageOnly?cases.length===1&&cases[0].pageAttention?.ok===true&&pageExit?.ok===true&&issues.length===0&&receipts.length===1:cases.length===4&&headCases.length===4&&footCases.length===4&&issues.length===0&&receipts.length===2};
 }

 try{
  if(h.live?.cheekOnly===true)return await (await import("./check_cheek_live.mjs")).checkCheekLive(h,{tap,scan,pick,trace,tally,changed,runCase,box});
  if(h.live)return await livePath();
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
