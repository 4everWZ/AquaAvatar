/* Private reviewed Q floor-squat path. Host must own exact asset and an ordinary
 * empty-sit request; never infer admission from a generic pose or posture. */
const VERSION='q-floor-squat-review-v1';
const STEP=.26, LOWER=.90, TOTAL=2*STEP+LOWER, HIP_Y=.260;
const cubic=x=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t);};
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
function quietGround(pose){
 const a=pose?.activityPose;
 return !!(a&&pose.locomotion==='ground'&&vec(pose.rootPosition,3)&&vec(pose.rootVelocity,3)
    &&Math.hypot(...pose.rootVelocity)<.008&&Math.abs(pose.rootPosition[1])<.005&&finite(pose.rootYaw)
    &&['L','R'].every(s=>pose.footContacts?.[s]?.planted&&['x','y','z'].every(k=>finite(pose.footContacts[s][k])))
    &&['read','eat','nap'].every(k=>finite(a[k])&&a[k]<.001)
    &&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress&&!pose.tailSupport&&!pose.caudalElastic&&!pose.routeSupport?.active);
}
function chart(time){
 const l=cubic(time/STEP),r=cubic((time-STEP)/STEP),lower=cubic((time-2*STEP)/LOWER);
 return {hipY:HIP_Y,extent:[l,r],lift:[.005*Math.sin(Math.PI*l),.005*Math.sin(Math.PI*r)],lower};
}
const sameHeading=(a,b)=>finite(a)&&finite(b)&&Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))<1e-4;
const sameOrigin=(a,b)=>vec(a,3)&&vec(b,3)&&Math.hypot(...a.map((x,i)=>x-b[i]))<1e-4;
function neutralFeet(bind,pose){
 const half=pose.footReferenceHalfWidth??.062;
 const a=bind.legs?.L?.positions?.[2],b=bind.legs?.R?.positions?.[2],pivot=bind.legPivot;
 if(!finite(half)||half<=0||!vec(a,3)||!vec(b,3))return false;
 const scale=Math.abs(b[0]-a[0])/(2*half);
 if(!(scale>.1))return false;
 const cos=Math.cos(pose.rootYaw),sin=Math.sin(pose.rootYaw),root=pose.rootPosition;
 return ['L','R'].every((side,i)=>{
  const ankle=bind.legs[side].positions[2],sign=i===0?-1:1;
  const dx=ankle[0]-pivot[0],dz=ankle[2]-pivot[2];
  const x=pivot[0]+cos*dx+sin*dz,z=pivot[2]-sin*dx+cos*dz;
  const goalX=root[0]+sign*half+(x-ankle[0])/scale,goalZ=root[2]+(z-(bind.legs[side].stance?.neutralZ??ankle[2]))/scale;
  const f=pose.footContacts[side];return Math.hypot(f.x-goalX,f.y,f.z-goalZ)<.0001;
 });
}
export function floorSquatRigReady(bind,pose){
 return !!(quietGround(pose)&&bind?.pelvisDrape?.size===14&&
    ['L','R'].every(side=>{const l=bind.legs?.[side];return l?.lengths?.length===2&&Math.abs(l.lengths[0]-.1244)<.001&&Math.abs(l.lengths[1]-.19665)<.001;})&&
    vec(bind.legPivot,3)&&Math.abs(bind.legPivot[1]-.4224)<=.002&&neutralFeet(bind,pose));
}
export function floorSquatChart(bind,pose){
 const marker=pose?.floorSquatReview;
 if(!marker||marker.version!==VERSION||!finite(marker.time)||marker.time<=0||marker.time>TOTAL
    ||!sameHeading(marker.yaw,pose.rootYaw)||!sameOrigin(marker.origin,pose.rootPosition)||!floorSquatRigReady(bind,pose))return null;
 const c=chart(marker.time);
 return finite(pose.activityPose.seated)&&Math.abs(pose.activityPose.seated-c.lower)<1e-5?c:null;
}
/* The host must hold read/nap/eat, travel and other support until released;
 * an invalid lease returns no substitute pose. Do not draw an invalid frame
 * with the previous floor marker or claim a new posture has completed. */
export function createFloorSquatReviewController(){
 let time=0,yaw=null,origin=null;
 const snapshot=()=>({active:time>1e-7,held:time>=TOTAL-1e-7,time});
 return {
  state:snapshot,
  reset(){time=0;yaw=null;origin=null;},
  step(raw,dt,{admitted=false,requested=false}={}){
   const wasActive=time>1e-7;
   if(!admitted||!quietGround(raw)||(wasActive&&(!sameHeading(yaw,raw.rootYaw)||!sameOrigin(origin,raw.rootPosition)))){
    // No eligibility inference or hidden prop. Existing ordinary path is
    // untouched if we have no lease; an active lease needs host recovery.
    if(wasActive||requested)return {...snapshot(),pose:null,failed:true,released:false,reason:'floor-squat unavailable or conflicting activity'};
    return {...snapshot(),pose:raw,failed:false,released:false};
   }
   if(!finite(dt)||dt<0)return {...snapshot(),pose:null,failed:true,released:false,reason:'invalid floor-squat clock'};
   if(!wasActive&&requested){yaw=raw.rootYaw;origin=[...raw.rootPosition];}
   time=Math.max(0,Math.min(TOTAL,time+(requested?1:-1)*Math.min(dt,.1)));
   if(time<1e-7){time=0;const pose=wasActive?{...raw,activityPose:{...raw.activityPose,seated:0}}:raw;return {...snapshot(),pose,failed:false,released:wasActive};}
   const c=chart(time);const pose={...raw,activityPose:{...raw.activityPose,seated:c.lower},floorSquatReview:{version:VERSION,time,yaw,origin:[...origin]}};
   return {...snapshot(),pose,failed:false,released:false};
  },
 };
}
