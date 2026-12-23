// Two real Aqua HWNDs on a never-activated desktop: the body and a separate fixed ledge.
// CPU skin projection drives approach; an independent depth-tested shoe-material render checks contact.
import {footSkinSamples,projectSoles} from '../../../packages/aqua-avatar-runtime/src/sole_probe.mjs';
import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createSoleSupport} from './sole_support.mjs';
import {createOwnedForearmLedge} from './forearm_ledge.mjs';
import {originalQSurfaceEncoder,matchesSurfaceReceipt} from './forearm_surface_packet.mjs';
import {reference} from './check_contact_surface.mjs';
const need=(v,s)=>{if(!v)throw Error(s);},sleep=ms=>new Promise(r=>setTimeout(r,ms));
const rounded=v=>Math.round(v*100)/100;
const pixel=(a,w,h,x,y)=>4*((h-1-y)*w+x);
const shoeMaterial=m=>Boolean(m && /Patent shoes|Shoes_01_CLOTH/i.test(m.name));
async function keepShoeAlpha(rig){
  // Retain the source alpha cutouts; dark painted rubber must remain visible in the material witness.
  const images=rig.images.slice(), ids=new Set(rig.materials.filter(shoeMaterial).filter(m=>m.alphaMode!=='OPAQUE' && m.tex!=null).map(m=>rig.textures[m.tex]?.source).filter(i=>i!=null));
  for(const i of ids){const data=images[i],bmp=await createImageBitmap(new Blob([data.bytes],{type:data.mimeType}));
    const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;const cx=c.getContext('2d');cx.drawImage(bmp,0,0);bmp.close();cx.globalCompositeOperation='source-in';cx.fillStyle='white';cx.fillRect(0,0,c.width,c.height);
    const blob=await new Promise(r=>c.toBlob(r));images[i]={mimeType:'image/png',bytes:new Uint8Array(await blob.arrayBuffer())};}
  return {...rig,images};
}
function materialShoes(ref,frame,c,split){
  const a=ref.draw(frame,0,false),w=c.width,h=c.height;
  const cols=[[],[]],hits=[];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const q=pixel(a,w,h,x,y);
    if(a[q+3]>210&&a[q+1]>128&&a[q]<65&&a[q+2]<85){cols[x<split*w?0:1].push([x,y]);hits.push([x,y]);}
  }
  need(cols.every(q=>q.length>=8),'no independent shoe ink on each side');
  return {bottom:cols.map(arr=>arr.reduce((p,q)=>p[1]>q[1]?p:q)),hits};
}
function pointer(c,p){
  const x=c.getBoundingClientRect().left+(p[0]+.5)*c.clientWidth/c.width,y=c.getBoundingClientRect().top+(p[1]+.5)*c.clientHeight/c.height;
  for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:73,pointerType:'mouse',isPrimary:true,button:0,buttons:type==='pointerdown'?1:0,clientX:x,clientY:y}));
}
// Verify an independent native edge can define a finite model-space target on the
// explicitly chosen virtual depth. Actual forearm support still needs skin readback.
async function checkProjectedForearmTarget({h,rig,form,call}) {
  const q=form==='chibi',source=q?{y:.496635,near:.14909,far:.28038}:{y:1.150855,near:.18353,far:.40708};
  // Only the body-facing 28 cm test band is mapped; the native ledge is 164 DIP wide.
  const depth={xMin:-.14,xMax:.14,zMin:source.near,zMax:source.far,thickness:.025};
  const locator=createOwnedForearmLedge({project:h.project,modelHeight:rig.height,depth});
  const grant={id:'own-ledge-fixture/'+form,revision:1,expires:performance.now()+10000};
  async function observe(){
    const geometry=await call('read'),now=performance.now();
    return locator.observe({now,stamp:now,grant,owned:true,edge:geometry.edge,body:geometry.body,scale:geometry.scale});
  }
  await sleep(45);await call('create');
  const initial=await call('read'),u=h.project([0,source.y,source.near]);
  need(u?.length===2&&u.every(v=>Number.isFinite(v)&&v>0&&v<1),form+': test band not visible');
  await call('approach',[Math.round(u[0]*initial.body[2]),Math.round(u[1]*initial.body[3])],0);
  await sleep(50);let result=await observe();
  need(result.phase==='settling'&&!result.contact,form+': forearm fixture claim before stability');
  let n=0;
  for(;n<60&&result.phase==='settling';n++){await sleep(24);result=await observe();}
  need(result.phase==='ready-to-plan'&&!result.contact,form+': native edge has no forearm target '+JSON.stringify(result));
  const {table}=result.target,verticalError=1000*Math.abs(table.y-source.y);
  // A native top edge is rounded to a physical pixel. Unproject its independently
  // projected half-pixel envelope at this rig and depth, rather than assuming metres/DIP.
  const src=await call('read'),dy=.002,twoMmPx=Math.abs(h.project([0,source.y+dy,source.near])[1]-u[1])*src.body[3];
  const toleranceMm=twoMmPx>1e-5?2*.6/twoMmPx:0;
  need(verticalError<=toleranceMm+.01&&table.projectionErrorDip<=1,form+': native top edge unprojection mismatch '+JSON.stringify({verticalError,toleranceMm}));
  const naked=await observe();need(naked.phase==='approach/unknown'&&!naked.contact,form+': geometry alone must not prove arms are resting');
  await call('shift');const moved=await observe();need(moved.phase==='released'&&!moved.contact,form+': moved edge kept forearm target');
  const stale=await observe();need(stale.phase==='released'&&!stale.contact,form+': old grant reacquired moved forearm edge');
  const closed=await call('close');need(closed.destroyed,form+': secondary ledge did not close');
  return {status:'target-only',samples:n+1,bandWidthM:depth.xMax-depth.xMin,depthM:source.near,verticalErrorMm:rounded(verticalError),
    halfPixelToleranceMm:rounded(toleranceMm),endpointErrorDip:rounded(table.projectionErrorDip),withoutSurface:naked.phase,windowMoved:moved.phase,destroyed:true};
}

// A fresh shape target crosses the real GL upload cache once. A sub-key input
// keeps the first buffer and its actual weights; a later draw cannot reuse its ticket.
function checkDrawnSurface(h){
  if(!h.readDrawnSurface)return null;
  const base=h.pose(),neutral={...base,blendShapes:{}},changed={...base,blendShapes:{blink:.47,jawOpen:.3611}},near={...base,blendShapes:{blink:.4700001,jawOpen:.3611001}};
  const draw=pose=>{need(h.draw(pose)!==false,'actual source draw failed');const s=h.readDrawnSurface(pose);
    need(s&&s.surfaceLayers===3&&s.morphs.length===33&&s.matrices.length%16===0&&s.matrices.length>100*16,'missing actual Q mesh/shape palette');return s;};
  const a=draw(neutral),b=draw(changed),c=draw(near);
  const tags=s=>s.morphs.map(p=>[p.mi,p.pi,p.upload,p.weights.length]);
  need(b.id===a.id+1&&c.id===b.id+1&&a.meshEpoch===b.meshEpoch&&b.meshEpoch===c.meshEpoch&&a.stamp<=b.stamp&&b.stamp<=c.stamp,'stale draw ticket');
  need(h.readDrawnSurface(changed)===null,'old displayed pose still readable');
  const moved=b.morphs.filter((p,i)=>p.upload>a.morphs[i].upload&&p.weights.some((v,j)=>Math.abs(v-a.morphs[i].weights[j])>.01)).length;
  need(moved>0&&JSON.stringify(tags(b))===JSON.stringify(tags(c))&&c.morphs.every((p,i)=>p.weights.every((v,j)=>v===b.morphs[i].weights[j])),'did not retain actually bound sub-key shape weights');
  const saved=c.matrices[3];c.matrices[3]=.123;const reread=h.readDrawnSurface(near);need(reread.matrices[3]===saved&&reread.id===c.id&&reread.stamp===c.stamp,'mutable alias or refreshed old proof');
  return {changedPrimitives:moved,trackedPrimitives:c.morphs.length,nodes:c.matrices.length/16,surfaceLayers:c.surfaceLayers,subKeyCacheHeld:true,rejectedSupersededPose:true};
}

// A pending endpoint must not flash on the desktop. Compare the visible default
// framebuffer around a private candidate, then deliberately draw the comparison in this test.
function checkCandidateIsolation(h){
  if(!h.certifiedSource)return null;
  const gl=h.canvas().getContext('webgl2'),seed={...h.pose(),blendShapes:{blink:.47,jawOpen:.3611}},visible={...h.pose(),blendShapes:{blink:.4700001,jawOpen:.3611001}},candidate={...h.pose(),blendShapes:{blink:.99,jawOpen:.73}};
  const image=()=>{const p=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;};
  const pixels=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3])n++;return n;};
  h.draw(seed);h.draw(visible);const orig=h.readDrawnSurface(visible),a=image(),proposed=h.stageSurface(candidate,visible),restored=h.readDrawnSurface(visible),b=image();
  need(proposed&&restored&&proposed.id===orig.id+1&&restored.id===proposed.id+1&&h.readDrawnSurface(candidate)===null,'candidate leaked into visible submission');
  need(orig.morphs.every((v,i)=>v.weights.every((w,j)=>w===restored.morphs[i].weights[j]))&&proposed.morphs.some((v,i)=>v.weights.some((w,j)=>Math.abs(w-orig.morphs[i].weights[j])>.1)),'candidate did not use the submitted, distinct shape buffers');
  const visibleDifference=pixels(a,b);h.draw(candidate);const positiveDifference=pixels(a,image());h.draw(visible);
  need(visibleDifference===0&&positiveDifference>50,'candidate framebuffer did not isolate a visibly different pose '+JSON.stringify({visibleDifference,positiveDifference}));
  return {visibleDifference,positiveDifference,offscreenTicket:proposed.id,restored:true};
}

// Send only the private original-Q palette of the visible frame through a fixed anonymous pipe.
// Own-window geometry and the drawn mesh have separate leases; geometry alone never proves support.
async function checkLivePipe(h,call,depth,stats){
  if(!h.certifiedSource)return null;
  const encode=originalQSurfaceEncoder(h.rig()), grant={id:'surface-owned',revision:1,expires:performance.now()+45000};
  const locator=createOwnedForearmLedge({project:h.project,modelHeight:h.rig().height,depth});
  let request=0;
  const observe=async(pose=null,witness=null)=>{const stamp=performance.now(),w=await call('read');return locator.observe({now:performance.now(),stamp,grant,owned:true,edge:w.edge,body:w.body,scale:w.scale,pose,witness});};
  const first=await call('create'),g=first?.body?first:await call('read'),uv=h.project([0,.496635,depth.zMin]);
  await call('approach',[Math.round(uv[0]*g.body[2]),Math.round(uv[1]*g.body[3])],0);
  let admission;for(let i=0;i<80;i++){admission=await observe();if(admission.phase==='ready-to-plan')break;await sleep(20);}
  need(admission?.target,'surface pipe: could not acquire own-window edge '+admission?.phase);
  const {table,id:targetId}=admission.target,base=h.pose();
  const round=[],age=[],kernel=[],phases={},byReason={};let inBudget=0,clears=0,matches=0,badPrism=false,extraShaderUnknown=false,duplicateUnknown=false,obsoleteRejected=false;
  async function run(drawPose,prism=table,mask=null){
    need(h.draw(drawPose)!==false,'pipe: no actual render');const s=h.readDrawnSurface(drawPose);need(s,'pipe: no matching displayed skin');
    const payload=encode(s,prism,++request);if(mask!==null)new DataView(payload.buffer).setUint32(28,mask,true);
    const sent=performance.now(),r=await h.invoke('verify_ledge_surface',payload),end=performance.now();
    need(r.requestId===request&&r.poseFrameId===s.id&&r.weightFrameId===s.id&&r.assetEpoch===s.meshEpoch,'pipe: wrong frame echo');
    return {s,r,cost:end-sent,age:end-s.stamp,payload,drawPose};
  }
  for(let t=0;t<40;t++){
    const drawPose={...base,blendShapes:t<8?{}:{blink:.47,jawOpen:t%2?.3611001:.3611}};
    const {s,r,cost,age:ms}=await run(drawPose);round.push(cost);age.push(ms);kernel.push(r.kernelMs);
    phases[r.phase]=(phases[r.phase]??0)+1;byReason[r.reason]=(byReason[r.reason]??0)+1;
    const current=h.readDrawnSurface(drawPose);if(current?.id===s.id&&current.stamp===s.stamp)matches++;
    if(cost<=8&&ms<=50)inBudget++;
    if(matchesSurfaceReceipt(r,current,request))clears++;
    // An idle pair of hands never becomes a claimed lean merely from collision-free geometry.
    const state=await observe(s,null);need(state.target?.id===targetId&&!state.contact,'pipe: lost geometry or idle pose claimed support');
    if(t===39){h.draw({...base,blendShapes:{}});obsoleteRejected=h.readDrawnSurface(drawPose)===null;}
  }
  need(matches===40&&clears>0&&obsoleteRejected,'pipe: no live clear result on matching source draw '+JSON.stringify(phases));
  const deep=await run({...base,blendShapes:{}},{xMin:-1,xMax:1,zMin:-1,zMax:1,y:.32,thickness:.30});
  badPrism=deep.r.phase==='blocked'&&deep.r.countsExact===false&&(deep.r.triangleIntersections>0||deep.r.verifiedInsideVertices>0);
  const extra=await run({...base,blendShapes:{}},table,7);extraShaderUnknown=extra.r.phase==='unknown'&&extra.r.evaluatedMask===0;
  const repeated=await h.invoke('verify_ledge_surface',extra.payload);duplicateUnknown=repeated.phase==='unknown'&&repeated.evaluatedMask===0;
  await call('shift');const moved=await observe(),again=await observe();await call('close');
  need(badPrism&&extraShaderUnknown&&duplicateUnknown&&moved.phase==='released'&&again.phase==='released','pipe: guard negative controls '+JSON.stringify({badPrism,extraShaderUnknown,duplicateUnknown,moved,again,deep:deep.r}));
  return {protocol:1,source:'verified against the selected loaded Q',surfaceModel:h.certifiedModel,packets:40,matchingRenderedFrames:matches,clear:clears,inBudget,phases,byReason,
    ipcMs:stats(round),sourceAgeMs:stats(age),kernelMs:stats(kernel),badPrism,extraShaderUnknown,duplicateUnknown,obsoleteRejected,shifted:moved.phase,contact:false};
}

// Measure the normal one-view draw and the real owned-window observation path separately.
// The cadence path alone has no arm solver; opt-in probes exercise their own measured frames.
export async function checkLedgeCadence(h){
  const sourceY=.496635,depth={xMin:-.14,xMax:.14,zMin:.14909,zMax:.28038,thickness:.025};
  const call=(action,local=null,amount=null)=>h.invoke('verify_ledge_fixture',{action,local,amount});
  const stats=values=>{const a=values.slice().sort((x,y)=>x-y);return {n:a.length,p50:a.length?rounded(a[Math.floor((a.length-1)*.50)]):null,p95:a.length?rounded(a[Math.floor((a.length-1)*.95)]):null,max:a.length?rounded(a.at(-1)):null};};
  if(h.ownBubbleFlow){
    need(h.certifiedModel==='preview-989c260'&&h.measureFlow&&typeof h.openBubble==='function','explicit conversation flow requires the certified preview Q');
    if(h.currentForm()!=='chibi')await h.switchForm('chibi');await h.posture('idle');h.drawNative();
    const source=h.canvas(),gl=source.getContext('webgl2'),driver=gl.getExtension('WEBGL_debug_renderer_info');
    const {createBubbleLeanScene}=await import('./check_own_bubble_scene.mjs'),scene=createBubbleLeanScene(h);
    // No independent ledge fixture is created here. Consent, geometry and closure come solely from the chat HWND.
    const egress=(await h.invoke('desktop_status')).bubbleEgressCheck===true;
    const drawnSurface=checkDrawnSurface(h),candidateIsolation=checkCandidateIsolation(h),witness=egress?null:(await import('./check_bubble_forearm_witness.mjs')).createBubbleForearmWitness(h);
    const forearmFlow=await (await import('./check_native_forearm_flow.mjs')).checkNativeForearmFlow({h,depth,stats,scene,pixels:witness,egress});
    return {scope:'private native actual own conversation bubble',geometrySource:'explicitly selected chat HWND only',form:'chibi',surfaceModel:h.certifiedModel,
      adapter:String(gl.getParameter(driver?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)),viewport:[innerWidth,innerHeight],raster:[source.width,source.height],drawnSurface,candidateIsolation,forearmFlow};
  }
  const began=performance.now();let anim=0,running=false;
  try{
    if(h.currentForm()!=='chibi')await h.switchForm('chibi');
    need(h.currentForm()==='chibi','cadence: selected rig is not Q');
    await h.posture('idle');h.drawNative();await call('create');
    const first=await call('read'),uv=h.project([0,sourceY,depth.zMin]);
    need(uv?.length===2&&uv.every(x=>Number.isFinite(x)&&x>0&&x<1),'cadence: expected Q band not in native view');
    await call('approach',[Math.round(uv[0]*first.body[2]),Math.round(uv[1]*first.body[3])],0);
    // Acquire once after the GL surface is ready. Do not regenerate the lease after a missing interval.
    const start=performance.now(),grant={id:'cadence-owned-edge',revision:1,expires:start+30000};
    const locator=createOwnedForearmLedge({project:h.project,modelHeight:h.rig().height,depth});
    const intervals=[],geometryRoundTrip=[],drawIntervals=[],drawCost=[],phases={};
    let lastDraw=null,lastSample=null,ready=0,expired=false,largeGaps=0;
    async function observe(){
      const stamp=performance.now(),v=await call('read'),now=performance.now();
      const s=locator.observe({now,stamp,grant,owned:true,edge:v.edge,body:v.body,scale:v.scale});
      if(lastSample!==null){intervals.push(stamp-lastSample);if(stamp-lastSample>250)largeGaps++;}
      lastSample=stamp;geometryRoundTrip.push(now-stamp);phases[s.phase]=(phases[s.phase]??0)+1;
      if(s.phase==='ready-to-plan')ready++;if(s.phase==='released')expired=true;
      need(!s.contact,'cadence: a window read claimed skin contact');return s;
    }
    function draw(now){
      if(!running)return;const t=performance.now();
      if(lastDraw!==null)drawIntervals.push(now-lastDraw);
      const steps=lastDraw===null?1:Math.min(4,Math.max(1,Math.round((now-lastDraw)*.06)));
      for(let i=0;i<steps;i++)h.step();
      h.drawNative();drawCost.push(performance.now()-t);lastDraw=now;anim=requestAnimationFrame(draw);
    }
    running=true;anim=requestAnimationFrame(draw);
    do{await observe();await sleep(40);}while(performance.now()-start<6500);
    running=false;cancelAnimationFrame(anim);const stop=performance.now(),observed={nativeGeometryMs:stats(geometryRoundTrip),geometryIntervalMs:stats(intervals),largeObservationGaps:largeGaps,phases:{...phases}};
    // Sample one on-screen-size real native render, outside the timed path.
    h.drawNative();const source=h.canvas(),probe=document.createElement('canvas');probe.width=128;probe.height=104;
    const ctx=probe.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,probe.width,probe.height);
    const d=ctx.getImageData(0,0,probe.width,probe.height).data,colors=new Set();let ink=0;
    for(let k=0;k<d.length;k+=4){if(d[k+3]>32&&[0,1,2,3].some(i=>Math.abs(d[k+i]-d[i])>25)){ink++;colors.add((d[k]>>5)*64+(d[k+1]>>5)*8+(d[k+2]>>5));}}
    const gl=source.getContext('webgl2'),driver=gl.getExtension('WEBGL_debug_renderer_info');
    const adapter=String(gl.getParameter(driver?.UNMASKED_RENDERER_WEBGL??gl.RENDERER));
    const movedFrom=expired?'already-released':'current';await call('shift');const moved=await observe(),again=await observe();
    const closed=await call('close');need(closed.destroyed&&moved.phase==='released'&&again.phase==='released','cadence: moved or destroyed window kept a target');
    need(ink>50&&colors.size>=6&&observed.geometryIntervalMs.n>=2,'cadence: no actual geometry or colored original skin');
    const drawnSurface=checkDrawnSurface(h),candidateIsolation=checkCandidateIsolation(h),surfacePipe=await checkLivePipe(h,call,depth,stats);
    const forearmFlow=h.measureFlow?await (await import('./check_native_forearm_flow.mjs')).checkNativeForearmFlow({h,call,depth,stats}):null;
    return {scope:'private native single-view cadence only',form:'chibi',surfaceModel:h.certifiedModel,surface:h.certifiedModel==='preview-989c260'?'repaired preview Q':h.certifiedModel==='original-r18-flow'?'original dressed r18':'uncertified loaded Q',geometrySource:'owned HWND',skinReceipt:false,adapter,drawnSurface,candidateIsolation,surfacePipe,forearmFlow,pageVisibility:document.visibilityState,
      viewport:[innerWidth,innerHeight],raster:[source.width,source.height],runtimeMs:rounded(stop-start),setupAfterModelReadyMs:rounded(start-began),
      renderFrames:drawCost.length,paintProofPixels:ink,skinColorBins:colors.size,renderCostMs:stats(drawCost),renderIntervalMs:stats(drawIntervals),...observed,
      readyCount:ready,alreadyExpiredBeforeShift:movedFrom==='already-released',
      moved:moved.phase,repeat:again.phase,destroyed:closed.destroyed};
  }finally{running=false;cancelAnimationFrame(anim);await call('close').catch(()=>{});}
}

export async function checkLedgeSupport(h){
  let scene='start';
  const call=async(action,local=null,amount=null)=>{try{return await h.invoke('verify_ledge_fixture',{action,local,amount});}catch(e){throw Error(scene+' / native '+action+': '+e);}};
  const sheet=document.createElement('canvas');sheet.width=1020;sheet.height=565;
  const out=sheet.getContext('2d');out.fillStyle='#eaf1f3';out.fillRect(0,0,sheet.width,sheet.height);
  const label=(s,x,y,size=15)=>{out.fillStyle='#203945';out.font=size+'px Segoe UI';out.fillText(s,x,y);};
  label('Aqua / 单脚承重 · 自有原生测试窗沿',20,30,23);label('r18 工程绑定 / 细线为独立 HWND 顶边的实测投影',20,54,14);
  ['接近前','承重脚接触','窗沿移走'].forEach((s,i)=>label(s,65+330*i,79));
  const stats=[];
  for(const form of ['chibi','mature']){
    scene=form+' / load';if(form!=='chibi')await h.switchForm(form);
    await h.posture('idle');for(let i=0;i<160;i++)h.step();
    const rig=h.rig(),c=h.canvas(),control=createSoleSupport();let frame=h.pose();
    const indices=Object.fromEntries(['L','R'].map(s=>[s,rig.nodes.findIndex(n=>n.name===(form==='chibi'?'J_Bip_'+s+'_Foot':'foot.'+s))]));
    need(Object.values(indices).every(v=>v>=0),form+': missing foot binding');
    const samples=footSkinSamples(rig,indices,shoeMaterial),ref=reference(await keepShoeAlpha(rig),c,form);
    try{
      await ref.view.whenTexturesReady();h.draw(frame);
      const geometry=()=>projectSoles(samples,evaluatePoseWorldMatrices(rig.nodes,frame),h.project);let local=geometry();
      const sorted=Object.entries(local).sort((a,b)=>a[1][0]-b[1][0]),low=Object.entries(local).sort((a,b)=>b[1][1]-a[1][1])[0];
      const ink=()=>materialShoes(ref,frame,c,(local.L[0]+local.R[0])/2);let raw=ink();h.draw(frame);
      const onScreen=(host,p)=>[host.body[0]+p[0]*host.body[2],host.body[1]+p[1]*host.body[3]];
      const feet=host=>Object.fromEntries(Object.entries(local).map(([side,p])=>[side,onScreen(host,p)]));
      const marker=(host,arr)=>onScreen(host,[(arr[0]+.5)/c.width,(arr[1]+.5)/c.height]);
      const gap=(r,pt)=>(r.edge[1]-pt[1])/r.scale;
      const visible=host=>raw.bottom.map(p=>rounded(gap(host,marker(host,p))));
      function panel(host,col){const x=16+col*334,y=form==='chibi'?97:325,w=306,ht=184;
        const crop={x:Math.round(c.width*.235),y:Math.round(c.height*.69),w:Math.round(c.width*.52),h:Math.round(c.height*.25)};
        h.draw(frame);out.fillStyle='#cedde1';out.fillRect(x,y,w,ht);out.drawImage(c,crop.x,crop.y,crop.w,crop.h,x,y,w,ht);
        if(host.edge){const [el,et,ew]=host.edge;const xx=v=>x+(((v-host.body[0])/host.body[2])*c.width-crop.x)/crop.w*w;
          const yy=y+(((et-host.body[1])/host.body[3])*c.height-crop.y)/crop.h*ht;
          out.save();out.beginPath();out.rect(x,y,w,ht);out.clip();out.strokeStyle='#1e6472';out.lineWidth=2;out.beginPath();out.moveTo(xx(el),yy);out.lineTo(xx(el+ew),yy);out.stroke();out.restore();}
        label(form==='chibi'?'Chibi':'Mature',x+9,y+17,13);}
      let grant=1,before=h.touches(),previousStamp=null,lastInterval=0;
      const observe=async()=>{
        const stamp=performance.now();lastInterval=previousStamp===null?0:stamp-previousStamp;previousStamp=stamp;const r=await call('read');const now=performance.now();
        return [r,control.sample({now,stamp,grant,edge:r.edge,feet:feet(r),scale:r.scale,interrupted:h.touches()!==before})];
      };
      const start=async(mode,drop)=>{
        const cur=await call('read');const point=[Math.round((mode==='miss'?Math.max(local.L[0],local.R[0]):local[low[0]][0])*cur.body[2]),Math.round(local[low[0]][1]*cur.body[3])];
        await call(mode,point,drop);before=h.touches();control.release();grant++;await sleep(35);
      };
      scene=form+' / standing';await call('create');await start('approach',8);
      const approach=(await observe())[0],edge=[...approach.edge],firstGap=gap(approach,feet(approach)[low[0]]);panel(approach,0);
      need(firstGap>5&&firstGap<10,form+': initial foot must actually clear fixed ledge, gap='+firstGap);
      let held=null,lowered=0,settled;
      async function land(){
        let n=0;
        for(let i=0;i<70;i++){const [r,s]=await observe();
          if(s.phase==='lower'){await call('lower',null,s.by);n++;}
          if(s.phase==='standing')return {r,s,n};
          if(s.phase==='unsupported')throw Error(form+': unsupported expected approach, feet='+JSON.stringify(feet(r))+' ledge='+JSON.stringify(r.edge));
          await sleep(32);
        }
        throw Error(form+': missing standing readback');
      }
      ({r:held,s:settled,n:lowered}=await land());
      need(JSON.stringify(held.edge)===JSON.stringify(edge)&&lowered>=2,form+': ledge moved or approach was bypassed');
      const active=sorted.findIndex(([s])=>s===settled.side),rasterGaps=visible(held),activeGap=rasterGaps[active];
      need(activeGap>=-1.3&&activeGap<=1.8,form+': independently rendered load-bearing shoe misses native edge '+JSON.stringify({rasterGaps,local,ink:raw.bottom,w:c.width,h:c.height,body:held.body,edge:held.edge}));
      const width=new Set(raw.hits.filter(p=>{const q=marker(held,p),d=gap(held,q);return q[0]>=edge[0]+5*held.scale && q[0]<=edge[0]+edge[2]-5*held.scale && d>=-1.3 && d<=2.1;}).map(p=>p[0])).size;
      need(width>=3,form+': contact lacks a visible patch of shoe material '+width);
      // Keep the actual breathing pose running against the same unmoved independent window. Do not read the held pose back as its own witness.
      let holdMin=activeGap,holdMax=activeGap,frames=0,previous=performance.now(),began=previous,midPose=null;
      while(performance.now()-began<1050){await sleep(28);const now=performance.now(),elapsed=Math.min(6,Math.max(1,Math.round((now-previous)*.06)));previous=now;
        for(let i=0;i<elapsed;i++)frame=h.step();frames+=elapsed;local=geometry();const [r,s]=await observe();
        need(JSON.stringify(r.edge)===JSON.stringify(edge)&&s.phase==='standing'&&s.side===settled.side,form+': animated stance lost load foot '+JSON.stringify({s,intervalMs:lastInterval}));
        if(!midPose&&performance.now()-began>510)midPose=frame;}
      // Read three independently shaded frames outside the leased sample loop, so software readPixels cannot block observation of the surface.
      const endPose=frame;for(const p of [midPose,endPose]){frame=p;h.draw(frame);raw=ink();const g=visible(held)[active];holdMin=Math.min(holdMin,g);holdMax=Math.max(holdMax,g);}panel(held,1);
      need(frames>=30&&holdMin>=-1.3&&holdMax<=1.8,form+': live raster stance drift '+JSON.stringify({frames,holdMin,holdMax}));
      // Tap a known visible shoe pixel via the normal body pointer path.
      const touches0=h.touches();h.draw(frame);pointer(c,raw.hits[Math.floor(raw.hits.length*.65)]);
      for(let i=0;i<Math.ceil(((h.doubleClickMs??500)+600)/15)&&h.touches()===touches0;i++)await sleep(15);
      need(h.touches()>touches0,form+': normal body did not observe elected touch');
      const touch=(await observe())[1];need(touch.phase==='released',form+': body touch retained standing');
      scene=form+' / moving';await start('approach',8);await land();
      await call('shift');const [moved,afterMove]=await observe();panel(moved,2);
      need(afterMove.phase==='settling'&&Math.abs(moved.edge[1]-edge[1])>=10*moved.scale,form+': native edge move retained old contact');
      await start('miss',8);let miss;
      for(let i=0;i<18;i++){miss=(await observe())[1];need(miss.phase!=='standing'&&miss.phase!=='lower',form+': horizontal miss attracted the body');await sleep(39);}
      need(miss.phase==='unsupported',form+': horizontal miss never reached geometric rejection');
      await start('approach',22);let far;
      for(let i=0;i<18;i++){far=(await observe())[1];need(far.phase!=='standing'&&far.phase!=='lower',form+': distant floor snapped');await sleep(39);}
      need(far.phase==='unsupported',form+': large vertical gap not rejected');
      scene=form+' / close';await start('approach',8);await land();need((await call('close')).destroyed,form+': native handle not verified destroyed');const [closed,afterClose]=await observe();
      need(closed.edge===null&&afterClose.phase==='released',form+': destroyed HWND retained support');
      const forearmTarget=await checkProjectedForearmTarget({h,rig,form,call});
      stats.push({form,forearmTarget,initialGap:rounded(firstGap),steps:lowered,loadFoot:settled.side,meshGap:rounded(settled.gap),renderedGap:activeGap,otherShoeGap:rasterGaps[1-active],contactColumns:width,breathingFrames:frames,heldInkRange:[holdMin,holdMax],rawTouch:true,moved:afterMove.phase,closed:afterClose.phase});
    }finally{ref.view.dispose();await call('close').catch(()=>{});}
  }
  const blob=await new Promise(r=>sheet.toBlob(r));await h.invoke('desktop_pose_sheet',{png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  return {source:'fixed separate owned native fixture',supports:'one standing sole',forms:stats};
}
