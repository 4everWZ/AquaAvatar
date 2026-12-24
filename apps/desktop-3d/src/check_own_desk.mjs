// Private packaged native test. Ordinary UI and sampled runtime support are distinct from full mesh certificates.
import {evaluatePoseWorldMatrices,getAirBallArmBindings} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const need=(v,msg)=>{if(!v)throw Error(msg);};const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function checkOwnDesk(h){
 const rows=[],photos=[],sequence=[],video=[],sideSources=[];let captureFirst=false,sequenceStart=null,videoTick=0,currentCase=null;
 // Non-preserved WebGL drawing buffers may clear at an awaited task boundary. Read actual pixels immediately after normal render.
 function rawCapture(){
  h.render();const frame=snap().t,source=h.canvas(),g=source.getContext('webgl2'),w=source.width,ht=source.height;
  const bytes=new Uint8Array(w*ht*4);g.readPixels(0,0,w,ht,g.RGBA,g.UNSIGNED_BYTE,bytes);need(g.getError()===g.NO_ERROR,'actual screenshot readPixels failed');
  let count=0,top=ht,bottom=-1,left=w,right=-1;const data=new Uint8ClampedArray(bytes.length);
  for(let y=0;y<ht;y++){const src=(ht-1-y)*w*4,dst=y*w*4;data.set(bytes.subarray(src,src+w*4),dst);for(let x=0;x<w;x++){if(data[dst+4*x+3]>180){count++;top=Math.min(top,y);bottom=Math.max(bottom,y);left=Math.min(left,x);right=Math.max(right,x);}}}
  need(count>w*ht*.008&&count<w*ht*.95&&bottom-top>ht*.35&&right-left>w*.08,'empty/clipped actual Aqua raster '+JSON.stringify({id:frame.id,count,w,ht,top,bottom,left,right}));
  const q=document.createElement('canvas');q.width=w;q.height=ht;q.getContext('2d').putImageData(new ImageData(data,w,ht),0,0);
  return {q,frameId:frame.id,foreground:count,bodyLayers:frame.bodySurfaceLayers??frame.surfaceLayers,deskAttached:frame.deskAttached};
 }
 function videoFrame(tick,phase){
  need(video.length<160,'first-action video exceeded bounded frame budget');
  const cap=rawCapture(),q=document.createElement('canvas');q.width=640;q.height=520;const ctx=q.getContext('2d');
  need(cap.q.width>=640&&cap.q.height>=520&&Math.abs(cap.q.width/cap.q.height-640/520)<.01,'native raster not at least daily size');
  // MP4 has no alpha. Composite only after the raw Aqua-only alpha/extent check above, no crop or added character.
  ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,640,520);ctx.drawImage(cap.q,0,0,640,520);
  video.push({q,tick,phase,frameId:cap.frameId,foreground:cap.foreground,deskAttached:cap.deskAttached});
 }
 function videoStep(phase){if(!captureFirst)return;videoTick++;if(videoTick%4===0)videoFrame(videoTick,phase);}
 async function saveVideoFrames(){
 need(video.length>=30&&video.every((v,i)=>v.tick===i*4&&(i===0||v.frameId>video[i-1].frameId))&&['idle','approach','held','egress'].every(s=>video.some(v=>v.phase===s))&&video.at(-1).phase==='idle','invalid actual simulation-tick video');
 // No capture or simulation while encoding/uploading. Fixed scratch slot names, 160 max (10.67s at 15fps for the measured 278-tick approach and 200-tick withdrawal), only after complete positive scenario suite.
 for(let i=0;i<video.length;i++){const png=await new Promise(ok=>video[i].q.toBlob(ok,'image/png'));need(png&&png.size<8e6,'invalid video source PNG');await h.invoke('desktop_pose_sheet',{kind:'own_desk_frame_'+String(i).padStart(3,'0'),png:Array.from(new Uint8Array(await png.arrayBuffer()))});video[i].q.width=0;video[i].q.height=0;}
 return video.map(({tick,phase,frameId,foreground,deskAttached})=>({tick,phase,frameId,foreground,deskAttached}));
 }

 function captureSequence(label,frame){
  if(!captureFirst||sequence.some(v=>v.label===label)||sequence.length>=6)return;
  const cap=rawCapture();sequenceStart??=performance.now();
  sequence.push({label,phase:frame.phase,frameId:cap.frameId,foreground:cap.foreground,ms:Math.round(performance.now()-sequenceStart),q:cap.q});
  if(['02 / Approach','04 / Held','05 / Withdraw'].includes(label)){
    // No extra native draw/tick. Capture the actual prior ticket and same model/desk/pose at the just-read front frame.
    const source=snap(),desk=state()?.desk;
    if(source.t.id===cap.frameId&&desk?.pieces?.length===5&&source.t.deskAttached){
      // The posed frame is a per-tick immutable value. Preserve its original rig-bound
      // profiles: cloning the binding replaces the node identity and drops fin/strand motion.
      // The detached draw still has to reproduce every captured matrix and morph exactly.
      sideSources.push({label,phase:frame.phase,id:cap.frameId,asset:source.rig,pose:source.p,desk,matrices:source.t.matrices,morphs:source.t.morphs});
    }
  }
 }
let c=h.canvas(),gl=c.getContext('webgl2'),menuCaptured=false;
 const adapter=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);
 const counter=()=>({...h.trace}),ledger=async()=>(await h.invoke('desktop_status')).chat;
 const before=await ledger(),location=await h.invoke('window_location',{target:null}),dimensions=[innerWidth,innerHeight,c.width,c.height];
 const state=()=>h.deskState(),reading=()=>h.pose(),active=()=>Boolean(state()?.active||state()?.desk),ready=()=>state()?.phase==='held'&&state()?.contact===true&&state()?.sampleWitness?.clear===true;
 const mid=e=>{const b=e.getBoundingClientRect();return [(b.left+b.width/2)/innerWidth,(b.top+b.height/2)/innerHeight];};
 const accessible=e=>{if(!e||e.disabled||e.hidden)return false;const [u,v]=mid(e);return u>0&&v>0&&u<1&&v<1&&e.contains(document.elementFromPoint(u*innerWidth,v*innerHeight));};
 async function route(point){need(await h.controls.probe(point)===false,'native pointer gate did not accept actual element');await sleep(80);const r=await h.invoke('verify_editor_route',{point});need(r.destination==='aqua'&&r.transparent===false&&r.bottomNativeHitTests===0&&r.actualMouseDown===0,'actual Win32 route incorrect '+JSON.stringify(r));return r;}
 function actualBody(){const r=c.getBoundingClientRect();for(let y=.30;y<=.62;y+=.025)for(let x=.30;x<=.70;x+=.025){if(h.hit(x,y)==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===c)return [x,y];}throw Error('no actual visible body point');}
 async function menu(action){h.render();await h.controls.probe(actualBody());const button=document.querySelector('[data-action=actions]');for(let i=0;i<60&&!accessible(button);i++)await sleep(15);need(accessible(button),'action menu not reachable');await route(mid(button));if(document.querySelector('#actions').hidden)button.click();const b=document.querySelector('[data-posture=own-desk]');if(!action)return {b,button};need(accessible(b),'desk action not visible in actual WebView');const want=active()?'收起小桌':'小桌边歇会儿';need(b.textContent.trim()===want,'stale desk action label '+b.textContent);await route(mid(b));if(!menuCaptured&&want==='小桌边歇会儿'){await h.invoke('verify_own_desk_menu');menuCaptured=true;}b.click();return b;}
 function copy(label){const cap=rawCapture();photos.push({label,...cap});return cap.q;}
 function pixels(){return (()=>{const a=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;})();}
 function deskPixels(base,desk){const actual=pixels(),counts=[];for(const pc of desk.pieces){const b=pc.bounds,uv=[];for(const x of [b.xMin,b.xMax])for(const y of [b.y-b.thickness,b.y])for(const z of [b.zMin,b.zMax])uv.push(h.project([x,y,z]));need(uv.every(v=>v?.length===2&&v.every(Number.isFinite)),'desk piece not projectable');const loX=Math.max(0,Math.floor(Math.min(...uv.map(v=>v[0]))*c.width)),hiX=Math.min(c.width,Math.ceil(Math.max(...uv.map(v=>v[0]))*c.width)),loY=Math.max(0,Math.floor(Math.min(...uv.map(v=>v[1]))*c.height)),hiY=Math.min(c.height,Math.ceil(Math.max(...uv.map(v=>v[1]))*c.height));let changed=0;for(let y=loY;y<hiY;y++)for(let x=loX;x<hiX;x++){const i=4*((c.height-1-y)*c.width+x);if(actual[i+3]>220&&Math.max(...[0,1,2,3].map(k=>Math.abs(actual[i+k]-base[i+k])))>18)changed++;}counts.push(changed);}need(counts[0]>50&&counts.slice(1).some(v=>v>20),'projected desk board/leg regions have no real visible pixel change '+counts);return counts;}
 function snap(){const p=reading(),t=h.drawn(p);need(t&&((t.bodySurfaceLayers??t.surfaceLayers)===3)&&t.surfaceLayers===(t.deskAttached?7:3)&&t.matrices?.length>16,'real drawn surface absent');const rig=h.rig(),w=evaluatePoseWorldMatrices(rig.nodes,p);need(w.length*16===t.matrices.length&&w.every((m,j)=>m.every((v,i)=>Math.fround(v)===t.matrices[j*16+i])),'drawn skin palette differs from actual pose');return {p,t,rig};}
 const joints=(a,regex)=>a.rig.nodes.flatMap((n,i)=>regex.test(n.name)?[Array.from(a.t.matrices.slice(16*i+12,16*i+15))]:[]);
 const mm=(a,b)=>1000*Math.hypot(...a.map((v,i)=>v-b[i]));
 function measure(base){const a=snap(),s=state(),w=s?.sampleWitness;
  const feet=joints(a,/^J_Bip_[LR]_Foot$/),old=joints(base,/^J_Bip_[LR]_Foot$/);need(feet.length===2&&old.length===2,'wrong actual foot bones');
  const drift=Math.max(...feet.map((v,i)=>mm(v,old[i])));need(drift<=1,'stance changed during desk '+drift);
  need(a.t.deskAttached===Boolean(s?.desk),'drawn desk attachment differs from rendered state');
  if(s?.contact){need(s.phase==='held'&&w?.clear===true&&['L','R'].every(k=>w.bands?.[k]?.valid===true),'invalid sampled bilateral support '+JSON.stringify(w));}
  return {footDriftMm:drift,phase:s?.phase??'idle',contact:s?.contact===true,deskAttached:a.t.deskAttached,frameId:a.t.id,sampleWitness:w};}
 async function pumpUntil(pred,base,limit=32000){const started=performance.now();let frames=0,peak=0,last;while(frames<650&&performance.now()-started<limit){h.step(1/60);h.render();last=measure(base);frames++;peak=Math.max(peak,last.footDriftMm);videoStep(last.phase);
 if(captureFirst){
  if(last.phase==='approach'&&frames>=3)captureSequence('02 / Approach',last);
  else if(last.phase==='landing')captureSequence('03 / Landing',last);
  else if(last.phase==='egress'&&frames>=3)captureSequence('05 / Withdraw',last);
  else if(last.phase==='idle'&&!last.deskAttached&&sequence.some(v=>v.label==='05 / Withdraw'))captureSequence('06 / Desk removed',last);
 }
 if(pred())return {frames,elapsedMs:performance.now()-started,peakFootDriftMm:peak,last};await sleep(16);}throw Error('desk did not reach required phase '+JSON.stringify({case:currentCase,previous:rows.map(({case:name,phase})=>[name,phase]),local:h.deskTicketDiagnostics?.(),native:(await h.invoke('desktop_status')).deskChatTicket,steps:frames,simulationMs:Math.round(frames*1000/60),wallMs:Math.round(performance.now()-started),state:state()?.phase,last,notice:document.querySelector('#notice')?.textContent,deskDiagnostics:h.deskDiagnostics?.()}));}
 async function held(label){currentCase=label;need(!active(),'old desk remained before explicit start');h.render();const base=snap(),beforePixels=pixels();await menu(true);const a=await pumpUntil(ready,base);need(a.last.deskAttached===true,'desk not in visible held frame');const k=state(),w=k.sampleWitness;need(k.desk?.pieces?.length===5&&w.clear===true,'missing actual five-piece desk or sampled grip');const changedPixels=deskPixels(beforePixels,k.desk);let dwell=0;for(let i=0;i<(captureFirst?40:10);i++){h.step(1/60);h.render();const m=measure(base);need(m.contact&&m.deskAttached,'held desk vanished');videoStep(m.phase);dwell++;await sleep(16);}rows.push({case:label,phase:'held',drawnFrame:a.last.frameId,visibleDesk:true,contactSampled:true,feetDriftMm:a.peakFootDriftMm,heldFrames:dwell,bands:w.bands,actualFootSkin:w.feet,projectedPiecePixelChanges:changedPixels});return base;}
 function pointer(type,p,id=71){const r=c.getBoundingClientRect(),x=r.left+p[0]*r.width,y=r.top+p[1]*r.height;c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:id,clientX:x,clientY:y,screenX:x,screenY:y,button:0,buttons:type==='pointerup'?0:1}));}
 async function retired(label,base){currentCase=label;const r=await pumpUntil(()=>!active()&&(state()?.phase??'idle')==='idle',base);need(!r.last.contact&&!r.last.deskAttached,'desk still rendered after exit');rows.push({case:label,phase:'idle',exitFrames:r.frames,footDriftMm:r.peakFootDriftMm,deskAttached:false});}

 // Additional isolated Q-only action/reload replay; ordinary menu and draw/receipt helpers above stay identical.

 // Explicit, isolated Mature B trial only. Existing Q, reload and language paths remain unchanged.
 if(h.matureDeskTrial){
  need(h.supportSide==='R','Mature B must use its frozen R-side contact, not a generic two-arm profile');
  const status=()=>h.invoke('desktop_status'),view=s=>s.matureDeskTicket;
  const pictures=[],phases=[],seen=[];
  await h.switchForm('mature');c=h.canvas();gl=c.getContext('webgl2');await h.posture('idle');
  for(let i=0;i<100;i++){h.step(1/60);h.render();await sleep(16);}
  need(h.deskTicketDiagnostics().registration.profile==='mature_single_arm','unregistered Mature trial profile');
  const epoch=h.deskTicketDiagnostics().registration.model_epoch;
  need(epoch>0&&!active()&&view(await status())===null,'Mature trial not idle');
  const take=label=>{const cap=rawCapture();pictures.push({label,...cap});return cap;};
  const baseCap=take('01 / Mature, neutral');need(!baseCap.deskAttached,'desk before explicit request');
  function armPositions(a){const arms=getAirBallArmBindings(a.rig.nodes);need(arms&&arms.L.length===3&&arms.R.length===3,'actual arm skeleton absent');return Object.fromEntries(['L','R'].map(s=>[s,arms[s].map(i=>Array.from(a.t.matrices.slice(i*16+12,i*16+15)))]));}
  function footPositions(a){const f=joints(a,/^foot\.[LR]$/);need(f.length===2,'actual Mature foot.L/foot.R missing');return f;}
  function armDrift(cur,reference,s){return Math.max(...cur[s].map((p,i)=>mm(reference[s][i],p)));}
  let baseline=null,baselineArms=null,baselineFeet=null,heldArms=null,heldFootSkin=null,firstFootSkin=null,metrics=null;
  function setBaseline(){h.render();baseline=snap();baselineArms=armPositions(baseline);baselineFeet=footPositions(baseline);heldArms=null;heldFootSkin=null;firstFootSkin=null;metrics={feetDriftMm:0,footSkinDriftMm:0,nonWorkingArmDriftMm:0,heldWorkingArmDriftMm:0,heldOtherArmDriftMm:0,heldFootSkinDriftMm:0,heldSamples:0};return pixels();}
  function inspect(){const a=snap(),s=state(),w=s?.sampleWitness,arms=armPositions(a),feet=footPositions(a);
   const raw=Object.fromEntries(Object.entries(a.p).filter(([k])=>k!=='ownedForearmSupport'&&k!=='ownedForearmEgress')),natural=evaluatePoseWorldMatrices(a.rig.nodes,raw),ids=getAirBallArmBindings(a.rig.nodes),naturalArm={L:ids.L.map(i=>Array.from(natural[i].slice(12,15)))};
   const feetDrift=Math.max(...feet.map((p,i)=>mm(p,baselineFeet[i]))),nonWorking=armDrift(arms,naturalArm,'L');
   if(w?.feet&&['L','R'].every(k=>Number.isFinite(w.feet[k]))){firstFootSkin??={...w.feet};metrics.footSkinDriftMm=Math.max(metrics.footSkinDriftMm,...['L','R'].map(k=>1000*Math.abs(w.feet[k]-firstFootSkin[k])));need(metrics.footSkinDriftMm<=1,'Mature actual skinned foot drift');}
   metrics.feetDriftMm=Math.max(metrics.feetDriftMm,feetDrift);metrics.nonWorkingArmDriftMm=Math.max(metrics.nonWorkingArmDriftMm,nonWorking);
   need(feetDrift<=1&&nonWorking<=1,'Mature non-working limb drifted '+JSON.stringify({feetDrift,nonWorking}));
   need(a.t.deskAttached===Boolean(s?.desk),'Mature actual paint disagrees with desk state');
   if(s?.contact){
    const r=w?.bands?.R,l=w?.bands?.L;need(s.phase==='held'&&w?.clear===true&&r?.valid===true&&l?.valid!==true,'Mature willing contact not single-sided '+JSON.stringify(w));
    need(r?.near>=4&&r.span>=1/3&&r.minGapMm>=-.3001&&r.minGapMm<=3.5&&r.tilt<=8&&Number.isFinite(r.stabilityMarginMm)&&r.stabilityMarginMm>=0,'Mature sleeve contact below evidence gate '+JSON.stringify(r));
    need(['L','R'].every(k=>Number.isFinite(w.feet?.[k])),'missing actual skinned foot witness');
    heldArms??=arms;heldFootSkin??={...w.feet};
    metrics.heldWorkingArmDriftMm=Math.max(metrics.heldWorkingArmDriftMm,armDrift(arms,heldArms,'R'));
    metrics.heldOtherArmDriftMm=Math.max(metrics.heldOtherArmDriftMm,armDrift(arms,heldArms,'L'));
    metrics.heldFootSkinDriftMm=Math.max(metrics.heldFootSkinDriftMm,...['L','R'].map(k=>1000*Math.abs(w.feet[k]-heldFootSkin[k])));
    metrics.heldSamples++;
    need([metrics.heldWorkingArmDriftMm,metrics.heldOtherArmDriftMm,metrics.heldFootSkinDriftMm].every(v=>v<=1),'Mature actual held limbs drifted '+JSON.stringify(metrics));
   }
   const wristTravelMm=mm(arms.R[2],baselineArms.R[2]),forearmLengthMm=mm(arms.R[2],arms.R[1]);need(forearmLengthMm>30,'invalid actual Mature forearm length');
   return {phase:s?.phase??'idle',contact:s?.contact===true,attached:a.t.deskAttached,frameId:a.t.id,witness:w,wristTravelMm,forearmLengthMm,wristTravelFraction:wristTravelMm/forearmLengthMm};
  }
  async function runUntil(label,pred,{noHeld=false}={}){currentCase=label;const start=performance.now();let latest,native;
   for(let i=0;i<750&&performance.now()-start<28000;i++){h.step(1/60);h.render();latest=inspect();videoStep(latest.phase);if(noHeld)need(!latest.contact&&latest.phase!=='held','interrupted approach reached held');
    if(i%4===0){native=view(await status());if(native)seen.push({id:native.id,phase:native.phase,modelEpoch:native.model_epoch});if(noHeld)need(native?.phase!=='held','interrupted approach obtained native held');}
    if(pred(latest,native))return {latest,native};await sleep(16);
   }throw Error(label+' timed out '+JSON.stringify({latest,native,metrics,local:h.deskTicketDiagnostics()}));}
  captureFirst=true;videoFrame(0,'idle');for(let i=0;i<16;i++){h.step(1/60);h.render();videoStep('idle');await sleep(16);}
  const neutral=setBaseline();await menu(true);
  const first=await runUntil('Mature explicit single-arm held',(f,t)=>f.contact&&f.attached&&t?.phase==='held');
  const id=first.native.id;need(id>0&&first.native.model_epoch===epoch&&id===h.deskTicketDiagnostics().id,'Mature first native held wrong epoch');
  h.render();const visible=deskPixels(neutral,state().desk);need(state().desk.pieces.length===5,'missing actual five desk pieces');
  const firstWitness=state().sampleWitness;take('02 / Mature, one sleeve held');
  for(let i=0;i<30;i++){h.step(1/60);h.render();const f=inspect();need(f.attached&&f.contact,'lost held position during dwell');videoStep(f.phase);await sleep(16);}
  await menu(true);const end=await runUntil('Mature menu withdraw',(f,t)=>!active()&&!f.attached&&f.phase==='idle'&&t===null);take('03 / Mature, returned');
  for(let i=0,n=16+(4-videoTick%4)%4;i<n;i++){h.step(1/60);h.render();need(!active()&&!snap().t.deskAttached,'unexpected restart in post-action video');videoStep('idle');await sleep(16);}captureFirst=false;
  phases.push({case:'complete explicit',ticket:id,modelEpoch:epoch,heldFrame:first.latest.frameId,retireFrame:end.latest.frameId,pieces:visible,bands:firstWitness.bands,metrics:{...metrics}});
  // New independently selected ticket, interrupted while genuinely drawn but before the contact state.
  setBaseline();await menu(true);
  const approach=await runUntil('Mature second approach',(f,t)=>f.phase==='approach'&&f.attached&&f.wristTravelFraction>=.25&&t?.phase==='starting',{noHeld:true});
  const second=approach.native.id;need(second>id&&approach.native.model_epoch===epoch,'second genuine ticket not distinct');const interruptCap=take('04 / Mature, interrupted approach');const interruptPose=inspect();need(interruptPose.frameId===interruptCap.frameId&&interruptPose.wristTravelFraction>=.25&&!interruptPose.contact&&interruptPose.attached,'actual interruption capture is not sufficiently extended');
  const counters=counter(),point=actualBody();await route(point);pointer('pointerdown',point);pointer('pointerup',point);
  const interrupted=await runUntil('Mature touch withdraw',(f,t)=>!active()&&!f.attached&&f.phase==='idle'&&t===null,{noHeld:true});
  await sleep(h.doubleClickMs+150);const afterTouch=counter();need(afterTouch.receipts===counters.receipts+1&&afterTouch.accepted===counters.accepted+1&&afterTouch.bubbleRequests===counters.bubbleRequests,'visible body touch not accepted exactly once');
  need(!seen.some(t=>t.id===second&&t.phase==='held'),'second native ticket falsely held');take('05 / Mature, interrupted and clear');
  phases.push({case:'approach interrupted by visible body touch',ticket:second,modelEpoch:epoch,approachFrame:interruptCap.frameId,retireFrame:interrupted.latest.frameId,wristTravelMm:interruptPose.wristTravelMm,forearmLengthMm:interruptPose.forearmLengthMm,wristTravelFraction:interruptPose.wristTravelFraction,held:false,metrics:{...metrics},touchReceipts:afterTouch.receipts-counters.receipts});
  await h.switchForm('chibi');c=h.canvas();gl=c.getContext('webgl2');await h.posture('idle');for(let i=0;i<100;i++){h.step(1/60);h.render();await sleep(16);}
  const qmenu=await menu(false),qstatus=await status();need(accessible(qmenu.b)&&qmenu.b.textContent.trim()==='小桌边歇会儿'&&!active()&&!snap().t.deskAttached&&view(qstatus)===null&&h.deskTicketDiagnostics().registration.model_epoch>epoch,'Q after Mature did not recover own normal idle menu');
  take('06 / Q, menu still available');
  const sheet=document.createElement('canvas'),w=pictures[0].q.width,ht=pictures[0].q.height;sheet.width=w*3;sheet.height=(ht+30)*2;const ctx=sheet.getContext('2d');ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.fillStyle='#213648';ctx.font='17px Segoe UI';pictures.forEach((s,i)=>{const x=i%3*w,y=Math.floor(i/3)*(ht+30);ctx.fillText(s.label,x+10,y+21);ctx.drawImage(s.q,x,y+30,w,ht);});
  const png=await new Promise(ok=>sheet.toBlob(ok,'image/png'));need(png&&png.size<8e6,'Mature actual drawing sheet invalid');await h.invoke('desktop_pose_sheet',{kind:'own_desk',png:Array.from(new Uint8Array(await png.arrayBuffer()))});
  const final=await ledger();need(same(before.messages,final.messages)&&same(before.summary,final.summary)&&same(before.memories,final.memories),'Mature trial changed chat');
  need(same(location,await h.invoke('window_location',{target:null}))&&same(dimensions,[innerWidth,innerHeight,c.width,c.height]),'Mature trial moved/resized actual HWND');
  const videoFrames=await saveVideoFrames();
  return {videoFrames,videoFps:15,simulationHz:60,scope:'actual private Mature B native one-arm desk trial, sampled support',matureTrial:{side:'R',phases,draws:pictures.map(({label,frameId,foreground,deskAttached})=>({label,frameId,foreground,deskAttached})),qMenuAvailable:true,finalRetired:true},windowUnchanged:true,chatUnchanged:true,physicalOsInput:false,fullMeshCertified:false};
 }

 if(h.deskReloadCheck){
  const key='aqua.private-desk-reload';const old=JSON.parse(sessionStorage.getItem(key)||'null');
  const status=()=>h.invoke('desktop_status'),view=s=>s.deskReloadTicket;
  const epoch=()=>h.deskTicketDiagnostics().registration.model_epoch;
  async function until(label,pred){const started=performance.now();let last;
   while(performance.now()-started<18000){h.step(1/60);h.render();last=await status();if(pred(last))return last;await sleep(20);}
   throw Error(label+' '+JSON.stringify({native:view(last??{}),local:h.deskTicketDiagnostics(),reclaim:h.deskReloadEvidence?.()}));}
  async function picture(kind,cap){const png=await new Promise(ok=>cap.q.toBlob(ok,'image/png'));need(png&&png.size<8e6,'reload real frame PNG invalid');await h.invoke('desktop_pose_sheet',{kind,png:Array.from(new Uint8Array(await png.arrayBuffer()))});}
  const documentTimeOrigin=performance.timeOrigin;
  if(!old){
   need(!view(await status())&&!active(),'first reload fixture was not idle');await h.posture('idle');for(let i=0;i<100;i++){h.step(1/60);h.render();await sleep(16);}
   await held('before real reload');const nowHeld=await until('native pre-reload held',s=>view(s)?.phase==='held'&&ready());
   const cap=rawCapture(),id=view(nowHeld).id,g=epoch();need(cap.deskAttached&&id===h.deskTicketDiagnostics().id&&g>0,'missing current held desk before reload');
   await picture('own_desk_sequence',cap);const confirmed=await status();need(view(confirmed)?.id===id&&view(confirmed)?.phase==='held','ticket removed before reload');
   // Ephemeral scratch WebView only; no chat content, identities, images, paths or user data in sessionStorage.
   sessionStorage.setItem(key,JSON.stringify({ticket:id,modelEpoch:g,frameId:cap.frameId,documentTimeOrigin}));
   window.location.reload();await new Promise(()=>{}); // Only the recreated JS document may report completion.
  }
  sessionStorage.removeItem(key);
  need(Number.isSafeInteger(old.ticket)&&old.ticket>0&&old.modelEpoch>0&&old.frameId>0&&old.documentTimeOrigin!==documentTimeOrigin,'missing distinct old actual document');
  need(performance.getEntriesByType('navigation')[0]?.type==='reload','document did not report actual reload navigation');
  const currentEpoch=epoch();need(currentEpoch>old.modelEpoch,'same-form refresh failed to mint native generation');
  const reaped=await until('old native ticket not retired after new bare draw',s=>view(s)===null&&!active()&&h.deskReloadEvidence?.()?.accepted===true);
  const e=h.deskReloadEvidence();need(e.oldTicket===old.ticket&&e.oldModelEpoch===old.modelEpoch&&e.newModelEpoch===currentEpoch&&e.attached===false&&Number.isSafeInteger(e.frameId)&&e.frameId>0,'reclaim not tied to old ticket and current actual bare frame '+JSON.stringify(e));
  let cap=rawCapture();need(!cap.deskAttached&&cap.bodyLayers===3,'new Q was not visibly bare');const shots=[{label:'After reload / bare Q',...cap}];
  const nativeBefore=await status();need(!view(nativeBefore),'old ticket reappeared');
  const base=await held('fresh menu after reload');const fresh=await until('fresh native held',s=>view(s)?.phase==='held'&&ready());
  const id=view(fresh).id;need(id>old.ticket&&id===h.deskTicketDiagnostics().id&&epoch()===currentEpoch,'old ticket reused or wrong generation');
  cap=rawCapture();need(cap.deskAttached,'fresh desk not rendered');shots.push({label:'New ticket / held',...cap});
  await menu(true);await retired('fresh menu stop',base);await until('fresh ticket not retired',s=>view(s)===null&&!active());
  cap=rawCapture();need(!cap.deskAttached,'retired desk still visible');shots.push({label:'New ticket / removed',...cap});
  const sheet=document.createElement('canvas'),w=shots[0].q.width,ht=shots[0].q.height;sheet.width=w*3;sheet.height=ht+30;const ctx=sheet.getContext('2d');ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.fillStyle='#213648';ctx.font='17px Segoe UI';shots.forEach((s,i)=>{ctx.fillText(s.label,i*w+10,21);ctx.drawImage(s.q,i*w,30);});
  await picture('own_desk',{q:sheet});
  const final=await ledger();need(same(before.messages,final.messages)&&same(before.summary,final.summary)&&same(before.memories,final.memories),'reload exercise created chat activity');
  return {scope:'same isolated native Q WebView document reload and new actual sampled desk',reload:{old,newTicket:id,newModelEpoch:currentEpoch,documentTimeOrigin,actualNavigation:'reload',reclaim:e,oldRetired:view(reaped)===null,finalRetired:true,draws:shots.map(({label,frameId,foreground,deskAttached})=>({label,frameId,foreground,deskAttached})),rows},physicalOsInput:false};
 }

 await h.switchForm('chibi');c=h.canvas();gl=c.getContext('webgl2');await h.posture('idle');for(let i=0;i<180;i++)h.step(1/60);h.render();copy('01 / Before selection');
 let combinedAdmission=null;
 if(h.combinedQDeskTrial||h.combinedQDeskPackage){
   const s=await h.invoke('desktop_status'),r=h.deskTicketDiagnostics().registration;
   const source=h.combinedQDeskTrial?'trial':'package';
   need(s.combinedQDeskTrial===(source==='trial')&&s.combinedQDeskPackage===(source==='package')&&r.profile==='q_combined_dual_arm'&&r.repaired_q===false&&s.combinedQDeskLoad?.profile===r.profile&&s.combinedQDeskLoad.model_epoch===r.model_epoch&&!s.combinedQDeskTicket,'combined Q must have its own native committed profile from the expected source');
   combinedAdmission={source,initial:s.combinedQDeskLoad};
 }
 captureFirst=true;const initial=snap();captureSequence('01 / Before selection',{phase:'idle',frameId:initial.t.id});videoFrame(0,'idle');
 for(let i=0;i<16;i++){h.step(1/60);h.render();videoStep('idle');await sleep(16);}
 let base=await held('first explicit selection');copy('02 / Held sampled support');const heldFrame=snap();captureSequence('04 / Held',{phase:'held',frameId:heldFrame.t.id});
 if(combinedAdmission){
   const end=performance.now()+2500;let s;
   do{s=await h.invoke('desktop_status');if(s.combinedQDeskTicket?.phase==='held')break;await sleep(16);}while(performance.now()<end);
   const t=s.combinedQDeskTicket;
   need(t?.phase==='held'&&t.id===h.deskTicketDiagnostics().id&&t.model_epoch===combinedAdmission.initial.model_epoch&&s.combinedQDeskLoad?.profile==='q_combined_dual_arm','combined Q native held receipt missing');
   combinedAdmission.firstHeld=t;
 }
 await menu(true);await retired('explicit remove',base);copy('03 / Desk removed');
 for(let i=0,n=16+(4-videoTick%4)%4;i<n;i++){h.step(1/60);h.render();need(!active(),'desk restarted without explicit click');videoStep('idle');await sleep(16);}captureFirst=false;
 need(sequence.some(v=>v.label==='02 / Approach')&&sequence.some(v=>v.label==='04 / Held')&&sequence.some(v=>v.label==='05 / Withdraw')&&sequence.some(v=>v.label==='06 / Desk removed')&&sequence.every((v,i)=>i===0||v.frameId>sequence[i-1].frameId&&v.ms>=sequence[i-1].ms),'missing actual first action progression');
 base=await held('restart after remove');let b=counter();let point=actualBody();await route(point);pointer('pointerdown',point);pointer('pointerup',point);
 await retired('visible body touch',base);await sleep(h.doubleClickMs+150);let a=counter();need(a.receipts===b.receipts+1&&a.accepted===b.accepted+1&&a.bubbleRequests===b.bubbleRequests,'touch receipt missing or duplicated');
 await sleep(2100);base=await held('restart after touch');b=counter();point=actualBody();await route(point);pointer('pointerdown',point);const moved=[Math.min(.96,point[0]+80/c.clientWidth),point[1]];pointer('pointermove',moved);pointer('pointerup',moved);
 await retired('normal drag dispatch (no OS drag)',base);a=counter();need(a.dragRequests===b.dragRequests+1&&a.receipts===b.receipts,'drag became touch');
 base=await held('restart after drag');const trigger=document.querySelector('[data-action=chat]');await h.controls.probe(actualBody());for(let i=0;i<60&&!accessible(trigger);i++)await sleep(15);need(accessible(trigger),'chat not reachable');await route(mid(trigger));b=counter();trigger.click();await retired('open chat',base);for(let i=0;i<60&&counter().bubbleReceipts===b.bubbleReceipts;i++)await sleep(30);a=counter();need(a.bubbleRequests===b.bubbleRequests+1&&a.bubbleReceipts===b.bubbleReceipts+1,'actual chat opening not confirmed');await h.closeBubble();
 base=await held('restart after chat');await h.switchForm('mature');c=h.canvas();gl=c.getContext('webgl2');for(let i=0;i<180;i++)h.step(1/60);h.render();need(!active()&&!snap().t.deskAttached,'Q desk survived form switch');const m=await menu(false);need(!accessible(m.b),'Mature exposed unsupported desk action');rows.push({case:'switch to Mature',phase:'idle',deskAttached:false,actionAvailable:false});copy('04 / Mature no desk');
 if(combinedAdmission){
   const s=await h.invoke('desktop_status'),r=h.deskTicketDiagnostics().registration;
   need(r.profile===null&&s.combinedQDeskLoad?.profile===null&&s.combinedQDeskLoad.model_epoch>combinedAdmission.initial.model_epoch,'Mature inherited combined Q profile');
   combinedAdmission.mature=s.combinedQDeskLoad;
 }
 const final=await ledger();need(same(before.messages,final.messages)&&same(before.summary,final.summary)&&same(before.memories,final.memories),'desk changed conversation');need(same(location,await h.invoke('window_location',{target:null})),'desk or fixture moved actual HWND');need(same(dimensions,[innerWidth,innerHeight,c.width,c.height]),'desk expanded native scene');
 const sheet=document.createElement('canvas');sheet.width=2*c.width;sheet.height=2*(c.height+28);const ctx=sheet.getContext('2d');ctx.fillStyle='#f3f6fa';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.font='17px Segoe UI';ctx.fillStyle='#263d55';photos.forEach(({label,q},i)=>{const x=(i%2)*c.width,y=Math.floor(i/2)*(c.height+28);ctx.fillText(label,x+8,y+20);ctx.drawImage(q,x,y+28,c.width,c.height);});const png=await new Promise(ok=>sheet.toBlob(ok,'image/png'));need(png&&png.size<8e6,'invalid witness sheet');await h.invoke('desktop_pose_sheet',{kind:'own_desk',png:Array.from(new Uint8Array(await png.arrayBuffer()))});
 // All scenarios already passed; stop capture before composing/encoding. At most six actual canvas frames, no desktop/menu/chat pixels.
 const strip=document.createElement('canvas'),w=sequence[0].q.width,hgt=sequence[0].q.height;strip.width=w*sequence.length;strip.height=hgt+34;
 const sx=strip.getContext('2d');sx.fillStyle='#f3f6fa';sx.fillRect(0,0,strip.width,strip.height);sx.font='17px Segoe UI';sx.fillStyle='#263d55';
 for(const [i,v] of sequence.entries()){sx.fillText(v.label+' · '+(v.ms/1000).toFixed(2)+'s',i*w+8,23);sx.drawImage(v.q,i*w,34);}
 const stripPng=await new Promise(ok=>strip.toBlob(ok,'image/png'));need(stripPng&&stripPng.size<8e6,'invalid first-action canvas strip');
 await h.invoke('desktop_pose_sheet',{kind:'own_desk_sequence',png:Array.from(new Uint8Array(await stripPng.arrayBuffer()))});
 const sequenceFrames=sequence.map(({label,phase,frameId,ms,foreground})=>({label,phase,frameId,ms,foreground}));
 const witnessFrames=photos.map(({label,frameId,foreground,deskAttached})=>({label,frameId,foreground,deskAttached}));
 const videoFrames=await saveVideoFrames();
 // Independent *view-only* geometry diagnosis, after all actual front captures and frame writing.
 // It does not change the native scene, poses or camera, or add a motion step. Package acceptance also checks this separate result.
 let sideDiagnostic={passed:false,reason:'missing same-source front frames'};
 if(sideSources.length===3){let view;
  try{
    const {createBrowserGlRenderer}=await import('../../../packages/aqua-avatar-runtime/src/preview_gl.mjs');
    const off=document.createElement('canvas');off.width=640;off.height=520;
    const strip=document.createElement('canvas');strip.width=1920;strip.height=570;const ctx=strip.getContext('2d');ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,strip.width,strip.height);ctx.font='17px Segoe UI';ctx.fillStyle='#203447';
    ctx.fillText('View-only 60° diagnostic · same native Q pose, same desk · not the daily camera',12,20);
    view=createBrowserGlRenderer(off,{desktopFramingScale:1,traceSurface:true});view.setAsset(sideSources[0].asset);await view.whenTexturesReady();
    const g=off.getContext('webgl2'),panels=[];const equalArray=(a,b)=>a?.length===b?.length&&a.every((v,i)=>v===b[i]);
    for(const [i,s] of sideSources.entries()){
      need(s.asset===sideSources[0].asset,'side diagnostic rig changed');view.setOwnDesk(s.desk);need(view.render(s.pose,Math.PI/3)!==false,'side diagnostic draw failed');
      let drawn=view.readDrawnSurface(s.pose);
      const matchPose=t=>t?.deskAttached===true&&t.bodySurfaceLayers===3&&t.surfaceLayers===7&&equalArray(t.matrices,s.matrices);
      const matchMorph=t=>t?.morphs?.length===s.morphs.length&&t.morphs.every((m,j)=>m.mi===s.morphs[j].mi&&m.pi===s.morphs[j].pi&&equalArray(m.weights,s.morphs[j].weights));
      const initial={deskAttached:drawn?.deskAttached,bodyLayers:drawn?.bodySurfaceLayers,layers:drawn?.surfaceLayers,matrixEqual:equalArray(drawn?.matrices,s.matrices),morphEqual:matchMorph(drawn),
        firstMatrix:drawn?.matrices?.findIndex((v,j)=>v!==s.matrices[j])??null,morphCount:[drawn?.morphs?.length??null,s.morphs.length]};
      const diff=drawn?.morphs?.find((m,j)=>m.mi!==s.morphs[j]?.mi||m.pi!==s.morphs[j]?.pi||!equalArray(m.weights,s.morphs[j]?.weights));
      if(diff){const ref=s.morphs.find(m=>m.mi===diff.mi&&m.pi===diff.pi);const j=diff.weights.findIndex((v,k)=>v!==ref?.weights[k]);initial.firstMorph={mi:diff.mi,pi:diff.pi,index:j,side:diff.weights[j]??null,front:ref?.weights[j]??null};}
      need(matchPose(drawn),'side pose or desk differs before expression replay '+JSON.stringify(initial));
      if(!matchMorph(drawn)){
        need(view.replayDrawnSurface(s.pose,Math.PI/3,s),'exact detached uploaded-morph replay rejected '+JSON.stringify(initial));
        drawn=view.readDrawnSurface(s.pose);
      }
      need(matchPose(drawn)&&matchMorph(drawn),'exact side pose, morph or desk replay failed '+JSON.stringify(initial));
      const rgba=new Uint8Array(off.width*off.height*4);g.readPixels(0,0,off.width,off.height,g.RGBA,g.UNSIGNED_BYTE,rgba);need(g.getError()===g.NO_ERROR,'side readPixels failed');
      const flip=new Uint8ClampedArray(rgba.length);let fg=0,ymin=off.height,ymax=-1;for(let y=0;y<off.height;y++){const dst=y*off.width*4,src=(off.height-1-y)*off.width*4;flip.set(rgba.subarray(src,src+off.width*4),dst);for(let x=0;x<off.width;x++)if(flip[dst+4*x+3]>180){fg++;ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);}}
      need(fg>off.width*off.height*.008&&fg<off.width*off.height*.95&&ymax-ymin>off.height*.35,'empty side diagnostic render');
      // Confirm the unchanged actual desktop pieces project into this diagnostic frame; not a contact assertion from a 2D image.
      const pieceBounds=s.desk.pieces.map(pc=>{const b=pc.bounds,uv=[];for(const x of [b.xMin,b.xMax])for(const y of [b.y-b.thickness,b.y])for(const z of [b.zMin,b.zMax])uv.push(view.projectPoint([x,y,z]));need(uv.every(v=>v?.length===2&&v.every(Number.isFinite)),'desk piece not projectable in side view');return [Math.min(...uv.map(v=>v[0])),Math.min(...uv.map(v=>v[1])),Math.max(...uv.map(v=>v[0])),Math.max(...uv.map(v=>v[1]))];});
      const image=document.createElement('canvas');image.width=off.width;image.height=off.height;image.getContext('2d').putImageData(new ImageData(flip,off.width,off.height),0,0);
      ctx.fillText(s.label+' · actual source frame '+s.id,i*640+12,43);ctx.drawImage(image,i*640,50);
      panels.push({label:s.label,sourceFrameId:s.id,diagnosticFrameId:drawn.id,foreground:fg,pieceBounds,matchingPoseAndMorphs:true,deskAttached:true,initialExpressionCache:initial});
    }
    const png=await new Promise(ok=>strip.toBlob(ok,'image/png'));need(png&&png.size<8e6,'invalid side diagnostic PNG');await h.invoke('desktop_pose_sheet',{kind:'own_desk_side',png:Array.from(new Uint8Array(await png.arrayBuffer()))});sideDiagnostic={passed:true,angleDegrees:60,viewOnly:true,panels};
  }catch(e){sideDiagnostic={passed:false,reason:String(e)};}finally{view?.dispose();}
 }


 let chatFlow=null;
 if(h.deskChatCheck){
  // Keep existing manual replay/ledger checks intact; only now insert actual user turns.
  await h.switchForm('chibi');c=h.canvas();gl=c.getContext('webgl2');await h.posture('idle');
  const status=()=>h.invoke('desktop_status'),ticket=s=>s.deskChatTicket;
  const warm=async(n=100)=>{for(let i=0;i<n;i++){h.step(1/60);h.render();await sleep(16);}};
  await warm();await h.openBubble();await warm(70);
  const start=await status(),firstRev=start.chat.revision,turns=start.chat.messages.length;
  async function waitState(label,pred,{ask=0,limit=24000}={}){
   const now=performance.now();let last,tries=0;
   while(performance.now()-now<limit){h.step(1/60);h.render();last=await status();
    if(last.deskChatEntered>=100)throw Error('native classifier lacked required capability '+last.deskChatEntered);
    if(pred(last))return last;
    if(ask&&tries++%12===0)await h.ask(ask);await sleep(16);
   }throw Error(label+' failed '+JSON.stringify({phase:state()?.phase,ticket:ticket(last??{}),entered:last?.deskChatEntered,returned:last?.deskChatReturned,messages:last?.chat?.messages?.length,connection:last?.chat?.connection,busy:last?.chat?.busy,error:last?.chat?.error}));
  }
  const entries=[];
  const heldByChat=async(id,after)=>{h.render();const base=snap(),beforePixels=pixels();
    const s=await waitState('chat held '+id,s=>s.deskChatReturned===id&&ticket(s)?.phase==='held'&&ready(),{ask:id});
    h.render();const m=measure(base);need(ticket(s).id>after&&m.contact&&m.deskAttached&&s.chat.revision>firstRev,'chat ticket or rendered sampled support missing');
    const changes=deskPixels(beforePixels,state().desk);entries.push({case:'chat held '+id,ticket:ticket(s).id,frameId:m.frameId,projectedPiecePixelChanges:changes,feetDriftMm:m.footDriftMm});return ticket(s).id;};
  const one=await heldByChat(1,0);
  const stop=await waitState('classified chat stop',s=>s.deskChatReturned===2&&!ticket(s)&&!active()&&(state()?.phase??'idle')==='idle',{ask:2});
  need(!snap().t.deskAttached,'chat stop left rendered desk');entries.push({case:'chat retire',ticket:one,frameId:snap().t.id,revision:stop.chat.revision});
  await warm(80);
  const late=await waitState('late classification entered',s=>s.deskChatEntered===3&&s.deskChatReturned!==3,{ask:3});need(!ticket(late)&&!active(),'late classifier unexpectedly rendered before reply');
  await h.switchForm('mature');c=h.canvas();gl=c.getContext('webgl2');
  const revoked=await waitState('late classification after revoke',s=>s.deskChatReturned===3&&!ticket(s)&&!active());
  need(!snap().t.deskAttached,'late invite produced desk on revoke');entries.push({case:'late invite revoked',returned:revoked.deskChatReturned,frameId:snap().t.id});
  await h.switchForm('chibi');c=h.canvas();gl=c.getContext('webgl2');await h.posture('idle');await warm();
  need(!active()&&!ticket(await status()),'old late ticket replayed on return');
  const two=await heldByChat(4,one);await menu(true);await waitState('explicit retire after fresh chat',s=>!ticket(s)&&!active());need(!snap().t.deskAttached,'manual retire left desk');
  const end=await waitState('native retire',s=>!ticket(s)&&!active());
  const sent=['小桌边歇会儿吧。','收起小桌吧。','再去小桌边歇一会儿吧。','现在可以再靠一下小桌吗？'];
  const added=end.chat.messages.slice(turns);need(added.length===8&&added.every((m,i)=>m.role===(i%2?'assistant':'user')&&m.text===(i%2?'好呀。':sent[i/2])),'native ledger did not contain exactly four typed chat exchanges');
  need(same(start.chat.summary,end.chat.summary)&&same(start.chat.memories,end.chat.memories),'desk fixture changed memory or summary');
  chatFlow={entries,firstTicket:one,newTicket:two,typedTurns:4,extraMessages:0,chatRevision:[firstRev,end.chat.revision],lateReturned:3};await h.closeBubble();
 }

 return {chatFlow,...(combinedAdmission?{combinedAdmission}:{}),scope:'actual packaged private Win32/WebView2 hit-tested desk UI and sampled support',adapter,rows,windowUnchanged:true,chatUnchanged:true,dimensions,physicalOsInput:false,fullMeshCertified:false,sequenceFrames,witnessFrames,videoFrames,videoFps:15,simulationHz:60,sideDiagnostic};
}
