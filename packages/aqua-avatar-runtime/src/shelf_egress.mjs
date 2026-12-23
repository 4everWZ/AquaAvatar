/**
 * Candidate-only local egress for the fixed-front Q rig. Preserve the last
 * actually accepted shoulder-space directions, retract one arm at a time above
 * the currently observed obstacle, and require a separately measured behind-
 * near-edge arm envelope before lowering. No old reach target or permission.
 * Caller increments elapsed time only on successful native swept validation.
 */
import {add,subtract,multiply,unit,dot,positionOf,quatAxisAngle,rotateVector} from './pose_math.mjs';
import {evaluatePoseWorldMatrices,getAirBallArmBindings} from './pose_rotations.mjs';
import {interpolateForearmBend} from './forearm_bend_segment.mjs';
const sides=['L','R'],norm=a=>Math.hypot(...a),clamp=(a,lo=0,hi=1)=>Math.min(hi,Math.max(lo,a)),smooth=x=>{x=clamp(x);return x*x*(3-2*x);};
const direction=(a,b)=>unit(subtract(b,a)),lerp=(a,b,t)=>a+(b-a)*t;
const baseOnly=({ownedForearmSupport,ownedForearmEgress,...base})=>base;
const pitchKeys=['spinePitch','chestPitch','headPitch'];
const liftTime=.18,slideTime=.68,lowerTime=.72,bodyTime=.38,armTime=slideTime+lowerTime;
const total=liftTime+2*armTime+bodyTime;
function withHeight(u,y){const d=Math.hypot(u[0],u[2]),r=Math.sqrt(Math.max(0,1-y*y));return d>1e-8?[u[0]*r/d,y,u[2]*r/d]:null;}
function yawBlend(v,heading,t){
 const yaw=Math.atan2(v[0],v[2]),delta=Math.atan2(Math.sin(heading-yaw),Math.cos(heading-yaw));
 return rotateVector(quatAxisAngle([0,1,0],delta*t),v);
}
export function createShelfEgressPath(asset,startPose,obstacle,armSurface){
 const bones=getAirBallArmBindings(asset.nodes);
 if(!bones||!obstacle||!Number.isFinite(obstacle.y)||!Number.isFinite(obstacle.zMin))return null;
 const w=evaluatePoseWorldMatrices(asset.nodes,startPose),start={},req=startPose.ownedForearmEgress??startPose.ownedForearmSupport;
 if(!req||sides.some(s=>!Number.isFinite(armSurface?.[s]?.minY)||!Number.isSafeInteger(armSurface[s].frameId)||!Number.isSafeInteger(armSurface[s].meshEpoch)||!Number.isSafeInteger(armSurface[s].count)))return null;
 for(const s of sides){
  const a=bones[s].map(i=>positionOf(w[i])),U=norm(subtract(a[1],a[0])),D=norm(subtract(a[2],a[1])),u=direction(a[0],a[1]),v=direction(a[1],a[2]),active=req.arms?.[s]?.active!==false;
  if(U<.03||D<.03)return null;
  // Preserve a modest upper surface clearance while the sleeve/fingers are
  // still above any part of the shelf. The amount derives from the true
  // currently posed lower arm region, not the former contact target.
  const raise=Math.max(0,obstacle.y+.010-armSurface[s].minY);
  const elevated=active?withHeight(u,u[1]+raise/U):u;
  if(!elevated||elevated[1]>-.20)return null;
  const heading=s==='L'?-Math.PI/2:Math.PI/2;
  start[s]={u,v,U,D,active,elevated,sideU:yawBlend(elevated,heading,1),sideV:yawBlend(v,heading,1),heading};
 }
 const body=Object.fromEntries(pitchKeys.map(k=>[k,startPose[k]??0]));
 // Explicitly return a measured gate before beginning each lower phase. A
 // false/unknown current arm envelope leaves the last accepted pose in place.
 function sample(basePose,elapsed,depthClear={}){
  const cleared=s=>{const v=depthClear[s],a=armSurface[s];return v&&v.meshEpoch===a.meshEpoch&&v.count===a.count&&v.frameId>a.frameId&&v.nearEdge===obstacle.zMin&&Number.isFinite(v.maxZ)&&v.maxZ<obstacle.zMin-2e-6;};
  if(!Number.isFinite(elapsed)||elapsed<0||elapsed>total+1e-6)return null;
  const raw=baseOnly(basePose);let t=Math.min(total,elapsed),needsDepth=null;
  for(const [order,s]of sides.entries()){const gate=liftTime+order*armTime+slideTime;if(start[s].active&&!cleared(s)&&t>=gate-1e-9){t=gate;needsDepth=s;break;}}
  const bodyBlend=smooth((t-liftTime-2*armTime)/bodyTime);
  const fp={...raw};for(const k of pitchKeys)fp[k]=lerp(body[k],raw[k]??0,bodyBlend);
  const ww=evaluatePoseWorldMatrices(asset.nodes,fp),arms={},stages={},lowering=[];
  for(const [order,s]of sides.entries()){
   const a=bones[s].map(i=>positionOf(ww[i])),S=a[0],U=norm(subtract(a[1],S)),D=norm(subtract(a[2],a[1])),rest={u:direction(S,a[1]),v:direction(a[1],a[2])},cfg=start[s];
   const dt=t-liftTime-order*armTime;
   let u=cfg.elevated,v=cfg.v,active=cfg.active,stage='wait-raised';
   if(!active||dt>=armTime){u=rest.u;v=rest.v;active=false;stage='rest';}
   else if(t<liftTime){u=withHeight(cfg.u,lerp(cfg.u[1],cfg.elevated[1],smooth(t/liftTime)));stage='lift';}
   else if(dt>=slideTime-1e-9){
    if(!cleared(s)){u=cfg.sideU;v=cfg.sideV;stage='await-depth';}else{
    const q=smooth((dt-slideTime)/lowerTime);
    const bend=interpolateForearmBend({from:{u:cfg.sideU,v:cfg.sideV},to:rest,t:q,
      upperLength:U,lowerLength:D,maxReachFraction:.997,foldClearance:.005,
      maxBendRadians:125*Math.PI/180});
    if(!bend)return null;
    u=bend.u;v=bend.v;stage='lower';lowering.push(s);}
   }else if(dt>=0){
    const q=smooth(dt/slideTime);u=yawBlend(cfg.elevated,cfg.heading,q);v=yawBlend(cfg.v,cfg.heading,q);stage='slide';
   }
   if(!u)return null;
   const elbow=add(S,multiply(u,U)),target=add(elbow,multiply(v,D)),wrist=norm(subtract(target,S));
   if(active&&(wrist>=.999*(U+D)||wrist<=Math.abs(U-D)+.005))return null;
   arms[s]={elbow,target,active};stages[s]=stage;
  }
  const pose=t>=total-1e-6?raw:{...fp,ownedForearmEgress:{arms,weight:1,authorized:false,stable:false,interrupted:true,egress:true,contact:false}};
  return {pose,world:evaluatePoseWorldMatrices(asset.nodes,pose),arms,stages,lowering,needsDepth,elapsed:t,complete:t>=total-1e-6};
 }
 return {sample,total,armTime,liftTime,slideTime,lowerTime,bodyTime,start};
}

// Shape-bound planning samples. The native worker independently certifies
// complete source geometry; these CPU-only candidate calculations determine
// the one required lift, never constitute an accepted frame.
const regionCache=new WeakMap(),expected={L:18988,R:19011};
const belongs=(nodes,i,a)=>{while(i>=0){if(i===a)return true;i=nodes[i].parent;}return false;};
function armRegions(asset){
 const old=regionCache.get(asset);if(old)return old;
 const bones=getAirBallArmBindings(asset.nodes);
 if(asset.nodes.length!==329||asset.skins?.length!==1||!bones||
    bones.L.join(',')!=='84,83,82'||bones.R.join(',')!=='103,102,101')return null;
 const skin=asset.skins[0],entries=[],counts={L:0,R:0};
 const jointSide=new Map(asset.nodes.map(n=>[n.i,sides.filter(s=>belongs(asset.nodes,n.i,bones[s][0]))]));
 for(const n of asset.nodes){
  if(n.mesh==null)continue;const m=asset.meshes[n.mesh];
  for(const [pi,p]of m.primitives.entries()){
   const vertices=[],used=new Set(p.idx??Array.from({length:p.pos.length/3},(_,i)=>i));
   for(const i of used){
    let total=0;const terms=[];
    if(n.skin!=null&&p.joints&&p.weights)for(let k=0;k<4;k++){
     const weight=p.weights[4*i+k],j=p.joints[4*i+k];
     if(weight>0){total+=weight;terms.push({j:skin.joints[j],ibm:skin.ibms[j],weight});}
    }
    if(!total){terms.push({j:n.i,ibm:null,weight:1});total=1;}
    for(const w of terms)w.weight/=total;
    const selected=sides.filter(s=>terms.reduce((sum,w)=>sum+(jointSide.get(w.j)?.includes(s)?w.weight:0),0)>.01);
    if(selected.length){vertices.push({i,terms,selected});for(const s of selected)counts[s]++;}
   }
   if(vertices.length)entries.push({mi:n.mesh,pi,p,vertices});
  }
 }
 if(sides.some(s=>counts[s]!==expected[s]))return null;
 const result={entries,counts,bones};regionCache.set(asset,result);return result;
}
export const prepareShelfArmRegions=asset=>!!armRegions(asset);
function packedShape(asset,ticket){
 const region=armRegions(asset);
 if(!region||ticket?.surfaceLayers!==3||ticket.matrices?.length!==329*16||ticket.morphs?.length!==33)return null;
 const morph=new Map(ticket.morphs.map(v=>[v.mi+'/'+v.pi,v.weights]));if(morph.size!==33)return null;
 const groups={L:{off:[0],joint:[],coeff:[]},R:{off:[0],joint:[],coeff:[]}};
 for(const {mi,pi,p,vertices}of region.entries){
  const weights=morph.get(mi+'/'+pi),xyz=p.pos.slice();
  if(p.targets?.length){
   if(weights?.length!==p.targets.length)return null;
   for(let i=0;i<weights.length;i++){
    const v=weights[i],delta=p.targets[i].posDelta;if(!Number.isFinite(v)||v<0||v>1)return null;
    if(v>=.001&&delta)for(let j=0;j<xyz.length;j++)xyz[j]+=delta[j]*v;
   }
  }
  for(const {i,terms,selected}of vertices){
   const x=xyz[3*i],y=xyz[3*i+1],z=xyz[3*i+2];
   for(const s of selected){
    const g=groups[s];
    for(const {j,ibm:m,weight:w}of terms){
     g.joint.push(j);
     if(m)g.coeff.push(w*(m[0]*x+m[4]*y+m[8]*z+m[12]),w*(m[1]*x+m[5]*y+m[9]*z+m[13]),w*(m[2]*x+m[6]*y+m[10]*z+m[14]),w);
     else g.coeff.push(x*w,y*w,z*w,w);
    }
    g.off.push(g.joint.length);
   }
  }
 }
 for(const s of sides){const g=groups[s];g.off=Uint32Array.from(g.off);g.joint=Uint16Array.from(g.joint);g.coeff=Float64Array.from(g.coeff);}
 return {groups,region};
}
function evaluateEnvelope(g,w,nearEdge){
 let minY=Infinity,maxZ=-Infinity,forwardMinY=Infinity;
 for(let i=0;i<g.off.length-1;i++){
  let y=0,z=0;
  for(let j=g.off[i];j<g.off[i+1];j++){
   const m=w[g.joint[j]],k=4*j,c=g.coeff;
   y+=m[1]*c[k]+m[5]*c[k+1]+m[9]*c[k+2]+m[13]*c[k+3];
   z+=m[2]*c[k]+m[6]*c[k+1]+m[10]*c[k+2]+m[14]*c[k+3];
  }
  minY=Math.min(minY,y);maxZ=Math.max(maxZ,z);
  if(z>=nearEdge-2e-6)forwardMinY=Math.min(forwardMinY,y);
 }
 return {minY,maxZ,forwardMinY};
}
export function measureShelfSlideEnvelope(asset,startPose,ticket,actual,table){
 const packed=packedShape(asset,ticket);if(!packed||!actual||!Number.isFinite(table?.zMin))return null;
 const {groups,region}=packed,base=baseOnly(startPose),req=startPose.ownedForearmEgress??startPose.ownedForearmSupport;
 if(!req)return null;
 const w=evaluatePoseWorldMatrices(asset.nodes,startPose),source=asset.nodes.map((_,i)=>ticket.matrices.subarray(i*16,i*16+16)),out={};
 // The witness is a measurement of the already accepted visible draw.
 // Verify the same actual palette is supplied before using its shape for planning.
 if(!w.every((m,i)=>m.every((v,k)=>Math.fround(v)===source[i][k])))return null;
 for(const s of sides){
  const a=region.bones[s].map(i=>positionOf(w[i])),U=norm(subtract(a[1],a[0])),D=norm(subtract(a[2],a[1])),u=direction(a[0],a[1]),v=direction(a[1],a[2]),heading=s==='L'?-Math.PI/2:Math.PI/2;
  const initial=evaluateEnvelope(groups[s],source,table.zMin),claim=actual[s];
  if(!claim||claim.frameId!==ticket.id||claim.meshEpoch!==ticket.meshEpoch||claim.count!==region.counts[s]||
    Math.abs(initial.maxZ-claim.maxZ)>2e-6||Math.abs(initial.minY-claim.minY)>2e-6)return null;
  let minimum=initial.forwardMinY,worst=null;
  for(let k=0;k<=16;k++){
   const u1=yawBlend(u,heading,k/16),v1=yawBlend(v,heading,k/16),elbow=add(a[0],multiply(u1,U)),target=add(elbow,multiply(v1,D));
   const candidate={...base,ownedForearmEgress:{...req,arms:{...req.arms,[s]:{elbow,target,active:true}},authorized:false,stable:false,interrupted:true,egress:true,contact:false}};
   const value=evaluateEnvelope(groups[s],evaluatePoseWorldMatrices(asset.nodes,candidate),table.zMin);
   if(value.forwardMinY<minimum){minimum=value.forwardMinY;worst=k/16;}
  }
  out[s]={...claim,minY:Math.min(claim.minY,minimum),slideForwardMinY:Number.isFinite(minimum)?minimum:null,worstSlideFraction:worst};
 }
 return out;
}
