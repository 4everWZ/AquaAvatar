import {footSkinSamples,skinSoleWitness} from '../../../packages/aqua-avatar-runtime/src/sole_probe.mjs';
import {getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
// Private named non-input actual desktop observer. Never advances pose itself.
export async function checkAwakeSit(h,control){
 let shoeAsset=null,shoes=null;
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)), $=q=>document.querySelector(q), rows=[], witnesses=[];
 const sheet=document.createElement('canvas');sheet.width=480*8;sheet.height=410*2;const ctx=sheet.getContext('2d');ctx.fillStyle='#e9eff5';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.font='17px Segoe UI';
 const stages=['sit open','sit blink','sit reopen','nap','wake sit','read','stand','touch return'];let form,phase='',hold=null,seen=new Set(),closed=false;
 const needed=(v,m)=>{if(!v)throw Error(m+' '+JSON.stringify({form,phase,quiet:h.quietEvidence(),counts:h.counts()}))};
 const until=async(p,timeout=15000)=>{const end=performance.now()+timeout;do{if(await p())return;await sleep(40);}while(performance.now()<end);throw Error('wait timeout '+phase)};
 const epoch=()=>h.visibleState().posture;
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
     floor={held:h.floorSitState().held,marked:!!p.floorSquatReview,anchors:!!a?.floorSquat,lo,hipYmm:1000*(a?.seat?.[1]??NaN),submitted:draw.activityDraws};
   }
   witnesses.push({form,label,floor,drawId:draw.id,stamp:draw.stamp,blink:p.blendShapes.blink,weights,pose:p,posture:epoch()});seen.add(label);
 }
 h.observeDraw((p,view,canvas)=>{
   const a=p.activityPose??{},b=p.blendShapes?.blink??0,awake=a.seated>.95&&a.read<.01&&a.nap<.01&&epoch()==='sit'&&(!h.floorSitCheck||form!=='chibi'||!!p.floorSquatReview);
   if(phase==='sit'&&hold){hold.total++;if(awake){hold.actualSit++;if(b<.10)hold.open++;if(b>.90&&!closed){hold.peaks++;closed=true;}if(b<.10&&closed){hold.reopens++;closed=false;}}}
   if(phase==='sit'&&awake){if(b<.02&&!seen.has('sit open'))capture('sit open',p,view,canvas);if(b>.90&&seen.has('sit open'))capture('sit blink',p,view,canvas);if(b<.02&&seen.has('sit blink'))capture('sit reopen',p,view,canvas);}
   if(phase==='nap'&&epoch()==='nap'&&a.nap>.95&&b>.90)capture('nap',p,view,canvas);
   if(phase==='wake sit'&&awake&&b<.02)capture('wake sit',p,view,canvas);
   if(phase==='read'&&epoch()==='read'&&a.read>.95&&b<.02)capture('read',p,view,canvas);
   if(phase==='stand'&&epoch()==='idle'&&a.seated<.01&&b<.02)capture('stand',p,view,canvas);
   if(phase==='touch return'&&awake&&b<.02)capture('touch return',p,view,canvas);
 });
 let error=null;
 try{
  for(const shape of ['chibi','mature']){
   form=shape;seen=new Set();phase='setup';await h.permit(false);if(h.form()!==form)await h.switchForm(form);await h.rig().whenTexturesReady();await h.controls.probe(null);await h.menu('idle');await until(()=>epoch()==='idle'&&h.pose().activityPose?.seated<.01);
   phase='sit';const receipt=await h.menu('sit');needed(receipt.display_posture==='sit','actual sit receipt');await until(()=>epoch()==='sit'&&h.pose().activityPose.seated>.95);
   hold={form,receiptRevision:receipt.revision,total:0,actualSit:0,open:0,peaks:0,reopens:0};closed=false;const name=form==='chibi'?'a':'a2',start=h.counts(),t=performance.now();await control('begin-'+name);
   await sleep(31000);await control('end-'+name);const end=h.counts();rows.push({...hold,elapsedMs:performance.now()-t,draws:end.draws-start.draws,steps:end.bodySteps-start.bodySteps,paired:end.paired-start.paired});
   needed(hold.actualSit===hold.total&&hold.total>250&&hold.open/hold.total>.85&&hold.peaks>=4&&hold.reopens>=4,'natural open→blink→reopen failed');hold=null;
   phase='nap';needed((await h.menu('nap')).display_posture==='nap','nap menu receipt');await until(()=>seen.has('nap'));
   phase='wake sit';needed((await h.menu('sit')).display_posture==='sit','wake sit receipt');await until(()=>seen.has('wake sit'));
   phase='read';needed((await h.menu('read')).display_posture==='read','read menu receipt');await until(()=>seen.has('read'));
   phase='stand';needed((await h.menu('idle')).display_posture==='idle','stand receipt');await until(()=>seen.has('stand'));
   phase='setup';await h.menu('sit');await until(()=>epoch()==='sit'&&h.pose().activityPose.seated>.95);
   const canvas=$('canvas'),r=canvas.getBoundingClientRect();let point=null;
   for(let y=.20;y<.70&&!point;y+=.025)for(let x=.30;x<.70;x+=.025)if(h.rig().contactAt(x,y).part==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===canvas){point=[x,y];break;}
   needed(point,'visible body point');const old={...h.idleTrace};needed(await h.controls.probe(point)===false,'native body probe');for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:74,clientX:r.left+point[0]*r.width,clientY:r.top+point[1]*r.height,button:0,buttons:type==='pointerup'?0:1}));
   await sleep(h.doubleClickMs+300);needed(h.idleTrace.accepted===old.accepted+1&&h.idleTrace.receipts===old.receipts+1,'one actual touch receipt');await h.controls.probe(null);phase='touch return';await until(()=>seen.has('touch return'));
   const local=witnesses.filter(w=>w.form===form),find=label=>local.find(w=>w.label===label),maxW=w=>Math.max(...w.weights.map(x=>x.value));
   needed(seen.size===stages.length&&local.every(w=>w.weights.length>0)&&maxW(find('sit open'))<.05&&maxW(find('sit blink'))>.85&&maxW(find('sit reopen'))<.05&&maxW(find('nap'))>.85&&maxW(find('wake sit'))<.05,'actual uploaded lid weights do not support blink/wake');
   if(h.floorSitCheck){
     const q=form==='chibi';
     for(const label of ['sit open','sit blink','sit reopen','wake sit','touch return']){
       const f=find(label).floor;needed(!!f&&f.marked===q&&f.anchors===q&&f.submitted.seat===(q?0:4),'wrong actual occupied floor / cushion '+label);
       if(q)needed(Object.values(f.lo).every(y=>Number.isFinite(y)&&Math.abs(y)<3),'floor shoes miss support '+label+JSON.stringify(f.lo));
     }
     for(const label of ['nap','read']){const f=find(label).floor;needed(!f.marked&&f.submitted.seat===4&&(label!=='read'||f.submitted.book>0),'wrong book/sleep handoff '+label);}
     needed(!find('stand').floor.marked&&find('stand').floor.submitted.seat===0&&!h.floorSitState().failures,'floor owner left an invalid meeting');
   }
   rows.at(-1).touch={point,accepted:1,receipts:1};rows.at(-1).textureUploadInfo=h.rig().textureUploadInfo();await h.menu('idle');
  }
 }catch(e){error=String(e);}finally{h.observeDraw(null);}
 // This is a single bounded native sheet of previously captured successful draws, not a new pose render.
 try{const blob=await new Promise(r=>sheet.toBlob(r));await h.invoke('desktop_pose_sheet',{kind:'awake_sit',png:Array.from(new Uint8Array(await blob.arrayBuffer()))});}catch(e){error??=String(e);}
 return {passed:!error,awakeSit:true,error,rows,witnesses,scope:'production RAF; true menu and native touch receipt on the named non-input desktop; selected actual submitted pixels and uploaded morphs; CPU counts include observer and background WebView, not screen FPS'};
}
