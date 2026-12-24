import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {activityBookFrame} from '../../../packages/aqua-avatar-runtime/src/activity_props.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const need=(v,msg)=>{if(!v)throw Error('held drag: '+msg);};
const vec=(m,i)=>Array.from(m.slice(i,i+3)),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const sub=(a,b)=>a.map((x,i)=>x-b[i]),norm=a=>Math.hypot(...a),unit=a=>a.map(x=>x/norm(a));
const dist=(a,b)=>norm(sub(a,b)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const rounded=x=>Math.round(x*100000)/100000;
const angle=(a,b)=>Math.acos(Math.min(1,Math.max(-1,dot(unit(a),unit(b)))));
const deltaMm=(a,b,ids)=>1000*Math.max(...ids.map(i=>dist(vec(a[i],12),vec(b[i],12))));
const basis=m=>[0,4,8].map(i=>unit(vec(m,i)));
const local=(head,child)=>basis(head).map(b=>dot(b,sub(vec(child,12),vec(head,12))));
export function measureDragOverlay(asset,pose,base,draw){
 const nodes=asset.nodes,names=nodes.map(n=>n.name),id=re=>names.findIndex(n=>re.test(n));
 const head=id(/^(J_Bip_C_Head|head)$/i),neck=id(/^(J_Bip_C_Neck|neck)$/i);
 const feet=[id(/^(J_Bip_L_Foot|foot\.L)$/i),id(/^(J_Bip_R_Foot|foot\.R)$/i)];
 const hair=names.flatMap((n,i)=>/^(J_Sec_Hair|DS_hair_)/i.test(n)&&!n.endsWith('CharakitEnd')?[i]:[]);
 const tail=names.flatMap((n,i)=>/^(J_Opt_C_FoxTail|DS_whale_tail_|Q fluke\.|Aqua_fluke\.)/i.test(n)?[i]:[]);
 need([head,neck,...feet].every(i=>i>=0)&&hair.length>0&&tail.length>0&&draw.matrices.length===nodes.length*16,'actual bone identities');
 const a=nodes.map((_,i)=>draw.matrices.subarray(16*i,16*i+16)),b=evaluatePoseWorldMatrices(nodes,base);
 const A=basis(a[head]),B=basis(b[head]),headAngles=[Math.atan2(dot(A[1],B[0]),dot(A[1],B[1])),Math.atan2(dot(A[2],B[0]),dot(A[2],B[2]))];
 const headRad=Math.max(...A.map((x,i)=>angle(x,B[i]))),neckRad=Math.max(...basis(a[neck]).map((x,i)=>angle(x,basis(b[neck])[i])));
 const hairMm=1000*Math.max(...hair.map(i=>dist(local(a[head],a[i]),local(b[head],b[i]))));
 const anchorsA=getActivityAnchors(nodes,a,pose),anchorsB=getActivityAnchors(nodes,b,base);
 need(anchorsA&&anchorsB,'actual activity anchor identities');
 const reading=pose.activityPose?.read??0,baseReading=base.activityPose?.read??0;
 const book=reading>.9&&baseReading>.9?1000*dist(activityBookFrame(anchorsA,reading).spine,activityBookFrame(anchorsB,baseReading).spine):null;
 return {head:[...headAngles],headRad,neckRad,hairMm,rollDelta:(pose.headRoll??0)-(base.headRoll??0),pitchDelta:(pose.headPitch??0)-(base.headPitch??0),feetMm:deltaMm(a,b,feet),tailMm:deltaMm(a,b,tail),
  handsMm:1000*Math.max(...anchorsA.hands.map((p,i)=>dist(p,anchorsB.hands[i]))),bookMm:book,
  read:reading,baseRead:baseReading,bookDraws:draw.activityDraws?.book??0,seatDraws:draw.activityDraws?.seat??0,
  rootMm:1000*dist(pose.rootPosition,base.rootPosition),planted:same(pose.footContacts,base.footContacts)};
}
function image(c){
 const copy=document.createElement('canvas');copy.width=c.width;copy.height=c.height;copy.getContext('2d').drawImage(c,0,0);
 const small=document.createElement('canvas');small.width=16;small.height=16;const ctx=small.getContext('2d');ctx.drawImage(copy,0,0,16,16);
 need(ctx.getImageData(0,0,16,16).data.some((x,i)=>i%4===3&&x>0),'empty actual submitted canvas');
 return copy;
}
// Isolated after-draw evidence for authoring a carried object. Pixel travel is
// measured in the real client canvas, not assumed from a fixed DPI or the model height.
function dragCarrierSnapshot(h,pose,view,canvas,rect,host){
 const draw=view.readDrawnSurface(pose),camera=view.viewProjection(),asset=h.asset(),binding=h.dragModel();
 need(draw&&camera&&draw.id===camera.frameId&&draw.meshEpoch===camera.meshEpoch&&camera.width===canvas.width&&camera.height===canvas.height,'camera is not from the actual base draw');
 need(binding?.form===h.form()&&/^[a-f0-9]{64}$/.test(binding.sourceSha256)&&Number.isSafeInteger(binding.modelEpoch)&&binding.modelEpoch>0,'unbound material source');
 const names=asset.nodes.map(x=>x.name),hip=names.findIndex(n=>/^(J_Bip_C_Hips|hips)$/i.test(n));
 need(hip>=0&&draw.matrices.length===16*names.length&&draw.activityDraws.book>0,'grounded, clothed reading base missing');
 const waist=Array.from(draw.matrices.subarray(16*hip+12,16*hip+15));
 const {vp}=camera,client=[rect.width*host.physical[0]/innerWidth,rect.height*host.physical[1]/innerHeight];
 const r=i=>[vp[i],vp[4+i],vp[8+i]],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],right=cross(r(1),r(3)),den=dot(right,r(0)),w=dot(waist,r(3))+vp[15];
 need(client.every(x=>Number.isFinite(x)&&x>0)&&Math.abs(den)>1e-6&&w>0,'uncalibrated perspective plane');
 const delta=right.map(x=>x*2*w/(client[0]*den));
 const px=p=>{const W=dot(p,r(3))+vp[15];return [((dot(p,r(0))+vp[12])/W+1)*client[0]/2,(1-(dot(p,r(1))+vp[13])/W)*client[1]/2];};
 const a=px(waist),b=px(waist.map((x,i)=>x+delta[i]));need(Math.abs(b[0]-a[0]-1)<1e-5&&Math.abs(b[1]-a[1])<1e-5,'world scale did not project to one horizontal client pixel');
 const u=new Uint8Array(draw.matrices.buffer,draw.matrices.byteOffset,draw.matrices.byteLength);
 return {binding,drawId:draw.id,meshEpoch:camera.meshEpoch,drawStartedAtPerformanceMs:draw.stamp,bodyTimestampMs:pose.timestampMs,canvasPixels:[camera.width,camera.height],
  cssRect:[rect.x,rect.y,rect.width,rect.height],physicalCanvasPixels:client,viewProjection:vp,waistNode:hip,waistName:names[hip],waistWorld:waist,
  worldMetresPerPhysicalRightPixel:delta,worldMatricesF32LE:btoa(String.fromCharCode(...u)),nodeCount:names.length,
  morphs:draw.morphs.map(m=>({mesh:m.mi,primitive:m.pi,weights:Array.from(m.weights,(v,i)=>[i,v]).filter(a=>a[1]!==0)})),
  locomotion:pose.locomotion,root:pose.rootPosition,contacts:pose.footContacts,activity:{read:pose.activityPose?.read,anchor:!!pose.readingAnchor,bookDraws:draw.activityDraws.book,seatDraws:draw.activityDraws.seat??0,planSupport:pose.activityPlan?.support??null}};
}
const compact=s=>({...s,head:s.head.map(rounded),headRad:rounded(s.headRad),neckRad:rounded(s.neckRad),hairMm:rounded(s.hairMm),
  feetMm:rounded(s.feetMm),tailMm:rounded(s.tailMm),handsMm:rounded(s.handsMm),bookMm:s.bookMm===null?null:rounded(s.bookMm),rootMm:rounded(s.rootMm)});
export async function checkHeldDragResponse(h){
 const {invoke}=h;const forms=[],pictures=[];let stage='setup',session=null,observed=[],failure=null,images={},sample=null,lastNative=null;
 const needed=['openBodyDrag','observeDragDraw','dragResponse','asset','dragModel'];
 need(needed.every(k=>typeof h[k]==='function'),'missing production scoped observer/owner port');
 const route=()=>invoke('verify_editor_route',{point:[.01,.01]});
 const ready=async(form,posture)=>{
  if(h.form()!==form)await h.switchForm(form);
  await invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();
  await h.posture(posture);await h.poll();
  // Settle only the ordinary initial activity, before any ownership begins.
  // No manual stepping or drawing after the first begin.
  for(let i=0;i<150;i++)h.step(1/60);h.draw();
  const p=h.frame(),draw=h.renderer().readDrawnSurface(p);
  need(draw&&p.locomotion==='ground','initial actual pose not grounded');
  need(posture!=='read'||draw.activityDraws?.book>0,'actual book did not present');
  return {p,draw};
 };
 const hook=(pose,view,canvas,context)=>{
  if(!session||failure)return;
  try{
   const draw=view.readDrawnSurface(pose);need(draw&&context&&context.form===session.form,'same committed display pose missing');
   if(observed.at(-1)?.draw===draw.id)return;
   const exact=!!context.base,m=measureDragOverlay(h.asset(),pose,context.base??session.frozen,draw);
   const row=compact({...m,draw:draw.id,stamp:draw.stamp,epoch:draw.meshEpoch,at:performance.now()-session.started,
    phase:context.phase,load:context.load,exactBase:exact,stage,position:lastNative?.position??null});
   need(observed.length<240,'observer budget exceeded');
   observed.push(row);
   if(session.body&&['forward','reverse'].includes(stage)&&!images[stage]&&(m.headRad>.003||m.hairMm>.3))images[stage]={frame:draw.id,canvas:image(canvas)};
   if(session.body&&stage==='recover'&&!images.recover&&Math.abs(context.load??1)<.005&&context.phase==='idle')images.recover={frame:draw.id,canvas:image(canvas)};
  }catch(e){failure=String(e);}
 };
 h.observeDragDraw(hook);
 try{
  for(const form of ['chibi','mature']){
   // Both real character forms with a reading book. A same-form ordinary
   // no-response drag uses exactly the same native path/physical samples.
   const scenarios=[];
   for(const body of [false,true]){
    stage='setup';session=null;failure=null;observed=[];images={};lastNative=null;
    const initial=await ready(form,'read'),before=(await invoke('desktop_status')).chat;
    const canvas=document.querySelector('canvas'),rect=canvas.getBoundingClientRect();
    const hit=Array.from({length:18},(_,i)=>[.5,.20+i*.032]).find(p=>h.renderer().contactAt(...p).part==='body'&&document.elementFromPoint(rect.left+p[0]*rect.width,rect.top+p[1]*rect.height)===canvas);
    need(hit,'no true visible body contact for '+form);
    need(await h.controls().probe([(rect.left+hit[0]*rect.width)/innerWidth,(rect.top+hit[1]*rect.height)/innerHeight])===false,'visible body not admitted by owner routing');
    const origin=await route();need(origin.actualMouseDown===0&&origin.physical.every(x=>x>0),'own HWND readback');
    const anchor=[Math.round(origin.physicalOrigin[0]+(rect.left+hit[0]*rect.width)*origin.physical[0]/innerWidth),Math.round(origin.physicalOrigin[1]+(rect.top+hit[1]*rect.height)*origin.physical[1]/innerHeight)];
    const reads=[];let nativeBegins=0,nativeEnds=0,token=null,drag=null;
    if(body){need(!!h.frame()?.cranialKinematic,'the exact packaged cranial binding was not loaded');h.draw();images.before={frame:h.renderer().readDrawnSurface(h.frame())?.id,canvas:image(canvas)};}
    const carrier=dragCarrierSnapshot(h,h.frame(),h.renderer(),canvas,rect,origin);
    sample=anchor;session={form,body,started:performance.now(),frozen:h.frame()};stage='hold';
    const privateInvoke=async(method,args)=>{
      need(method==='desktop_drag'&&['begin','move','end'].includes(args.action),'private sample only for owned drag');
      if(args.action==='begin')nativeBegins++;
      if(args.action==='end')nativeEnds++;
      const at=performance.now()-session.started;
      const ack=await invoke(method,{...args,probePoint:args.action==='end'?null:[...sample]});
      if(args.action==='begin'){token=ack.token;need(Number.isSafeInteger(token),'native token');}
      if(args.action==='move'||args.action==='begin'){
       need(ack.token===token&&ack.position.every(Number.isFinite)&&ack.size.every(x=>x>0),'actual native owner readback');
       lastNative=ack;reads.push({action:args.action,stage,at,returned:performance.now()-session.started,position:ack.position,beforePosition:ack.beforePosition??null,size:ack.size,scaleFactor:ack.scaleFactor,work:ack.work??null});
      }
      if(args.action==='end')reads.push({action:'end',stage,at,returned:performance.now()-session.started,ended:ack.ended===true,released:ack.released===true});
      return ack;
    };
    try{
     drag=await h.openBodyDrag(body?'body':null,privateInvoke);need(drag&&typeof drag.move==='function'&&typeof drag.end==='function','shared native owner denied');
     if(body)need(h.dragResponse().phase==='held','native grab accepted but stationary pose not admitted: '+JSON.stringify({form,plan:h.frame()?.activityPlan?.status,activity:h.frame()?.activityPlan?.activity,support:h.frame()?.activityPlan?.support,object:h.renderer().activityDrawReceipt(h.frame())?.object,locomotion:h.frame()?.locomotion,cranial:!!h.frame()?.cranialKinematic}));
     await drag.move();const at=lastNative;need(at?.work&&at.size.every((x,i)=>x===origin.physical[i]),'real work area/size');
     // Keep identical, modest and horizontal travel; use actual work area.
     const clearance=(sign)=>sign>0?at.work[0]+at.work[2]-at.size[0]-at.position[0]:at.position[0]-at.work[0];
     const sign=clearance(1)>=clearance(-1)?1:-1;
     const range=Math.min(96,Math.floor(clearance(sign)*.5));need(range>=48,'actual work area lacks short drag travel');
     await sleep(75);
     for(const [name,fractions] of [['forward',[.25,.5,.75,1]],['reverse',[.75,.5,.25,0]]]){
      stage=name;
      for(const f of fractions){
       sample=[anchor[0]+Math.round(sign*range*f),anchor[1]];
       await drag.move();await sleep(32);
      }
      const read=await route();need(read.actualMouseDown===0&&read.physicalOrigin.every((v,i)=>Math.abs(v-lastNative.position[i])<=2),'independent own HWND did not follow native acknowledgement');
      reads.push({action:'route',stage,at:performance.now()-session.started,position:read.physicalOrigin,size:read.physical});
     }
     stage='recover';await drag.end();drag=null;
     const until=performance.now()+1500;
     while(performance.now()<until){
      if(failure)throw Error(failure);
      const last=observed.at(-1);
      if(last?.stage==='recover'&&Math.abs(last.load??1)<.005&&last.phase==='idle'&&last.bookDraws>0)break;
      await sleep(30);
     }
     need(!failure,failure??'draw observer failed');
     const headRange=key=>observed.filter(x=>x.stage===key&&(key==='recover'||!body||x.exactBase));
     const forward=headRange('forward'),reverse=headRange('reverse'),recover=headRange('recover'),hold=headRange('hold');
     const travel=reads.filter(x=>x.action==='move'),x0=reads[0].position[0],xs=travel.map(x=>x.position[0]);
     need(Math.max(...xs.map(x=>Math.abs(x-x0)))>=48&&Math.abs(xs.at(-1)-x0)<=2&&travel.every(x=>x.position[1]===reads[0].position[1]),'direction/return native displacement');
     const peak=a=>a.reduce((x,y)=>!x||y.headRad>x.headRad?y:x,null);
     const f=peak(forward),r=peak(reverse),z=recover.at(-1),n=peak(hold);
     need(z&&z.phase==='idle','actual ordinary recovery draw missing');
     if(body)need(f&&r,'actual held and reverse draws missing (no QA pose substitute)');
     need(nativeBegins===1&&nativeEnds===1,'not one actual owner lifetime');
     const settledBook=initial.draw.activityDraws?.book??0,settledSeat=initial.draw.activityDraws?.seat??0;
     const all=[...hold,...forward,...reverse,...recover],actual=all.filter(x=>x.exactBase),held=all.filter(x=>x.phase==='held');
     const noSecondaryDamage=actual.every(x=>x.feetMm<1&&x.tailMm<1&&x.handsMm<1&&x.rootMm<1&&x.planted&&x.bookDraws===settledBook&&x.seatDraws===settledSeat&&x.bookMm!==null&&x.bookMm<1)&&z.bookDraws===settledBook&&z.seatDraws===settledSeat;
     const signChange=[0,1].some(i=>forward.some(a=>Math.abs(a.head[i])>.003&&reverse.some(b=>a.head[i]*b.head[i]<0&&Math.abs(b.head[i])>.003)));
     const effect=body?f.exactBase&&r.exactBase&&f.headRad>.003&&r.headRad>.003&&signChange&&Math.max(...actual.map(x=>x.hairMm))>.1&&held.some(x=>x.load>.005)&&held.some(x=>x.load<-.005):held.length===0&&all.every(x=>Math.abs(x.load??0)<.005);
     const bounded=hold.every(x=>Math.abs(x.load??0)<.005)&&actual.every(x=>x.headRad<.12&&x.neckRad<.12&&x.hairMm<60&&Math.abs(x.rollDelta)<=.055001&&Math.abs(x.pitchDelta)<=.040001);
     const final=h.dragResponse();const restored=z.phase==='idle'&&Math.abs(z.load??1)<.005&&final?.phase==='idle'&&Math.abs(final.load??1)<.005;
     const after=(await invoke('desktop_status')).chat;
     const ledger=same(before.world_state.interactions,after.world_state.interactions)&&before.messages.length===after.messages.length;
     const lifeBefore=before.world_state.life,lifeAfter=after.world_state.life;
     // Explicit owner drag can revoke/regrant native decisions. Compare actual
     // semantic life activity/energy and no new motion outcome, not revision.
     const lifeStayed=lifeBefore?.posture===lifeAfter?.posture&&same(lifeBefore?.recent_motion,lifeAfter?.recent_motion);
     const pass=noSecondaryDamage&&effect&&bounded&&restored&&ledger&&lifeStayed;
     scenarios.push({body,final,pass,noSecondaryDamage,effect,bounded,restored,ledger,lifeStayed,
       life:{before:lifeBefore?.posture,after:lifeAfter?.posture,energy:[lifeBefore?.energy,lifeAfter?.energy]},
       native:{begins:nativeBegins,ends:nativeEnds,x:xs,y:reads[0].position[1],sizes:reads[0].size,range,sign,
       confirmations:reads.filter(x=>x.action==='route')},carrierTrace:{base:carrier,samples:reads,submitted:observed.map(({draw,stamp,at,stage,phase,load,exactBase})=>({draw,stamp,at,stage,phase,load,exactBase}))},draws:{hold:hold.length,forward:forward.length,reverse:reverse.length,recover:recover.length},
       witnesses:{hold:n,forward:f,reverse:r,recover:z},
       peak:actual.length?{headRad:Math.max(...actual.map(x=>x.headRad)),hairMm:Math.max(...actual.map(x=>x.hairMm)),feetMm:Math.max(...actual.map(x=>x.feetMm)),tailMm:Math.max(...actual.map(x=>x.tailMm)),handsMm:Math.max(...actual.map(x=>x.handsMm))}:null});
     if(body){
      need(['before','forward','reverse','recover'].every(k=>images[k]?.frame),'missing actual submitted stage captures');
      pictures.push({form,images});
     }
    }finally{if(drag)await drag.end();session=null;}
   }
   forms.push({form,scenarios});
  }
  const sheet=document.createElement('canvas'),w=400,ratio=pictures[0].images.before.canvas.height/pictures[0].images.before.canvas.width,height=Math.round(w*ratio);
  sheet.width=w*4;sheet.height=(height+28)*pictures.length;const ctx=sheet.getContext('2d');ctx.fillStyle='#f3f6fa';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.fillStyle='#17334c';ctx.font='15px sans-serif';
  for(const [i,p] of pictures.entries())for(const [j,k] of ['before','forward','reverse','recover'].entries()){
   const row=p.images[k],y=i*(height+28),im=row.canvas;ctx.fillText(p.form+' '+k+' / real draw '+row.frame,j*w+5,y+18);ctx.drawImage(im,j*w,y+28,w,height);
  }
  const png=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));need(png&&png.size<8_000_000,'sheet budget');
  await invoke('desktop_pose_sheet',{kind:'held_drag_response',png:Array.from(new Uint8Array(await png.arrayBuffer()))});
  const passed=forms.every(f=>f.scenarios.every(s=>s.pass));
  return {carrierTrace:true,scope:'actual private owner factory and HWND, injected bounded sample only (no physical OS input); same-draw conditional pose, no staged held/release pose; front actual submitted frames, no independent angled camera',forms,passed};
 }finally{h.observeDragDraw(null);}
}
