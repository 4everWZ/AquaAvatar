/** The opt-in inspected Mature desk corridor. Pose proposals only: scene
 * authority, true rendered receipts, sampled surface and stance checks are
 * owned by the shared desk controller. No playback asset or host permission.
 */
import {evaluatePoseWorldMatrices} from './pose_rotations.mjs';
import {isForearmUnfoldSegment,interpolateForearmBend} from './forearm_bend_segment.mjs';
const norm=a=>Math.hypot(...a),sub=(a,b)=>a.map((x,i)=>x-b[i]),add=(a,b)=>a.map((x,i)=>x+b[i]),mul=(a,k)=>a.map(x=>x*k),dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0),unit=a=>mul(a,1/Math.max(1e-10,norm(a))),pos=(w,j)=>Array.from(w[j].slice(12,15)),clamp=x=>Math.max(-1,Math.min(1,x)),deg=x=>x*180/Math.PI,rad=x=>x*Math.PI/180,mix=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t),smooth=t=>t*t*(3-2*t);
const way=[
 {phase:'start',lean:0,U:'rest',V:'rest',time:0},
 {phase:'unfold-outside',lean:.14,U:'rest',V:'downout',time:.88},
 {phase:'lift-outside',lean:.35,U:'outside',V:'downout',time:.72},
 {phase:'turn-above',lean:.65,U:'outside',V:'front',time:.55},
 {phase:'draw-in-over-rail',lean:1,U:'hover',V:'goal',time:.68},
 {phase:'lower',lean:1,U:'goal',V:'goal',time:.30}
];
const endTime=way.reduce((s,w)=>s+w.time,0);
// Existing e877be9 calibrated, source-specific sleeve shape offsets. They
// refer to the selected desk's center/top/near edge, never to a historical pose.
const cuffOffset=.0350509921927906,elbowZOffset=-.0188297377020747;
const outwardRatio=.13/.23537171221494273,tilt=rad(-3.903526261317287);
const goal={spine:.15,chest:.18,head:-.105};
function corridorCorrection(q){
 const t=q<=.25?4.6*smooth(q/.25):q<=.32?4.6:q<=.48?4.6-8.4*smooth((q-.32)/.16):q<=.56?-3.8:q<=.68?-3.8*(1-smooth((q-.56)/.12)):0;
 return rad(t);
}
const rotateOut=(v,a)=>[v[0]*Math.cos(a)-v[1]*Math.sin(a),v[0]*Math.sin(a)+v[1]*Math.cos(a),v[2]];
function segment(t){let cursor=0;for(let n=1;n<way.length;n++){const B=way[n];if(t<=cursor+B.time+1e-9)return {A:way[n-1],B,q:Math.min(1,Math.max(0,(t-cursor)/B.time))};cursor+=B.time;}return {A:way.at(-2),B:way.at(-1),q:1};}

export function createMatureDeskFlow(asset,{bones,table,validatePose}){
 let progress=0,preflight=null,plane={segment:null,angle:null},withdrawing=false;
 function poseAt(raw,elapsed,wasWithdraw){
  if(elapsed<=1e-9)return {pose:raw,world:evaluatePoseWorldMatrices(asset.nodes,raw),arms:null,stage:'idle',requestedBend:null};
  const {A,B,q}=segment(elapsed),t=smooth(q),lean=A.lean+(B.lean-A.lean)*t;
  const body={...raw,spinePitch:(raw.spinePitch??0)*(1-lean)+goal.spine*lean,chestPitch:(raw.chestPitch??0)*(1-lean)+goal.chest*lean,headPitch:(raw.headPitch??0)*(1-lean)+goal.head*lean};
  const w=evaluatePoseWorldMatrices(asset.nodes,body),r=bones.R.map(i=>pos(w,i)),s=r[0],U=norm(sub(r[1],s)),D=norm(sub(r[2],r[1]));
  const u0=unit(sub(r[1],s)),v0=unit(sub(r[2],r[1]));
  const center=(table.xMin+table.xMax)/2,goalY=table.y+cuffOffset-s[1],goalX=center-s[0],
        outX=center+outwardRatio*D-s[0],outY=table.y+.070-s[1];
  const upperDir=(x,y)=>{const z=U*U-x*x-y*y;return z>.00001?unit([x,y,Math.sqrt(z)]):null;};
  const goalZ=table.zMin+elbowZOffset-s[2],lat2=U*U-goalY*goalY-goalZ*goalZ;
  const end=lat2>=0?unit([Math.sqrt(lat2),goalY,goalZ]):null;
  const us={rest:u0,outside:upperDir(outX,outY),hover:upperDir(goalX,goalY+.022),goal:end};
  const lat=-.12,cz=Math.sqrt(1-lat*lat),vs={rest:v0,downout:unit([.58,-.76,.28]),front:unit([-.12,.05,.99]),goal:[lat,cz*Math.sin(tilt),cz*Math.cos(tilt)]};
  if(!us[A.U]||!us[B.U])return null;
  let bend=null;
  if(isForearmUnfoldSegment(A.phase,B.phase)){
   const seg=A.phase+'>'+B.phase;
   bend=interpolateForearmBend({from:{u:us[A.U],v:vs[A.V]},to:{u:us[B.U],v:vs[B.V]},t,upperLength:U,lowerLength:D,
    maxReachFraction:.995,foldClearance:.005,maxBendRadians:rad(125),previousPlaneAngle:plane.segment===seg?plane.angle:null});
   if(!bend)return null;
   const a=corridorCorrection(q);bend={...bend,u:rotateOut(bend.u,a),v:rotateOut(bend.v,a)};
   plane={segment:seg,angle:bend.planeAngle};
  }else{
   const u=unit(mix(us[A.U],us[B.U],t)),v=unit(mix(vs[A.V],vs[B.V],t));bend={u,v,theta:Math.acos(clamp(dot(u,v)))};
  }
  const E=add(s,mul(bend.u,U)),W=add(E,mul(bend.v,D)),d=norm(sub(W,s));
  if(d>.9950001*(U+D)||d<=Math.abs(U-D)+.005)return null;
  const L=bones.L.map(i=>pos(w,i));
  const arms={L:{elbow:L[1],target:L[2],active:false},R:{elbow:E,target:W,active:true}};
  const request={arms,weight:1,authorized:!wasWithdraw,stable:!wasWithdraw,interrupted:wasWithdraw,egress:wasWithdraw,contact:false};
  const pose={...body,[wasWithdraw?'ownedForearmEgress':'ownedForearmSupport']:request};
  return {pose,world:evaluatePoseWorldMatrices(asset.nodes,pose),arms,stage:B.phase,requestedBend:deg(bend.theta)};
 }

 function release(){withdrawing=true;}
 function step({basePose:p,dt,authorized,withdraw,interrupted}){
  if(!authorized||withdraw||interrupted)release();
  if(!Number.isFinite(dt)||dt<0||dt>.1){release();dt=0;}
  const check=c=>c?validatePose({basePose:p,pose:c.pose,world:c.world,arms:c.arms}):{safe:false,supported:false,reason:'no feasible Mature source pose'};
  if(preflight===null&&!withdrawing){
   const c=poseAt(p,endTime,false),test=check(c);preflight={pose:c?.pose??null,...test};plane={segment:null,angle:null};
   if(!test.safe||!test.supported)return {phase:'idle',guardRejected:true,reason:test.reason??'no broad stable single-forearm support',preflight};
  }
  const next=withdrawing?Math.max(0,progress-Math.min(dt,.033333333333)):Math.min(endTime,progress+Math.min(dt,.033333333333));
  const c=poseAt(p,next,withdrawing),test=check(c);
  if(!test.safe)return{phase:'idle',guardRejected:true,reason:test.reason,failedCandidate:c?.pose,verification:test,preflight};
  progress=next;
  return {pose:c.pose,phase:withdrawing?(progress<=1e-9?'idle':'egress'):progress>=endTime-1e-9?'held':'approach',stage:c.stage,verification:test,preflight,progress};
 }
 return {step,release};
}
