// A model-local calibration for one measured Mature surface. No asset or source
// geometry is altered; callers must verify the displayed source digest first.
import {add,subtract,multiply,unit,dot,cross,quatMul,quatInverse,quatAxisAngle,bindRotation,rotateVector,rotationBetween,transformPoint,progress,rejectAlong,finite} from './pose_math.mjs';
import {MATURE_ROUNDED_RIG_SHA,isMatureRoundedRig} from './rig_sources.mjs';
export const MATURE_CHEEK_SHA=MATURE_ROUNDED_RIG_SHA;
const source=new WeakMap();
const landmarks=Object.freeze({R:{cheek:[-.0545501490,.0273867475,-.0817857834],tip:[.00222138693,.164475735,-.0236964470]}});
// Source head bind axes: glTF Y-up with this actual head's tilted local basis.
const headBind=[-2.739387259625063e-7,.9951245302226164,.09862641299703541,-.0000029120904684890664];
export function bindMatureCheek(asset,sha){
 if(!isMatureRoundedRig(sha)||asset?.nodes?.[188]?.name!=='head'||asset.nodes[224]?.name!=='hand.R'||asset.nodes[205]?.name!=='hand.L'||asset.meshes?.[17]?.primitives?.[0]?.pos?.length!==9082*3||asset.meshes?.[15]?.primitives?.[3]?.pos?.length!==1496*3)return false;
 source.set(asset.nodes,landmarks);return true;
}
export function cheekReach(nodes,headWorld,side,pose){
 const phrase=pose.cheekPhrase,chart=source.get(nodes)?.[side];
 if(!chart||phrase?.side!==side||!(phrase.weight>0)||!headWorld||pose.toyReach||pose.ownedForearmSupport||pose.ownedForearmEgress||pose.floorSquatReview||pose.tailSupport||pose.routeSupport?.active||pose.tactile?.foot)return null;
 const tasks=pose.activityPose??{},owner=Math.max(...['seated','read','eat','nap','bite'].map(k=>finite(tasks[k])));
 const weight=Math.max(0,Math.min(1,finite(phrase.weight)))*(1-progress(owner,0,.22));if(weight<=0)return null;
 const {q,scales}=bindRotation(headWorld),toWorld=v=>rotateVector(q,rotateVector(quatInverse(headBind),v));
 const sign=side==='L'?-1:1;
 const normal=unit(toWorld([sign*.46,0,.89]));
 // The real fingertip approaches from below/front of the right cheek. The
 // lower side locks occupy the closer path; remain clearly in front of it.
 const up=unit(toWorld([-sign*.30,.66,-.69]));
 let handQ=rotationBetween([0,1,0],up);
 const from=rotateVector(handQ,[0,0,1]),want=unit(rejectAlong(normal,up));
 const twist=Math.atan2(dot(up,cross(from,want)),dot(from,want));
 handQ=quatMul(quatAxisAngle(up,twist),handQ);
 const skin=transformPoint(headWorld,chart.cheek),tip=rotateVector(handQ,chart.tip.map((v,i)=>v*scales[i]));
 // A deliberate air gap, not a self-touch: the actual nearer side lock
 // blocked the earlier route. Do not invent a contact or skin force.
 const target=subtract(add(skin,multiply(normal,.050)),tip);
 const pole=unit(toWorld([sign*.44,-.70,.59]));
 return {weight,target,pole,handQ,skin,direction:normal};
}
