import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices,createCaudalFrameLimiter} from './pose_rotations.mjs';
import {positionOf,subtract,dot,cross,matrixMultiply,transformPoint} from './pose_math.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';

const root=new URL('../../../',import.meta.url);
const milestone=fs.readFileSync(new URL('apps/desktop-3d/model-milestone.txt',root),'utf8').trim();
const deg=r=>r*180/Math.PI;
function weightedQuantile(samples,axis,p){
  const a=[...samples].sort((x,y)=>x[axis]-y[axis]),target=p*a.reduce((s,v)=>s+v.w,0);
  let sum=0;for(const e of a)if((sum+=e.w)>=target)return e[axis];return a.at(-1)[axis];
}

// Independently measure the visible shoe: area-weighted rear and front of the lower
// patent leather upper/sole. The toe bone alone can face out while the shoe faces in.
function measureShoe(asset,world,foot,toe,sign,right,forward){
  const skin=asset.skins[0],pal=skin.joints.map((j,i)=>{const m=new Float32Array(16);matrixMultiply(m,world[j],skin.ibms[i]);return m;});
  const points=[];let sole=Infinity;
  for(const mesh of asset.meshes)for(const p of mesh.primitives){
    if(!/patent shoes|Shoes_01_CLOTH/i.test(asset.materials[p.mat]?.name??'')||!p.joints||!p.idx)continue;
    const n=p.pos.length/3,weights=new Float32Array(n),cache=new Map();
    for(let i=0;i<n;i++)for(let k=0;k<4;k++)if([foot,toe].includes(skin.joints[p.joints[4*i+k]]))weights[i]+=p.weights[4*i+k];
    function skinPoint(i){
      if(cache.has(i))return cache.get(i);
      const xyz=p.pos.subarray(3*i,3*i+3),v=[0,0,0];let sw=0;
      for(let k=0;k<4;k++){const w=p.weights[4*i+k];if(!w)continue;const t=transformPoint(pal[p.joints[4*i+k]],xyz);for(let c=0;c<3;c++)v[c]+=w*t[c];sw+=w;}
      for(let c=0;c<3;c++)v[c]/=Math.max(1e-9,sw);cache.set(i,v);return v;
    }
    for(let i=0;i<p.idx.length;i+=3){
      const ids=[p.idx[i],p.idx[i+1],p.idx[i+2]];if(ids.reduce((s,j)=>s+weights[j],0)<=1.5)continue;
      const tri=ids.map(skinPoint);sole=Math.min(sole,...tri.map(v=>v[1]));
      const w=Math.hypot(...cross(subtract(tri[1],tri[0]),subtract(tri[2],tri[0])));if(w<1e-16)continue;
      const center=tri[0].map((x,c)=>(x+tri[1][c]+tri[2][c])/3);points.push({x:dot(center,right),z:dot(center,forward),y:center[1],w});
    }
  }
  assert.ok(points.length>60,'actual shoe surface was sampled');
  const ys=points.map(p=>p.y).sort((a,b)=>a-b),low=sole+.52*(ys[Math.floor(.95*(ys.length-1))]-sole);
  const area=points.filter(p=>p.y<low),heel=weightedQuantile(area,'z',.14),tip=weightedQuantile(area,'z',.84);
  function centroid(rows){const w=rows.reduce((s,e)=>s+e.w,0);return ['x','z'].map(key=>rows.reduce((s,e)=>s+e[key]*e.w,0)/w);}
  const back=centroid(area.filter(e=>e.z<heel)),front=centroid(area.filter(e=>e.z>tip));
  return {toeAngle:deg(Math.atan2(sign*(front[0]-back[0]),front[1]-back[1])),sole};
}

for(const form of ['chibi','mature']){
  const file=new URL('.local/models/'+form+'_milestones/'+milestone+'/aqua_'+form+'_'+milestone+'.glb',root);
  test(form+' default knees track the actual shoes while standing, sitting, rising and turning',
    {skip:!fs.existsSync(file)&&'Private active production rig is not present'},()=>{
    const a=parseGlbBrowser(fs.readFileSync(file)),ns=a.nodes.map(n=>n.name);
    const named=(side,k)=>(form==='chibi'?['J_Bip_'+side+'_'+['UpperLeg','LowerLeg','Foot','ToeBase'][k]]:
      [[ 'upper_leg.','lower_leg.','foot.','toes.'][k]+side,['thigh.','shin.','foot.','toe.'][k]+side]).map(v=>ns.indexOf(v)).find(i=>i>=0);
    const joints=['L','R'].map(s=>[0,1,2,3].map(k=>named(s,k)));assert.ok(joints.flat().every(Number.isInteger));
    const bind=evaluatePoseWorldMatrices(a.nodes,{}),signs=joints.map((j,s)=>Math.sign(bind[j[0]][12]-bind[joints[1-s][0]][12]));
    const e=createMotionEngine({autoBlink:false,restYaw:0}),lim=createCaudalFrameLimiter(a);
    const set=(prompt,target)=>e.setIntent({prompt,mood:'calm',urgency:.28,spatialTarget:target??[...e.getState().frame.rootPosition]});
    e.relocate([0,0,0]);set('idle',[0,0,0]);for(let i=0;i<180;i++)lim.apply(e.step(1/60),1/60);
    for(let t=0;t<=620;t++){
      if(t===30||t===450)set('sit');if(t===180||t===360)set('idle');if(t===300)set('walk',[-.15,0,.10]);
      const f=lim.apply(e.step(1/60),1/60),w=evaluatePoseWorldMatrices(a.nodes,f);
      const yaw=f.rootYaw||0,right=[Math.cos(yaw),0,-Math.sin(yaw)],forward=[Math.sin(yaw),0,Math.cos(yaw)];
      for(let s=0;s<2;s++){
        const [h,k,ankle,toe]=joints[s].map(i=>positionOf(w[i])),axis=subtract(ankle,h),upper=subtract(k,h);
        const along=dot(upper,axis)/dot(axis,axis),pole=subtract(upper,axis.map(v=>v*along)),sign=signs[s];
        const outside=sign*dot(pole,right),ahead=dot(pole,forward),shoeBone=subtract(toe,ankle);
        const angle=deg(Math.atan2(sign*dot(shoeBone,right),dot(shoeBone,forward)));
        assert.ok(angle>=-1&&angle<16,form+' toe points inward or excessively out at '+t+': '+angle);
        // Near full extension the bend angle is ill-conditioned; use signed millimetres.
        assert.ok(outside>=-.0015,form+' knee inside hip/ankle support line at '+t+': '+outside);
        if(Math.hypot(...pole)>.025)assert.ok(ahead>0,form+' knee flexed behind support plane at '+t);
        if(t===0||t===100||t===620){
          const actual=measureShoe(a,w,joints[s][2],joints[s][3],sign,right,forward);
          assert.ok(actual.toeAngle>=0&&actual.toeAngle<=15,form+' actual toe box inward/turned out: '+actual.toeAngle);
          assert.ok(actual.sole>=-.0008&&actual.sole<.002,form+' actual plantar surface drifted: '+actual.sole);
        }
      }
    }
  });
}
