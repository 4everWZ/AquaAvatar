import {nearestTrianglePoint,barycentricPoint} from './fluke_contact.mjs';
import {makeAirBallBounds,queryAirBallBounds} from './air_ball_bounds.mjs';
import {positionOf,add,subtract,multiply,unit} from './pose_math.mjs';
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const finite3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
/** Same renderer primitives, actual post-morph vertex buffer and displayed world. */
export function createAirBallProbe(asset,prims,armBindings,evaluate){
 if(asset.skins.length!==1||!armBindings?.L||!armBindings?.R)return null;
 const skin=asset.skins[0],groups={};
 for(const side of ['L','R']){
  const hand=armBindings[side][2],flags=skin.joints.map(j=>{for(let n=j;n>=0;n=asset.nodes[n].parent)if(n===hand)return true;return false;});
  const eligible=new Map(),faces=[];
  for(const p of prims){
   const src=p.src;if(!p.skin||!src.joints||!src.weights||!/skin/i.test(asset.materials[p.mat]?.name??''))continue;
   const n=src.pos.length/3,f=new Uint8Array(n);
   for(let i=0;i<n;i++){let total=0,w=0;for(let k=i*4;k<i*4+4;k++)if(src.weights[k]>0){total+=src.weights[k];if(flags[src.joints[k]])w+=src.weights[k];}f[i]=+(total>0&&w/total>.95);}
   const tri=[],count=src.idx?.length??n;
   for(let i=0;i<count-2;i+=3){const a=src.idx?.[i]??i,b=src.idx?.[i+1]??i+1,c=src.idx?.[i+2]??i+2;if(f[a]&&f[b]&&f[c])tri.push([i/3,a,b,c]);}
   if(tri.length){eligible.set(p,f);faces.push({p,tri});}
  }
  if(!faces.length)return null;groups[side]={hand,eligible,faces};
 }
 function point(p,i,world){
  const xyz=p.blendedPos,x=xyz[3*i],y=xyz[3*i+1],z=xyz[3*i+2],out=[0,0,0];
  if(!p.skin){const m=world[p.owner];return m?[0,1,2].map(k=>m[k]*x+m[4+k]*y+m[8+k]*z+m[12+k]):[x,y,z];}
  let sum=0;for(let k=i*4;k<i*4+4;k++){const w=p.src.weights[k];if(!(w>0))continue;sum+=w;const j=p.src.joints[k],m=skin.ibms[j],W=world[skin.joints[j]],u=m[0]*x+m[4]*y+m[8]*z+m[12],v=m[1]*x+m[5]*y+m[9]*z+m[13],q=m[2]*x+m[6]*y+m[10]*z+m[14];for(let axis=0;axis<3;axis++)out[axis]+=w*(W[axis]*u+W[axis+4]*v+W[axis+8]*q+W[axis+12]);}
  return sum>0?out.map(v=>v/sum):[x,y,z];
 }
 function hand(world,center,side,previousWorld=null,materialCapture=null){
  const group=groups[side];if(!group)return null;
  let best=null;
  const outsideCache=Number.isFinite(materialCapture?.outsideRadius)?new Map():null;
  for(const {p,tri}of group.faces){
   const cached=new Map(),get=i=>{if(!cached.has(i))cached.set(i,point(p,i,world));return cached.get(i);};
   if(outsideCache&&materialCapture.drawnPrimitives?.has(p))outsideCache.set(p,cached);
   for(const [triangle,a,b,c] of tri){const hit=nearestTrianglePoint(center,get(a),get(b),get(c)),d=distance(center,hit);if(!best||best.distance>d)best={mesh:p.mi,primitive:p.pi,triangle,point:hit,distance:d,...(previousWorld?{p,ids:[a,b,c]}:{})};}
  }
  if(best&&previousWorld){
   const {p,ids}=best,weights=barycentricPoint(best.point,...ids.map(i=>point(p,i,world)));
   if(!weights)return null;
   const v=ids.map(i=>point(p,i,previousWorld));
   best.previous=[0,1,2].map(k=>weights.reduce((s,w,i)=>s+w*v[i][k],0));
   // Legacy authorization uses its existing previousWorld approximation.
   // The private material observation instead uses immutable *drawn* vertices.
   if(materialCapture?.witness&&materialCapture.drawnPrimitives?.has(p)){
    const prior=materialCapture.outsideVertices?.get(p),previousVertices=prior&&ids.map(i=>prior.get(i));
    best.material={vertexIndices:ids.slice(),barycentric:weights.slice(),currentVertices:ids.map(i=>point(p,i,world)),
      previousVertices:previousVertices?.every(finite3)?previousVertices.map(v=>v.slice()):null};
   }
   delete best.p;delete best.ids;
  }
  if(best&&outsideCache&&best.distance>materialCapture.outsideRadius)best.outsideVertices=outsideCache;
  return best;
 }
 // Called solely when planning an explicit candidate or first actual contact.
 // Missing/morphed body geometry remains conservative. No pixel or whole mesh scan in idle.
 let bounds;
 function clearance(world,center,radius,side){
  if(bounds===undefined)bounds=makeAirBallBounds(asset,prims);
  return queryAirBallBounds(bounds,world,center,radius,groups[side].eligible,point,nearestTrianglePoint,distance);
 }
 const compact=asset.nodes.some(n=>n.name==='Aqua Q reference caudal skin');
 const mature=asset.nodes.some(n=>n.name==='Aqua Mature | Pelvis-to-flukes');
 function proposal(world,pose,side='L'){
  const ids=armBindings[side],s=positionOf(world[ids[0]]),elbow=positionOf(world[ids[1]]),w=positionOf(world[ids[2]]);
  const arm=distance(s,elbow)+distance(elbow,w),height=asset.height,sign=side==='L'?-1:1;
  // The compact dress and the Mature crossed-wrist rest pose have distinct
  // usable lateral reach. Preserve their own measured proportions and limits.
  if(compact===mature)return null;
  const offset=compact?[sign*.12,.04,.03]:side==='L'?[-.16,.04,.02]:[.18,.06,.02];
  // Reach stays lateral to this body after a turn, not to the desktop X axis.
  // The two actual shoulders determine its yaw without assuming either rig's bone axes.
  const across=subtract(positionOf(world[armBindings.R[0]]),positionOf(world[armBindings.L[0]]));
  const span=Math.hypot(across[0],across[2]);if(!(span>.001))return null;
  const x=across[0]/span,z=across[2]/span;
  const bodyOffset=[x*offset[0]-z*offset[2],offset[1],z*offset[0]+x*offset[2]];
  const aim=unit(add(subtract(w,s),multiply(bodyOffset,height))),target=add(s,multiply(aim,arm*.91)),radius=height*.022;
  const reachAt=weight=>evaluate({...pose,toyReach:{side,target,weight}});
  function accept(center){
   const start=hand(world,center,side);if(!start||start.distance<=radius||clearance(world,center,radius,side)<=radius)return null;
   // The actual animation stops on first contact, before the hand crosses the ball.
   const trial=weight=>{const w=reachAt(weight);return {world:w,hit:hand(w,center,side)};};
   let lo=0,hi=null;
   for(let k=1;k<=10;k++){const t=k/10,g=trial(t);if(g.hit?.distance<=radius){hi=t;break;}lo=t;}
   if(hi===null)return null;
   for(let i=0;i<5;i++){const mid=(lo+hi)/2,g=trial(mid);if(g.hit?.distance<=radius)hi=mid;else lo=mid;}
   const boundary=trial(hi);
   if(!boundary.hit||clearance(boundary.world,center,radius,side)<=radius)return null;
   const previewStep=Math.min(.04,hi),prior=trial(hi-previewStep).hit;if(!prior||previewStep<=0)return null;
   const approachSpeed=Math.max(radius,(prior.distance-boundary.hit.distance)/previewStep);
   const maxStep=Math.max(.006,Math.min(.045,.15*radius/approachSpeed));
   return {center,radius,target,side,contactWeight:hi,maxStep};
  }
  if(compact&&pose.emptyHandLayout>0){
   // The corrected free wrist exposes the lower front of the hand. A ball put
   // on the shoulder→wrist ray hits the flared cuff first. Locate an exposed
   // skin patch on the fully reached hand in body space, then verify the first
   // actual hand crossing, body/cuff clearance and (during play) visible pixels.
   const end=reachAt(1),wrist=positionOf(end[ids[2]]);
   for(const outward of [[-z*.73,-.68,x*.73],[sign*x*.8,.6,sign*z*.8]]){
    const probe=add(wrist,multiply(outward,arm*.65)),surface=hand(end,probe,side);
    if(!surface)continue;
    const toward=unit(subtract(probe,surface.point));
    if(Math.hypot(...toward)<.5)continue;
    const candidate=accept(add(surface.point,multiply(toward,radius*.90)));
    if(candidate)return candidate;
   }
   return null;
  }
  return accept(add(target,multiply(aim,height*.05)));
 }
 return {proposal,hand,clearance};
}
export function airBallHandWeights(asset,src,arms){
 const result=new Uint8Array(src.pos.length/3*2);
 if(!src.joints||!src.weights||!/skin/i.test(asset.materials[src.mat]?.name??''))return result;
 const skin=asset.skins[0],flags=skin.joints.map(j=>{
  for(let n=j;n>=0;n=asset.nodes[n].parent){if(n===arms.L[2])return 1;if(n===arms.R[2])return 2;}return 0;
 });
 for(let i=0;i<src.pos.length/3;i++){
  let total=0,l=0,r=0;for(let j=i*4;j<i*4+4;j++){const w=src.weights[j];if(!(w>0))continue;total+=w;if(flags[src.joints[j]]===1)l+=w;if(flags[src.joints[j]]===2)r+=w;}
  result[i*2]=total>0&&l/total>.95?255:0;result[i*2+1]=total>0&&r/total>.95?255:0;
 }
 return result;
}
