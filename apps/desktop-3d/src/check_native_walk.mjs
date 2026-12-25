// Private matched real window walk witness. Host supplies gated own-window IPC.
// No global clock replacement, no native window/desktop access in this module.
import {evaluatePoseWorldMatrices,faceWeights} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {resolveMorphWeightBrowser} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {footSkinSamples,skinSoleWitness,registerSolePatches} from '../../../packages/aqua-avatar-runtime/src/sole_probe.mjs';
import {createMatureShoeMaterialWitness} from './mature_shoe_material_witness.mjs';
const wait=ms=>new Promise(r=>setTimeout(r,ms)), near=(a,b,g=.002)=>a?.length===b?.length&&a.every((x,i)=>Math.abs(x-b[i])<=g);
const shoe=m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??'');
const position=m=>Array.from(m.slice(12,15));
function register(asset){
 const b=evaluatePoseWorldMatrices(asset.nodes,{}), feet=asset.nodes.filter(n=>/^(?:J_Bip_[LR]_Foot|foot\.[LR])$/.test(n.name)).map(n=>n.i).sort((a,c)=>b[a][12]-b[c][12]);
 if(feet.length!==2)throw Error('actual two foot nodes required');
 const sides={L:feet[0],R:feet[1]},raw=footSkinSamples(asset,sides,shoe),patches={};
 for(const side of ['L','R']){
  const a=sides[side], t=asset.nodes.findIndex(n=>n.parent===a&&/toe/i.test(n.name));
  if(t<0)throw Error('missing measured toe axis');
  const pa=position(b[a]),pt=position(b[t]),v=pt.map((x,k)=>x-pa[k]);patches[side]=registerSolePatches(raw[side],b,v,.003);
 }
 if(!Object.values(patches).every(p=>p.heel.length&&p.forefoot.length))throw Error('shoe material support empty');
 const nonzero=[];for(const mesh of asset.meshes)for(const p of mesh.primitives)if(shoe(asset.materials[p.mat]))for(let i=0;i<p.targets.length;i++)if(p.targets[i].posDelta?.some(x=>x!==0))nonzero.push({p,mesh,i});
 return {patches,nonzero};
}
function points(asset,registered,frame,view,native){
 const patch=registered.patches;
 // No unsupported nonzero POSITION morph on these actual shoe primitives.
 for(const {p,mesh,i} of registered.nonzero){
  const bs=faceWeights(p.targets,frame.blendShapes),t=p.targets[i];
  if(resolveMorphWeightBrowser(t.name,bs,mesh.defaultWeights?.[i]??0)>=.001)throw Error('shoe position morph not covered');
 }
 const w=evaluatePoseWorldMatrices(asset.nodes,frame), result={};
 for(const side of ['L','R'])for(const section of ['heel','forefoot']){
  const rows=patch[side][section].map((terms,index)=>{
   const world=skinSoleWitness(terms,w), p=view.projectPoint(world);
   if(!p)throw Error('actual projected sole unavailable');
   return {index,world,uv:p,screen:[native.client[0]+p[0]*native.client[2],native.client[1]+p[1]*native.client[3]],nearFloor:Math.abs(world[1])<=.003};
  });result[side+'/'+section]={planted:frame.footContacts?.[side]?.planted===true,rows};
 }
 return result;
}
function validateNative(n){
 if(!n||!Array.isArray(n.client)||n.client.length!==4||!n.client.every(Number.isFinite)||n.client[2]<=0||n.client[3]<=0||
 !Array.isArray(n.rect)||n.rect.length!==4||!n.rect.every(Number.isFinite)||
 !Array.isArray(n.work)||n.work.length!==4||!n.work.every(Number.isFinite)||
 !Array.isArray(n.location)||n.location.length!==2||!n.location.every(Number.isFinite)||
 !Number.isFinite(n.dpi)||n.dpi<=0||n.visible!==true)throw Error('own native geometry unavailable');
 return n;
}
function sameGeometry(a,b){return ['rect','client','work','location'].every(k=>near(a[k],b[k],1e-6))&&a.dpi===b.dpi}
function delta(a,b,key){let vals=[];for(const region of Object.keys(a.points)){
 const x=a.points[region],y=b.points[region];if(!x.planted||!y.planted)continue;
 for(let i=0;i<x.rows.length;i++){const u=x.rows[i],v=y.rows[i];if(u.index!==v.index||!u.nearFloor||!v.nearFloor)continue;vals.push(Math.hypot(v[key][0]-u[key][0],v[key][1]-u[key][1]));}
 }return vals}
// A sampled pose must not serialize the entire immutable skin/rig binding
// once per frame. Keep the actual joint angles and form-local node indices.
// Geometry witnesses below still evaluate the original, material-bound pose.
export function snapshotWalkPose(pose){
 const {cranialKinematic,...channels}=pose;
 const out=JSON.parse(JSON.stringify(channels,(_k,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
 if(cranialKinematic)out.cranialTrace=Array.from(cranialKinematic.records,([index,v])=>[index,...v.angles]);
 return out;
}
export function validNativeWalkPreset(cfg){
 if(!cfg||!['chibi','mature'].includes(cfg.form)||!['baseline','scale','body','support','footfall','qslow','qstride','package'].includes(cfg.mode)
   ||(cfg.mode==='footfall'&&cfg.form!=='mature')||(['qslow','qstride'].includes(cfg.mode)&&cfg.form!=='chibi')
   ||![0,1].includes(cfg.seed)||!['painted','skin-contact','skin-only'].includes(cfg.figureFinish)||typeof cfg.deskHandoff!=='boolean')return false;
 if(cfg.shoeMaterials!==undefined&&typeof cfg.shoeMaterials!=='boolean'||cfg.shoeMaterials===true&&(cfg.form!=='mature'||cfg.mode!=='package'||!['legacy','commit'].includes(cfg.rafMode)))return false;
 if(cfg.softHem===true&&(cfg.form!=='chibi'||cfg.mode!=='package'||cfg.figureFinish!=='painted'||cfg.deskHandoff||cfg.classicPaint||cfg.rafMode==='legacy'))return false;
 if(cfg.figureFinish==='skin-only'&&(cfg.form!=='mature'||cfg.mode!=='package'||cfg.deskHandoff||cfg.classicPaint))return false;
 if(cfg.deskHandoff&&(cfg.form!=='chibi'||!['support','package'].includes(cfg.mode)||cfg.seed!==0||cfg.figureFinish!=='painted'))return false;
 if(cfg.rafMode!==null&&cfg.rafMode!==undefined&&(!['legacy','commit'].includes(cfg.rafMode)||cfg.mode!=='package'||cfg.deskHandoff||cfg.figureFinish!=='painted'||cfg.classicPaint))return false;
 return near(cfg.start,cfg.seed===1?[.6,1]:[.4,1],1e-8)&&near(cfg.target,cfg.seed===1?[.4,1]:[.6,1],1e-8);
}
export async function checkNativeWalk(h){
 // Each invocation is tied to a private run with one declared form/route/mode.
 const startPreset=await h.begin(); // only host preset, actual fixture placement and nonce
 const cfg={...startPreset,sourceSteps:h.sourceSteps?.(startPreset.form)===true};
 if(!validNativeWalkPreset(cfg))throw Error('private fixed floor preset required');
 if(cfg.rafMode)return checkOrdinaryRafWalk(h,cfg);
 let pending;h.wire(action=>(pending=h.posture(action)));await h.permit(true);
 if(h.form()!==cfg.form){await h.switchForm(cfg.form);if(cfg.mode==='package')await h.permit(true);}
 await h.placeStart(); // same real native window_location and nav.sync, not fake engine relocation
 await h.posture('idle');
 const asset=h.asset(), patch=register(asset), canvas=h.canvas(), view=()=>h.renderer();
 const drawScale=Math.min(1,520/canvas.height),cw=Math.round(canvas.width*drawScale),ch=Math.round(canvas.height*drawScale);
 const buffer=new OffscreenCanvas(cw,ch),ctx=buffer.getContext('2d');
 const frames=[], images=[], steps=[], start=performance.now();
 const rearInitial=h.rearHairReceipt?.()??null;let rearFrames=0,skinWalk=null;
 let last=performance.now(), lastCapture=-Infinity, moveStarted=false, ended=null, life=null, receipt=null;
 const snap=async(frame)=>{
  const n1=validateNative(await h.nativeSample());h.drawCurrent();
  const viewEvidence=view().viewProjection();if(!viewEvidence||viewEvidence.width!==canvas.width||viewEvidence.height!==canvas.height)throw Error('actual WebGL draw generation missing');
  ctx.clearRect(0,0,cw,ch);ctx.drawImage(canvas,0,0,cw,ch);
  const px=buffer.transferToImageBitmap(); // actual canvas snapshot, no RGBA scan per tick
  const n2=validateNative(await h.nativeSample());
  if(!sameGeometry(n1,n2))throw Error('native rect moved during actual draw witness');
  const current=view().viewProjection();if(!current||current.frameId!==viewEvidence.frameId||current.meshEpoch!==viewEvidence.meshEpoch)throw Error('draw replaced during receipt');
  if(!near(n2.location,h.nav.measured(),.006))throw Error('native placement does not match latest actual readback');
  const t=performance.now()-start;frames.push({t,sourceDraw:viewEvidence.frameId,meshEpoch:viewEvidence.meshEpoch,rgba:[cw,ch],sourceCanvas:[canvas.width,canvas.height],captureScale:drawScale,native:n2,root:frame.rootPosition,yaw:frame.rootYaw,velocity:frame.rootVelocity,locomotion:frame.locomotion,foot:frame.footContacts,rigPose:snapshotWalkPose(frame),phase:moveStarted?(ended===null?'moving':'after'):'before',points:points(asset,patch,frame,view(),n2)});
  images.push(px);
  if(cfg.figureFinish==='skin-only'&&moveStarted&&ended===null&&frame.locomotion==='ground'&&frame.routeSupport?.phase==='travel'&&frame.routeSupport?.plannedSwing&&!skinWalk)skinWalk={pose:structuredClone(frame),sourceDraw:viewEvidence.frameId};
  const rear=h.rearHairReceipt?.();
  if(rear?.stale||rearInitial&&(rear?.ready!==rearInitial.ready||rear?.modelEpoch!==rearInitial.modelEpoch||rear?.sourceSha256!==rearInitial.sourceSha256))throw Error('stale rear paint ownership during actual walk');
  if(rear)rearFrames++;
 };
 // Actual monotonic elapsed simulation; hidden desktop gets no reliable RAF.
 // Advance the same body tick in bounded substeps; no simulated accelerated film.
 let stepClock=0;
 async function tick(){
  const now=performance.now();let dt=(now-last)/1000;last=now;if(dt>.25)throw Error('actual rendering/IPC exceeded .25s clock envelope');
  while(dt>1e-4){const hdt=Math.min(dt,1/60);h.step(hdt);dt-=hdt;stepClock+=hdt}
  const f=h.frame();if(h.nav.moving())await h.nav.follow(f);
  if(performance.now()-lastCapture>=65&&images.length<140){lastCapture=performance.now();await snap(f)}else h.drawCurrent();
  steps.push({ms:performance.now()-start,sim:stepClock,root:f.rootPosition,ground:f.locomotion==='ground'});
  await wait(16);
 }
 // Startup settle is physical real-clock time; exact root, form, native position.
 while(performance.now()-start<450)await tick();
 const initial=validateNative(await h.nativeSample());if(!near(initial.location,cfg.start,.002)||h.frame().locomotion!=='ground'||Math.hypot(...h.frame().rootVelocity)>.015)throw Error('not initially at actual floor stand');
 pending=null;h.$('[data-action=actions]').click();if(h.$('#actions').hidden)throw Error('normal menu not open');
 moveStarted=true;const requestAt=performance.now()-start;h.$('[data-posture=stroll]').click();life=await pending;
 if(!life?.motion||!near(life.motion.point,cfg.target,.001)||!h.nav.moving()||h.stroll()==null)throw Error('same actual menu action did not give declared native floor goal');
 last=performance.now(); // menu action latency separately recorded, not treated as gait dt.
 const acceptedAt=last-start;
 const deadline=last+7000;
 while(h.nav.moving()&&performance.now()<deadline)await tick();
 if(h.nav.moving()||!h.nav.arrived())throw Error('native route not completed within actual bounded window');
 receipt=await h.finishMovement();const arrived=receipt?.recent_motion?.at(-1);const n=validateNative(await h.nativeSample());
 if(arrived?.outcome!=='arrived'||!near(arrived.point,n.location,.002)||!near(n.location,cfg.target,.002))throw Error('actual destination receipt mismatch');
 ended=performance.now();
 while(performance.now()-ended<1150)await tick();
 if(!frames.some(x=>x.phase==='moving')||images.length>=140)throw Error('capture incomplete');
 if(cfg.mode==='package'){
  const travelled=frames.filter(f=>f.phase==='moving'&&f.rigPose.routeSupport?.phase==='travel');
  const hasPlanned=travelled.some(f=>f.rigPose.routeSupport?.plannedSwing);
  const hasSource=travelled.some(f=>f.rigPose.phaseMotion?.form===cfg.form
    &&f.rigPose.phaseMotion.mode==='swing'&&f.rigPose.routeSupport?.plannedSwing?.phaseArc);
  if(!travelled.length||travelled.some(f=>f.rigPose.routeSupport?.qCruise)
    ||hasPlanned!==(cfg.form==='mature'||cfg.sourceSteps)||hasSource!==cfg.sourceSteps
    ||(cfg.form==='chibi'&&!travelled.every(f=>f.rigPose.walkPelvisDrape?.mode==='owned')))
    throw Error('ordinary package did not select the measured form-specific policy');
  if(!frames.some(f=>f.rigPose.routeSupport?.settled))throw Error('ordinary package did not genuinely settle');
 }
 if(['qslow','qstride'].includes(cfg.mode)){
  const travel=frames.filter(f=>f.phase==='moving'&&f.rigPose.routeSupport?.phase==='travel').map(f=>f.rigPose.routeSupport);
  if(!travel.length||!travel.every(f=>f.qCruise?.mode===cfg.mode&&f.qCruise.shoeChordM>=.09&&f.qCruise.shoeChordM<=.13)
    ||travel.some(f=>f.plannedSwing)!==(cfg.mode==='qstride'))throw Error('Q walking trial did not use its actual declared speed/footfall mode');
 }
 if(frames.some((x,i)=>i&&x.sourceDraw<=frames[i-1].sourceDraw))throw Error('stale draw generation');
 // Same fixed material point only, genuine both frame near-ground/planted.
 const residues=[];for(let i=1;i<frames.length;i++){
  const a=frames[i-1],b=frames[i];if(a.phase==='moving'&&b.phase==='moving')residues.push(...delta(a,b,'screen'));
 }
 // Encoding/writes after physical stop, avoids network/PNG timing perturbation.
 const output=document.createElement('canvas');output.width=cw;output.height=ch;const encode=output.getContext('2d');
 for(let i=0;i<images.length;i++){encode.clearRect(0,0,cw,ch);encode.drawImage(images[i],0,0);images[i].close();const png=await new Promise(r=>output.toBlob(r,'image/png'));if(!png)throw Error('image encode failed');await h.saveFrame(i,new Uint8Array(await png.arrayBuffer()))}
 const gl=canvas.getContext('webgl2'),debug=gl?.getExtension('WEBGL_debug_renderer_info');
 const rendererActual=gl?(debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)):null;
 let rearHair=null;
 if(rearInitial){
  const end=h.rearHairReceipt();
  if(end.stale||end.ready!==rearInitial.ready||end.modelEpoch!==rearInitial.modelEpoch)throw Error('rear paint generation changed during route');
  rearHair={initial:rearInitial,final:end,framesChecked:rearFrames};
  if(cfg.mode==='package'&&cfg.form==='chibi'&&end.available){
    const {checkNativeRearHair}=await import('./check_native_rear_hair.mjs');
    rearHair.native=await checkNativeRearHair(h);
  }
 }
 let matureSkin=null;
 if(cfg.figureFinish==='skin-only'){
   const{checkNativeMatureSkin}=await import('./check_native_mature_skin.mjs');matureSkin=await checkNativeMatureSkin(h,skinWalk);
 }
 const handoff=cfg.deskHandoff?await checkDeskAfterWalk(h):null;
 const ownerLifecycle=cfg.mode==='package'&&cfg.deskHandoff?await checkOwnerLifecycle(h):null;
 const report={schema:'private-native-walk-v1',cfg,rendererActual,...(rearHair?{rearHair}:{}),...(ownerLifecycle?{ownerLifecycle}:{}),...(handoff?{deskHandoff:handoff}:{}),...(matureSkin?{matureSkin}:{}),figureFinish:view().figureFinish,swingSoleClearance:view().swingSoleClearance,requestAt,acceptedAt,actualReceipt:arrived,actualEnd:n,frames,steps,residues,scope:'true own RGBA canvas, uniformly display-scaled output + actual native physical client rect; fixed-background composition later, not OS screenshot',captureScale:drawScale,sourceCanvas:[canvas.width,canvas.height],captureCanvas:[cw,ch],metrics:'private witnessed clock only, not resource baseline'};
 await h.saveReport(report);return {form:cfg.form,mode:cfg.mode,frames:frames.length,elapsed:ended-start,actualReceipt:arrived,...(ownerLifecycle?{ownerLifecycle}:{}),...(handoff?{deskHandoff:handoff}:{})};
}


// Drive the same visible desktop menu after the captured walk. The renderer's
// issued draw receipt and the native desk ticket must both agree.
async function checkDeskAfterWalk(h){
 const state=h.deskLocal;
 // Use the existing hover dock. Programmatic click() on a hidden toolbar is
 // dispatchable but does not reproduce a reachable desk control.
 const reachable=e=>{if(!e||e.hidden||e.disabled)return false;const b=e.getBoundingClientRect();
   if(b.width<=0||b.height<=0)return false;const x=b.left+b.width/2,y=b.top+b.height/2;
   return x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&e.contains(document.elementFromPoint(x,y));};
 const centre=e=>{const b=e.getBoundingClientRect();return [(b.left+b.width/2)/innerWidth,(b.top+b.height/2)/innerHeight];};
 async function clickDesk(){
   h.drawCurrent();
   const canvas=h.canvas(),box=canvas.getBoundingClientRect(),r=h.renderer();
   let target;for(let y=.30;!target&&y<=.64;y+=.025)for(let x=.30;!target&&x<=.70;x+=.025){
     if(document.elementFromPoint(box.left+x*box.width,box.top+y*box.height)===canvas&&r.contactAt(x,y).part==='body')target=[x,y];}
   if(!target||await h.probe(target)!==false)throw Error('could not hover the actual visible Q body');
   const a=h.$('[data-action=actions]');
   await until(()=>reachable(a),1.5,'normal hover dock not reachable');
   if(h.$('#actions').hidden){await h.probe(centre(a));a.click();}
   const b=h.$('[data-posture=own-desk]');
   if(!reachable(b)||await h.probe(centre(b))!==false)throw Error('actual Q desk control not reachable '+JSON.stringify({button:!!b,hidden:b?.hidden,dock:a?.closest('.pet-dock')?.hidden,menu:h.$('#actions')?.hidden,label:b?.textContent}));
   b.click();
 }
 let last=performance.now();
 async function until(test,seconds,label,each){
   const end=performance.now()+seconds*1000;
   while(performance.now()<end){
     const time=performance.now();let dt=Math.min(.05,(time-last)/1000);last=time;
     while(dt>1e-7){const d=Math.min(1/60,dt);h.step(d);dt-=d;}
     h.drawCurrent();if(each)each();if(test())return;await wait(20);
   }
   const f=h.frame(),d=state();
   throw Error(label+' '+JSON.stringify({yaw:f.rootYaw,phase:f.routeSupport?.phase,stance:f.routeSupport?.handoffReady,turn:d.turning,ticket:d.id,desk:d.phase}));
 }
 const status=()=>h.invoke('desktop_status'),initial=await status(),initialYaw=h.frame().rootYaw;
 if(!initial.combinedQDeskPackage||initial.combinedQDeskLoad?.profile!=='q_combined_dual_arm'||initial.combinedQDeskTicket||Math.abs(initialYaw)<1)throw Error('not parked sideways in genuine signed Q package');
 await clickDesk();if(!state().turning)throw Error('actual menu did not request the turn');
 await until(()=>['L','R'].some(k=>!h.frame().footContacts[k].planted),3,'no real preparation step',()=>{if(state().id||state().active)throw Error('attached before stance');});
 await clickDesk();if(state().turning)throw Error('second menu action did not cancel');
 await until(()=>h.frame().routeSupport?.settled===true,5,'did not land after cancellation',()=>{if(state().id||state().active)throw Error('cancelled request attached a desk');});
 if((await status()).combinedQDeskTicket)throw Error('cancelled turn minted a native ticket');
 await clickDesk();if(!state().turning)throw Error('could not request the table again');
 let placementYaw=null,stableFeet=false;
 await until(()=>state().phase==='held'&&state().contact,13,'table did not achieve sampled support',()=>{
   const d=state(),f=h.frame();
   if(d.turning&&(d.active||d.id))throw Error('table offered during preparation');
   if(placementYaw==null&&(d.id||d.active)){
     placementYaw=f.rootYaw;stableFeet=f.routeSupport?.handoffReady===true&&['L','R'].every(k=>f.footContacts[k].planted);
     if(!stableFeet||Math.abs(placementYaw)>=.075)throw Error('table attached with invalid support');
   }
 });
 const d=state(),s=await status(),ticket=s.combinedQDeskTicket;
 if(!ticket||ticket.id!==d.id||ticket.phase!=='held'||ticket.model_epoch!==s.combinedQDeskLoad?.model_epoch||
    !d.clear||!d.bands.L.valid||!d.bands.R.valid)throw Error('native held receipt or actual forearm witnesses missing');
 await clickDesk();await until(()=>!state().id&&!state().active,8,'table did not retire');
 if((await status()).combinedQDeskTicket)throw Error('native ticket still exists after retirement');
 return {initialYaw,placementYaw,stableFeet,cancelledWithoutOffer:true,held:true,nativeTicket:ticket.id,retired:true};
}

// This branch uses ordinary owner handlers, not the observer's initial permit.
async function checkOwnerLifecycle(h){
 const $=h.$,rows=[];
 const state=h.ownerState;
 const status=async()=>{const s=await h.invoke('desktop_status');return {local:state(),native:s.walkOwnerControl,load:s.combinedQDeskLoad,ticket:s.combinedQDeskTicket};};
 async function until(test,label){
   const end=performance.now()+12000;
   let s;
   while(performance.now()<end){s=await status();if(test(s))return s;await wait(35);}
   throw Error(label+' '+JSON.stringify(s));
 }
 const settled=(s,target,allowed)=>s.local.form===target&&!s.local.loading&&s.local.ready&&
    s.native?.generation===s.local.grant&&s.native.allowed===allowed&&s.local.allowed===allowed&&
    s.load?.model_epoch===s.local.modelEpoch;
 async function stale(g){
   try{await h.invoke('desktop_life',{generation:g,pointer:null,privatePointerQuiet:false});}
   catch(e){if(String(e).includes('已撤回桌面授权')||String(e).includes('桌面状态已变化'))return;throw e;}
   throw Error('old native grant was accepted');
 }
 function click(selector){
   const el=$(selector);
   if(!el||el.disabled)throw Error('owner control unavailable '+selector);
   el.click(); // synthetic DOM activation of the exact owner handler; no physical input
 }
 function profile(s){
   const q=s.local.form==='chibi';
   if((s.load.profile==='q_combined_dual_arm')!==q||s.ticket)throw Error('wrong form desk identity');
   if($('[data-posture=own-desk]').hidden===q)throw Error('wrong form desk menu');
 }
 async function transition(target,interrupt){
   const before=await status();
   click('#form');
   if(!state().loading)throw Error('owner form handler did not start');
   if(interrupt)click(interrupt);
   const after=await until(s=>settled(s,target,!interrupt)&&s.local.modelEpoch>before.local.modelEpoch&&
      s.native.generation>before.native.generation,'owner form transition '+target);
   await stale(before.native.generation);profile(after);
   if(interrupt){
      const pos=await h.invoke('window_location',{target:null,stroll:null});await wait(350);
      const later=await status(),end=await h.invoke('window_location',{target:null,stroll:null});
      if(later.native.allowed||later.local.moving||later.ticket||!near(pos,end,.000001))
        throw Error('revoked transition moved or started an object');
   }
   rows.push({target,interrupt:interrupt??null,before,after,oldGrantRejected:true});
 }
 async function resume(selector){
   const before=await status();click(selector);
   const after=await until(s=>settled(s,before.local.form,true)&&s.native.visible&&s.native.generation>before.native.generation,'explicit owner resume');
   await stale(before.native.generation);rows.push({resume:selector,before,after,oldGrantRejected:true});
 }
 await until(s=>settled(s,'chibi',true),'initial Q owner grant');
 await transition('mature',null);
 await transition('chibi',null);
 await transition('mature','#lock');
 await resume('#lock');
 await transition('chibi','#pause');
 await resume('#pause');
 return {scope:'actual native control and committed model epochs; synthetic owner DOM clicks; no physical input',rows};
}

export function runNativeWalk(h){
 const {invoke,$}=h;let cfg;
 $('#lively').checked=false;
 return checkNativeWalk({...h,canvas:()=>$('canvas'),begin:async()=>cfg=await invoke('desktop_walk_begin'),
  placeStart:async()=>{await invoke('window_location',{target:cfg.start,stroll:null});await h.nav.sync()},
  nativeSample:()=>invoke('desktop_walk_sample'),saveFrame:(index,png)=>invoke('desktop_walk_frame',{index,png:Array.from(png)}),
  saveReport:report=>invoke('desktop_walk_report',{report})});
}

async function checkOrdinaryRafWalk(h,cfg){
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 let pending;h.wire(action=>(pending=h.posture(action)));await h.permit(true);
 if(h.form()!==cfg.form){await h.switchForm(cfg.form);await h.permit(true);}
 await h.placeStart();await h.posture('idle');
 const rearInitial=h.rearHairReceipt?.()??null;
 const asset=h.asset(),registered=register(asset),canvas=h.canvas(),drawScale=Math.min(1,520/canvas.height),cw=Math.round(canvas.width*drawScale),ch=Math.round(canvas.height*drawScale);
 const shoeAudit=cfg.shoeMaterials===true?createMatureShoeMaterialWitness(asset,h.shoeModel?.()):null;
 const buffer=new OffscreenCanvas(cw,ch),ctx=buffer.getContext('2d'),gl=canvas.getContext('webgl2');
 const start=performance.now(),frames=[],images=[],trace=[],fences=[];
 let moveStarted=false,ended=null,drawSerial=0,lastCapture=-Infinity,capturePending=null,dropped=0,captureError=null,overflow=false,requestAt,acceptedAt,receipt=null;
 const event=row=>{if(trace.length<4096)trace.push(row);else overflow=true;};
 const project=(vp,p)=>{const at=k=>vp[k]*p[0]+vp[k+4]*p[1]+vp[k+8]*p[2]+vp[k+12],w=at(3);return w>0?[.5+.5*at(0)/w,.5-.5*at(1)/w]:null;};
 function draw(d){
   if(!d.drew)return;
   const at=performance.now(),id=++drawSerial,pose=d.pose;
   event({kind:'draw',id,raf:d.time,at,root:[...pose.rootPosition],sim:pose.timestampMs,dtMs:pose.dtMs,locomotion:pose.locomotion,yaw:pose.rootYaw,route:pose.routeSupport?.phase??null,foot:['L','R'].map(k=>pose.footContacts[k].planted),elapsedMs:d.elapsed*1000,held:d.held,committed:d.committed??null,mode:d.mode,measured:d.measured,desired:d.desired,physicalTravelPx:d.physicalTravelPx,revision:d.revision});
   // Optional, nonblocking GPU fence on sampled draws only. It proves GPU
   // commands completed by a later RAF, not that DWM presented this window.
   for(let i=fences.length-1;i>=0;i--){
      const f=fences[i],q=gl.clientWaitSync(f.sync,0,0);
      if(q===gl.ALREADY_SIGNALED||q===gl.CONDITION_SATISFIED||q===gl.WAIT_FAILED||id-f.id>20){
        event({kind:'gpu-fence',id:f.id,at,status:q});gl.deleteSync(f.sync);fences.splice(i,1);
      }
   }
   if(at-lastCapture<72||capturePending||images.length>=120)return;
   lastCapture=at;
   const ve=d.view.viewProjection();if(!ve){captureError=Error('actual ordinary RAF view generation missing');return;}
   // Read the actually submitted surface synchronously on this successful draw,
   // before copying its image or awaiting the passive native geometry receipt.
   let shoeMaterial=null;
   if(shoeAudit)try{shoeMaterial=shoeAudit.capture({current:h.shoeModel(),state:h.ownerState(),view:d.view,pose,projection:ve});}catch(e){captureError=e;return;}
   if(fences.length<8){const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);if(sync)fences.push({id,sync});}
   ctx.clearRect(0,0,cw,ch);ctx.drawImage(d.canvas,0,0,cw,ch);
   const px=buffer.transferToImageBitmap(),f=snapshotWalkPose(pose),phase=moveStarted?(ended===null?'moving':'after'):'before';
   // Do not enter the normal body clock, wait for placement, or draw here.
   // One passive native sample is requested *after* the real draw. A sample
   // that races a different acknowledged position cannot establish a fixed-grid
   // image and is dropped, but the actual draw/placement event stays in trace.
   capturePending=h.nativeSample().then(raw=>{
      const n=validateNative(raw),matched=near(n.location,d.measured,.75/d.physicalTravelPx);
      event({kind:'sample',id,at:performance.now(),sample:n,matched});
      if(!matched){px.close();dropped++;return;}
      if(shoeAudit)shoeAudit.assertOwner(h.shoeModel(),h.ownerState(),h.renderer());
      frames.push({...(shoeMaterial?{shoeMaterial:{...shoeMaterial,ordinaryId:id}}:{}),t:at-start,sourceDraw:ve.frameId,meshEpoch:ve.meshEpoch,rgba:[cw,ch],sourceCanvas:[d.canvas.width,d.canvas.height],captureScale:drawScale,native:n,root:f.rootPosition,yaw:f.rootYaw,velocity:f.rootVelocity,locomotion:f.locomotion,foot:f.footContacts,rigPose:f,phase,ordinaryId:id,points:points(asset,registered,{...f,cranialKinematic:pose.cranialKinematic},{projectPoint:p=>project(ve.vp,p)},n)});
      images.push(px);
   }).catch(e=>{px.close();captureError=e;}).finally(()=>{capturePending=null;});
 }
 const expect=async(test,deadline,label)=>{while(performance.now()<deadline){if(captureError)throw captureError;if(overflow)throw Error('ordinary RAF trace overflow');if(test())return;await wait(25);}throw Error(label+' '+JSON.stringify({drawSerial,hidden:document.hidden,active:h.ownerState?.().active,moving:h.nav.moving(),arrived:h.nav.arrived(),stroll:h.stroll(),measured:h.nav.measured(),target:cfg.target,root:h.frame()?.rootPosition,velocity:h.frame()?.rootVelocity,route:h.frame()?.routeSupport?.phase,failure:h.frame()?.routeSupport?.failure,lastTrace:trace.slice(-2).map(q=>({kind:q.kind,sim:q.sim,dtMs:q.dtMs,phase:q.route?.phase})),locomotion:h.frame()?.locomotion}));};
 h.startOrdinaryRaf({event,draw});
 try{
   await expect(()=>drawSerial>=4&&h.frame().locomotion==='ground'&&Math.hypot(...h.frame().rootVelocity)<.015&&performance.now()-start>=450,start+4500,'ordinary requestAnimationFrame not live on isolated desktop');
   const initial=validateNative(await h.nativeSample());if(!near(initial.location,cfg.start,.002))throw Error('ordinary start physical HWND mismatch');
   pending=null;h.$('[data-action=actions]').click();if(h.$('#actions').hidden)throw Error('normal menu did not open');
   moveStarted=true;requestAt=performance.now()-start;h.$('[data-posture=stroll]').click();const life=await pending;acceptedAt=performance.now()-start;
   if(!life?.motion||!near(life.motion.point,cfg.target,.001)||h.stroll()==null)throw Error('same ordinary menu did not give route');
   await expect(()=>h.nav.arrived()&&!h.nav.moving()&&h.stroll()==null,performance.now()+16000,'ordinary RAF route failed to finish');
   const status=await h.invoke('desktop_status');receipt=status.chat?.world_state?.life?.recent_motion?.at(-1);
   const actualEnd=validateNative(await h.nativeSample());
   if(receipt?.outcome!=='arrived'||!near(receipt.point,actualEnd.location,.002)||!near(receipt.target,cfg.target,.002))throw Error('ordinary receipt differs from real HWND');
   ended=performance.now();await expect(()=>performance.now()-ended>=1150,ended+2000,'ordinary after frames timeout');
   h.stopOrdinaryRaf();await capturePending;
   if(captureError)throw captureError;
   if(!frames.some(f=>f.phase==='moving')||!frames.some(f=>f.phase==='before')||!frames.some(f=>f.phase==='after')||frames.some((f,i)=>i&&f.sourceDraw<=frames[i-1].sourceDraw))throw Error('ordinary matched snapshots incomplete');
   const moved=trace.filter(q=>q.kind==='placement-send'),acks=trace.filter(q=>q.kind==='placement-ack');
   if(!moved.length||!acks.length||overflow)throw Error('ordinary native movement trace missing');
   const rendered=frames.filter(f=>f.phase==='moving'&&f.rigPose.routeSupport?.phase==='travel');
   if(!rendered.length||rendered.some(f=>f.rigPose.routeSupport?.qCruise)||!frames.some(f=>f.rigPose.routeSupport?.settled))throw Error('ordinary package route source not verified');
   const phaseSwing=f=>f.rigPose.phaseMotion?.form===cfg.form&&f.rigPose.phaseMotion.mode==='swing'&&f.rigPose.routeSupport?.plannedSwing?.phaseArc;
   if(rendered.some(phaseSwing)!==cfg.sourceSteps)throw Error('Ordinary drawn rig did not use its admitted source step policy.');
   const hasRoll=f=>f.rigPose?.strideProgression?.feet;
   const peakRocker=side=>Math.max(0,...rendered.map(f=>Math.abs(hasRoll(f)?.[side]?.pitch??0)));
   if(cfg.soleRocker===true&&(!hasRoll(rendered.find(f=>hasRoll(f))??{})||Math.min(peakRocker('L'),peakRocker('R'))<.035))
     throw Error('Both actual loaded shoe profiles must progress during this ordinary walk.');
   if(cfg.soleRocker!==true&&rendered.some(hasRoll))throw Error('Control unexpectedly used a shoe rocker.');
   const residues=[];for(let i=1;i<frames.length;i++)if(frames[i-1].phase==='moving'&&frames[i].phase==='moving')residues.push(...delta(frames[i-1],frames[i],'screen'));
   const output=new OffscreenCanvas(cw,ch),encode=output.getContext('2d');
   for(let i=0;i<images.length;i++){encode.clearRect(0,0,cw,ch);encode.drawImage(images[i],0,0,cw,ch);images[i].close();const png=await output.convertToBlob({type:'image/png'});await h.saveFrame(i,new Uint8Array(await png.arrayBuffer()));}
   const debug=gl.getExtension('WEBGL_debug_renderer_info'),rendererActual=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
   const rearFinal=h.rearHairReceipt?.()??null;
   const result={schema:'private-native-walk-v1',cfg,rendererActual,...(shoeAudit?{shoeMaterialRegistration:shoeAudit.registration}:{}),rearHair:rearInitial?{initial:rearInitial,final:rearFinal}:null,soleRocker:{checked:cfg.soleRocker===true,peakPitchRad:{L:peakRocker('L'),R:peakRocker('R')}},figureFinish:h.renderer().figureFinish,swingSoleClearance:h.renderer().swingSoleClearance,requestAt,acceptedAt,actualReceipt:receipt,actualEnd,frames,steps:trace.filter(q=>q.kind==='draw').map(q=>({ms:q.at-start,sim:q.sim/1000,root:q.root,ground:q.locomotion==='ground'})),residues,captureScale:drawScale,sourceCanvas:[canvas.width,canvas.height],captureCanvas:[cw,ch],scope:'ordinary production requestAnimationFrame clock, real owned menu and HWND; passive own canvas snapshots matched to most recent native acknowledgment; no manual step/draw loop; capture rate separate from draw submission and GPU/DWM completion',metrics:'own actual WebGL draw submission, nonblocking sampled GPU fence; optional global DWM timing (not per-HWND display proof)',ordinaryRaf:{mode:cfg.rafMode,start,drawSerial,dropped,trace}};
   await h.saveReport(result);return {form:cfg.form,mode:cfg.mode,rafMode:cfg.rafMode,frames:frames.length,actualDrawSubmissions:drawSerial,dropped,elapsed:ended-start,actualReceipt:receipt};
 }finally{h.stopOrdinaryRaf();for(const f of fences)gl.deleteSync(f.sync);}
}
