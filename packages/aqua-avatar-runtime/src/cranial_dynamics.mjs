// Low-cost, rooted secondary motion on the actual weighted GLB hair/ear
// joints. See VRMC_springBone (rooted chains + colliders) and TressFX
// (fixed roots, local shape/length constraints). No particle/GPU solver.
import {finite,positionOf,quatEuler,quatMul,quatInverse,rotateVector,bindRotation,
  matrixTRS,matrixMultiply,transformPoint} from './pose_math.mjs';

const clamp=(x,a,b)=>Math.min(b,Math.max(a,finite(x)));
const physicalGestures=new Set(['tap','rub','hold']);
const physicalCranialRegions=new Set(['crown','hair','fin','head','ear']);
export function cranialContactAmount(touch){
  return touch&&physicalGestures.has(touch.gesture)&&physicalCranialRegions.has(touch.region)
    ?clamp(touch.amount,0,1):0;
}
const rad = n=>Math.PI*n/180;
const hairName = n=>/^(?:J_Sec_Hair\d+_\d+|DS_hair_\d+_\d+_\d+)$/.test(n);
const earTipName = n=>/^J_Opt_[LR]_CatEar2_\d+$|^FinEar_[LR]_Distal$/.test(n);
const faceMat = n=>/N00_000_00_Face_00_SKIN|^Material_head\.001$/.test(n);
const hairMat = n=>/^Material_hair$|_Hair_00_HAIR_/i.test(n);
const earMat = n=>/Accessory_CatEar|ivory silk|Material_head\.001/i.test(n);
const diff=(a,b)=>a.map((v,i)=>v-b[i]);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const norm=a=>Math.hypot(...a);
const toLocal=(m,p)=>{
  const {q,scales}=bindRotation(m);
  return rotateVector(quatInverse(q),diff(p,positionOf(m))).map((v,i)=>v/scales[i]);
};
const qScale=(q,s)=>quatEuler(q[0]*s,q[1]*s,q[2]*s);

// A capped set of actual material points, chosen at coordinate extrema.
// The proxy is deliberately smaller than a full skinned triangle collision
// solver; a complete visual/mesh gate is still needed for a new asset.
function extremes(points){
  if(!points.length)return [];
  const set=new Set();
  for(let k=0;k<3;k++)for(const sign of [-1,1]){
    let best=0;
    for(let j=1;j<points.length;j++)if(sign*points[j][k]>sign*points[best][k])best=j;
    set.add(best);
  }
  return [...set].map(i=>points[i]);
}
function spring(state,target,omega,dt,d){
  const e=state.x-target,b=state.v+omega*e;
  state.x=target+(e+b*dt)*d;
  state.v=(state.v-omega*b*dt)*d;
}
function poseSide(s){
  return /^(L|left)$/i.test(s??'')?-1:/^(R|right)$/i.test(s??'')?1:0;
}
function getShoulders(nodes){
  return nodes.flatMap((n,i)=>/^(J_Bip_[LR]_UpperArm|upper_arm\.[LR])$/.test(n.name)?[i]:[]);
}
function makeBinding(asset,rest){
  const nodes=asset.nodes,head=nodes.findIndex(n=>/^(head|J_Bip_C_Head)$/.test(n.name));
  if(head<0)return null;
  const shoulders=getShoulders(nodes);
  if(shoulders.length!==2)return null;
  const eligible=new Map(),face=[];
  // Never assign by name alone: a named joint actually has to deform the
  // recognized material. This excludes Mature's satin hair decorations.
  for(const n of asset.nodes){
    if(n.mesh==null||n.skin==null)continue;
    const skin=asset.skins[n.skin];
    if(!skin)continue;
    for(const p of asset.meshes[n.mesh].primitives){
      if(!p.joints||!p.weights)continue;
      const material=asset.materials[p.mat]?.name??'';
      const isFace=faceMat(material),isHair=hairMat(material),isEar=earMat(material);
      if(!(isFace||isHair||isEar))continue;
      for(let i=0;i<p.pos.length/3;i++){
        const pos=Array.from(p.pos.subarray(3*i,3*i+3));
        // Only the skull's central part matters: Mature's welded fins must
        // not enlarge its head collider. The Q face is its own primitive.
        if(isFace&&(material!=='Material_head.001'||Math.abs(pos[0])<=.085))face.push(pos);
        for(let k=0;k<4;k++){
          const j=p.joints[4*i+k],w=p.weights[4*i+k],b=skin.joints[j],name=nodes[b]?.name??'';
          if(w<.36||!((isHair&&hairName(name))||(isEar&&earTipName(name))))continue;
          if(!eligible.has(b))eligible.set(b,[]);
          // Already in the model's bind chart (the imported skin uses this basis).
          eligible.get(b).push(transformPoint(skin.ibms[j],pos));
        }
      }
    }
  }
  if(!face.length)return null;
  const faceLo=[Infinity,Infinity,Infinity],faceHi=[-Infinity,-Infinity,-Infinity];
  for(const p of face)for(let k=0;k<3;k++){faceLo[k]=Math.min(faceLo[k],p[k]);faceHi[k]=Math.max(faceHi[k],p[k]);}
  const faceCenter=faceLo.map((v,k)=>(v+faceHi[k])*.5);
  const radii=faceLo.map((v,k)=>Math.max(.015,(faceHi[k]-v)*.5));
  const shoulderRadius=norm(diff(positionOf(rest[shoulders[0]]),positionOf(rest[shoulders[1]])))*.25;
  const points=new Map([...eligible].map(([i,p])=>[i,extremes(p)]));
  const bindings=[];
  for(const [i,marks] of points){
    const n=nodes[i],isEar=earTipName(n.name),matureEar=/^FinEar_/.test(n.name);
    let ancestor=n.parent,depth=0;
    while(ancestor>=0&&hairName(nodes[ancestor].name)&&points.has(ancestor)){depth++;ancestor=nodes[ancestor].parent;}
    // Rooted hair: leave the first weighted joint and its seam exactly in
    // the existing head frame. Only subsequent weighted joints can bend.
    if(!isEar&&(depth===0||ancestor!==head))continue;
    if(isEar&&(n.parent<0||nodes[n.parent].parent!==head))continue;
    const p=positionOf(rest[i]),rel=diff(p,positionOf(rest[head]));
    const side=Math.abs(rel[0])<.014?0:Math.sign(rel[0]);
    const front=rel[2]>.055;
    // Descendant witness extremes in this node's bind frame make an
    // ancestor's bend accountable for effects beyond its immediate pivot.
    const witness=marks.slice();
    for(const [j,ms] of points){
      if(j===i)continue;
      let parent=nodes[j].parent;
      while(parent>=0&&parent!==i)parent=nodes[parent].parent;
      if(parent!==i)continue;
      for(const v of ms)witness.push(toLocal(rest[i],transformPoint(rest[j],v)));
    }
    const q=bindRotation(rest[i]).q;
    bindings.push({i,isEar,matureEar,depth:Math.max(1,depth),side,front,bind:q,inv:quatInverse(q),
      witness:extremes(witness),state:[{x:0,v:0},{x:0,v:0},{x:0,v:0}]});
  }
  return {owner:nodes,head,shoulders,restHead:rest[head],faceCenter,radii,shoulderRadius,bindings};
}

// One step by the frame owner, not by repeated rendering, picking or FK.
// A critically damped filter is stable in closed form at bounded timesteps;
// farther child joints respond later and retain the authored local shape.
export function createCranialDynamics(asset,rest){
  const binding=makeBinding(asset,rest);
  if(!binding?.bindings.length)return null;
  function apply(pose,dt){
    dt=clamp(dt,0,.05);
    const sec=pose.secondary??{},touch=pose.tactile??{},touchSide=poseSide(touch.side);
    const amount=cranialContactAmount(touch);
    const read=clamp(pose.activityPose?.read,0,1),nap=clamp(pose.activityPose?.nap,0,1);
    const calm=1-.25*read-.6*nap,records=new Map();
    for(const b of binding.bindings){
      const contact=amount*(touchSide===0?.4:touchSide===b.side?1:b.isEar?0:.12);
      const channel=b.side<0?finite(sec.hairL):b.side>0?finite(sec.hairR):finite(sec.hairBack);
      const depth=b.depth;
      // Distinct drive on front fringe vs long rear locks; forelock pitch
      // moves away from the face, never intentionally inward.
      let pitch,roll,yaw;
      if(b.isEar){
        const ear=finite(sec[b.side<0?'finEarL':'finEarR']);
        pitch=0;roll=b.side*clamp(ear*.10+contact*.055,b.matureEar?0:-rad(4),b.matureEar?.040:rad(6));yaw=b.side*contact*(b.matureEar?.008:.024);
      }else{
        pitch=clamp(finite(sec.hairBack)*.27*(b.front?-.32:1),-rad(6),rad(9));
        roll=clamp(channel*.36+contact*b.side*.088,-rad(9),rad(9));
        if(b.front){pitch=Math.min(pitch-contact*.045,0);roll*=.58;}
        yaw=clamp(finite(pose.headYaw)*-.07+contact*b.side*.024,-rad(5),rad(5));
      }
      const omega=(b.isEar?18:12)/(1+.22*(depth-1)),depthNorm=Math.sqrt(depth),decay=Math.exp(-omega*dt);
      spring(b.state[0],calm*pitch/depthNorm,omega,dt,decay);
      spring(b.state[1],calm*yaw/depthNorm,omega,dt,decay);
      spring(b.state[2],calm*roll/depthNorm,omega,dt,decay);
      const angles=b.state.map(s=>Math.abs(s.x)<1e-5?0:s.x);
      if(angles.some(x=>x!==0))records.set(b.i,{angles,bind:b.bind,inv:b.inv,witness:b.witness});
    }
    return {...pose,cranialKinematic:{binding,records}};
  }
  // A held drag reuses the exact same material binding and collision limit.
  // The original cranial records are frozen while the host owns the held pose;
  // this adds only the one clocked host load (no second independently ticking
  // hair simulation and no pose-field authority).
  function dragPose(pose,load){
    const a=clamp(load,-1,1);
    if(Math.abs(a)<.0001||pose.locomotion!=='ground'||finite(pose.activityPose?.seated)>.01||
      finite(pose.activityPose?.nap)>.01||finite(pose.activityPose?.eat)>.01||pose.tailSupport||pose.phaseMotion||
      Math.hypot(...(pose.rootVelocity??[Infinity]))>.015)return pose;
    const calm=1-.35*clamp(pose.activityPose?.read,0,1),turn=finite(pose.rootYaw),headTurn=turn+finite(pose.headYaw);
    const x=a*Math.cos(turn)*calm,z=a*Math.sin(turn)*calm;
    const hx=a*Math.cos(headTurn)*calm,hz=a*Math.sin(headTurn)*calm;
    const original=ownedCranialProfile(pose.cranialKinematic,asset.nodes),records=new Map(original?.records??[]);
    for(const b of binding.bindings){
      if(b.front||b.isEar)continue; // fringe and original fin limits remain intact
      const base=records.get(b.i),gain=.075/Math.sqrt(b.depth);
      const angles=(base?.angles??[0,0,0]).slice();
      angles[0]=clamp(angles[0]+gain*hz,-rad(6),rad(9));
      angles[2]=clamp(angles[2]-gain*hx,-rad(9),rad(9));
      records.set(b.i,{angles,bind:b.bind,inv:b.inv,witness:b.witness});
    }
    return {...pose,headRoll:finite(pose.headRoll)+.055*x,headPitch:finite(pose.headPitch)-.040*z,cranialKinematic:{binding,records}};
  }
  return {apply,dragPose,summary:()=>binding.bindings.map(b=>({node:asset.nodes[b.i].name,depth:b.depth,side:b.side,ear:b.isEar,witness:b.witness.length}))};
}
export function ownedCranialProfile(profile,nodes){
  return profile?.binding?.owner===nodes?profile:null;
}

// Current head orientation and current shoulder centers are required.
// A local bone limit cannot infer them from an old frame.
export function cranialColliders(profile,world){
  const b=profile.binding,h=world[b.head],s=b.shoulders.map(i=>positionOf(world[i])),a=s[0],ab=diff(s[1],a);
  const {q,scales}=bindRotation(h),inv=quatInverse(q),pos=positionOf(h),rest=b.restHead;
  const minRadius=Math.min(...b.radii);
  const abSquared=Math.max(1e-8,dot(ab,ab));
  const clearance=p=>{
    const restP=transformPoint(rest,rotateVector(inv,diff(p,pos)).map((v,k)=>v/scales[k]));
    const dh=norm(diff(restP,b.faceCenter).map((v,k)=>v/b.radii[k]))-1;
    const t=clamp(dot(diff(p,a),ab)/abSquared,0,1),on=a.map((v,k)=>v+ab[k]*t);
    return [dh*minRadius,norm(diff(p,on))-b.shoulderRadius];
  };

  // Precompute the current-head inverse, authored rest transform and
  // ellipsoid-normalization as one linear chart. The same physical head
  // and shoulder colliders are reused for every local bone in this FK pass.
  const axes=[[1,0,0],[0,1,0],[0,0,1]].map(e=>rotateVector(inv,e));
  const c=new Float64Array(9),shift=new Float64Array(3);
  for(let row=0;row<3;row++){
    shift[row]=(rest[12+row]-b.faceCenter[row])/b.radii[row];
    for(let col=0;col<3;col++){
      const u=axes[col];
      c[row*3+col]=(rest[row]*(u[0]/scales[0])+rest[4+row]*(u[1]/scales[1])+
        rest[8+row]*(u[2]/scales[2]))/b.radii[row];
    }
  }
  const [px,py,pz]=pos,[ax,ay,az]=a,[dx,dy,dz]=ab;
  let headSquared=0,shoulderSquared=0;
  function squared(m,p){
    const [x,y,z]=p;
    const wx=m[0]*x+m[4]*y+m[8]*z+m[12],wy=m[1]*x+m[5]*y+m[9]*z+m[13],wz=m[2]*x+m[6]*y+m[10]*z+m[14];
    const vx=wx-px,vy=wy-py,vz=wz-pz;
    const hx=c[0]*vx+c[1]*vy+c[2]*vz+shift[0],hy=c[3]*vx+c[4]*vy+c[5]*vz+shift[1],hz=c[6]*vx+c[7]*vy+c[8]*vz+shift[2];
    headSquared=hx*hx+hy*hy+hz*hz;
    const t=clamp(((wx-ax)*dx+(wy-ay)*dy+(wz-az)*dz)/abSquared,0,1);
    const sx=wx-(ax+dx*t),sy=wy-(ay+dy*t),sz=wz-(az+dz*t);
    shoulderSquared=sx*sx+sy*sy+sz*sz;
  }
  // A chain's extremal witness set has at most six points. Reuse the
  // Float32 transforms (same rounding as the previous solver), and retain
  // double precision for squared monotone distance thresholds.
  const local=new Float32Array(16),before=new Float32Array(16),after=new Float32Array(16);
  const headMin=new Float64Array(6),shoulderMin=new Float64Array(6);
  clearance.fastLimit=(record,entry,baseQ,parentWorld)=>{
    const marks=record.witness;
    matrixTRS(local,entry.t,baseQ,entry.s);
    if(parentWorld)matrixMultiply(before,parentWorld,local);else before.set(local);
    for(let i=0;i<marks.length;i++){
      squared(before,marks[i]);
      const h=Math.max(0,Math.min(1,Math.sqrt(headSquared))-.0005/minRadius);
      const s=Math.max(0,Math.min(b.shoulderRadius,Math.sqrt(shoulderSquared))-.0005);
      headMin[i]=h*h;shoulderMin[i]=s*s;
    }
    for(const factor of [1,.5,.25,.125]){
      const delta=quatMul(record.inv,quatMul(qScale(record.angles,factor),record.bind));
      matrixTRS(local,entry.t,quatMul(baseQ,delta),entry.s);
      if(parentWorld)matrixMultiply(after,parentWorld,local);else after.set(local);
      let safe=true;
      for(let i=0;i<marks.length;i++){
        squared(after,marks[i]);
        const h=headSquared-headMin[i],s=shoulderSquared-shoulderMin[i];
        // Squaring is equivalent to the original signed threshold, except
        // for floating-point round-off exactly at its boundary. Resolve
        // that narrow case with the original signed calculation, never
        // grant an extra penetration tolerance.
        if(!Number.isFinite(h)||!Number.isFinite(s)||Math.abs(h)<=1e-10||Math.abs(s)<=1e-10){
          const base=clearance(transformPoint(before,marks[i]));
          if(!clearance(transformPoint(after,marks[i])).every((d,j)=>d>=Math.min(0,base[j])-0.0005)){safe=false;break;}
        }else if(h<0||s<0){safe=false;break;}
      }
      if(safe)return delta;
    }
    return null;
  };
  return clearance;
}
export function limitCranialDelta(record,entry,baseQ,parentWorld,clearance){
  if(!record)return null;
  if(clearance.fastLimit&&record.witness.length<=6)return clearance.fastLimit(record,entry,baseQ,parentWorld);
  const local=new Float32Array(16),before=new Float32Array(16),after=new Float32Array(16);
  matrixTRS(local,entry.t,baseQ,entry.s);
  if(parentWorld)matrixMultiply(before,parentWorld,local);else before.set(local);
  const base=record.witness.map(p=>clearance(transformPoint(before,p)));
  // Preserve the original rig's contact; never increase penetration of
  // any proxy witness. Scale rotates a joint; translations remain fixed.
  for(const amount of [1,.5,.25,.125]){
    const q=quatMul(record.inv,quatMul(qScale(record.angles,amount),record.bind));
    matrixTRS(local,entry.t,quatMul(baseQ,q),entry.s);
    if(parentWorld)matrixMultiply(after,parentWorld,local);else after.set(local);
    const safe=record.witness.every((p,i)=>clearance(transformPoint(after,p)).every((d,j)=>d>=Math.min(0,base[i][j])-0.0005));
    if(safe)return q;
  }
  return null;
}

// Research-only derivative of the earlier root-anchored Mature ear field.
// Caller must supply that exact verified field and a fresh parsed asset.
// Original GLB files, texture, positions, normals, morphs and existing
// bindings stay untouched. Additional distal joint makes a two-segment fin.
// Old ordinary-size isolated ear trial was not accepted; this helper is not
// called from the production renderer/loader.
export function matureEarCandidate(asset,field){
  const nodes=asset.nodes,head=nodes.findIndex(n=>n.name==='head'),owner=nodes.find(n=>n.name==='Head');
  if(head<0||owner?.mesh==null||owner.skin==null||asset.skins.length!==1)throw Error('Mature ear source required');
  const skin=asset.skins[owner.skin],p=asset.meshes[owner.mesh]?.primitives?.[0],joint=skin.joints.indexOf(head);
  if(skin.joints.length!==240||joint<0||asset.materials[p?.mat]?.name!=='Material_head.001'||
      !field?.weights||field.weights.length!==p.pos.length/3||field?.pivots?.length!==2)throw Error('unmatched verified fin chart');
  for(let i=0;i<p.pos.length/3;i++){
    let sum=0;for(let k=0;k<4;k++)if(p.joints[4*i+k]===joint)sum+=p.weights[4*i+k];
    if(Math.abs(sum-1)>1e-5)throw Error('source head weighting changed');
    const w=field.weights[i];
    if(!Array.isArray(w)||w.length!==2||w.some(x=>!Number.isFinite(x)||x<0||x>1)||w[0]*w[1]>1e-8||
      (w[0]>0&&p.pos[3*i]>-.085)||(w[1]>0&&p.pos[3*i]<.085))throw Error('invalid protected ear field');
  }
  const headIB=skin.ibms[joint],added=[];
  function bone(name,parent,t,rootLocal){
    const id=nodes.length;
    nodes.push({i:id,name,parent,children:[],t,r:[0,0,0,1],s:[1,1,1],m:null,mesh:null,skin:null});
    nodes[parent].children=[...nodes[parent].children,id];
    const inv=new Float32Array(16),offset=new Float32Array(16);
    matrixTRS(offset,rootLocal.map(x=>-x),[0,0,0,1],[1,1,1]);
    matrixMultiply(inv,offset,headIB);skin.joints.push(id);skin.ibms.push(inv);
    return {id,j:skin.joints.length-1};
  }
  for(let s=0;s<2;s++){
    const sign=s===0?-1:1,side=s===0?'L':'R',pivot=field.pivots[s].map(x=>x*.001);
    if(Math.abs(sign*pivot[0]-.085)>1e-5)throw Error('unexpected rooted fin pivot');
    const span=[];
    for(let i=0;i<field.weights.length;i++){
      const x=sign*p.pos[3*i];if(field.weights[i][s]>.5&&x>=.125&&x<=.145)span.push(Array.from(p.pos.subarray(3*i,3*i+3)));
    }
    if(span.length<20)throw Error('missing fin chord');
    const mid=span.reduce((v,q)=>v.map((x,k)=>x+q[k]/span.length),[0,0,0]);
    const local=transformPoint(headIB,pivot),tip=transformPoint(headIB,mid);
    const root=bone('FinEar_'+side,head,local,local),distal=bone('FinEar_'+side+'_Distal',root.id,diff(tip,local),tip);
    added.push({root,distal,mid:Math.abs(mid[0])});
  }
  const js=p.joints.slice(),ws=p.weights.slice(),ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
  for(let i=0;i<field.weights.length;i++)for(let s=0;s<2;s++){
    const w=field.weights[i][s];if(w<=1e-7)continue;
    const a=added[s],u=ease((Math.abs(p.pos[3*i])-a.mid+.010)/.055);
    js.set([joint,a.root.j,a.distal.j,0],4*i);ws.set([1-w,w*(1-u),w*u,0],4*i);
  }
  p.joints=js;p.weights=ws;
  return {asset,added};
}

// Explicit, in-memory alternative to loading the old NPZ. The verified
// original head primitive contains 9082 render vertices, 8000 welded
// vertices, and one connected face/fin shell with 3391 welded members.
// This variant fixes the entire x<=125 mm root band (more conservative
// than the previous root witness), including decorations/headband.
// Derive from the actual connected topology; reject unknown geometries.
export function deriveMatureEarField(asset){
  const owner=asset.nodes.find(n=>n.name==='Head'),p=asset.meshes[owner?.mesh]?.primitives?.[0];
  if(!p?.idx||p.pos.length!==9082*3||asset.materials[p.mat]?.name!=='Material_head.001')throw Error('unmatched original Mature head');
  const lookup=new Map(),vertices=[],weld=new Uint16Array(p.pos.length/3);
  for(let i=0;i<weld.length;i++){
    const v=Array.from(p.pos.subarray(i*3,i*3+3)),key=v.map(x=>Math.round(x*1e6)).join(':');
    let j=lookup.get(key);
    if(j===undefined){j=vertices.length;lookup.set(key,j);vertices.push(v);}
    weld[i]=j;
  }
  if(vertices.length!==8000)throw Error('unmatched welded head chart');
  const edges=vertices.map(()=>new Map());
  for(let k=0;k<p.idx.length;k+=3){
    const ids=[weld[p.idx[k]],weld[p.idx[k+1]],weld[p.idx[k+2]]];
    for(let e=0;e<3;e++){
      const a=ids[e],b=ids[(e+1)%3];if(a===b)continue;
      const l=norm(diff(vertices[a],vertices[b]));edges[a].set(b,l);edges[b].set(a,l);
    }
  }
  // Both extrema are part of a single genuine connected head/fin shell.
  const min=vertices.reduce((a,v,i)=>v[0]<vertices[a][0]?i:a,0);
  const max=vertices.reduce((a,v,i)=>v[0]>vertices[a][0]?i:a,0);
  const component=new Set([min]),queue=[min];
  for(let i=0;i<queue.length;i++)for(const j of edges[queue[i]].keys())if(!component.has(j)){component.add(j);queue.push(j);}
  if(component.size!==3391||!component.has(max)||vertices[min][0]>-.18||vertices[max][0]<.18)throw Error('unexpected connected fin shell');
  const weights=Array.from(weld,()=>[0,0]),pivots=[];
  const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
  // One-time multi-source Dijkstra on this small connected surface. All
  // roots and any opposite-side vertex are immovable; only actual distal
  // vertices can have a nonzero motion or an ear-region hit label.
  const componentIds=[...component];
  for(const [s,sign] of [[0,-1],[1,1]]){
    const d=new Float64Array(vertices.length).fill(Infinity),visited=new Uint8Array(vertices.length);
    for(const i of component)if(sign*vertices[i][0]<=.125)d[i]=0;
    for(let k=0;k<componentIds.length;k++){
      let best=-1,m=Infinity;
      for(const i of componentIds)if(!visited[i]&&d[i]<m){m=d[i];best=i;}
      if(best<0)break;visited[best]=1;
      for(const [j,l] of edges[best])if(!visited[j]&&m+l<d[j])d[j]=m+l;
    }
    for(let i=0;i<weld.length;i++){
      const j=weld[i];if(component.has(j)&&sign*vertices[j][0]>.125)weights[i][s]=ease(d[j]/.025);
    }
    // Same actual shell cross-section pivot as the earlier study; use
    // intersection points, not a guessed painted ear bounding box.
    const plane=sign*.085,sections=new Map();
    for(let k=0;k<p.idx.length;k+=3){
      const ids=[weld[p.idx[k]],weld[p.idx[k+1]],weld[p.idx[k+2]]];
      if(!component.has(ids[0]))continue;
      for(let e=0;e<3;e++){
        const a=vertices[ids[e]],b=vertices[ids[(e+1)%3]],da=a[0]-plane,db=b[0]-plane;
        if(da*db>=0)continue;const t=da/(da-db),u=a.map((x,i)=>x+(b[i]-x)*t);
        sections.set(u.map(x=>Math.round(x*1e7)).join(':'),u);
      }
    }
    const median=values=>{values.sort((a,b)=>a-b);const mid=values.length>>1;return values.length%2?values[mid]:(values[mid-1]+values[mid])*.5;};
    const q=[...sections.values()];if(q.length<12)throw Error('unmatched root fin section');
    pivots.push([plane*1000,1000*median(q.map(v=>v[1])),1000*median(q.map(v=>v[2]))]);
  }
  return {weights,pivots};
}
