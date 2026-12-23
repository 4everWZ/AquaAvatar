import fs from'node:fs';import path from'node:path';import {pathToFileURL}from'node:url';import assert from'node:assert/strict';
const [rootArg,chibiArg,matureArg,outArg]=process.argv.slice(2);
if(!rootArg||!chibiArg||!matureArg||!outArg)throw Error('Usage: node benchmark_air_ball_bounds.mjs <repo> <chibi GLB> <mature GLB> <new report.json>');
const root=fs.realpathSync(rootArg),base=path.join(root,'packages/aqua-avatar-runtime/src');
const mod=async name=>import(pathToFileURL(path.join(base,name)).href);
const {parseGlbBrowser}=await mod('preview_gl.mjs'),{getAirBallArmBindings,evaluatePoseWorldMatrices,createCaudalFrameLimiter}=await mod('pose_rotations.mjs'),{createAirBallProbe:newProbe}=await mod('air_ball_probe.mjs'),{nearestTrianglePoint}=await mod('fluke_contact.mjs');
const {createMotionEngine}=await import(pathToFileURL(path.join(root,'packages/motion-engine/index.mjs')).href);
const {makeAirBallBounds}=await mod('air_ball_bounds.mjs');
// Direct exhaustive baseline: same old CPU rules, all actual primitives, exact
// F32 displayed morph positions, no broad-phase before skinning.
function oldProbe(asset,prims,arm){
 const skin=asset.skins[0],eligible={};
 for(const side of ['L','R']){
  const hand=arm[side][2],flags=skin.joints.map(j=>{for(let n=j;n>=0;n=asset.nodes[n].parent)if(n===hand)return true;return false;}),map=new Map();
  for(const p of prims){const src=p.src;if(!p.skin||!src.joints||!src.weights||!/skin/i.test(asset.materials[p.mat]?.name??''))continue;
   const f=new Uint8Array(src.pos.length/3);for(let i=0;i<f.length;i++){let total=0,w=0;for(let k=i*4;k<i*4+4;k++)if(src.weights[k]>0){total+=src.weights[k];if(flags[src.joints[k]])w+=src.weights[k];}f[i]=+(total>0&&w/total>.95);}map.set(p,f);
  }eligible[side]=map;
 }
 function point(p,i,world){
  const v=p.blendedPos,x=v[3*i],y=v[3*i+1],z=v[3*i+2],out=[0,0,0];
  if(!p.skin){const m=world[p.owner];return m?[0,1,2].map(k=>m[k]*x+m[4+k]*y+m[8+k]*z+m[12+k]):[x,y,z];}
  let sum=0;for(let k=i*4;k<i*4+4;k++){const w=p.src.weights[k];if(!(w>0))continue;sum+=w;const j=p.src.joints[k],m=skin.ibms[j],W=world[skin.joints[j]],u=m[0]*x+m[4]*y+m[8]*z+m[12],v=m[1]*x+m[5]*y+m[9]*z+m[13],q=m[2]*x+m[6]*y+m[10]*z+m[14];for(let axis=0;axis<3;axis++)out[axis]+=w*(W[axis]*u+W[axis+4]*v+W[axis+8]*q+W[axis+12]);}
  return sum>0?out.map(v=>v/sum):[x,y,z];
 }
 function clearance(world,center,radius,side){
  let best=Infinity;
  for(const p of prims){const n=p.src.pos.length/3,xyz=new Float32Array(n*3),f=eligible[side].get(p);for(let i=0;i<n;i++)xyz.set(point(p,i,world),i*3);
   const get=i=>xyz.subarray(i*3,i*3+3),count=p.src.idx?.length??n;
   for(let i=0;i<count-2;i+=3){const a=p.src.idx?.[i]??i,b=p.src.idx?.[i+1]??i+1,c=p.src.idx?.[i+2]??i+2;if(f?.[a]&&f[b]&&f[c])continue;let outside=false;for(let k=0;k<3;k++){const lo=Math.min(xyz[3*a+k],xyz[3*b+k],xyz[3*c+k]),hi=Math.max(xyz[3*a+k],xyz[3*b+k],xyz[3*c+k]);if(center[k]<lo-radius||center[k]>hi+radius){outside=true;break;}}if(outside)continue;const hit=nearestTrianglePoint(center,get(a),get(b),get(c)),dist=Math.hypot(...center.map((x,j)=>x-hit[j]));best=Math.min(best,dist);}
  }return Number.isFinite(best)?best:radius+.000001;
 }return {clearance};
}
let rng=13579;const rnd=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/2**32;};
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),scale=(a,k)=>a.map(x=>x*k),norm=a=>Math.hypot(...a),unit=a=>scale(a,1/norm(a)),pos=m=>Array.from(m.slice(12,15));
const q=(a,p)=>[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*p)];
const all={};
for(const form of ['chibi','mature']){
 const asset=parseGlbBrowser(fs.readFileSync(form==='chibi'?chibiArg:matureArg)),arm=getAirBallArmBindings(asset.nodes),meshOwner=new Map();
 for(const n of asset.nodes)if(n.mesh!==null&&!meshOwner.has(n.mesh))meshOwner.set(n.mesh,n.i);
 const prims=[];for(const [mi,m]of asset.meshes.entries())for(const [pi,src]of m.primitives.entries())prims.push({mi,pi,src,skin:!!(src.joints&&src.weights&&asset.skins.length),owner:meshOwner.get(mi)??-1,mat:src.mat,blendedPos:new Float32Array(src.pos)});
 const e=createMotionEngine({autoBlink:true,restYaw:0}),lim=createCaudalFrameLimiter(asset);e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});let pose;for(let i=0;i<180;i++)pose=lim.apply(e.step(1/60),1/60);
 const evaluate=p=>evaluatePoseWorldMatrices(asset.nodes,p),old=oldProbe(asset,prims,arm,evaluate),fast=newProbe(asset,prims,arm,evaluate);assert(old&&fast);
 const W=evaluate(pose),acc=[],oldTimes=[],newTimes=[];let buildAt=performance.now();const bounds=makeAirBallBounds(asset,prims);const buildMs=performance.now()-buildAt;assert(bounds);
 const blocks=bounds.reduce((s,p)=>s+p.blocks.length,0);const warm=fast.clearance(W,[2,2,2],.03,'L');assert(warm>.03);
 const cases=[];
 for(const side of ['L','R']){
  const [s,el,w]=arm[side].map(i=>pos(W[i])),len=norm(sub(el,s))+norm(sub(w,el)),aim=unit(add(sub(w,s),scale(side==='L'?[0,.04,.05]:[.03,.05,.04],asset.height))),target=add(s,scale(aim,len*.91)),center=add(target,scale(aim,asset.height*.05)),r=asset.height*.022;
  for(const weight of [0,.2,.45,.65,.9,1])cases.push({type:'measured_'+side,side,pose:{...pose,toyReach:{side,target,weight}},center,r});
  for(let j=0;j<6;j++){
   const center2=add(center,[(rnd()-.5)*.2,(rnd()-.5)*.2,(rnd()-.5)*.2]),weight=rnd();
   cases.push({type:'random_near_'+side,side,pose:{...pose,toyReach:{side,target,weight}},center:center2,r:r*(.6+rnd()*.8)});
  }
  // Deliberate sphere around wrist/cloth/body, plus remote negative.
  for(const [name,c]of [['actual_wrist',w],['near_cloth',add(w,[0,-.06,-.03])],['near_torso',add(s,[0,-.08,.06])],['far',[2,2,2]]])cases.push({type:name,side,pose,center:c,r});
 }
 let falseAccepts=0,blocked=0,free=0,maxDiff=0;
 for(const [i,q]of cases.entries()){
  // Actual per-target [0,1] values, including deliberately adversarial multi-morph
  // blends. Both queries see the very same Float32 buffers.
  if(i%4===0)for(const p of prims){
   p.blendedPos.set(p.src.pos);for(const t of p.src.targets??[]){const w=rnd()<.09?rnd():0;if(w<.001||!t.posDelta)continue;for(let k=0;k<p.blendedPos.length;k++)p.blendedPos[k]+=t.posDelta[k]*w;}
  }
  const world=evaluate(q.pose),t0=performance.now(),ref=old.clearance(world,q.center,q.r,q.side),t1=performance.now(),got=fast.clearance(world,q.center,q.r,q.side),t2=performance.now();
  oldTimes.push(t1-t0);newTimes.push(t2-t1);maxDiff=Math.max(maxDiff,Math.abs(ref-got));blocked+=ref<=q.r;free+=ref>q.r;
  if(ref<=q.r&&got>q.r)falseAccepts++;
  acc.push({type:q.type,ref,got,r:q.r,side:q.side,oldMs:t1-t0,newMs:t2-t1});
  if(Math.abs(ref-got)>1e-10)throw Error('clearance difference '+form+' '+JSON.stringify(acc.at(-1)));
 }
 all[form]={queries:cases.length,blocked,free,falseAccepts,maxDiff,buildMs,blocks,primitives:prims.length,oldP50:q(oldTimes,.5),oldP95:q(oldTimes,.95),newP50:q(newTimes,.5),newP95:q(newTimes,.95),rows:acc};
 console.log(form,JSON.stringify({...all[form],rows:undefined}));
}
fs.writeFileSync(outArg,JSON.stringify(all,null,2),{flag:'wx'});
