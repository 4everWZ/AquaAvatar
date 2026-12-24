import {evaluatePoseWorldMatrices,getAirBallArmBindings} from './pose_rotations.mjs';
import {footSkinSamples} from './sole_probe.mjs';
import {createOwnedForearmFlow} from './owned_forearm_flow.mjs';
import {ownDesk} from './own_desk.mjs';
import {createMatureDeskFlow} from './mature_desk_flow.mjs';
export const deskModelSha='6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4';
// Independent fixed combined Q study: no default admission; caller must bind actual bytes.
export const combinedDeskModelSha='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d';
export const deskTable=Object.freeze({xMin:-.14,xMax:.14,y:.4972590851824759,zMin:.14909,zMax:.28038,thickness:.025});
// Exact inspected original Mature r18 source and fixed grounded geometry.
// Explicit profile opt-in: its separate anatomical analysis and original
// folded-finger boundary remain documented; this is a sampled runtime witness.
export const matureDeskModelSha='95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe';
export const matureDeskTable=Object.freeze({xMin:.031197124719619745,xMax:.23119712471961976,y:1.0993109901527904,zMin:.1895005599648387,zMax:.34784871101379394,thickness:.025});
const matureScale=1.4749309222290998;
const matureSledSpans=Object.freeze([Object.freeze([.20590219011647426,.3526510410163912]),Object.freeze([.15926349179997284,.3526510410163912])]);
const sides=['L','R'],norm=a=>Math.hypot(...a),sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),pos=(w,j)=>Array.from(w[j].slice(12,15)),deg=x=>x*180/Math.PI;
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){for(const x of Object.values(o))freeze(x);Object.freeze(o);}return o;};
const point=(terms,world)=>{const p=[0,0,0];for(const [j,x,y,z,w] of terms){const m=world[j];for(let i=0;i<3;i++)p[i]+=m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12]*w;}return p;};
const inBounds=(p,b)=>p[0]>b.xMin&&p[0]<b.xMax&&p[1]>b.y-b.thickness&&p[1]<b.y-.0003&&p[2]>b.zMin&&p[2]<b.zMax;
const rest=p=>p?.locomotion==='ground'&&norm(p.rootVelocity??[Infinity])<.03&&!p.toyReach&&Math.abs(p.rootYaw??Infinity)<.18&&!p.caudalElastic&&Math.max(...['read','eat','nap','seated'].map(k=>Number(p.activityPose?.[k]??0)))<.01;
function prepareSamples(asset,bones){
 const skin=asset.skins[0],out={L:[],R:[]};
 for(const mesh of asset.meshes)for(const p of mesh.primitives){
  if(!p.joints||!p.weights)continue;
  for(const i of p.idx?new Set(p.idx):Array.from({length:p.pos.length/3},(_,i)=>i)){
   let total=0,L=0,R=0;for(let k=0;k<4;k++){const j=p.joints[4*i+k],w=p.weights[4*i+k];total+=w;if(skin.joints[j]===bones.L[1])L+=w;if(skin.joints[j]===bones.R[1])R+=w;}
   if(total<=.001||Math.max(L,R)/total<.65)continue;
   // Admit only truly morph-invariant position samples. No approximation based on weights.
   if(p.targets?.some(t=>t.posDelta&&[0,1,2].some(k=>t.posDelta[3*i+k]!==0)))continue;
   const terms=[],[x,y,z]=p.pos.subarray(i*3,i*3+3);
   for(let k=0;k<4;k++){const j=p.joints[4*i+k],w=p.weights[4*i+k]/total;if(!w)continue;const m=skin.ibms[j];terms.push([skin.joints[j],(m[0]*x+m[4]*y+m[8]*z+m[12])*w,(m[1]*x+m[5]*y+m[9]*z+m[13])*w,(m[2]*x+m[6]*y+m[10]*z+m[14])*w,w]);}
   if(L/total>=.65)out.L.push(terms);if(R/total>=.65)out.R.push(terms);
  }
 }
 return out;
}
const broad=t=>{const p=t.filter(x=>x<=.35),q=t.filter(x=>x>=.50);return t.length>=4&&Math.max(...t)-Math.min(...t)>=1/3&&p.length>=2&&q.length>=2&&Math.max(...p)-Math.min(...p)>=.025&&Math.max(...q)-Math.min(...q)>=.025;};
// Ground contact polygon of the actual two sleds (Mature profile). The existing
// Q world and bilateral sample guard retain their original behavior.
function supportPolygon(geo){
 const p=geo.pieces.filter(q=>q.id.startsWith('sled')).flatMap(q=>{const b=q.bounds;return [[b.xMin,b.zMin],[b.xMin,b.zMax],[b.xMax,b.zMin],[b.xMax,b.zMax]];}).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const cross=(a,b,v)=>(b[0]-a[0])*(v[1]-a[1])-(b[1]-a[1])*(v[0]-a[0]);
 const l=[],h=[];for(const i of p){while(l.length>=2&&cross(l.at(-2),l.at(-1),i)<=0)l.pop();l.push(i);}
 for(const i of p.slice().reverse()){while(h.length>=2&&cross(h.at(-2),h.at(-1),i)<=0)h.pop();h.push(i);}
 return [...l.slice(0,-1),...h.slice(0,-1)];
}
const margin=(poly,p)=>Math.min(...poly.map((a,i)=>{const b=poly[(i+1)%poly.length],dx=b[0]-a[0],dz=b[1]-a[1];return (dx*(p[2]-a[1])-dz*(p[0]-a[0]))/Math.hypot(dx,dz);}));
export function prepareDeskCandidate(asset,verifiedSha,opts={}){
 if(opts?.combinedTrial===true&&(verifiedSha!==combinedDeskModelSha||opts?.matureTrial===true))return null;
 const mature=opts?.matureTrial===true&&verifiedSha===matureDeskModelSha&&asset?.nodes?.length===331;
 const combined=opts?.combinedTrial===true&&verifiedSha===combinedDeskModelSha&&asset?.nodes?.length===329&&asset.seatedRear?.surfaces?.size===24;
 const chibi=(verifiedSha===deskModelSha&&asset?.nodes?.length===329)||combined;
 if((!mature&&!chibi)||asset.skins?.length!==1)return null;
 const profile=mature?'mature_single_arm':combined?'q_combined_dual_arm':'q_repaired_dual_arm',table=mature?matureDeskTable:deskTable;
 const bones=getAirBallArmBindings(asset.nodes),hips=asset.nodes.findIndex(n=>n.name===(mature?'hips':'J_Bip_C_Hips')),legs=Object.fromEntries(sides.map(s=>[s,(mature?['upper_leg','lower_leg','foot']:['UpperLeg','LowerLeg','Foot']).map(n=>asset.nodes.findIndex(q=>q.name===(mature?n+'.'+(s==='L'?'R':'L'):'J_Bip_'+s+'_'+n)))]));
 if(!bones||hips<0||Object.values(legs).flat().some(i=>i<0))return null;
 if(mature&&(bones.L.join(',')!=='226,225,224'||bones.R.join(',')!=='207,206,205'||asset.skins[0].joints.length!==240))return null;
 const foot=footSkinSamples(asset,Object.fromEntries(sides.map(s=>[s,legs[s][2]])),mature?m=>/Patent shoes/i.test(m.name):undefined),samples=prepareSamples(asset,bones),
  geo=freeze(mature?ownDesk(table,'rear-cantilever',matureScale,matureSledSpans):ownDesk(table)),poly=mature&&geo?supportPolygon(geo):null;
 if(!geo||mature&&poly.length<4)return null;
 if(sides.some(s=>!foot[s].length||samples[s].length<4))return null;
 let baseline=null;
 function measure(world){
  const feet={},bands={};let clear=true;
  for(const s of sides){
   const arm=bones[s].map(j=>pos(world,j)),axis=sub(arm[2],arm[1]),D=norm(axis),unit=mature?axis.map(x=>x*(1/Math.max(1e-10,D))):axis.map(x=>x/D),ts=[],points=[];let minGap=Infinity,footY=Infinity;
   for(const terms of foot[s]){const p=point(terms,world);footY=Math.min(footY,p[1]);if(geo.pieces.some(g=>inBounds(p,g.bounds)))clear=false;}feet[s]=footY;
   for(const terms of samples[s]){const p=point(terms,world);if(geo.pieces.some(g=>inBounds(p,g.bounds)))clear=false;
    const b=geo.contactBounds,k=dot(sub(p,arm[1]),unit)/D,gap=p[1]-b.y;
    if(k>=.04&&k<=.85&&p[0]>=b.xMin&&p[0]<=b.xMax&&p[2]>=b.zMin&&p[2]<=b.zMax&&gap>=-.0003&&gap<=.0035){ts.push(k);if(mature)points.push(p);minGap=Math.min(minGap,gap);}
   }
   const tilt=deg(Math.asin(Math.min(1,Math.abs(unit[1]))));
   const stability=mature?(points.length?Math.min(...points.map(p=>margin(poly,p))):-Infinity):0;
   bands[s]={near:ts.length,span:ts.length?Math.max(...ts)-Math.min(...ts):0,minGapMm:minGap*1000,tilt,valid:broad(ts)&&tilt<=8&&(!mature||stability>=0)};
   if(mature)Object.assign(bands[s],{stabilityMarginMm:stability*1000,nearPoints:points,longitudinal:ts});
  }
  return{feet,bands,clear};
 }
 const supported=q=>Boolean(q?.clear&&(mature?q.bands.R.valid&&!q.bands.L.valid:sides.every(s=>q.bands[s].valid)));
 function establish(p){if(!rest(p))return false;const w=evaluatePoseWorldMatrices(asset.nodes,p),q=measure(w);if(!q.clear||sides.some(s=>!Number.isFinite(q.feet[s])||Math.abs(q.feet[s])>.03))return false;baseline={w,q};return true;}
 function validate(req){
  if(!baseline||!rest(req.basePose)||!req.world)return{safe:false,reason:'desk support unavailable'};
  const w=req.world,q=measure(w),b=baseline.w;
  const raw=mature?Object.fromEntries(Object.entries(req.pose??req.basePose).filter(([k])=>k!=='ownedForearmSupport'&&k!=='ownedForearmEgress')):null,natural=mature?evaluatePoseWorldMatrices(asset.nodes,raw):null;
  let limits=norm(sub(pos(w,hips),pos(b,hips)))<=.001;
  for(const s of sides){
   const [S,E,W]=bones[s].map(i=>pos(w,i)),[s0,e0,w0]=bones[s].map(i=>pos(b,i)),u=sub(E,S),v=sub(W,E),U=norm(u),D=norm(v);
   const elbow=deg(Math.acos(Math.max(-1,Math.min(1,dot(u,v)/(U*D))))),upper=deg(Math.acos(Math.max(-1,Math.min(1,-u[1]/U))));
   limits&&=Number.isFinite(elbow+upper)&&U>.03&&D>.03&&elbow<=125&&upper<=80&&W[1]-S[1]<=.025&&Math.abs(U-norm(sub(e0,s0)))<=.001&&Math.abs(D-norm(sub(w0,e0)))<=.001&&legs[s].every(j=>norm(sub(pos(w,j),pos(b,j)))<=.001)&&Math.abs(q.feet[s]-baseline.q.feet[s])<=.001;
   if(req.arms?.[s]?.active)limits&&=norm(sub(W,req.arms[s].target))<=.002;
   else if(mature&&s==='L')limits&&=bones.L.every(i=>norm(sub(pos(w,i),pos(natural,i)))<=.001);
  }
  const safe=limits&&q.clear,result={safe,bothSupported:!mature&&limits&&supported(q),sampleWitness:q,reason:safe?undefined:'sampled body/limb/foot guard rejected'};
  if(mature)result.supported=limits&&supported(q);
  return result;
 }
 let worldEpoch=0,flow=null,active=false,withdrawing=false,dwell=null,contact=false,lastPose=null,lastAccepted=null;
 function start(p){if(active||!establish(p))return false;worldEpoch++;flow=mature?createMatureDeskFlow(asset,{bones,table,validatePose:validate}):createOwnedForearmFlow(asset,{validatePose:validate});active=true;withdrawing=false;dwell=null;contact=false;lastPose=lastAccepted=p;return true;}
 function hide(){if(active)flow.release('hidden');active=false;withdrawing=false;dwell=null;contact=false;lastPose=lastAccepted=null;baseline=null;}
 function release(reason='dismiss'){if(active){withdrawing=true;dwell=null;contact=false;flow.release(reason);}}
 function step(base,dt,allowed=true){
  if(!active)return {pose:base,desk:null,contact:false};
  if(!allowed||!rest(base))release('interrupted');
  // Keep the last validated stance as the base during egress; never jump to conflicting activity.
  // Keep the grounded stance and garment identity fixed; blinking and mouth continue on their live, hand-decoupled channels.
  const stance=lastPose??base;
  const face={...stance.blendShapes};for(const k of ['blink','jawOpen'])if(Number.isFinite(base?.blendShapes?.[k]))face[k]=base.blendShapes[k];
  const p={...stance,blendShapes:face},frame=flow.step({asset,basePose:p,dt,begin:worldEpoch,target:withdrawing?null:{id:worldEpoch,table},geometryEpoch:worldEpoch,meshEpoch:1,grantGeneration:worldEpoch,authorized:!withdrawing,withdraw:withdrawing,interrupted:withdrawing});
  if(!frame?.pose||frame.guardRejected||frame.reason&&frame.phase==='idle'){
   active=false;contact=false;
   const failed={pose:lastAccepted,desk:null,contact:false,failed:true,failedReason:frame?.reason??(frame?.guardRejected?'sample guard rejected':'no pose')};
   return mature?{...failed,preflight:frame?.preflight,failedCandidate:frame?.failedCandidate,sampleWitness:frame?.verification?.sampleWitness}:failed;
  }
  if(frame.phase==='idle'){active=false;contact=false;return{pose:frame.pose,desk:null,contact:false,...(mature?{phase:'idle',preflight:frame.preflight}:{})};}
  lastAccepted=frame.pose;const q=frame.verification?.sampleWitness??null;if(!withdrawing&&frame.phase==='held'&&supported(q)){
   dwell=(dwell??0)+Math.min(dt,mature ? .033333333333 : .0333333);contact=dwell>=.12;
  }else{dwell=null;contact=false;}
  return{pose:frame.pose,desk:geo,contact,phase:frame.phase,sampleWitness:q,...(mature?{stage:frame.stage,preflight:frame.preflight,progress:frame.progress}:{})};
 }
 return {profile,start,step,release,hide,geometry:geo,sampleCounts:Object.fromEntries(sides.map(s=>[s,samples[s].length])),measure,validate,get active(){return active;},get contact(){return contact;}};
}
