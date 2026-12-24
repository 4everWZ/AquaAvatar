import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices,createCaudalFrameLimiter} from './pose_rotations.mjs';
import {createCranialDynamics,limitCranialDelta,matureEarCandidate,deriveMatureEarField,cranialContactAmount} from './cranial_dynamics.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';
import {transformPoint,positionOf} from './pose_math.mjs';

const dist=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const identity=[0,0,0,1];
test('relative collision gate freezes a worsening rotation, accepts a retreat, and leaves bind translation',()=>{
  const entry={t:[0,0,0],r:identity,s:[1,1,1]},record={
    witness:[[0,-1,0]],bind:identity,inv:identity,angles:[0,0,.20]};
  const toward=p=>[-p[0]-.01],away=p=>[p[0]-.01];
  assert.equal(limitCranialDelta(record,entry,identity,null,toward),null);
  assert.ok(limitCranialDelta(record,entry,identity,null,away));
});

const enabled=process.env.AQUA_VERIFY_CRANIAL_RIG==='1';
const root=process.env.AQUA_CRANIAL_REPO??new URL('../../../',import.meta.url).pathname;
const src=form=>fs.readFileSync(path.join(root,'.local/models',form+'_milestones/r18_flow','aqua_'+form+'_r18_flow.glb'));
function samples(asset){
  const rows=[];
  for(const n of asset.nodes){
    if(n.mesh==null||n.skin==null)continue;
    const skin=asset.skins[n.skin];
    for(const p of asset.meshes[n.mesh].primitives){
      const mat=asset.materials[p.mat]?.name??'';
      if(!p.joints||!p.weights||!(/_Hair_00_HAIR_|^Material_hair$|CatEar|ivory silk|Material_head\.001/i.test(mat)))continue;
      const step=Math.max(1,Math.floor(p.pos.length/3/72));
      for(let i=0;i<p.pos.length/3;i+=step){
        let group=null,items=[];
        for(let k=0;k<4;k++){
          const j=p.joints[4*i+k],weight=p.weights[4*i+k],index=skin.joints[j],name=asset.nodes[index]?.name??'';
          if(!weight)continue;
          if(weight>.4&&/^J_Sec_Hair|^DS_hair_(?!970_)/.test(name))group='hair';
          if(weight>.4&&/CatEar|^FinEar_/.test(name))group='ear';
          items.push([index,weight,transformPoint(skin.ibms[j],Array.from(p.pos.subarray(i*3,i*3+3)))]);
        }
        if(group)rows.push({group,items});
      }
    }
  }
  return rows;
}
const skinPoint=(row,world)=>row.items.reduce((a,[i,w,p])=>a.map((v,k)=>v+w*transformPoint(world[i],p)[k]),[0,0,0]);
function rigEvidence(form,asset){
  const rest=evaluatePoseWorldMatrices(asset.nodes,{}),controller=createCranialDynamics(asset,rest);
  assert.ok(controller,form+' no real weighted bindings');
  const channels=controller.summary(),names=channels.map(x=>x.node);
  assert.ok(names.some(x=>/Hair|hair/.test(x)));
  assert.ok(!names.some(x=>/970_/.test(x)),'satin accessory was mistaken for hair');
  const ctr=createCaudalFrameLimiter(asset,{cranial:true,swingSoleClearance:false});
  const sample=samples(asset),roots=asset.nodes.filter(x=>(/^(J_Sec_Hair|DS_hair_(?!970_))/.test(x.name))&&/^(head|J_Bip_C_Head)$/.test(asset.nodes[x.parent]?.name??''));
  let maxRoot=0,maxBody=0,maxLength=0,hairPeak=0,earPeak=0,end=0;
  const engine=createMotionEngine({autoBlink:false,restYaw:0});
  engine.setIntent({prompt:'read',spatialTarget:[0,0,0],mood:'calm'});
  let pose;for(let i=0;i<150;i++)pose=engine.step(1/60);
  for(let i=0;i<105;i++){
    if(i===12)engine.setGazeTarget([.8,1.25,.8]);
    if(i===42)engine.setGazeTarget([-.7,1.22,.8]);
    if(i===65)engine.setGazeTarget(null);
    pose=engine.step(1/60);
    const amount=i>=13&&i<45?Math.sin(Math.PI*(i-12)/33):0;
    const input={...pose,tactile:{region:'hair',side:'R',amount,gesture:'rub'}};
    const frame=ctr.apply(input,1/60),w=evaluatePoseWorldMatrices(asset.nodes,frame);
    const base={...frame};delete base.cranialKinematic;
    const ctrl=evaluatePoseWorldMatrices(asset.nodes,base);
    for(const n of roots)maxRoot=Math.max(maxRoot,dist(positionOf(w[n.i]),positionOf(ctrl[n.i])));
    for(const n of asset.nodes){
      if(/^(head|J_Bip_C_Head|chest|J_Bip_C_Chest|hand\.[LR]|J_Bip_[LR]_Hand|foot\.[LR]|J_Bip_[LR]_Foot)$/.test(n.name))
        for(let k=0;k<16;k++)maxBody=Math.max(maxBody,Math.abs(w[n.i][k]-ctrl[n.i][k]));
      if(n.parent<0||!names.includes(n.name))continue;
      const a=dist(positionOf(w[n.i]),positionOf(w[n.parent])),b=dist(positionOf(ctrl[n.i]),positionOf(ctrl[n.parent]));
      maxLength=Math.max(maxLength,Math.abs(a-b));
    }
    if(i%4===0){
      for(const row of sample){
        const d=dist(skinPoint(row,w),skinPoint(row,ctrl));
        if(row.group==='hair')hairPeak=Math.max(hairPeak,d);else earPeak=Math.max(earPeak,d);
        if(i===104)end=Math.max(end,d);
      }
    }
  }
  assert.ok(maxRoot<1e-5,'hair root moved away from original head');
  assert.ok(maxBody<1e-5,'base head/body/hand/feet changed');
  assert.ok(maxLength<1e-5,'a weighted segment changed length');
  assert.ok(hairPeak>.002,'actual hair vertices did not move');
  return {form,nodes:channels.length,earTips:channels.filter(c=>c.ear).length,
    realSkinSamples:sample.length,rootMm:maxRoot*1000,bodyMax:maxBody,lengthMm:maxLength*1000,
    peakHairMm:hairPeak*1000,peakEarMm:earPeak*1000,lastSampleMm:end*1000};
}
test('actual r18 Q/M hair skins deform; rooted joints, head, shoulders, support and bone lengths stay fixed to shared body pose',{skip:!enabled},()=>{
  const report=['chibi','mature'].map(form=>rigEvidence(form,parseGlbBrowser(src(form))));
  assert.ok(report[0].earTips>0);assert.equal(report[1].earTips,0);
  console.log(JSON.stringify(report));
});
test('research-only two-segment Mature fin candidate uses former exact root-anchor field',{skip:!enabled||!process.env.AQUA_CRANIAL_FIN_FIELD},()=>{
  const asset=parseGlbBrowser(src('mature')),prior=JSON.parse(fs.readFileSync(process.env.AQUA_CRANIAL_FIN_FIELD,'utf8')),field=deriveMatureEarField(asset);
  let counts=[0,0]; for(let i=0;i<field.weights.length;i++)for(let side=0;side<2;side++){
    if(field.weights[i][side]>1e-7){counts[side]++;assert.ok(prior.weights[i][side]>0,'runtime region included unverified surface');}
  }
  assert.ok(counts.every(n=>n>300)); console.log('Conservative runtime field moving vertices:',counts);
  matureEarCandidate(asset,field);
  assert.equal(asset.skins[0].joints.length,244);
  const report=rigEvidence('mature-ear-candidate',asset);
  assert.equal(report.earTips,2);
  console.log(JSON.stringify(report));
});

test('Mature real ear field responds on selected side independently of a fixed head and other ear',{skip:!enabled},()=>{
  const asset=parseGlbBrowser(src('mature')),field=deriveMatureEarField(asset);matureEarCandidate(asset,field);
  const owner=asset.nodes.find(n=>n.name==='Head'),p=asset.meshes[owner.mesh].primitives[0],skin=asset.skins[owner.skin];
  const head=asset.nodes.findIndex(n=>n.name==='head');
  const engine=createMotionEngine({restYaw:0,autoBlink:false});engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});
  let pose;for(let i=0;i<100;i++)pose=engine.step(1/60);
  pose={...pose,secondary:{...pose.secondary,finEarL:0,finEarR:0,hairL:0,hairR:0,hairBack:0}};
  for(const side of ['L','R']){
    const c=createCaudalFrameLimiter(asset,{cranial:true,swingSoleClearance:false});let f;
    const base=evaluatePoseWorldMatrices(asset.nodes,pose);
    for(let i=0;i<45;i++)f=c.apply({...pose,tactile:{region:'ear',side,amount:1,gesture:'tap'}},1/60);
    const w=evaluatePoseWorldMatrices(asset.nodes,f),peaks=[0,0],protectedPeak=0;
    for(let i=0;i<p.pos.length/3;i++){
      const items=[];
      for(let k=0;k<4;k++){
        const j=p.joints[4*i+k],weight=p.weights[4*i+k];if(!weight)continue;
        items.push([skin.joints[j],weight,transformPoint(skin.ibms[j],Array.from(p.pos.subarray(i*3,i*3+3)))]);
      }
      const d=dist(skinPoint({items},base),skinPoint({items},w));
      for(let s=0;s<2;s++)if(field.weights[i][s]>1e-7)peaks[s]=Math.max(peaks[s],d);
      if(field.weights[i].every(x=>x<=1e-7))assert.ok(d<1e-6,'protected face/anchor moved');
    }
    assert.deepEqual(w[head],base[head]);
    const chosen=side==='L'?0:1;
    assert.ok(peaks[chosen]>.005,'selected fin must visibly change geometry');assert.ok(peaks[1-chosen]<1e-6,'other fin received direct motion');
    console.log('Mature actual selected ear '+side+': mm '+peaks.map(x=>x*1000).join('/'));
  }
});

test('a crown stroke directly excites rooted tissue; visual interest alone never presses hair or fins',()=>{
 for(const region of ['crown','hair','fin','ear']){
  for(const gesture of ['tap','rub','hold'])assert.equal(cranialContactAmount({region,gesture,amount:.53}),.53);
  for(const gesture of ['hover',undefined,'drag'])assert.equal(cranialContactAmount({region,gesture,amount:1}),0);
 }
 assert.equal(cranialContactAmount({region:'face',gesture:'tap',amount:.8}),0); // the actual head moves in response
 assert.equal(cranialContactAmount({region:'fin',gesture:'rub',amount:NaN}),0);
});

test('actual selected hair receives no direct load on hover at equal head/ear/shoulder pose', {skip:!process.env.AQUA_REVIEW_MODELS},()=>{
 for(const form of ['chibi','mature']){
  const asset=parseGlbBrowser(fs.readFileSync(path.join(process.env.AQUA_REVIEW_MODELS,form+'.glb')));
  const rest=evaluatePoseWorldMatrices(asset.nodes,{}),base={rootYaw:0,headYaw:0,secondary:{},activityPose:{}};
  const reference=createCranialDynamics(asset,rest),hover=createCranialDynamics(asset,rest),pressed=createCranialDynamics(asset,rest);
  assert.ok(reference&&hover&&pressed);
  let real=false;
  for(let i=0;i<18;i++){
   const off=reference.apply(base,1/60),look=hover.apply({...base,tactile:{region:'crown',side:'R',amount:.8,gesture:'hover'}},1/60);
   const hand=pressed.apply({...base,tactile:{region:'crown',side:'R',amount:.8,gesture:'rub'}},1/60);
   assert.deepEqual([...look.cranialKinematic.records], [...off.cranialKinematic.records]);
   real||=[...hand.cranialKinematic.records.values()].some(r=>r.angles.some(v=>Math.abs(v)>.001));
  }
  assert.ok(real,form+' measured crown hair must respond to a real stroke');
 }
});
