// Exact Mature lower-body floor-rest chart. The floor owner may layer sleep
// after this chart is physically held. Books and toys do not acquire the floor.
import {quatEuler,quatMul,rotateVector,subtract,add,progress} from './pose_math.mjs';
export const MATURE_FLOOR_REST_VERSION='mature-floor-rest-b90-v1';
import {MATURE_ROUNDED_RIG_SHA,MATURE_HEEL_SUPPORT_RIG_SHA} from './rig_sources.mjs';
export const MATURE_FLOOR_MODEL_SHA=MATURE_ROUNDED_RIG_SHA;
// The derivative changes only the shoe cap, not the original signed floor chart.
export const MATURE_FLOOR_REUSED_CHART_SHA='7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59';
export const matureFloorModelChart=(model,chart)=>model===MATURE_FLOOR_MODEL_SHA||model===MATURE_HEEL_SUPPORT_RIG_SHA&&chart===MATURE_FLOOR_REUSED_CHART_SHA;
export const MATURE_FLOOR_TIME=4.2;
const LOAD_HIP_Y=.82; // existing first pelvis-load endpoint of the reviewed chart
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
const sameHeading=(a,b)=>finite(a)&&finite(b)&&Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))<1e-4;
const sameOrigin=(a,b)=>vec(a,3)&&vec(b,3)&&Math.hypot(...a.map((x,i)=>x-b[i]))<1e-4;
function quietGround(pose){
 const a=pose?.activityPose;
 return !!(a&&pose.locomotion==='ground'&&vec(pose.rootPosition,3)&&vec(pose.rootVelocity,3)
 &&Math.hypot(...pose.rootVelocity)<.008&&Math.abs(pose.rootPosition[1])<.005&&finite(pose.rootYaw)
 &&['L','R'].every(s=>pose.footContacts?.[s]?.planted&&['x','y','z'].every(k=>finite(pose.footContacts[s][k])))
 &&['read','eat','nap'].every(k=>finite(a[k])&&a[k]<.001)
 &&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress&&!pose.tailSupport&&!pose.caudalElastic&&!pose.routeSupport?.active);
}
export function validateMatureFloorRoute(bind,route){
 if(!bind?.layered||!bind.legs||!vec(bind.legPivot,3)||Math.abs(bind.legPivot[1]-.93635)>.002)return false;
 if(!route||!['startFeet','endFeet','endHips','endKnees'].every(k=>route[k]?.length===2&&route[k].every(a=>vec(a,3)))||!['startFootQ','endFootQ'].every(k=>route[k]?.length===2&&route[k].every(a=>vec(a,4)&&Math.abs(Math.hypot(...a)-1)<1e-4)))return false;
 if(!['hip0','hipEnd','pitch','roll','spineBias','chestBias','toeReach'].every(k=>finite(route[k]))||Math.abs(route.hipEnd-.246)>.001||route.shoeLocal?.length!==2||!route.shoeLocal.every(x=>Array.isArray(x)&&x.length>300&&x.every(y=>vec(y,3))))return false;
 if(!Array.isArray(route.skirtRoots)||route.skirtRoots.length!==11)return false;
 for(const [i,side]of ['L','R'].entries()){
  const b=bind.legs[side];if(Math.abs(b.lengths[0]-.363932)>.001||Math.abs(b.lengths[1]-(i===0?.409013:.415263))>.001)return false;
  if(Math.hypot(route.startFeet[i][0]-b.positions[2][0],route.startFeet[i][1]-b.positions[2][1],route.startFeet[i][2]-(b.stance?.neutralZ??b.positions[2][2]))>.001)return false;
  if(Math.abs(Math.hypot(...subtract(route.endHips[i],route.endKnees[i]))-b.lengths[0])>.001||Math.abs(Math.hypot(...subtract(route.endFeet[i],route.endKnees[i]))-b.lengths[1])>.001)return false;
 }
 return true;
}
export function matureFloorCoordinate(pivot,yaw,point){return add(pivot,rotateVector(quatEuler(0,yaw,0),subtract(point,pivot)));}
export function matureFloorRestRigReady(bind,pose){
 const route=bind?.matureFloorRest;if(!route||!quietGround(pose))return false;
 const half=pose.footReferenceHalfWidth??.062;if(!finite(half)||half<=0)return false;
 const a=bind.legs.L.positions[2],b=bind.legs.R.positions[2],scale=Math.abs(b[0]-a[0])/(2*half);
 if(!(scale>.1))return false;
 return ['L','R'].every((side,i)=>{
  const l=bind.legs[side],ank=l.positions[2],f=pose.footContacts[side],sign=i===0?-1:1,root=pose.rootPosition;
  const actual=[ank[0]+(f.x-root[0]-sign*half)*scale,ank[1]+(f.y-Math.max(0,root[1]))*scale,(l.stance?.neutralZ??ank[2])+(f.z-root[2])*scale];
  const expected=matureFloorCoordinate(bind.legPivot,pose.rootYaw,route.startFeet[i]);return Math.hypot(...subtract(actual,expected))<.0005;
 });
}
export function matureFloorRestChart(bind,pose){
 const m=pose?.matureFloorRest;if(!m||m.version!==MATURE_FLOOR_REST_VERSION||!finite(m.time)||m.time<=0||m.time>MATURE_FLOOR_TIME||!sameHeading(m.yaw,pose.rootYaw)||!sameOrigin(m.origin,pose.rootPosition)||!matureFloorRestRigReady(bind,pose))return null;
 const route=bind.matureFloorRest,u=m.time/MATURE_FLOOR_TIME;
 if(!finite(pose.activityPose.seated)||Math.abs(pose.activityPose.seated-u)>1e-5)return null;
 const {startFeet,endFeet,startFootQ,endFootQ,endHips,endKnees,hipEnd,hip0,toeReach}=route;
 const fLen=Math.hypot(...subtract(endKnees[0],endHips[0])),legOffsetY=endHips[0][1]-hipEnd,anchorShiftX=(endKnees[0][0]-endHips[0][0])*.5,anchorShiftZ=endKnees[0][2]-endHips[0][2]-fLen*.12;
 const anchoredY=(x,z)=>{const dx=endHips[0][0]+x-endKnees[0][0],dz=endHips[0][2]+z-endKnees[0][2];return endKnees[0][1]+Math.sqrt(Math.max(0,fLen*fLen-dx*dx-dz*dz))-legOffsetY;};
 const anchorY=anchoredY(anchorShiftX,anchorShiftZ),til=progress(u,.10,.60);let shiftX,shiftZ,hipY;
 if(u<=.20){shiftX=.028*progress(u,0,.20);shiftZ=.07*toeReach*progress(u,.06,.20);hipY=hip0+(LOAD_HIP_Y-hip0)*progress(u,0,.20);}
 else if(u<=.60){const t=progress(u,.20,.60);shiftX=.028+(anchorShiftX-.028)*t;shiftZ=.07*toeReach+(.8*toeReach-.07*toeReach)*progress(u,.20,.40)+(anchorShiftZ-.8*toeReach)*progress(u,.40,.60);hipY=LOAD_HIP_Y+(anchorY-LOAD_HIP_Y)*t;}
 else{const t=progress(u,.60,1);shiftX=anchorShiftX*(1-t);shiftZ=anchorShiftZ*(1-t);hipY=anchoredY(shiftX,shiftZ);}
 return{route,u,hipY,shiftX,shiftZ,pitch:route.pitch*til,roll:route.roll*til,compression:Math.max(0,Math.min(1,(hip0-hipY)/(hip0-hipEnd))),loadCompression:(hip0-LOAD_HIP_Y)/(hip0-hipEnd),steps:[progress(u,.12,.60),progress(u,.60,.90)]};
}
export function createMatureFloorRestController(route){
 let time=0,yaw=null,origin=null;
 const snapshot=()=>({active:time>1e-7,held:time>=MATURE_FLOOR_TIME-1e-7,time,kind:'mature'});
 return {state:snapshot,reset(){time=0;yaw=null;origin=null;},
  step(raw,dt,{admitted=false,requested=false}={}){
   const wasActive=time>1e-7;
   if(!admitted||!quietGround(raw)||(wasActive&&(!sameHeading(yaw,raw.rootYaw)||!sameOrigin(origin,raw.rootPosition)))){
    if(wasActive||requested)return {...snapshot(),pose:null,failed:true,released:false,reason:'mature floor rest unavailable or conflicting activity'};
    return {...snapshot(),pose:raw,failed:false,released:false};
   }
   if(!finite(dt)||dt<0)return {...snapshot(),pose:null,failed:true,released:false,reason:'invalid mature floor clock'};
   if(!wasActive&&requested){yaw=raw.rootYaw;origin=[...raw.rootPosition];}
   time=Math.max(0,Math.min(MATURE_FLOOR_TIME,time+(requested?1:-1)*Math.min(dt,.1)));
   if(time<1e-7){time=0;return {...snapshot(),pose:wasActive?{...raw,activityPose:{...raw.activityPose,seated:0}}:raw,failed:false,released:wasActive};}
   const u=time/MATURE_FLOOR_TIME,pose={...raw,activityPose:{...raw.activityPose,seated:u},spinePitch:(raw.spinePitch??0)+route.spineBias*u,chestPitch:(raw.chestPitch??0)+route.chestBias*u,matureFloorRest:{version:MATURE_FLOOR_REST_VERSION,time,yaw,origin:[...origin]}};
   return {...snapshot(),pose,failed:false,released:false};
  }};
}
