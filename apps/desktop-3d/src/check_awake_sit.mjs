import {footSkinSamples,skinSoleWitness} from '../../../packages/aqua-avatar-runtime/src/sole_probe.mjs';
import {createFloorTailTransitionObserver} from './check_floor_tail_transition.mjs';
import {getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
// Private named non-input actual desktop observer. Never advances pose itself.
export async function checkAwakeSit(h,control){
 const floorCadence=h.idlePackageObserver===true,reductionExpected=floorCadence&&h.ordinaryIdleProfile===true;
 let shoeAsset=null,shoes=null,tail=null,tailContinuity=null,tapWatch=null;
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)), $=q=>document.querySelector(q), rows=[], witnesses=[];
 const sheet=document.createElement('canvas');sheet.width=480*8;sheet.height=410*2;const ctx=sheet.getContext('2d');ctx.fillStyle='#e9eff5';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.font='17px Segoe UI';
 const stages=['sit open','sit blink','sit reopen','nap','wake sit','read','stand','touch return'];let form,phase='',hold=null,seen=new Set(),closed=false;
 const needed=(v,m)=>{if(!v)throw Error(m+' '+JSON.stringify({form,phase,quiet:h.quietEvidence(),counts:h.counts()}))};
 const until=async(p,timeout=15000)=>{const end=performance.now()+timeout;do{if(await p())return;await sleep(40);}while(performance.now()<end);throw Error('wait timeout '+phase)};
 const epoch=()=>h.visibleState().posture;
 async function acceptedBodyTap(watch=false){
   const canvas=$('canvas'),r=canvas.getBoundingClientRect();let point=null;
   for(let y=.20;y<.70&&!point;y+=.025)for(let x=.30;x<.70;x+=.025)if(h.rig().contactAt(x,y).part==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===canvas){point=[x,y];break;}
   needed(point,'visible body point');const old={...h.idleTrace};
   const startedReduced=!!h.idleClock?.reduced;
   needed(await h.controls.probe(point)===false,'native body probe');
   for(const type of ['pointerdown','pointerup']){
     if(watch&&type==='pointerup')tapWatch={released:performance.now(),old:old.accepted,startedReduced,firstSubmitMs:null,firstAcceptedSubmitMs:null,busyDrawPaired:null};
     canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:74,clientX:r.left+point[0]*r.width,clientY:r.top+point[1]*r.height,button:0,buttons:type==='pointerup'?0:1}));}
   await sleep(h.doubleClickMs+300);needed(h.idleTrace.accepted===old.accepted+1&&h.idleTrace.receipts===old.receipts+1,'one actual touch receipt');await h.controls.probe(null);return point;
 }
 function capture(label,p,view,canvas){
   if(seen.has(label))return;const draw=view.readDrawnSurface(p);if(!draw)return;
   const asset=h.rigAsset();const weights=[];for(const m of draw.morphs){const targets=asset.meshes[m.mi].primitives[m.pi].targets;for(let i=0;i<targets.length;i++)if(/^(Fcl_EYE_Close|EA_blink|eyeBlinkLeft|eyeBlinkRight)$/.test(targets[i].name))weights.push({mesh:m.mi,primitive:m.pi,name:targets[i].name,value:m.weights[i]});}
   const col=stages.indexOf(label),row=form==='chibi'?0:1,x=480*col,y=410*row;ctx.drawImage(canvas,x,y,480,390);ctx.fillStyle='#163343';ctx.fillText(form+' '+label,x+6,y+405);
   let floor=null;
   if(h.floorSitCheck){
     const world=asset.nodes.map((_,i)=>draw.matrices.subarray(i*16,i*16+16));
     if(shoeAsset!==asset){
       const feet=asset.nodes.filter(n=>/^(?:J_Bip_[LR]_Foot|foot\.[LR])$/.test(n.name)).map(n=>n.i).sort((i,j)=>world[i][12]-world[j][12]);
       if(feet.length!==2)throw Error('two visible sole bindings required');
       shoes=footSkinSamples(asset,{L:feet[0],R:feet[1]},m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??''));shoeAsset=asset;
     }
     const lo=Object.fromEntries(['L','R'].map(side=>[side,1000*Math.min(...shoes[side].map(t=>skinSoleWitness(t,world)[1]))]));
     const a=getActivityAnchors(asset.nodes,world,p);
     const m=draw.matureFloorRear;let rear=null;
     if(m){
       const v=m.positions,W=world[m.owner];let y=Infinity,baseDelta=0;
       if(!v||!W||m.owner!==242||m.mesh!==5||m.primitive!==0)throw Error('wrong actual mature rear surface');
       const source=asset.meshes[m.mesh].primitives[m.primitive].pos;
       for(let i=0;i<v.length;i+=3){y=Math.min(y,W[1]*v[i]+W[5]*v[i+1]+W[9]*v[i+2]+W[13]);baseDelta=Math.max(baseDelta,Math.hypot(v[i]-source[i],v[i+1]-source[i+1],v[i+2]-source[i+2]));}
       rear={valid:m.valid,active:m.active,restored:m.restored,sourceSha256:m.sourceSha256,chartSha256:m.chartSha256,pressureMm:m.pressureMm,minDrawnYmm:y*1000,actualSourceDeltaMm:baseDelta*1000};
     }
     floor={held:h.floorSitState().held,marked:!!(p.floorSquatReview||p.matureFloorRest),qMarked:!!p.floorSquatReview,matureMarked:!!p.matureFloorRest,anchors:!!a?.floorSquat,matureAnchor:!!a?.matureFloorRest,lo,hipYmm:1000*(p.matureFloorRest?world[244][13]:(a?.seat?.[1]??NaN)),submitted:draw.activityDraws,rear};
   }
   witnesses.push({form,label,floor,drawId:draw.id,stamp:draw.stamp,blink:p.blendShapes.blink,weights,pose:p,posture:epoch()});seen.add(label);
 }
 h.observeDraw((p,view,canvas)=>{
   if(tapWatch){
     const elapsed=performance.now()-tapWatch.released;
     tapWatch.firstSubmitMs??=elapsed;
     if(h.idleTrace.accepted===tapWatch.old+1&&tapWatch.firstAcceptedSubmitMs===null){tapWatch.firstAcceptedSubmitMs=elapsed;tapWatch.busyDrawPaired=!!h.idleClock?.reduced;}
   }
   if(hold?.cadence){
     const c=hold.cadence,r=p.secondary?.breath;
     if(Number.isFinite(r)){c.minBreath=Math.min(c.minBreath,r);c.maxBreath=Math.max(c.maxBreath,r);}
     c.allHeld=c.allHeld&&(form==='mature'?!!p.matureFloorRest:!!p.floorSquatReview)&&!p.certifiedFloorNap&&h.floorSitState().held;
   }
   if(tail&&form==='mature'&&h.form()===form){
     if(tail.active())tail.onDraw(p,view,canvas);
     else if(tail.wantsPrime(phase==='setup'?'entry':'wake')&&((phase==='setup'&&epoch()==='idle'&&!p.matureFloorRest&&(p.activityPose?.seated??1)<.01)||(phase==='nap'&&epoch()==='nap'&&p.matureFloorRest&&(p.certifiedFloorNap??0)>.95)))tail.prime(p,view,canvas,phase==='setup'?'entry':'wake');
   }
   const a=p.activityPose??{},b=p.blendShapes?.blink??0,awake=a.seated>.95&&a.read<.01&&a.nap<.01&&(p.certifiedFloorNap??0)<.02&&epoch()==='sit'&&(!h.floorSitCheck||(form==='chibi'?!!p.floorSquatReview:!h.matureFloorRestExpected||!!p.matureFloorRest&&h.floorSitState().held));
   if(phase==='sit'&&hold){hold.total++;if(awake){hold.actualSit++;if(b<.10)hold.open++;if(b>.90&&!closed){hold.peaks++;closed=true;}if(b<.10&&closed){hold.reopens++;closed=false;}}}
   if(phase==='sit'&&awake){if(b<.02&&!seen.has('sit open'))capture('sit open',p,view,canvas);if(b>.90&&seen.has('sit open'))capture('sit blink',p,view,canvas);if(b<.02&&seen.has('sit blink'))capture('sit reopen',p,view,canvas);}
   if(phase==='nap'&&epoch()==='nap'&&(p.certifiedFloorNap??0)>.95&&b>.90)capture('nap',p,view,canvas);
   if(phase==='wake sit'&&awake&&b<.02)capture('wake sit',p,view,canvas);
   if(phase==='read'&&epoch()==='read'&&a.read>.95&&b<.02)capture('read',p,view,canvas);
   if(phase==='stand'&&epoch()==='idle'&&a.seated<.01&&a.read<.001&&b<.02&&view.readDrawnSurface(p)?.activityDraws.book===0)capture('stand',p,view,canvas);
   if(phase==='touch return'&&awake&&b<.02)capture('touch return',p,view,canvas);
 });
 let error=null,fault=null,sinceHandoff=null;
 const onFault=e=>{if(fault===null)fault={form,phase,message:String(e.message||e.error?.message||'callback error'),stack:String(e.error?.stack??'').split('\n').slice(0,5)};};
 window.addEventListener('error',onFault);
 try{
  for(const shape of ['chibi','mature']){
   form=shape;seen=new Set();phase='setup';if(!floorCadence&&form==='mature'&&h.floorSitCheck&&h.matureFloorRestExpected)tail=createFloorTailTransitionObserver(h);await h.permit(false);if(h.form()!==form)await h.switchForm(form);await h.rig().whenTexturesReady();await h.controls.probe(null);await h.menu('idle');await until(()=>epoch()==='idle'&&h.pose().activityPose?.seated<.01);
   if(tail){await until(()=>tail.hasPrior()||tail.result().error);tail.arm('entry');}
   phase='sit';const receipt=await h.menu('sit');needed(receipt.display_posture==='sit','actual sit receipt');await until(()=>epoch()==='sit'&&h.pose().activityPose.seated>.95&&(!h.matureFloorRestExpected||form!=='mature'||h.floorSitState().held));
   if(tail)await until(()=>tail.done('entry'));
   if(floorCadence)await until(()=>h.floorSitState().held&&(!reductionExpected||h.idleClock?.reduced));
   const paint=floorCadence?h.rearHairReceipt?.():null,bodyAt=h.bodyTimestamp(),startRig=h.rig();
   hold={form,receiptRevision:receipt.revision,total:0,actualSit:0,open:0,peaks:0,reopens:0};if(floorCadence){
     needed(paint?.available&&paint.requested&&!paint.stale&&!paint.classic&&paint.form===form&&paint.ready===(form==='chibi'),'missing ordinary paint/shape');
     hold.cadence={allHeld:true,minBreath:Infinity,maxBreath:-Infinity,epoch:paint.modelEpoch,source:paint.sourceSha256,quietAtStart:h.quietEvidence().floorCadence??null};
   }closed=false;const name=form==='chibi'?'a':'a2',start=h.counts(),rearStart=h.rig().matureFloorRestInfo(),t=performance.now();await control('begin-'+name);
   await sleep(31000);await control('end-'+name);const end=h.counts(),rearEnd=h.rig().matureFloorRestInfo();rows.push({...hold,elapsedMs:performance.now()-t,draws:end.draws-start.draws,steps:end.bodySteps-start.bodySteps,paired:end.paired-start.paired});
   if(floorCadence){
      const c=rows.at(-1).cadence,after=h.rearHairReceipt(),r=$('canvas');c.sameModel=after.modelEpoch===paint.modelEpoch&&form===after.form&&startRig===h.rig();
      c.bodyElapsedMs=h.bodyTimestamp()-bodyAt;c.breathRange=c.maxBreath-c.minBreath;c.raster=[r.width,r.height];c.dpi=devicePixelRatio;
      c.quietAtEnd=h.quietEvidence().floorCadence??null;const gl=r.getContext('webgl2');c.rendererAdapter=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);
      needed(c.sameModel&&c.allHeld&&c.breathRange>.01&&((rows.at(-1).paired>0)===reductionExpected),'mixed seated owner, immobile breath, or wrong cadence');
   }
   if(form==='mature'&&h.matureFloorRestExpected){
     needed(rearStart?.bound&&rearEnd?.bound&&rearEnd.active&&rearEnd.maxUploadedVertexCount===7232&&rearEnd.solves-rearStart.solves<=2&&rearEnd.uploads-rearStart.uploads<=2,'mature held rear not cached');
     rows.at(-1).matureFloorRest={...rearEnd,heldSolves:rearEnd.solves-rearStart.solves,heldUploads:rearEnd.uploads-rearStart.uploads,heldCacheHits:rearEnd.cacheHits-rearStart.cacheHits};
   }
   needed(hold.actualSit===hold.total&&hold.total>250&&hold.open/hold.total>.85&&hold.peaks>=4&&hold.reopens>=4,'natural open→blink→reopen failed');hold=null;
   if(tail)tail.resetPrime();
   phase='nap';sinceHandoff={at:performance.now(),counts:h.counts()};needed((await h.menu('nap')).display_posture==='nap','nap menu receipt');await until(()=>seen.has('nap'));
   if(tail){await until(()=>tail.hasPrior()||tail.result().error);tail.arm('wake');}
   phase='wake by touch';const napWokeAt=performance.now();await acceptedBodyTap();
   await until(()=>epoch()==='idle'&&(h.pose().blendShapes.blink??1)<.07&&(h.pose().certifiedFloorNap??0)<.05);
   if(tail)await until(()=>tail.done('wake'));
   rows.at(-1).wakeByBodyTap={posture:epoch(),blink:h.pose().blendShapes.blink,elapsedMs:performance.now()-napWokeAt,receipts:1};
   phase='wake sit';needed((await h.menu('sit')).display_posture==='sit','wake sit receipt');await until(()=>seen.has('wake sit'));
   phase='read';needed((await h.menu('read')).display_posture==='read','read menu receipt');await until(()=>seen.has('read'));
   phase='stand';needed((await h.menu('idle')).display_posture==='idle','stand receipt');await until(()=>seen.has('stand'));
   phase='setup';await h.menu('sit');await until(()=>epoch()==='sit'&&h.pose().activityPose.seated>.95&&(!h.matureFloorRestExpected||form!=='mature'||h.floorSitState().held));
   if(floorCadence)await until(()=>h.floorSitState().held&&(!reductionExpected||h.idleClock?.reduced));
   const point=await acceptedBodyTap(floorCadence);phase='touch return';await until(()=>seen.has('touch return'));
   let timing=null;
   if(floorCadence){
     const t=tapWatch;tapWatch=null;
     needed(t&&t.firstSubmitMs!==null&&t.firstSubmitMs>=0&&t.firstSubmitMs<250&&t.firstAcceptedSubmitMs!==null&&t.firstAcceptedSubmitMs< h.doubleClickMs+300&&t.busyDrawPaired===false,'no actual fast submitted response or held floor stayed reduced');
     if(reductionExpected)await until(()=>h.idleClock?.reduced&&h.floorSitState().held);
     timing={firstSubmitMs:t.firstSubmitMs,firstAcceptedSubmitMs:t.firstAcceptedSubmitMs,startedReduced:t.startedReduced,busyDrawPaired:t.busyDrawPaired,resumed:!!h.idleClock?.reduced};
   }
   const local=witnesses.filter(w=>w.form===form),find=label=>local.find(w=>w.label===label),maxW=w=>Math.max(...w.weights.map(x=>x.value));
   needed(seen.size===stages.length&&local.every(w=>w.weights.length>0)&&maxW(find('sit open'))<.05&&maxW(find('sit blink'))>.85&&maxW(find('sit reopen'))<.05&&maxW(find('nap'))>.85&&maxW(find('wake sit'))<.05,'actual uploaded lid weights do not support blink/wake');
   if(h.floorSitCheck){
     const q=form==='chibi',m=form==='mature'&&h.matureFloorRestExpected===true,wanted=q||m;
     for(const label of ['sit open','sit blink','sit reopen','wake sit','touch return']){
       const f=find(label).floor;needed(!!f&&f.marked===wanted&&f.qMarked===q&&f.matureMarked===m&&f.anchors===wanted&&f.submitted.seat===0,'wrong actual occupied floor / cushion '+label);
       if(q)needed(Object.values(f.lo).every(y=>Number.isFinite(y)&&Math.abs(y)<3),'floor shoes miss support '+label+JSON.stringify(f.lo));
       if(m)needed(f.held&&f.matureAnchor&&f.hipYmm<300&&Object.values(f.lo).every(y=>Number.isFinite(y)&&y>=-5&&y<=8)&&f.rear?.valid&&f.rear.active&&f.rear.minDrawnYmm>=1.8&&f.rear.actualSourceDeltaMm>20,'actual mature floor rear/feet missing '+label+JSON.stringify(f));
     }
     const nap=find('nap'),nf=nap.floor,read=find('read'),rf=read.floor;
     needed(nf.marked&&nf.held&&nf.anchors&&nf.submitted.seat===0&&nf.submitted.book===0&&nap.pose.certifiedFloorNap>.95,'nap has no real held floor or generated a prop');
     needed(Object.values(nf.lo).every(y=>Number.isFinite(y)&&y>=-5&&y<=8),'nap actual shoe support missing');
     if(m)needed(nf.rear?.valid&&nf.rear.active&&nf.rear.minDrawnYmm>=1.8,'nap actual rear floor shape lost');
     needed(!rf.marked&&read.pose.activityPose.seated<.01&&rf.submitted.seat===0&&rf.submitted.book>0&&Object.values(rf.lo).every(y=>Number.isFinite(y)&&y>=-5&&y<=8),'book must be actually drawn over standing supported feet');
     if(m)needed(!rf.rear?.active&&rf.rear?.restored&&rf.rear.actualSourceDeltaMm<.01,'mature rear leaked to standing read');

     if(m)needed(!find('stand').floor.rear?.active&&find('stand').floor.rear?.restored&&find('stand').floor.rear.actualSourceDeltaMm<.01,'mature rear failed ordinary restore');
     needed(!find('stand').floor.marked&&find('stand').floor.submitted.seat===0&&!h.floorSitState().failures,'floor owner left an invalid meeting');
   }
   rows.at(-1).touch={point,accepted:1,receipts:1,...timing};rows.at(-1).textureUploadInfo=h.rig().textureUploadInfo();await h.menu('idle');
   if(h.floorSitCheck&&h.matureFloorRestExpected&&form==='mature'){
     phase='mature cancel setup';await until(()=>epoch()==='idle'&&!h.floorSitState().active&&!h.pose().matureFloorRest);
     await h.menu('sit');await until(()=>h.floorSitState().active&&!h.floorSitState().held&&h.floorSitState().time>.6);
     const before=h.floorSitState().time;phase='mature cancel';const cancel=await h.menu('idle');await until(()=>epoch()==='idle'&&!h.floorSitState().active&&!h.pose().matureFloorRest);
     needed(cancel.display_posture==='idle'&&!h.floorSitState().failures,'mature continuous cancellation failed');rows.at(-1).matureCancel={before,released:true,receipt:cancel.revision};const endRear=h.rig().matureFloorRestInfo();needed(endRear?.bound&&!endRear.active&&endRear.restores>=2,'mature source restore count');rows.at(-1).matureFloorRest.final=endRear;
   }
  }
 }catch(e){error=String(e);}finally{h.observeDraw(null);window.removeEventListener('error',onFault);}
 if(tail){try{const sheet=await tail.save();tailContinuity={...tail.result(),sheet};if(!tailContinuity.passed||!sheet)error??='mature floor tail continuity gate';}catch(e){tailContinuity=tail.result();error??=String(e);}}
 // This is a single bounded native sheet of previously captured successful draws, not a new pose render.
 try{const blob=await new Promise(r=>sheet.toBlob(r));await h.invoke('desktop_pose_sheet',{kind:'awake_sit',png:Array.from(new Uint8Array(await blob.arrayBuffer()))});}catch(e){error??=String(e);}
 const handoff=error&&sinceHandoff?{form,phase,wallMs:performance.now()-sinceHandoff.at,countsBefore:sinceHandoff.counts,countsAfter:h.counts(),owner:h.floorSitState(),visible:h.visibleState().posture,rear:h.rig().matureFloorRestInfo()}:null;
 return {passed:!error&&!fault,awakeSit:true,floorCadence,reductionExpected,error,fault,handoff,rows,witnesses,tailContinuity,scope:'production RAF; true menu and native touch receipt on the named non-input desktop; selected actual submitted pixels and uploaded morphs; CPU counts include observer and background WebView, not screen FPS'};
}
