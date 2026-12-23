import {evaluatePoseWorldMatrices,getAirBallArmBindings} from './pose_rotations.mjs';
import {footSkinSamples} from './sole_probe.mjs';
import {createOwnedForearmFlow} from './owned_forearm_flow.mjs';
import {ownDesk} from './own_desk.mjs';
export const deskModelSha='6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4';
export const deskTable=Object.freeze({xMin:-.14,xMax:.14,y:.4972590851824759,zMin:.14909,zMax:.28038,thickness:.025});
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
export function prepareDeskCandidate(asset,verifiedSha){
 if(verifiedSha!==deskModelSha||asset?.nodes?.length!==329||asset.skins?.length!==1)return null;
 const bones=getAirBallArmBindings(asset.nodes),hips=asset.nodes.findIndex(n=>n.name==='J_Bip_C_Hips'),legs=Object.fromEntries(sides.map(s=>[s,['UpperLeg','LowerLeg','Foot'].map(n=>asset.nodes.findIndex(q=>q.name==='J_Bip_'+s+'_'+n))]));
 if(!bones||hips<0||Object.values(legs).flat().some(i=>i<0))return null;
 const foot=footSkinSamples(asset,Object.fromEntries(sides.map(s=>[s,legs[s][2]]))),samples=prepareSamples(asset,bones),geo=freeze(ownDesk(deskTable));
 if(sides.some(s=>!foot[s].length||samples[s].length<4))return null;
 let baseline=null;
 function measure(world){
  const feet={},bands={};let clear=true;
  for(const s of sides){
   const arm=bones[s].map(j=>pos(world,j)),axis=sub(arm[2],arm[1]),D=norm(axis),unit=axis.map(x=>x/D),ts=[];let minGap=Infinity,footY=Infinity;
   for(const terms of foot[s]){const p=point(terms,world);footY=Math.min(footY,p[1]);if(geo.pieces.some(g=>inBounds(p,g.bounds)))clear=false;}feet[s]=footY;
   for(const terms of samples[s]){const p=point(terms,world);if(geo.pieces.some(g=>inBounds(p,g.bounds)))clear=false;
    const b=geo.contactBounds,k=dot(sub(p,arm[1]),unit)/D,gap=p[1]-b.y;
    if(k>=.04&&k<=.85&&p[0]>=b.xMin&&p[0]<=b.xMax&&p[2]>=b.zMin&&p[2]<=b.zMax&&gap>=-.0003&&gap<=.0035){ts.push(k);minGap=Math.min(minGap,gap);}
   }
   const tilt=deg(Math.asin(Math.min(1,Math.abs(unit[1]))));
   bands[s]={near:ts.length,span:ts.length?Math.max(...ts)-Math.min(...ts):0,minGapMm:minGap*1000,tilt,valid:broad(ts)&&tilt<=8};
  }
  return{feet,bands,clear};
 }
 function establish(p){if(!rest(p))return false;const w=evaluatePoseWorldMatrices(asset.nodes,p),q=measure(w);if(!q.clear||sides.some(s=>!Number.isFinite(q.feet[s])||Math.abs(q.feet[s])>.03))return false;baseline={w,q};return true;}
 function validate(req){
  if(!baseline||!rest(req.basePose)||!req.world)return{safe:false,reason:'desk support unavailable'};
  const w=req.world,q=measure(w),b=baseline.w;let limits=norm(sub(pos(w,hips),pos(b,hips)))<=.001;
  for(const s of sides){
   const [S,E,W]=bones[s].map(i=>pos(w,i)),[s0,e0,w0]=bones[s].map(i=>pos(b,i)),u=sub(E,S),v=sub(W,E),U=norm(u),D=norm(v);
   const elbow=deg(Math.acos(Math.max(-1,Math.min(1,dot(u,v)/(U*D))))),upper=deg(Math.acos(Math.max(-1,Math.min(1,-u[1]/U))));
   limits&&=Number.isFinite(elbow+upper)&&U>.03&&D>.03&&elbow<=125&&upper<=80&&W[1]-S[1]<=.025&&Math.abs(U-norm(sub(e0,s0)))<=.001&&Math.abs(D-norm(sub(w0,e0)))<=.001&&legs[s].every(j=>norm(sub(pos(w,j),pos(b,j)))<=.001)&&Math.abs(q.feet[s]-baseline.q.feet[s])<=.001;
   if(req.arms?.[s]?.active)limits&&=norm(sub(W,req.arms[s].target))<=.002;
  }
  return{safe:limits&&q.clear,bothSupported:limits&&q.clear&&sides.every(s=>q.bands[s].valid),sampleWitness:q,reason:limits&&q.clear?undefined:'sampled body/limb/foot guard rejected'};
 }
 let worldEpoch=0,flow=null,active=false,withdrawing=false,dwell=null,contact=false,lastPose=null,lastAccepted=null;
 function start(p){if(active||!establish(p))return false;worldEpoch++;flow=createOwnedForearmFlow(asset,{validatePose:validate});active=true;withdrawing=false;dwell=null;contact=false;lastPose=lastAccepted=p;return true;}
 function hide(){if(active)flow.release('hidden');active=false;withdrawing=false;dwell=null;contact=false;lastPose=lastAccepted=null;baseline=null;}
 function release(reason='dismiss'){if(active){withdrawing=true;dwell=null;contact=false;flow.release(reason);}}
 function step(base,dt,allowed=true){
  if(!active)return {pose:base,desk:null,contact:false};
  if(!allowed||!rest(base))release('interrupted');
  // Keep the last validated stance as the base during egress; never jump to conflicting activity.
  // Keep the grounded stance and garment identity fixed; blinking and mouth continue on their live, hand-decoupled channels.
  const stance=lastPose??base;
  const face={...stance.blendShapes};for(const k of ['blink','jawOpen'])if(Number.isFinite(base?.blendShapes?.[k]))face[k]=base.blendShapes[k];
  const p={...stance,blendShapes:face},frame=flow.step({asset,basePose:p,dt,begin:worldEpoch,target:withdrawing?null:{id:worldEpoch,table:deskTable},geometryEpoch:worldEpoch,meshEpoch:1,grantGeneration:worldEpoch,authorized:!withdrawing,withdraw:withdrawing,interrupted:withdrawing});
  if(!frame?.pose||frame.guardRejected||frame.reason&&frame.phase==='idle'){active=false;contact=false;return{pose:lastAccepted,desk:null,contact:false,failed:true,failedReason:frame?.reason??(frame?.guardRejected?'sample guard rejected':'no pose')};}
  if(frame.phase==='idle'){active=false;contact=false;return{pose:frame.pose,desk:null,contact:false};}
  lastAccepted=frame.pose;const q=frame.verification?.sampleWitness??null;if(!withdrawing&&frame.phase==='held'&&q?.clear&&sides.every(s=>q.bands[s].valid)){
   dwell=(dwell??0)+Math.min(dt,.0333333);contact=dwell>=.12;
  }else{dwell=null;contact=false;}
  return{pose:frame.pose,desk:geo,contact,phase:frame.phase,sampleWitness:q};
 }
 return {start,step,release,hide,geometry:geo,sampleCounts:Object.fromEntries(sides.map(s=>[s,samples[s].length])),measure,validate,get active(){return active;},get contact(){return contact;}};
}
