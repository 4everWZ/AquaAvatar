/** Isolated debug native Q move-to-owned-ledge replay. Candidate and visible
 * frame certificates are deliberately separate. Never call from the daily host. */
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {evaluatePoseWorldMatrices,getAirBallArmBindings} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createOwnedForearmFlowAsync,prepareOwnedForearmRig} from '../../../packages/aqua-avatar-runtime/src/owned_forearm_flow.mjs';
import {createOwnedForearmLedge} from './forearm_ledge.mjs';
import {prepareShelfArmRegions,measureShelfSlideEnvelope,createShelfEgressPath} from '../../../packages/aqua-avatar-runtime/src/shelf_egress.mjs';
import {originalQSurfaceEncoder,matchesSurfaceReceipt,encodeSweptSurface,matchesSweptSurfaceReceipt,armEnvelopeReceipt} from './forearm_surface_packet.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const now=()=>performance.now(),sides=['L','R'];
const need=(v,msg)=>{if(!v)throw Error(msg);};
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),norm=a=>Math.hypot(...a);
const clamp=x=>Math.max(-1,Math.min(1,x)),deg=x=>x*180/Math.PI;
const position=(s,j)=>Array.from(s.matrices.subarray(j*16+12,j*16+15));
const matrixPoint=(w,j)=>Array.from(w[j].slice(12,15));
function sameArray(a,b){if(!a||a.length!==b?.length)return false;for(let i=0;i<a.length;i++)if(!Number.isFinite(a[i])||a[i]!==b[i])return false;return true;}
const exactPayload=(a,b)=>a?.meshEpoch===b?.meshEpoch&&a?.surfaceLayers===b?.surfaceLayers&&sameArray(a?.matrices,b?.matrices)&&a?.morphs?.length===b?.morphs?.length&&a.morphs.every((m,i)=>{const v=b.morphs[i]?.mi===m.mi&&b.morphs[i]?.pi===m.pi?b.morphs[i]:b.morphs.find(x=>x.mi===m.mi&&x.pi===m.pi);return v&&sameArray(m.weights,v.weights);});
const exactWorld=(s,w)=>s?.matrices?.length===w?.length*16&&w.every((m,j)=>m.length===16&&m.every((x,i)=>Number.isFinite(x)&&Math.fround(x)===s.matrices[j*16+i]));
const fresh=(stamp,t=now(),max=50)=>Number.isFinite(stamp)&&t>=stamp&&t-stamp<=max;
const sameGeometry=(a,b)=>a?.scale===b?.scale&&sameArray(a?.edge,b?.edge)&&sameArray(a?.body,b?.body);
const finiteFeet=f=>sides.every(s=>Number.isFinite(f?.[s]));
const positionsOf=(w,ids)=>ids.map(i=>matrixPoint(w,i));
const pairLengths=p=>[norm(sub(p[1],p[0])),norm(sub(p[2],p[1]))];
const maxOrNull=a=>a.length?Math.max(...a):null;
function firstPayloadDifference(a,b){
 if(!a||!b)return 'missing';
 if(a.meshEpoch!==b.meshEpoch||a.surfaceLayers!==b.surfaceLayers)return 'asset/layer';
 const mi=a.matrices?.findIndex((v,i)=>v!==b.matrices?.[i]);if(mi>=0)return ['matrix',mi,a.matrices[mi],b.matrices?.[mi]];
 if(a.morphs?.length!==b.morphs?.length)return 'morph-count';
 for(const m of a.morphs){const n=b.morphs.find(x=>x.mi===m.mi&&x.pi===m.pi);if(!n)return ['primitive',m.mi,m.pi];const wi=m.weights.findIndex((w,i)=>w!==n.weights[i]);if(wi>=0)return ['weight',m.mi,m.pi,wi,m.weights[wi],n.weights[wi]];}
 return null;
}
function kinematics(s,req,baseline,bones,hips,legs){
 const p=position(s,hips),hipMm=1000*norm(sub(p,baseline.hip));
 let maxLimbLengthMm=0,maxLegDriftMm=0,maxWristErrorMm=0,angular=true;const measures={};
 for(const side of sides){
  const arm=bones[side].map(i=>position(s,i)),u=sub(arm[1],arm[0]),v=sub(arm[2],arm[1]),U=norm(u),D=norm(v);
  const elbowDeg=deg(Math.acos(clamp(dot(u,v)/(U*D)))),upperDeg=deg(Math.acos(clamp(-u[1]/U))),wristAboveMm=1000*(arm[2][1]-arm[0][1]);
  const err=req.arms?.[side]?.active?1000*norm(sub(req.arms[side].target,arm[2])):0;
  const lens=pairLengths(arm),leg=legs[side].map(i=>position(s,i));
  maxLimbLengthMm=Math.max(maxLimbLengthMm,...lens.map((x,i)=>1000*Math.abs(x-baseline.lengths[side][i])));
  maxLegDriftMm=Math.max(maxLegDriftMm,...leg.map((x,i)=>1000*norm(sub(x,baseline.legs[side][i]))));
  maxWristErrorMm=Math.max(maxWristErrorMm,err);
  angular=angular&&[U,D,elbowDeg,upperDeg,wristAboveMm,err].every(Number.isFinite)&&U>.03&&D>.03&&elbowDeg<=125&&upperDeg<=80&&wristAboveMm<=25&&err<=2;
  measures[side]={elbowDeg,upperDeg,wristAboveMm,wristErrorMm:err,wrist:arm[2]};
 }
 return {safe:angular&&hipMm<=1&&maxLimbLengthMm<=1&&maxLegDriftMm<=1,hipMm,maxLimbLengthMm,maxLegDriftMm,maxWristErrorMm,arms:measures};
}
// The native worker's shoe observations are model-space lower shoe skin in metres.
// Compare to the independently certified warmed stance, not its own candidate joints.
function footProof(native,baseline){const drift=finiteFeet(native?.foot)&&finiteFeet(baseline.feet)?1000*Math.max(...sides.map(s=>Math.abs(native.foot[s]-baseline.feet[s]))):null;return{supported:drift!==null&&drift<=1,driftMm:drift};}

export async function checkNativeForearmFlow({h,call,depth,stats,scene=null,pixels=null,egress=false}){
 const output={scope:scene?'actual conversation bubble Q dynamic flow':'native owned Q dynamic flow',surfaceModel:h.certifiedModel,passed:false,phase:'setup',cause:null,runs:[]};
 if(egress){need(scene&&typeof scene.readClearance==='function','open-window egress requires fresh native clearance');output.openWindowEgress=true;pixels=null;}
 let visible=null,visibleTicket=null,fixtureOpen=false;
 const trace={version:1,form:'chibi',surfaceModel:h.certifiedModel,source:scene?'accepted poses from explicitly selected actual Aqua chat bubble':'accepted native fixture poses on selected certified Q',runs:[]};
 const asset=h.rig();
 const capture=pose=>{need(h.draw(pose)!==false,'actual native draw failed');const v=h.readDrawnSurface(pose);need(v&&v.surfaceLayers===3,'uncovered or missing actual surface');return v;};
 const cleanup=async()=>{if(!fixtureOpen)return null;const r=scene?await scene.close():await call('close');fixtureOpen=false;need(r?.destroyed===true&&(!scene||r.physicalAbsent),'owned native window was not destroyed');return r;};
 const currentGeometry=async()=>{const stamp=now(),data=scene?await scene.read():await call('read'),at=now();return{data,stamp,at};};
 try{
  need(h.certifiedSource&&['original-r18-flow','preview-989c260'].includes(h.certifiedModel)&&h.currentForm()==='chibi'&&typeof h.stageSurface==='function','certified Q native surface fixture unavailable');
  const encode=originalQSurfaceEncoder(asset),bones=getAirBallArmBindings(asset.nodes),hips=asset.nodes.findIndex(n=>n.name==='J_Bip_C_Hips');
  const legs=Object.fromEntries(sides.map(side=>[side,['UpperLeg','LowerLeg','Foot'].map(n=>asset.nodes.findIndex(b=>b.name===`J_Bip_${side}_${n}`))]));
  need(bones&&hips>=0&&Object.values(legs).flat().every(i=>i>=0),'actual Q limb binding unavailable');
  // This far-away finite empty region is used only AFTER the native fixture has
  // been proven absent, or during baseline with no fixture. It exercises the
  // worker's independent shoe/skin path without claiming any obstacle contact.
  const emptyRegion={xMin:10*asset.height,xMax:11*asset.height,y:10*asset.height,zMin:10*asset.height,zMax:11*asset.height,thickness:.025};
  const engine=createMotionEngine({autoBlink:false});engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
  let p;for(let i=0;i<180;i++)p=engine.step(1/60);
  visible=p;visibleTicket=capture(visible);
  const prepareAt=now();need(prepareOwnedForearmRig(asset,visibleTicket.meshEpoch),'cannot prewarm original Q arm samples');if(egress)need(prepareShelfArmRegions(asset),'cannot prewarm exact Q arm envelope regions');output.prewarmMs=now()-prepareAt;
  // Allocate the private FBO and its GL state before allocating a timed request.
  // Even this warm-up keeps the currently displayed raw pose intact.
  const warm=h.stageSurface(visible,visible);const restored=h.readDrawnSurface(visible);
  need(warm&&restored&&warm.id===visibleTicket.id+1&&restored.id===warm.id+1&&exactPayload(visibleTicket,restored),'candidate FBO failed to restore original visible frame');
  visibleTicket=restored;
  async function native(s,prism,from=null){
   const sent=now();let r=null,error=null;
   try{r=from?await h.invoke('verify_ledge_swept_surface',encodeSweptSurface(encode,from,s,prism,s.id)):await h.invoke('verify_ledge_surface',encode(s,prism,s.id));}catch(e){error=String(e);}
   const received=now();return{r,error,cost:received-sent,age:received-s.stamp,received,exact:from?matchesSweptSurfaceReceipt(r,from,s,s.id):matchesSurfaceReceipt(r,s,s.id)};
  }
  const acquireBaseline=async()=>{
   visibleTicket=capture(visible);const q=await native(visibleTicket,emptyRegion),current=h.readDrawnSurface(visible);
   need(q.exact&&fresh(visibleTicket.stamp)&&current?.id===visibleTicket.id&&current.stamp===visibleTicket.stamp&&finiteFeet(q.r?.foot),'native warmed stance baseline failed: '+(q.error??q.r?.reason??'stale'));
   // The original standing shoes have a small positive lower-sole coordinate.
   need(sides.every(s=>Math.abs(q.r.foot[s])<=.03),'warmed source shoes are not at the standing floor');
   const w=evaluatePoseWorldMatrices(asset.nodes,visible);
   need(exactWorld(visibleTicket,w),'native baseline palette differs from actual rig pose');
   return {feet:q.r.foot,hip:position(visibleTicket,hips),lengths:Object.fromEntries(sides.map(s=>[s,pairLengths(positionsOf(w,bones[s]))])),legs:Object.fromEntries(sides.map(s=>[s,positionsOf(w,legs[s])]))};
  };
  if(scene)await scene.prime();
  const absence=await currentGeometry();need(absence.data?.edge===null&&(!scene||absence.data.physicalAbsent),'initial own window not absent');
  const baseline=await acquireBaseline();output.standingFeetM=baseline.feet;
  const locator=createOwnedForearmLedge({project:h.project,modelHeight:asset.height,depth});
  let flow=createOwnedForearmFlowAsync(asset);
  let revision=0,geometryEpoch=0;
  async function run(label,height,interruptAt=null){
   const result={label,sourceHeightM:height,passed:false,phase:'setup',cause:null,preflightAccepted:false,contact:false,firstContact:null,contactWitnesses:0,visibleProofs:0,stagedProofs:0,applied:0,retired:false,failures:[],phases:{},nativeReasons:{},geometryScope:scene?'actual Aqua conversation HWND, explicitly selected on the private desktop':'owned fixture only'};
   const samples={ipc:[],sourceAge:[],commandAge:[],kernel:[],geometry:[],intervals:[],visibleGaps:[],wristSteps:[],footDrift:[],hipDrift:[],legDrift:[],wristError:[],lengthDrift:[]};
   const clip={label,table:null,frames:[]};trace.runs.push(clip);let clipStart=null;
   const started=now();let grant=null,target=null,admittedGeometry=null,previousGeometry=null,previousVisibleStamp=null,retreat=false,closing=false,firstError=null,stableSince=null,prevTick=null,lastMeasure=null,noProgress=0,afterReleaseFrames=0;
   const failure=(cause,detail=null)=>{firstError??=cause;result.failures.length<12&&result.failures.push({phase:flow.state.phase,cause,detail});};
   function accountGeometry(g){samples.geometry.push(g.at-g.stamp);if(previousGeometry!==null)samples.intervals.push(g.stamp-previousGeometry);previousGeometry=g.stamp;}
   const observe=(g,pose=null,witness=null)=>locator.observe({now:now(),stamp:g.stamp,grant,owned:g.data?.edge!=null,edge:g.data?.edge,body:g.data?.body,scale:g.data?.scale,interrupted:h.touches()!==touchStart,pose,witness});
   const addNative=(q,s)=>{samples.ipc.push(q.cost);samples.sourceAge.push(q.age);if(Number.isFinite(q.r?.kernelMs))samples.kernel.push(q.r.kernelMs);const r=q.error?'transport':q.r?.reason??'no receipt';result.nativeReasons[r]=(result.nativeReasons[r]??0)+1;};
   const footAndPose=(q,s,req)=>{
    const foot=footProof(q.r,baseline),kin=kinematics(s,req,baseline,bones,hips,legs);
    if(foot.driftMm!==null)samples.footDrift.push(foot.driftMm);
    samples.hipDrift.push(kin.hipMm);samples.legDrift.push(kin.maxLegDriftMm);samples.wristError.push(kin.maxWristErrorMm);samples.lengthDrift.push(kin.maxLimbLengthMm);
    return{foot,kin};
   };
   const openRetreat=egress&&interruptAt===null;
   let retreatAt=null,clearanceIdentity=null,clearanceFrames=0,presentPath=null,heldEnvelope=null,presentSerial=0;
   const prismKeys=['xMin','xMax','y','zMin','zMax','thickness'];
   function validClearance(c){return retreatAt!==null&&now()-retreatAt<=4500&&now()<grant.expires&&c?.attempt===grant.revision&&c?.state===(openRetreat?'present':'absent')&&Number.isFinite(c.validUntil)&&now()<c.validUntil&&Number.isSafeInteger(c.attempt)&&Number.isSafeInteger(c.session)&&(!openRetreat||prismKeys.every(k=>Number.isFinite(c.region?.[k]))&&c.region.xMax>c.region.xMin&&c.region.zMax>c.region.zMin&&c.region.thickness>0);}
   function equalClearance(a,b){return validClearance(a)&&validClearance(b)&&a.attempt===b.attempt&&a.session===b.session&&(!openRetreat||prismKeys.every(k=>a.region[k]===b.region[k]));}
   async function clearance(){const c=await scene.readClearance();need(validClearance(c),'egress clearance missing, stale, or unexpected presence '+JSON.stringify(c));need(!clearanceIdentity||c.attempt===clearanceIdentity.attempt&&c.session===clearanceIdentity.session,'egress attempt identity changed');clearanceIdentity??={attempt:c.attempt,session:c.session};return c;}
   let touchStart=h.touches();
   async function withdraw(why,{shift=false}={}){
    if(retreat)return;
    retreat=true;retreatAt=now();result.releaseReason=why;
    flow.release(why);result.oldTargetAfterRelease=flow.state.targetId;
    // Exercise physical movement, invalidate the old grant through the same
    // locator, then either keep the actual selected obstacle present for a measured
    // exit or explicitly destroy this exact fixture. No old geometry is requested
    // as an egress goal, and no other HWND is inspected.
    if(shift&&fixtureOpen&&!(scene&&interruptAt!==null)){
     if(scene)await scene.shift();else await call('shift');const moved=await currentGeometry();
     if(scene)need(moved.data?.edge===null&&moved.data.physicalAbsent===false,'movement was mistaken for disappearance');accountGeometry(moved);const s=observe(moved);result.moved={phase:s.phase,contact:s.contact,edgeChanged:!sameGeometry(admittedGeometry,moved.data)};need(s.phase==='released'&&!s.contact,'moved native edge retained support');}
    else locator.release();
    target=null;geometryEpoch++;
    if(openRetreat&&shift){result.openDuringRetreat=true;return;}
    closing=Boolean(await cleanup());
    const gone=await currentGeometry();accountGeometry(gone);const s=observe(gone);result.closed={destroyed:closing,absent:gone.data?.edge===null&&(!scene||gone.data.physicalAbsent===true),phase:s.phase,contact:s.contact};
    need(result.closed.absent&&s.phase==='released'&&!s.contact,'closed own HWND retained support or destruction was unobserved');
   }
   try{
    // Refresh actual owned HWND observation; the y projection is evaluated
    // with THIS form/camera and its actual window size and DPI.
    if(scene){
     fixtureOpen=true;grant=await scene.begin({label,height,depth});need(grant&&Number.isSafeInteger(grant.revision)&&grant.expires>now(),'actual bubble did not grant a live attempt');
     revision=grant.revision;result.realExplicitSelection=true;result.naturalPlacement='unreachable';result.interruption=interruptAt===null?(openRetreat?'move, egress with open window, then close':'move, then close'):'close while reaching';
    }else{
     const created=await call('create');fixtureOpen=true;
     const g=created?.body?created:(await currentGeometry()).data,uv=h.project([0,height,depth.zMin]);
     need(uv?.length===2&&uv.every(x=>Number.isFinite(x)&&x>0&&x<1),'requested target outside native camera');
     await call('approach',[Math.round(uv[0]*g.body[2]),Math.round(uv[1]*g.body[3])],0);
     grant={id:'native-q-flow/'+label,revision:++revision,expires:now()+85000};
    }
    touchStart=h.touches();geometryEpoch++;
    let admission;
    for(let k=0;k<80;k++){const z=await currentGeometry();accountGeometry(z);admission=observe(z);if(admission.phase==='ready-to-plan'){admittedGeometry=z.data;target=admission.target;break;}if(admission.phase==='released')break;await sleep(24);}
    result.admission=admission?.phase??'missing';
    if(!target){failure('no stable admissible native geometry',admission?.reason);await withdraw(firstError);return result;}
    result.table={...target.table};clip.table={...target.table};result.geometry={edge:[...admittedGeometry.edge],body:[...admittedGeometry.body],scale:admittedGeometry.scale};
    for(let i=0;i<1100;i++){
     if(now()-started>77000){failure('scenario time budget');await withdraw(firstError);break;}
     const lap=now();if(egress&&retreat&&(lap-retreatAt>4500||lap>=grant.expires)){failure('bounded egress deadline exceeded');break;}if(prevTick!==null&&lap-prevTick>100&&!retreat){failure('live control interval stale',lap-prevTick);await withdraw(firstError);}
     const dt=prevTick===null?1/60:Math.min(.033333333333,Math.max(.001,(lap-prevTick)/1000));prevTick=lap;
     let releaseGeo=egress&&retreat?await clearance():null;
     const geom=releaseGeo?{data:{edge:null,physicalAbsent:releaseGeo.state==='absent'},stamp:now(),at:now()}:await currentGeometry();accountGeometry(geom);
     if(!retreat&&(!fresh(geom.stamp,geom.at,250)||!sameGeometry(admittedGeometry,geom.data)||h.touches()!==touchStart||now()>=grant.expires)){
      const s=observe(geom);failure('native geometry or grant changed before candidate',s.reason);await withdraw(firstError);continue;}
     if(retreat&&!releaseGeo&&(geom.data?.edge!==null||scene&&!geom.data?.physicalAbsent)){failure('present or unknown own window during local egress');break;}
     const prior=h.readDrawnSurface(visible);need(prior&&prior.id===visibleTicket.id&&prior.stamp===visibleTicket.stamp,'prior visible surface replaced');
     const present=releaseGeo?.state==='present';
     if(present){
      // The older approach core has already relinquished its target. This
      // separate path never consumes the old goal or acquires another grant.
      need(flow.state.phase==='egress'&&flow.state.targetId===null,'present clearance cannot be a reach target');
      if(!presentPath){
       need(heldEnvelope&&heldEnvelope.ticket.id===prior.id&&heldEnvelope.ticket.stamp===prior.stamp&&exactPayload(heldEnvelope.ticket,prior),'missing exact last visible arm envelope');
       const initial=armEnvelopeReceipt(heldEnvelope.receipt,prior,prior.id),region={...releaseGeo.region};
       const plannedAt=now(),envelope=initial&&measureShelfSlideEnvelope(asset,visible,prior,initial,region);
       const path=envelope&&createShelfEgressPath(asset,visible,region,envelope);
       need(path&&path.total<=3.5,'no physically bounded present-window egress path');
       result.presentEgress={planningMs:now()-plannedAt,plannedSeconds:path.total,region,initialEnvelope:initial,plannedEnvelope:envelope,depthGates:{},stages:{}};
       // CPU candidate planning may have consumed the original observation's
       // time budget. Obtain a fresh observation, never refresh its timestamp.
       const updated=await clearance();
       need(prismKeys.every(k=>updated.region[k]===region[k]),'clearance moved during present-window planning');
       need(h.readDrawnSurface(visible)?.id===prior.id&&h.readDrawnSurface(visible)?.stamp===prior.stamp,'visible source changed during egress planning');
       releaseGeo=updated;
       presentPath={path,region,elapsed:0,depth:{},lastVisibleId:prior.id};
      }else{
       need(prismKeys.every(k=>releaseGeo.region[k]===presentPath.region[k])&&presentPath.lastVisibleId===prior.id,'present obstacle or last visible pose changed');
      }
     }
     p=engine.step(dt);
     const commandStamp=now();const input={asset,basePose:p,dt,begin:revision,target:retreat?null:target,geometryEpoch,meshEpoch:prior.meshEpoch,grantGeneration:grant.revision,authorized:!retreat,interrupted:retreat,withdraw:retreat,frameId:prior.id+1,stamp:commandStamp,now:commandStamp,surfaceLayers:prior.surfaceLayers};
     let proposed;
     if(present){
      const candidate=presentPath.path.sample(p,Math.min(presentPath.path.total,presentPath.elapsed+dt),presentPath.depth);
      if(!candidate){failure('no locally feasible present-window egress candidate');break;}
      // No progress mutation here. Advance only after this same candidate is
      // swept, rechecked, rendered and observed against the unchanged edge.
      const req=Object.freeze({...candidate,stage:'egress',table:null,targetId:null,proposalId:++presentSerial,
       frameId:input.frameId,stamp:input.stamp,meshEpoch:input.meshEpoch,geometryEpoch:input.geometryEpoch,
       grantGeneration:input.grantGeneration,surfaceLayers:input.surfaceLayers});
      proposed={status:'pending',proposal:req};
     }else proposed=flow.propose(input);
     const req=proposed.proposal;
     if(proposed.status!=='pending'||!req){
      if(retreat&&flow.state.phase==='idle'){result.retired=true;result.phase='idle';break;}
      failure('no independently verifiable candidate',proposed.reason??proposed.frame?.reason??proposed.status);await withdraw(firstError);if(flow.state.phase==='idle'){result.retired=true;break;}continue;
     }
     if(retreat&&!(req.stage==='egress'&&req.targetId===null&&req.table===null)){failure('stale target reached local egress');break;}
     if(!retreat&&req.targetId!==target.id){failure('candidate target mismatch');await withdraw(firstError);continue;}
     const s=h.stageSurface(req.pose,visible),back=h.readDrawnSurface(visible);
     if(!s||!back||s.id!==req.frameId||back.id!==s.id+1||s.meshEpoch!==req.meshEpoch||s.surfaceLayers!==req.surfaceLayers||!exactWorld(s,req.world)||!exactPayload(prior,back)||s.stamp<req.stamp||!fresh(s.stamp,now())){
      failure('offscreen source or restoration mismatch',{expected:req.frameId,actual:s?.id??null,restored:back?.id??null,sourceAge:s?now()-s.stamp:null,restoredDifference:firstPayloadDifference(prior,back),matchingWorld:s?exactWorld(s,req.world):false,epochs:[req.meshEpoch,s?.meshEpoch],layers:[req.surfaceLayers,s?.surfaceLayers],sourceMinusCommand:(s?.stamp??0)-req.stamp});if(back)visibleTicket=back;
      const wasRetreat=retreat,trustedBack=back&&back.id>=prior.id&&exactPayload(prior,back)&&h.readDrawnSurface(visible)?.id===back.id;
      flow.release(firstError);await withdraw(firstError);
      if(trustedBack&&!wasRetreat)continue; // Unshown failed candidate: withdraw from the still-verifiable visible pose.
      break;
     }
     visibleTicket=back;
     const untouched=pixels&&label==='center'&&req.stage==='preflight'?pixels.take('center-before',{pose:visible,ticket:back,geometry:geom.data}):null;
     const prism=releaseGeo?.state==='present'?releaseGeo.region:retreat?emptyRegion:req.table;
     // The new swept test is for retreat while the moved window remains present.
     // Admission/approach retain their independently verified per-pose path; a verified destroyed window has no shelf to sweep.
     const q=await native(s,prism,releaseGeo?.state==='present'?prior:null);result.stagedProofs++;addNative(q,s);
     const swept=releaseGeo?.state==='present'&&q.exact&&q.r?.swept===true&&q.r?.sweptClear===true&&q.r?.interpolation==='linear-vertex'&&q.r?.fromPoseFrameId===prior.id&&q.r?.fromWeightFrameId===prior.id&&q.r?.evaluatedMask===3;
     if(releaseGeo?.state==='present'&&!swept){
      const reason=q.error??q.r?.reason, state=flow.state;
      // Private native negative fixture: recover the precise pair of submitted meshes.
      // No pixels, window handles, titles or conversation content are retained.
      const sparse=t=>t.morphs.map(m=>[m.mi,m.pi,m.upload,Array.from(m.weights.entries()).filter(([,w])=>w!==0)]);
      const fixture=['swept-vertex','swept-triangle'].includes(reason)?{shelfHull:{...prism},priorPose:visible,candidatePose:req.pose,priorEffective:sparse(prior),candidateEffective:sparse(s),phase:state.phase,near:state.near,far:state.far,lean:state.lean,stage:req.stage,meshEpoch:req.meshEpoch,sourceForm:'chibi',profile:h.certifiedModel}:null;
      failure('whole-mesh linear-vertex sweep unavailable or collision',{reason,from:prior.id,to:s.id,fixture});flow.release(firstError);break;
     }
     const freshClear=releaseGeo?await clearance():null;
     const current=freshClear?{data:{edge:null,physicalAbsent:freshClear.state==='absent'},stamp:now(),at:now()}:await currentGeometry();accountGeometry(current);
     const clock=now();samples.commandAge.push(clock-req.stamp);
     const geomOK=fresh(current.stamp,clock,250)&&(retreat?(releaseGeo?equalClearance(releaseGeo,freshClear):current.data?.edge===null&&(!scene||current.data.physicalAbsent)):sameGeometry(admittedGeometry,current.data)&&h.touches()===touchStart&&clock<grant.expires);
     if(!geomOK){if(!retreat)observe(current);failure('native geometry changed while proof in flight');flow.release(firstError);await withdraw(firstError);continue;}
     const still=h.readDrawnSurface(visible),sameRestore=still?.id===back.id&&still?.stamp===back.stamp;
     const checked=footAndPose(q,s,req);
     const end=now();
     const certificate=q.exact&&sameRestore&&fresh(req.stamp,end)&&fresh(s.stamp,end);
     const receipt={proposalId:req.proposalId,frameId:s.id,stamp:req.stamp,meshEpoch:s.meshEpoch,geometryEpoch:req.geometryEpoch,grantGeneration:req.grantGeneration,targetId:req.targetId,surfaceLayers:q.r?.evaluatedMask??0,triangleIntersections:certificate?q.r.triangleIntersections:null,verifiedInsideVertices:certificate?q.r.verifiedInsideVertices:null,footSupported:certificate&&checked.foot.supported,kinematicSafe:certificate&&checked.kin.safe,sides:certificate?q.r.sides:null};
     // Neither command nor source stamp is regenerated at return; the native
     // receipt's request/frame/weights/epoch and actual layer mask must agree.
     let resolved,presentEnvelope=null;
     if(present){
      presentEnvelope=armEnvelopeReceipt(q.r,s,s.id,prior);
      const behind=side=>presentEnvelope&&presentEnvelope[side].maxZ<prism.zMin-2e-6;
      const depthOK=(!req.needsDepth||behind(req.needsDepth))&&req.lowering.every(behind)&&sides.filter(k=>presentPath.depth[k]).every(behind);
      const exact=certificate&&swept&&checked.foot.supported&&checked.kin.safe&&presentEnvelope&&depthOK;
      if(!exact){failure('present-window egress depth or actual motion proof failed',{stage:req.stages,needsDepth:req.needsDepth,lowering:req.lowering,envelope:presentEnvelope,certificate});break;}
      resolved={status:'settled',proofAccepted:true,frame:{...req,phase:req.complete?'idle':'egress',
       near:req.stages.R==='rest'?0:1,far:req.stages.L==='rest'?0:1,contact:false,mayWitness:false}};
     }else resolved=flow.settle(receipt,{...input,now:end});
     if(resolved.status!=='settled'||!resolved.proofAccepted){
      const reason=!certificate?(q.error??(q.exact?'overdue source/command or replaced visible frame':q.r?.reason??'mismatched native echo')):!checked.foot.supported?'actual shoes moved':!checked.kin.safe?'joint/hip/knee or wrist target limit':resolved.frame?.reason??resolved.reason??'bilateral preflight/held band failed';
      failure(reason,{stage:req.stage,target:prism,sourceAgeMs:end-s.stamp,commandAgeMs:end-req.stamp,foot:q.r?.foot,sides:q.r?.sides,kinematics:checked.kin,frame:resolved.frame?.phase??resolved.status});
      if(!retreat)await withdraw(reason);else if(++noProgress>=3)break;
      if(flow.state.phase==='idle'){result.retired=true;break;}continue;
     }
     noProgress=0;const frame=resolved.frame;
     result.phases[frame.phase]=(result.phases[frame.phase]??0)+1;
     if(req.stage==='preflight'){
      // Endpoint stays in FBO: it is never rendered to the native window.
      need(frame.preflightVerified&&frame.near===0&&frame.far===0&&!frame.mayWitness&&!frame.contact,'endpoint preflight advanced displayed progress');
      result.preflightAccepted=true;observe(current);if(untouched)pixels.commit(untouched,{ticket:back,geometry:current.data,proof:true});
     }else{
      if(releaseGeo&&!equalClearance(releaseGeo,freshClear)){failure('clearance expired before visible draw');break;}
      const priorPose=visible,next=capture(frame.pose);
      if(!exactPayload(s,next)||!exactWorld(next,req.world)||next.id!==back.id+1){visibleTicket=capture(priorPose);failure('visible draw did not match accepted staged candidate');await withdraw(firstError);break;}
      if(releaseGeo){
       const drawnClear=await clearance();
       if(!equalClearance(releaseGeo,drawnClear)){visibleTicket=capture(priorPose);failure('clearance changed during visible draw');break;}
       clearanceFrames++;result.clearanceFrames=clearanceFrames;result.clearanceScope=releaseGeo.state;result.sweptFrames=(result.sweptFrames??0)+(swept?1:0);
      }
      visible=frame.pose;visibleTicket=next;result.applied++;
      if(present){
       // The gate comes from the exact staged draw whose effective weights,
       // matrices and current geometry were just matched to actual visibility.
       // Never promote a receipt for a rejected or undisplayed candidate.
       need(frame.elapsed>=presentPath.elapsed&&next.meshEpoch===prior.meshEpoch,'present egress commit identity changed');
       if(frame.needsDepth){
        const side=frame.needsDepth,v=presentEnvelope[side];
        const depth=Object.freeze({...v,nearEdge:prism.zMin,visibleFrameId:next.id});
        presentPath.depth[side]=depth;result.presentEgress.depthGates[side]=depth;
       }
       presentPath.elapsed=frame.elapsed;presentPath.lastVisibleId=next.id;
       const key=frame.stages.L+'/'+frame.stages.R;result.presentEgress.stages[key]=(result.presentEgress.stages[key]??0)+1;
       if(frame.complete){
        need(presentPath.elapsed>=presentPath.path.total-1e-6&&sides.every(k=>presentPath.depth[k])&&
         !visible.ownedForearmSupport&&!visible.ownedForearmEgress&&flow.state.targetId===null,
         'present egress lacks actual neutral completion');
        // The old pursuit was already revoked; discard it only after the
        // separately verified route has ACTUALLY returned to neutral. The next
        // scenario must establish its own new grant with the idle controller.
        flow=createOwnedForearmFlowAsync(asset);result.presentEgress.actualNeutralVisibleId=next.id;
       }
      }
      const atAbort=!retreat&&interruptAt!==null&&frame.phase==='approach'&&frame.near>=interruptAt;
      const pixelKey=retreat?(label==='center'&&frame.phase==='idle'?'center-settled':frame.phase==='egress'&&frame.far===0&&frame.near<=(label==='center'?.55:.055)?(label==='center'?'center-after':'higher-after-close'):null):atAbort?'higher-before-close':frame.phase==='held'&&result.visibleProofs>=2?'center-held':null;
      const copied=pixels&&pixelKey?pixels.take(pixelKey,{pose:visible,ticket:next,geometry:current.data}):null;
      if(copied&&retreat)pixels.commit(copied,{ticket:next,geometry:current.data,proof:certificate&&checked.foot.supported&&checked.kin.safe});
      clipStart??=next.stamp;const shown={ms:next.stamp-clipStart,stage:frame.phase,present:!retreat||!!(releaseGeo?.state==='present'),contact:false,frameId:next.id,pose:structuredClone(frame.pose)};clip.frames.push(shown);
      if(retreat)afterReleaseFrames++;
      const wrists=sides.map(s=>position(next,bones[s][2]));if(lastMeasure)samples.wristSteps.push(1000*Math.max(...wrists.map((w,j)=>norm(sub(w,lastMeasure[j])))));lastMeasure=wrists;
      if(!retreat){
       if(frame.phase==='held'){
        const rendered=await native(next,target.table);result.visibleProofs++;addNative(rendered,next);
        const realGeo=await currentGeometry();accountGeometry(realGeo);const verAt=now(),reRead=h.readDrawnSurface(visible);
        const equal=rendered.exact&&fresh(next.stamp,verAt)&&reRead?.id===next.id&&reRead?.stamp===next.stamp&&sameGeometry(admittedGeometry,realGeo.data)&&fresh(realGeo.stamp,verAt,250)&&h.touches()===touchStart&&verAt<grant.expires;
        const m=footAndPose(rendered,next,req);const witness=equal&&m.foot.supported&&m.kin.safe?{targetId:target.id,frameId:next.id,stamp:next.stamp,meshEpoch:next.meshEpoch,surfaceLayers:rendered.r.evaluatedMask,triangleIntersections:rendered.r.triangleIntersections,verifiedInsideVertices:rendered.r.verifiedInsideVertices,footSupported:m.foot.supported,sides:rendered.r.sides}:null;
        const state=observe(realGeo,next,witness);
        if(previousVisibleStamp!==null)samples.visibleGaps.push(next.stamp-previousVisibleStamp);previousVisibleStamp=next.stamp;
        if(witness){heldEnvelope={ticket:next,receipt:rendered.r};result.contactWitnesses++;result.lastVisible={id:next.id,stamp:next.stamp,sides:witness.sides,feet:rendered.r.foot,sourceAgeMs:now()-next.stamp,phase:state.phase};}
        if(state.contact&&copied)pixels.commit(copied,{ticket:next,geometry:realGeo.data,proof:!!witness,contact:true});
        if(state.contact){shown.contact=true;result.contact=true;result.firstContact??={id:next.id,elapsedMs:now()-started,phase:state.phase};stableSince??=next.stamp;}
        if(!equal||state.phase==='released'){failure('independent visible support proof unavailable',{reason:rendered.error??rendered.r?.reason,sourceAge:verAt-next.stamp,state:state.phase});await withdraw(firstError);}
        else if(state.contact&&next.stamp-stableSince>=120&&interruptAt===null){await withdraw(openRetreat?'held dwell completed; retire support and exit with moved window still open':'held dwell completed, shift and close',{shift:true});}
        else if(result.visibleProofs>=30&&!result.contact){failure('no fresh 120ms bilateral visible dwell',state.phase);await withdraw(firstError);}
       }else if(frame.phase==='egress'){failure('controller withdrew before visible support',frame.reason);await withdraw(firstError);}
       else{const state=observe(current);if(state.phase==='released'){failure('geometry lease released during approach',state.reason);await withdraw(firstError);}}
       if(!retreat&&atAbort){if(copied)pixels.commit(copied,{ticket:next,geometry:current.data,proof:certificate&&checked.foot.supported&&checked.kin.safe});result.interruptedAt={near:frame.near,far:frame.far,phase:frame.phase};await withdraw(scene?'mid-reach real conversation closure':'mid-reach native geometry shift',{shift:true});}
      }
      if(retreat&&frame.phase==='idle'){result.retired=true;if(egress)result.egressElapsedMs=now()-retreatAt;break;}
     }
     // Keep actual elapsed intervals, avoid forcing a simulated frame rate or
     // filling gaps with fabricated pose timestamps.
     if(now()-lap<16)await sleep(16-(now()-lap));
    }
    if(!retreat){failure('scenario did not withdraw');await withdraw(firstError);}
    if(openRetreat&&result.retired&&!firstError&&fixtureOpen){
      need(clearanceFrames===afterReleaseFrames&&result.sweptFrames===afterReleaseFrames&&afterReleaseFrames>0,'incomplete actual open-window swept egress');
      result.closedAfterIdle=flow.state.phase==='idle';closing=Boolean(await cleanup());const gone=await currentGeometry();const state=observe(gone);
      result.closed={destroyed:closing,absent:gone.data?.edge===null&&gone.data.physicalAbsent===true,phase:state.phase,contact:state.contact};
    }
    const released=result.oldTargetAfterRelease===null&&result.closed?.destroyed&&result.closed?.absent&&!result.closed?.contact;
    result.passed=!firstError&&result.preflightAccepted&&result.retired&&released&&(scene&&interruptAt!==null||result.moved?.phase==='released')&&result.applied>0&&afterReleaseFrames>0&&(interruptAt===null?result.contact:!!result.interruptedAt&&!result.contact);
    return result;
   }catch(e){failure(String(e));return result;}
   finally{
    result.cause=firstError;result.phase=flow.state.phase;result.retired=result.retired&&flow.state.phase==='idle';
    result.elapsedMs=now()-started;result.afterReleaseFrames=afterReleaseFrames;if(egress){result.egressElapsedMs??=retreatAt===null?null:now()-retreatAt;result.clearanceFrames=clearanceFrames;}
    result.metrics={ipcMs:stats(samples.ipc),sourceAgeMs:stats(samples.sourceAge),commandAgeMs:stats(samples.commandAge),kernelMs:stats(samples.kernel),geometryMs:stats(samples.geometry),geometryIntervalMs:stats(samples.intervals),visibleProofIntervalMs:stats(samples.visibleGaps),maxWristStepMm:maxOrNull(samples.wristSteps),maxFootDriftMm:maxOrNull(samples.footDrift),maxHipDriftMm:maxOrNull(samples.hipDrift),maxLegDriftMm:maxOrNull(samples.legDrift),maxWristErrorMm:maxOrNull(samples.wristError),maxLimbLengthDriftMm:maxOrNull(samples.lengthDrift)};
    if(fixtureOpen){try{await cleanup();}catch(e){result.cleanupError=String(e);result.passed=false;}}
    if(egress)try{await scene.disposeClearance();}catch(e){result.cleanupError=String(e);result.passed=false;}
   }
  }
  output.runs.push(await run('center',.496635, null));
  // Separate grant and genuine changed-height owned window. A partial reach
  // must retreat from its own current pose; never recreate a failed mesh or
  // retry a stale candidate under the old grant.
  if(output.runs[0].retired&&flow.state.phase==='idle')output.runs.push(await run('higher-interrupted',.501135,.28));
  output.passed=output.runs.length===2&&output.runs.every(x=>x.passed);
  if(output.passed){if(pixels)output.pixelWitness=await pixels.finish();output.poseTrace=trace;}
  output.phase=flow.state.phase;output.cause=output.runs.find(x=>!x.passed)?.cause??(output.passed?null:'complete dynamic acceptance not reached');
  return output;
 }catch(e){output.passed=false;output.cause=String(e);return output;}
 finally{if(fixtureOpen)try{await cleanup();}catch(e){output.cleanupError=String(e);output.passed=false;} if(scene)try{await scene.dispose();}catch(e){output.cleanupError=String(e);output.passed=false;}}
}
