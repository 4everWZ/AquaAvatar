/** Local Q forearm approach/withdraw. No HWND, no permissions, no contact
 * claim. The caller converts its current owned geometry into a finite table
 * and supplies a fresh frame validator; only actual host witnesses may commit
 * support. All joints, radii and current shoulders come from this loaded rig.
 */
import {evaluatePoseWorldMatrices,getAirBallArmBindings} from './pose_rotations.mjs';
import {rotationBetween,rotateVector} from './pose_math.mjs';

const sides=['L','R'],clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a+(b-a)*t,smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),mul=(a,k)=>a.map(x=>x*k),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),norm=a=>Math.hypot(...a),unit=a=>mul(a,1/Math.max(norm(a),1e-8)),mixDir=(a,b,t)=>unit(a.map((x,i)=>mix(x,b[i],t))),pos=(w,i)=>Array.from(w[i].slice(12,15));
const rotateY=(v,a)=>[v[0]*Math.cos(a)+v[2]*Math.sin(a),v[1],-v[0]*Math.sin(a)+v[2]*Math.cos(a)];
const finitePoint=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const tableKeys=['xMin','xMax','y','zMin','zMax','thickness'];
function validTable(t){return t&&tableKeys.every(k=>Number.isFinite(t[k]))&&t.xMax>t.xMin&&t.zMax>t.zMin&&t.thickness>0;}
function baseOnly(p){const {ownedForearmSupport,ownedForearmEgress,...q}=p;return q;}
function asLocalEgress(c){const q=c?.pose?.ownedForearmSupport;if(!q)return c;return {...c,pose:{...baseOnly(c.pose),ownedForearmEgress:{...q,authorized:false,stable:false,interrupted:true,egress:true,contact:false}}};}
function idle(p){return p?.locomotion==='ground'&&!p.toyReach&&finitePoint(p.rootVelocity??[0,0,0])&&norm(p.rootVelocity??[0,0,0])<.03&&Math.max(...['read','eat','nap','seated'].map(k=>Number(p.activityPose?.[k]??0)))<.01&&Number.isFinite(p.rootYaw)&&Math.abs(p.rootYaw)<.18;}
// Compact joint-space waypoints from the vetted outward-then-over corridor.
// They are dimensionless direction/phase seeds, never target positions or
// old matrices. Path speed depends on elapsed dt, not historical frame IDs.
const NEAR=[[0,0,0],[0,.1,1],[0,.6,1],[.7,1.3,1],[.8,1.3,1],[1,1.1,1],[1,1,0]];
const FAR=[[0,0,0],[0,.1,0],[0,.2,1],[0,.3,2],[0,.4,2],[.6,1,2],[1,1,2],[1,1.1,1],[1,1,0]];
function corridor(knots){
 const t=[0];for(let i=1;i<knots.length;i++){const d=sub(knots[i],knots[i-1]);t.push(t.at(-1)+norm([d[0],d[1],d[2]*Math.PI/6]));}
 return p=>{const u=clamp(p)*t.at(-1);let i=1;while(i<t.length-1&&u>t[i])i++;const f=(u-t[i-1])/(t[i]-t[i-1]);return knots[i-1].map((x,j)=>mix(x,knots[i][j],f));};
}
const pathNear=corridor(NEAR),pathFar=corridor(FAR);
const vertexPoint=(m,p)=>[0,1,2].map(k=>m[k]*p[0]+m[k+4]*p[1]+m[k+8]*p[2]+m[k+12]);

const rigSources=new WeakMap();
function rigSource(asset,epoch){
 const previous=rigSources.get(asset);
 if(previous?.epoch===epoch)return previous;
 if(asset.skins?.length!==1||!asset.nodes.some(n=>n.name==='J_Bip_C_Hips'))return null;
 const bones=getAirBallArmBindings(asset.nodes);if(!bones)return null;
 const skin=asset.skins[0],samples={L:[],R:[]};
 // Only collect actual referenced forearm-dominant vertices, once per
 // immutable rig epoch. No full geometry transform at each activity start.
 for(const mesh of asset.meshes)for(const p of mesh.primitives){
  if(!p.joints||!p.weights)continue;
  const used=p.idx?new Set(p.idx):new Set(Array.from({length:p.pos.length/3},(_,i)=>i));
  for(const i of used){
   let total=0,L=0,R=0;
   for(let k=0;k<4;k++){
    const j=p.joints[i*4+k],wt=p.weights[i*4+k];total+=wt;
    if(skin.joints[j]===bones.L[1])L+=wt;if(skin.joints[j]===bones.R[1])R+=wt;
   }
   if(total<.001||Math.max(L,R)/total<.65)continue;
   const terms=[];
   for(let k=0;k<4;k++){
    const j=p.joints[i*4+k],wt=p.weights[i*4+k];if(!wt)continue;
    terms.push([skin.joints[j],vertexPoint(skin.ibms[j],p.pos.subarray(i*3,i*3+3)),wt]);
   }
   if(L/total>=.65)samples.L.push({terms,total});
   if(R/total>=.65)samples.R.push({terms,total});
  }
 }
 const source={epoch,bones,samples};rigSources.set(asset,source);return source;
}
// Optional asset-load prewarm. All physical directions/radii still measured
// from the fresh pose at each activity start. A new mesh epoch rebuilds.
export function prepareOwnedForearmRig(asset,meshEpoch){
 return Number.isSafeInteger(meshEpoch)&&meshEpoch>=0&&Boolean(rigSource(asset,meshEpoch));
}
function calibrate(asset,pose,epoch){
 const source=rigSource(asset,epoch);if(!source)return null;
 const w=evaluatePoseWorldMatrices(asset.nodes,baseOnly(pose)),out={};
 for(const s of sides){
  const ids=source.bones[s],a=ids.map(i=>pos(w,i)),U=norm(sub(a[1],a[0])),D=norm(sub(a[2],a[1]));
  const axis=unit(sub(a[2],a[1])),q=rotationBetween(axis,[0,0,1]),radial=[];
  for(const sample of source.samples[s]){
   let v=[0,0,0];
   for(const [j,point,wt]of sample.terms)v=add(v,mul(vertexPoint(w[j],point),wt));
   v=mul(v,1/sample.total);const d=sub(v,a[1]),t=dot(d,axis);
   if(t>.045*D&&t<.76*D)radial.push(-rotateVector(q,sub(d,mul(axis,t)))[1]);
  }
  radial.sort((x,y)=>x-y);const radius=radial[Math.floor((radial.length-1)*.995)];
  if(!Number.isFinite(radius)||radius<=0||!Number.isFinite(U+D)||U<.03||D<.03)return null;
  out[s]={ids,U,D,radius};
 }
 return out;
}
function localGoal(s,a,table,hipX,cal,hover=0){
 const U=norm(sub(a[1],a[0])),D=norm(sub(a[2],a[1]));
 const center=(table.xMin+table.xMax)/2,dx=center-hipX+(s==='L'?-1:1)*.05*U;
 const dy=table.y+cal.radius+.0015+hover*cal.radius*.25-a[0][1],z2=U*U-dx*dx-dy*dy;
 if(z2<U*U*.08||Math.hypot(dx,dy)>=U||!Number.isFinite(z2))return null;
 const dir=unit([dx,dy,Math.sqrt(z2)]),elbow=add(a[0],mul(dir,U));
 // The real sleeve contact strip covers both proximal and distal thirds,
 // not simply the nearest elbow or wrist pivot.
 if(elbow[0]-cal.radius<table.xMin||elbow[0]+cal.radius>table.xMax||
    hover===0&&(elbow[2]+.20*D<table.zMin||elbow[2]+.75*D>table.zMax))return null;
 return dir;
}
const cloneTable=t=>Object.freeze(Object.fromEntries(tableKeys.map(k=>[k,t[k]])));
function stampTarget(input){
 const {target,geometryEpoch,meshEpoch,grantGeneration}=input;
 if(!target||!Number.isSafeInteger(target.id)||target.id<0||!validTable(target.table)||![geometryEpoch,meshEpoch,grantGeneration].every(x=>Number.isSafeInteger(x)&&x>=0))return null;
 return {id:target.id,geometryEpoch,meshEpoch,grantGeneration,table:cloneTable(target.table)};
}
function matches(a,b){return a&&b&&a.id===b.id&&a.geometryEpoch===b.geometryEpoch&&a.meshEpoch===b.meshEpoch&&a.grantGeneration===b.grantGeneration&&tableKeys.every(k=>a.table[k]===b.table[k]);}

function createFlowCore(asset) {
 let phase='idle',lease=null,cal=null,near=0,far=0,lean=0,lift=0,hover=1,frozen=null,last=null,consumed=-1,blockedGrant=-1,reason=null;
 const hips=asset.nodes.findIndex(n=>n.name==='J_Bip_C_Hips');
 const clear=()=>{phase='idle';lease=null;near=far=lean=lift=0;hover=1;frozen=null;last=null;reason=null;};
 const retreat=(why)=>{if(phase==='idle')return;if(phase!=='egress'){lift=0;if(lease)blockedGrant=Math.max(blockedGrant,lease.grantGeneration);}phase='egress';reason=why;lease=null;};
 function build(base,nn,ff,ll,t,withdraw=false,releaseLift=0,approachHover=0){
  const raw=baseOnly(base),fp={...raw,spinePitch:mix(Number(raw.spinePitch??0),.20,ll),chestPitch:mix(Number(raw.chestPitch??0),.25,ll),headPitch:mix(Number(raw.headPitch??0),-.20,ll)};
  if(nn===0&&ff===0&&ll===0)return {pose:raw,world:evaluatePoseWorldMatrices(asset.nodes,raw),arms:null,goalDirs:null};
  const w=evaluatePoseWorldMatrices(asset.nodes,fp),arms={},goalDirs={};
  for(const s of sides){
   const a=cal[s].ids.map(i=>pos(w,i)),S=a[0],U=norm(sub(a[1],a[0])),D=norm(sub(a[2],a[1]));
      let goal=withdraw&&frozen?rotateY(frozen[s],raw.rootYaw):localGoal(s,a,t,pos(w,hips)[0],cal[s],approachHover);
   if(goal&&withdraw&&releaseLift>0){
    // Lift along the local upper-arm circle before retracting. Clearance
    // scales to this arm; no old table height or translated target is read.
    const y=clamp(goal[1]+.06*releaseLift,-.96,.96);
    const k=Math.sqrt(1-y*y)/Math.max(1e-8,Math.hypot(goal[0],goal[2]));
    goal=[goal[0]*k,y,goal[2]*k];
   }
   if(!goal||!finitePoint(goal))return null;
   goalDirs[s]=rotateY(goal,-raw.rootYaw);
   const q=(s==='R'?pathNear:pathFar)(s==='R'?nn:ff),[alpha,beta,c]=q, yaw=(s==='L'?-1:1)*c*Math.PI/6;
   const u0=unit(sub(a[1],S)),v0=unit(sub(a[2],a[1])),u=rotateY(mixDir(u0,goal,alpha),yaw);
   const pitch0=Math.atan2(v0[2],-v0[1]),pitch=Math.min(115*Math.PI/180,pitch0+beta*(Math.PI/2-pitch0));
   const lat=v0[0]*(1-clamp(beta)),r=Math.sqrt(Math.max(0,1-lat*lat));
   const v=rotateY([lat,-r*Math.cos(pitch),r*Math.sin(pitch)],yaw),elbow=add(S,mul(u,U)),target=add(elbow,mul(v,D));
   arms[s]={elbow,target,active:(s==='R'?nn:ff)>0};
  }
  const req={arms,weight:1,authorized:!withdraw,stable:!withdraw,interrupted:withdraw,egress:withdraw,contact:false};
  const pose=withdraw?{...fp,ownedForearmEgress:req}:{...fp,ownedForearmSupport:req};
  return {pose,world:evaluatePoseWorldMatrices(asset.nodes,pose),arms,goalDirs};
 }
 function* check(c,base,stage,t){
  if(!c)return {safe:false,reason:'out-of-reach'};
  const q=yield {...c,basePose:base,stage,table:t,calibration:cal};
  return q?.safe===true?q:{safe:false,reason:q?.reason??'unverified pose'};
 }
 function result(c,extra={}){return {...c,phase,near,far,lean,lift,hover,reason,targetId:lease?.id??null,mayWitness:phase!=='egress'&&phase!=='idle'&&!!lease,contact:false,...extra};}
 function* stepPlan(input,splitPreflight=false){
  const {basePose:p,dt,authorized,interrupted,begin,withdraw}=input??{};
  if(!p||typeof p!=='object'){retreat('missing current pose');return {phase,pose:null,world:null,contact:false,mayWitness:false,reason:'missing current pose'};}
  const bare=baseOnly(p),fresh=stampTarget(input);
  if(input.asset!==undefined&&input.asset!==asset){retreat('model replacement');clear();return result({pose:bare,world:null,arms:null},{phase:'rebind-required',mayWitness:false,reason:'different asset; old solver is invalid'});}
  if(!idle(p)){retreat('conflicting activity');clear();return result({pose:bare,world:null,arms:null},{phase:'released-conflicting-activity',mayWitness:false,reason:'host must egress before other locomotion/pose'});}
  const validDt=Number.isFinite(dt)&&dt>=0&&dt<=.1;
  const h=validDt?Math.min(dt,.033333333333):0;
  if(phase==='idle'){
   if(!Number.isSafeInteger(begin)||begin<=consumed)return result({pose:bare,world:null,arms:null});
   consumed=begin;if(!authorized||interrupted||withdraw||!fresh||fresh.grantGeneration<=blockedGrant||!validDt)return result({pose:bare,world:null,arms:null},{reason:'not admitted'});
   cal=calibrate(asset,bare,fresh.meshEpoch);if(!cal||hips<0)return result({pose:bare,world:null,arms:null},{reason:'unsupported rig'});
   // Preflight current shoulder geometry, physical sleeve support, and the
   // actual finite target; no clamped unreachable points.
   const end=build(bare,1,1,1,fresh.table),ok=yield* check(end,bare,'preflight',fresh.table);
   if(!ok.safe||!ok.bothSupported)return result({pose:bare,world:null,arms:null},{reason:ok.reason??'no bilateral reachable support'});
   lease=fresh;phase='approach';last=build(bare,0,0,0,lease.table);frozen=null;
   if(splitPreflight)return result(last,{preflightVerified:true,mayWitness:false});
   // Hold an analytic full goal direction only once this real current pose
   // first admits a step. No storage of historical matrices or old target.
  }
  if(phase!=='egress'&&(!authorized||interrupted||withdraw||!validDt||!matches(lease,fresh)))retreat('target/permission changed');
  if(phase==='egress'&&!frozen){clear();return result({pose:bare,world:evaluatePoseWorldMatrices(asset.nodes,bare),arms:null});}
  let n=near,f=far,l=lean,releaseLift=lift,H=hover;
  const speed=.48;
  if(phase==='approach'){
   n=Math.min(1,n+h*speed);
   const upper=pathNear(n)[0];const wanted=n<1?.5*smooth(upper):1;
   l=Math.min(wanted,l+h*1.30);
   if(n>=1&&l>=.65)f=Math.min(1,f+h*speed);
  }else if(phase==='landing'){
   // Actual sleeve-radius clearance during reach; descend only after both
   // arms and torso have settled over the admitted table.
   H=Math.max(0,hover-4*h);
  }else if(phase==='egress'&&lift<1){
   releaseLift=Math.min(1,lift+6*h);
  }else if(phase==='egress'){
   f=Math.max(0,f-h*speed);
   if(f<=.48)n=Math.max(0,n-h*speed);
   const wanted=f>0?Math.max(.65,.5*smooth(pathNear(n)[0])):.5*smooth(pathNear(n)[0]);
   l=Math.max(Math.min(wanted,l),l-h*1.4);
   if(n===0&&f===0)l=Math.max(0,l-h*1.4);
  }
  const t=phase==='egress'?null:lease.table,c=build(bare,n,f,l,t,phase==='egress',releaseLift,phase==='egress'?0:H),ok=yield* check(c,bare,phase,t);
  if(!ok.safe||(phase==='held'&&!ok.bothSupported)){
   if(phase!=='egress')retreat(ok.reason??'physical guard rejected');
   // Candidate was NOT applied; do not send its target/witness. Next step
   // may follow the local egress from the last admitted state.
   return result(asLocalEgress(last)??{pose:bare,world:null,arms:null},{mayWitness:false,contact:false,guardRejected:true});
  }
  near=n;far=f;lean=l;lift=releaseLift;hover=H;last=c;
  if(phase!=='egress'&&c.goalDirs)frozen=c.goalDirs;
  if(phase==='approach'&&n===1&&f===1&&l===1)phase='landing';
  if(phase==='landing'&&H===0){
   if(ok.bothSupported)phase='held';else retreat('no bilateral support at landing');
  }
  if(phase==='egress'&&n===0&&f===0&&l===0){clear();return result(c,{verification:ok,mayWitness:false});}
  return result(c,{verification:ok,mayWitness:!!lease&&phase!=='egress'});
 }
 return {stepPlan,release:why=>retreat(why??'explicit withdraw'),snapshot:()=>({phase,near,far,lean,lift,hover,targetId:lease?.id??null,reason,contact:false,mayWitness:false})};
}


// Existing synchronous caller: same control path and validation order.
export function createOwnedForearmFlow(asset,{validatePose}){
 if(typeof validatePose!=='function')throw Error('Independent physical pose validator required');
 const core=createFlowCore(asset);
 function step(input){
  const run=core.stepPlan(input,false);let it=run.next();
  while(!it.done){let q;try{q=validatePose(it.value);}catch{q={safe:false,reason:'physical validator failed'};}it=run.next(q);}
  return it.value;
 }
 return {step,release:core.release,get phase(){return core.snapshot().phase;}};
}

const finiteId=x=>Number.isSafeInteger(x)&&x>=0;
const layerMask=x=>finiteId(x)&&x>=1&&x<=7&&(x&1)!==0;
const MAX_PROOF_AGE_MS=50;
function broadActual(s){
 if(!s||!Number.isFinite(s.near)||s.near<4||!Number.isFinite(s.span)||s.span<1/3||!Number.isFinite(s.minGap)||s.minGap<-.3||s.minGap>3.5||!Number.isFinite(s.tilt)||Math.abs(s.tilt)>8||!Array.isArray(s.longitudinal)||s.longitudinal.length<4)return false;
 let lo=Infinity,hi=-Infinity,pLo=Infinity,pHi=-Infinity,dLo=Infinity,dHi=-Infinity;
 for(const t of s.longitudinal){if(!Number.isFinite(t)||t<.04||t>.85)return false;lo=Math.min(lo,t);hi=Math.max(hi,t);if(t<=.35){pLo=Math.min(pLo,t);pHi=Math.max(pHi,t);}if(t>=.5){dLo=Math.min(dLo,t);dHi=Math.max(dHi,t);}}
 return hi-lo>=1/3&&pHi-pLo>=.025&&dHi-dLo>=.025;
}
function contextFor(input,asset){
 if(!input||input.asset!==asset||!finiteId(input.frameId)||!Number.isFinite(input.stamp)||!Number.isFinite(input.now)||input.stamp>input.now||input.now-input.stamp>MAX_PROOF_AGE_MS||
    !finiteId(input.meshEpoch)||!finiteId(input.geometryEpoch)||!finiteId(input.grantGeneration)||!layerMask(input.surfaceLayers))return null;
 return {asset,basePose:input.basePose,frameId:input.frameId,stamp:input.stamp,meshEpoch:input.meshEpoch,geometryEpoch:input.geometryEpoch,grantGeneration:input.grantGeneration,surfaceLayers:input.surfaceLayers,target:stampTarget(input),authorized:input.authorized===true&&!input.interrupted&&!input.withdraw};
}
// The actual candidate and physical packet share all identifiers. The kernel
// must echo the ticket from this dispatch, not attach a fresh ID to an old result.
function sameContext(a,b,stage){
 return a&&b&&a.asset===b.asset&&a.basePose===b.basePose&&a.frameId===b.frameId&&a.stamp===b.stamp&&a.meshEpoch===b.meshEpoch&&a.geometryEpoch===b.geometryEpoch&&a.grantGeneration===b.grantGeneration&&a.surfaceLayers===b.surfaceLayers&&
   (stage==='egress'||a.authorized&&b.authorized&&matches(a.target,b.target));
}
// Snapshot the small POSITION-driving frame payload, not model geometry.
// A host must not mutate the candidate after dispatch. Same JS reference
// and ticket alone cannot detect reuse of mutable matrix/morph buffers.
function physicalInput(req){
 return {world:req.world.map(m=>Array.from(m)),blend:{...req.pose.blendShapes},activity:{...req.pose.activityPose},locomotion:req.pose.locomotion,rootYaw:req.pose.rootYaw,
  offsetProfile:req.pose.caudalElastic};
}
function samePhysical(req,s){
 const equalFields=(a,b)=>{a=a??{};return Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>Object.is(a[k],v));};
 return req.world.length===s.world.length&&req.world.every((m,j)=>m.length===s.world[j].length&&m.every((x,i)=>Number.isFinite(x)&&x===s.world[j][i]))
   &&equalFields(req.pose.blendShapes,s.blend)&&equalFields(req.pose.activityPose,s.activity)&&Object.is(req.pose.locomotion,s.locomotion)&&Object.is(req.pose.rootYaw,s.rootYaw)&&req.pose.caudalElastic===s.offsetProfile;
}
function receiptMatches(req,w,now){
 return w&&w.proposalId===req.proposalId&&w.frameId===req.frameId&&w.stamp===req.stamp&&w.meshEpoch===req.meshEpoch&&w.geometryEpoch===req.geometryEpoch&&w.grantGeneration===req.grantGeneration&&w.targetId===req.targetId&&
   layerMask(w.surfaceLayers)&&(w.surfaceLayers&req.surfaceLayers)===req.surfaceLayers&&Number.isFinite(now)&&now>=w.stamp&&now-w.stamp<=MAX_PROOF_AGE_MS;
}
function measuredReceipt(req,w,now){
 if(!receiptMatches(req,w,now))return {safe:false,bothSupported:false,reason:'stale or mismatched candidate proof'};
 // Numeric mesh evidence plus candidate's measured feet/limb validity,
 // never a provisional safe flag or the previous renderer frame.
 const safe=w.triangleIntersections===0&&w.verifiedInsideVertices===0&&w.footSupported===true&&w.kinematicSafe===true;
 const bothSupported=safe&&sides.every(s=>broadActual(w.sides?.[s]));
 return {safe,bothSupported,reason:safe?undefined:'physical mesh or kinematic guard rejected',receipt:w};
}

/** One outstanding candidate at a time, for a real asynchronous mesh worker.
 * Input frameId/stamp are allocated by the host for this exact candidate.
 * A preflight is a separate proposal, and its endpoint is never applied.
 * Only a same-candidate fresh receipt may resume the generator/commit progress.
 * The calling host retains the last applied physical pose while awaiting proof.
 */
export function createOwnedForearmFlowAsync(asset){
 const core=createFlowCore(asset);
 let pending=null,serial=0,lastFrame=-1,lastStamp=-Infinity,blockedGrant=-1;
 const state=(status,extra={})=>({status,state:core.snapshot(),...extra});
 function cancel(why){
  if(pending){if(pending.req.stage!=='egress')blockedGrant=Math.max(blockedGrant,pending.req.grantGeneration);pending.run.return();pending=null;}
  core.release(why);
  return state('cancelled',{reason:why});
 }
 function propose(input){
  let ctx=contextFor(input,asset);
  if(pending){
   // Subsequent observations may revoke/replace a frame, never mutate the
   // in-flight candidate. Same still-valid ticket simply remains pending.
   if(ctx&&sameContext(pending.ctx,ctx,pending.req.stage)&&samePhysical(pending.req,pending.physical))return state('pending',{proposal:pending.req});
   cancel('pending candidate superseded or revoked');
  }
  if(input?.asset!==asset){core.release('asset replacement');if(!input?.asset)return state('cancelled',{reason:'asset identity required'});const run=core.stepPlan(input,true),r=run.next();return state('settled',{frame:r.done?r.value:null});}
  if(!ctx||ctx.frameId<=lastFrame||ctx.stamp<lastStamp){
   core.release('stale or missing candidate observation');return state('cancelled',{reason:'fresh unique candidate frame required'});
  }
  const effective=ctx.grantGeneration<=blockedGrant?{...input,authorized:false}:input;
  const run=core.stepPlan(effective,true),n=run.next();
  if(n.done)return state('settled',{frame:n.value});
  // The exact candidate world and pose are the data sent to the physical
  // kernel; the worker must use these, not recompute another frame.
  const c=n.value,stage=c.stage,targetId=stage==='egress'?null:ctx.target?.id;
  const req=Object.freeze({...c,proposalId:++serial,frameId:ctx.frameId,stamp:ctx.stamp,meshEpoch:ctx.meshEpoch,geometryEpoch:ctx.geometryEpoch,grantGeneration:ctx.grantGeneration,surfaceLayers:ctx.surfaceLayers,targetId});
  lastFrame=ctx.frameId;lastStamp=ctx.stamp;pending={run,req,ctx,physical:physicalInput(req)};
  return state('pending',{proposal:req});
 }
 function settle(receipt,current){
  if(!pending)return state('ignored',{reason:'no pending candidate'});
  const ctx=contextFor(current,asset),p=pending;
  if(!ctx||!sameContext(p.ctx,ctx,p.req.stage))return cancel('proof expired, moved, interrupted, or source frame replaced');
  if(!samePhysical(p.req,p.physical))return cancel('candidate POSITION inputs changed after dispatch');
  if(receipt?.proposalId!==p.req.proposalId)return state('ignored',{reason:'not the current candidate',proposal:p.req});
  // Same ID with wrong frame/layers/epochs is a rejected proof. The
  // generator handles safe failure and local retreat, without advancement.
  const q=measuredReceipt(p.req,receipt,current.now);pending=null;
  if(!q.safe&&p.req.stage!=='egress')blockedGrant=Math.max(blockedGrant,p.req.grantGeneration);
  const next=p.run.next(q);
  if(!next.done){p.run.return();core.release('unexpected extra proof');return state('cancelled',{reason:'one proof per asynchronously proposed epoch'});}
  return state('settled',{frame:next.value,proofAccepted:q.safe&&!next.value?.guardRejected&&(p.req.stage!=='preflight'||q.bothSupported),reason:q.reason});
 }
 function expire(current){
  if(!pending)return state('ready');
  const ctx=contextFor(current,asset);return ctx&&sameContext(pending.ctx,ctx,pending.req.stage)&&samePhysical(pending.req,pending.physical)?state('pending',{proposal:pending.req}):cancel('pending proof expired or no longer authorized');
 }
 return {propose,settle,expire,release:why=>cancel(why??'explicit release'),get state(){return core.snapshot();}};
}
