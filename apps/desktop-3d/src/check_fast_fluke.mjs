// Native/Node paired experiment on an imported rig. Witnesses come directly
// from the whale-tail material's skin weights and inverse binds.
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {advanceFlukeScene,createFlukeBubble} from './fluke_bubble.mjs';

const assert=(ok,reason)=>{if(!ok)throw Error(reason);};
const distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const add=(a,b)=>a.map((v,k)=>v+b[k]);
const mul=(m,p)=>[0,1,2].map(k=>m[k]*p[0]+m[4+k]*p[1]+m[8+k]*p[2]+m[12+k]);
const fps=120,frameTime=16/fps,midTime=8/fps;
function lift(){
  const e=createMotionEngine({autoBlink:false});
  for(let i=0;i<180;i++)e.step(1/60);
  e.setTailIntent({lift:1,extension:1});
  return e;
}
function centroid(rig,p,ids,w){
  const sum=[0,0,0],s=rig.skins[0];
  for(const v of ids){
    const vertex=[0,0,0],xyz=p.pos.subarray(3*v,3*v+3);let total=0;
    for(let i=v*4;i<v*4+4;i++){
      const j=p.joints[i],weight=p.weights[i];if(!weight)continue;
      const at=mul(w[s.joints[j]],mul(s.ibms[j],xyz));
      for(let k=0;k<3;k++)vertex[k]+=weight*at[k];
      total+=weight;
    }
    for(let k=0;k<3;k++)sum[k]+=vertex[k]/(3*total);
  }
  return sum;
}
// Put an independent, moving sphere exactly at p at mid-time, using the
// ordinary release parameters. It is free from then on in every arm.
function releaseAt(p,h){
  const r=h*.02, b=createFlukeBubble();
  b.release([p[0]+r*3.2*midTime-r*3.5,p[1]-r*(.18*midTime+.08*midTime*midTime+.1),p[2]],h);
  return b;
}
export function checkFastFluke(rig,contactAt,paintHit){
  const h=rig.height,r=h*.02,driver=lift(),poses=[driver.getState().frame];
  for(let j=0;j<16;j++)poses.push(driver.step(1/fps));
  const worlds=[0,8,16].map(j=>evaluatePoseWorldMatrices(rig.nodes,poses[j]));
  const skin=rig.skins[0],fluke=skin.joints.map(n=>/^(?:Q fluke|Aqua_fluke)[.][LR]$/i.test(rig.nodes[n].name));
  const mesh=rig.meshes.flatMap(m=>m.primitives).find(p=>/sapphire.*fluke|sapphire whale tail/i.test(rig.materials[p.mat]?.name));
  assert(mesh?.idx,'actual whale-tail material unavailable');
  const samples=[];
  for(let j=0;j+2<mesh.idx.length;j+=3*17){
    const ids=Array.from(mesh.idx.subarray(j,j+3));if(!ids.every(v=>[0,1,2,3].reduce((s,k)=>s+(fluke[mesh.joints[v*4+k]]?mesh.weights[v*4+k]:0),0)>.7))continue;
    const [a,b,c]=worlds.map(w=>centroid(rig,mesh,ids,w));
    samples.push({triangle:j/3,p:b,travel:distance(a,c),outer:Math.abs(b[0])});
  }
  samples.sort((a,b)=>b.outer-a.outer);
  let match;
  for(const s of samples){
    // A narrow grazing contact may be missed even when travelled distance is less than the sphere diameter.
    for(const shift of [[0,0,0],[0,.92*r,0],[0,-.92*r,0],[.92*r,0,0],[-.92*r,0,0],[0,0,.92*r],[0,0,-.92*r]]){
      const p=s.p.map((v,i)=>v+shift[i]),b=releaseAt(p,h);
      if(contactAt(poses[0],b.view().center,r)||!contactAt(poses[8],p,r))continue;
      if(b.tick(frameTime,(p,r)=>contactAt(poses[16],p,r)))continue;
      match={...s,p};break;
    }
    if(match)break;
  }
  assert(match,'no positive middle-pose witness missed by both ends');
  const eye=[0,h*.58,h*2.45],ray=match.p.map((v,k)=>(v-eye[k])/distance(eye,match.p));
  function observe(mid,draw=false,fpsDiv=1){
    const body=lift(),b=releaseAt(mid,h);let step=0,queries=0,at=0,pixels=null;
    for(let i=0;i<fpsDiv;i++)advanceFlukeScene(frameTime/fpsDiv,dt=>{step++;return body.step(dt);},b,(pose,c,r)=>{queries++;return contactAt(pose,c,r);},pose=>{
      assert(at===0,'double physical contact');at=step/fps;
      if(draw && paintHit) pixels=paintHit(pose,b.view());
    });
    return {at,queries,pixels,phase:b.phase()};
  }
  const hit=observe(match.p,true);
  assert(hit.at>0&&hit.at<frameTime&&hit.phase==='burst','production body-clock path failed the middle-pose contact');
  const split=observe(match.p,false,8);
  assert(Math.abs(split.at-hit.at)<1e-9,'display batching changed the impact time');
  for(const sign of [-1,1]){
    const p=add(match.p,ray.map(v=>v*sign*h*.72));
    assert(distance(ray,p.map((v,k)=>(v-eye[k])/distance(eye,p)))<1e-10,'unmatched camera ray');
    const miss=observe(p);assert(!miss.at&&miss.phase==='floating','same projected middle point but wrong depth popped');
  }
  return {triangle:match.triangle,endpointOnly:false,actualMiddle:true,intervalMs:+(frameTime*1000).toFixed(2),radiusMm:+(r*1000).toFixed(2),surfaceTravelMm:+(match.travel*1000).toFixed(2),impactMs:+(hit.at*1000).toFixed(2),splitImpactMs:+(split.at*1000).toFixed(2),depthMisses:2,queriesUntilHit:hit.queries,popPixels:hit.pixels};
}
