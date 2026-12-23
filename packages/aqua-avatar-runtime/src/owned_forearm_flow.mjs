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

function calibrate(asset,pose){
 if(asset.skins?.length!==1||!asset.nodes.some(n=>n.name==='J_Bip_C_Hips'))return null;
 const bones=getAirBallArmBindings(asset.nodes);if(!bones)return null;
 const w=evaluatePoseWorldMatrices(asset.nodes,baseOnly(pose)),skin=asset.skins[0];
 const out={};for(const s of sides){
  const ids=bones[s],a=ids.map(i=>pos(w,i)),U=norm(sub(a[1],a[0])),D=norm(sub(a[2],a[1]));
  const axis=unit(sub(a[2],a[1])),q=rotationBetween(axis,[0,0,1]),radial=[];
  for(const mesh of asset.meshes)for(const p of mesh.primitives){
   if(!p.joints||!p.weights)continue;
   const used=p.idx?new Set(p.idx):new Set(Array.from({length:p.pos.length/3},(_,i)=>i));
   for(const i of used){
    let total=0,fore=0,v=[0,0,0];
    for(let k=0;k<4;k++){
     const j=p.joints[i*4+k],wt=p.weights[i*4+k];if(!wt)continue;
     total+=wt;if(skin.joints[j]===ids[1])fore+=wt;
     v=add(v,mul(vertexPoint(w[skin.joints[j]],vertexPoint(skin.ibms[j],p.pos.subarray(i*3,i*3+3))),wt));
    }
    if(total<.001||fore/total<.65)continue;
    v=mul(v,1/total);const d=sub(v,a[1]),t=dot(d,axis);
    if(t>.045*D&&t<.76*D)radial.push(-rotateVector(q,sub(d,mul(axis,t)))[1]);
   }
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

export function createOwnedForearmFlow(asset,{validatePose}) {
 if(typeof validatePose!=='function')throw Error('Independent physical pose validator required');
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
 function check(c,base,stage,t){
  if(!c)return {safe:false,reason:'out-of-reach'};
  let q;try{q=validatePose({...c,basePose:base,stage,table:t,calibration:cal});}catch{return {safe:false,reason:'physical validator failed'};}
  return q?.safe===true?q:{safe:false,reason:q?.reason??'unverified pose'};
 }
 function result(c,extra={}){return {...c,phase,near,far,lean,lift,hover,reason,targetId:lease?.id??null,mayWitness:phase!=='egress'&&phase!=='idle'&&!!lease,contact:false,...extra};}
 function step(input){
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
   cal=calibrate(asset,bare);if(!cal||hips<0)return result({pose:bare,world:null,arms:null},{reason:'unsupported rig'});
   // Preflight current shoulder geometry, physical sleeve support, and the
   // actual finite target; no clamped unreachable points.
   const end=build(bare,1,1,1,fresh.table),ok=check(end,bare,'preflight',fresh.table);
   if(!ok.safe||!ok.bothSupported)return result({pose:bare,world:null,arms:null},{reason:ok.reason??'no bilateral reachable support'});
   lease=fresh;phase='approach';last=build(bare,0,0,0,lease.table);frozen=null;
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
  const t=phase==='egress'?null:lease.table,c=build(bare,n,f,l,t,phase==='egress',releaseLift,phase==='egress'?0:H),ok=check(c,bare,phase,t);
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
 return {step,release:why=>retreat(why??'explicit withdraw'),get phase(){return phase;}};
}
