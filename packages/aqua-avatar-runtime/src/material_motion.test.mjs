import test from 'node:test';
import assert from 'node:assert/strict';
import {createCaudalElasticity,makeCaudalWarp} from './caudal_elastic.mjs';
import {createClothDynamics,ownedClothProfile} from './cloth_dynamics.mjs';
import fs from 'node:fs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices,createCaudalFrameLimiter} from './pose_rotations.mjs';
import {elasticGeometry} from './caudal_elastic.mjs';
import {createShaftTissue,shaftWeight} from './shaft_tissue.mjs';
import {createFlukeProbe} from './fluke_contact.mjs';
import {createLeafPresses,materialHit} from './leaf_indentation.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';

test('held pressure belongs to one contact and relaxes without another tap or unrestricted load',()=>{
 const e={side:1,s:.70,c:.55,d:.9,thickness:.050,spanRadius:.18,chordRadius:.16,strength:.65,dir:[0,-1,0]};
 const step=(p,n=1)=>{let a;for(let k=0;k<n;k++)a=p.step(1/60);return a};
 for (const L of [.43,.96]){
   const p=createLeafPresses(L);assert.equal(p.hit(e),true);assert.equal(p.release(undefined),false);
   assert.ok(step(p,3)[0].depth>0);p.reset();
   const t=p.hold(e);assert.ok(t);assert.equal(p.held(t),true);
   assert.equal(p.hold({...e,side:-1}),null);assert.equal(p.hit(e),false);
   const settled=step(p,50)[0].depth;assert.ok(settled>.004&&settled<.008);assert.ok(Math.abs(step(p,30)[0].depth-settled)<.00004);
   assert.equal(p.release({}),false);assert.ok(p.held(t));assert.equal(p.release(t),true);assert.equal(p.release(t),false);
   assert.ok(step(p,4)[0].depth<settled);assert.equal(step(p,160).length,0);
   const stale=p.hold(e);step(p,192);assert.equal(p.held(stale),false);assert.equal(step(p,150).length,0);
   const abandoned=p.hold(e);p.reset();assert.equal(p.release(abandoned),false);assert.deepEqual(step(p),[]);
 }
});

const limit={length:.46,span:[.18,.16],thickness:.08,segments:6};
const sample={dt:1/60,shaftCenters:Array.from({length:6},(_,i)=>[0,.35-i*.05,0]),leafCenters:[[-.12,.03,0],[.12,.03,0]],grounded:true,contactVerified:true,contactY:[.035,.035]};
test('stationary tail never invents movement; a negative-x touch bends that leaf and dies away',()=>{
  const soft=createCaudalElasticity(limit);
  let v;for(let k=0;k<120;k++)v=soft.step(sample);
  assert.ok(v.shaft.every(x=>x===0));assert.ok(v.leaves.every(l=>!l.span&&!l.compression&&!l.chord));
  assert.equal(soft.touch('unknown',1),false);assert.equal(soft.touch('negative-x',.65),true);
  let peak=0;for(let k=0;k<36;k++){
    v=soft.step(sample);peak=Math.max(peak,Math.abs(v.leaves[0].span));assert.deepEqual(v.leaves[1],{compression:0,span:0,chord:0});assert.ok(v.leaves[0].compression<=.15);
  }
  assert.ok(peak>.002&&2*peak/limit.span[0]<Math.tan(8*Math.PI/180));
  for(let k=0;k<180;k++)v=soft.step(sample);
  assert.ok(Math.abs(v.leaves[0].span)<peak/1000);
  soft.reset();assert.ok(soft.step(sample).leaves.every(l=>l.span===0));
});
test('each leaf bears its own confirmed floor load; open air and the waist stay unchanged',()=>{
 const soft=createCaudalElasticity(limit);let v;for(let k=0;k<210;k++)v=soft.step({...sample,contactY:[.001,.03]});
 assert.ok(v.leaves[0].compression>.05);assert.equal(v.leaves[1].compression,0);
 const w=makeCaudalWarp(v,{center:[0,.03,0],yaw:0,span:limit.span,chord:.16,grounded:true});
 const a=[-.17,.01325,.013], b=[.14,.01325,.013], hip=[0,.4,.001];
 assert.ok(w(a,1)[1]>=0);assert.ok(Math.abs(w(a,1)[0]-a[0])>.0002);
 assert.ok(Math.abs(w(a,1)[1]-w.warpY(...a,1))<1e-10);
 assert.ok(Math.abs(w(b,1)[0]-b[0])<1e-8);assert.ok(w(hip,0).every((x,k)=>Math.abs(x-hip[k])<1e-8));
 for(let k=0;k<240;k++)v=soft.step({...sample,grounded:false});assert.ok(v.leaves[0].compression<.0001);
});
test('a ring pins the waist and moves its free edge after accelerations; rendering owns no clock',()=>{
 const M=(x,y,z)=>[1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1];
 const nodes=[{name:'hips',parent:-1},{name:'DS_skirt_1_01',parent:0},{name:'DS_skirt_1_02',parent:1}];
 const cloth=createClothDynamics(nodes,[M(0,.85,0),M(.12,.80,.02),M(.16,.70,.05)],0,Array(3).fill([0,0,0,1]),p=>p.rootPosition);
 let pose,frame;const advance=(x,dt=1/60)=>{pose={rootPosition:[x,0,0],rootYaw:0,footContacts:{},activityPose:{}};frame=cloth.apply(pose,dt);return frame.clothKinematic};
 for(let i=0;i<40;i++)advance(0);let q=advance(0);assert.equal(q[1],undefined);assert.deepEqual(q[2].angles,[0,0]);assert.equal(ownedClothProfile(q,[]),null);
 assert.equal(ownedClothProfile(q,nodes),q);let peak=0;
 for(let i=0;i<23;i++){q=advance(-.05*(i/22)**2);peak=Math.max(peak,Math.abs(q[2].angles[0]),Math.abs(q[2].angles[1]));}
 assert.ok(peak>.0001);assert.equal(cloth.apply(pose,1/60),frame);
 for(let i=0;i<360;i++)q=advance(-.05);assert.deepEqual(q[2].angles,[0,0]);
});
test('section material bends in the middle while its chord endpoints remain fixed',()=>{
 const s={shaft:Array(6).fill(0),leaves:[{compression:0,span:0,chord:.004},{compression:0,span:0,chord:0}]};
 const w=makeCaudalWarp(s,{center:[0,.14,0],yaw:0,span:[.22,.22],chord:.11,grounded:false,measuredChord:true,floorMix:[0,0]});
 const leading=[-.21,.14,-.05],mid=[-.21,.14,0],trailing=[-.21,.14,.05];
 assert.ok(Math.abs(w(leading,1,0)[1]-leading[1])<1e-10);
 assert.ok(Math.abs(w(trailing,1,0)[1]-trailing[1])<1e-10);
 assert.ok(w(mid,1,1)[1]-mid[1]>.0035);
 assert.ok(Math.abs(w(mid,1,1)[1]-w.warpY(...mid,1,1))<1e-10);
 assert.ok(Math.abs((w([mid[0],mid[1]+.006,mid[2]],1,1)[1]-w(mid,1,1)[1])-.006)<1e-10);
});

test('the free shaft bows under a supported curved bridge and stays taut on a straight one',()=>{
 const ctrl=createShaftTissue(limit),curved=sample.shaftCenters.map((p,i)=>[p[0],p[1],-.014*i*i]);
 const ends=[[-.09,.082,-.4],[.09,.082,-.4]],args={dt:1/60,shaftCenters:curved,leafCenters:ends,acceleration:null,contactVerified:true,floorMix:[0,0]};
 assert.deepEqual(ctrl.step(args).offset,[0,0]);let op;for(let k=0;k<90;k++)op=ctrl.step({...args,floorMix:[1,1]});
 assert.ok(op.offset[1]<-.003&&Math.hypot(...op.offset)<=op.limit);assert.ok(op.slack>0);assert.ok(shaftWeight(.22,op.range)===0&&shaftWeight(.99,op.range)===0);
 const mid=.5*(op.range[0]+op.range[1]);assert.equal(shaftWeight(mid,op.range),1);
 const zero={shaft:Array(limit.segments).fill(0),leaves:Array.from({length:2},()=>({span:0,chord:0,compression:0})),bow:op.offset};
 const w=makeCaudalWarp(zero,{center:[0,.03,0],yaw:0,span:limit.span,chord:.16,grounded:true,floorMix:[1,1],bowRange:op.range});
 const p=[0,.10,-.19];assert.equal(w(p,mid,0)[1],p[1]);assert.equal(w.warpY(...p,mid,0),p[1]);assert.ok(Math.abs(w(p,mid,0)[2]-p[2])>.003);
 assert.deepEqual(w(p,.22,0),p);assert.deepEqual(w(p,.99,0),p);
 for(let k=0;k<210;k++)op=ctrl.step(args);assert.deepEqual(op.offset,[0,0]);
 const straight=sample.shaftCenters.map((p,i)=>[0,.35-.05*i,0]);ctrl.reset();
 const tension=()=>ctrl.step({...args,shaftCenters:straight,leafCenters:[[-.09,.07,0],[.09,.07,0]],acceleration:Array(8).fill([2,0,0])});
 for(let k=0;k<30;k++)op=tension();assert.ok(Math.hypot(...op.offset)<1e-8);
});

for(const form of ['chibi','mature']){
 const file=new URL('../../../.local/reviews/volume-graft/'+form+'/water-silk/Aqua.glb',import.meta.url);
 test(form+' single confirmed fluke triangle drives the anatomical side; the resting hip and floor remain protected',{skip:!fs.existsSync(file)},()=>{
  const a=parseGlbBrowser(fs.readFileSync(file)),probe=createFlukeProbe(a);
  const make=respiration=>{
    const limiter=createCaudalFrameLimiter(a,{elastic:true,cloth:true});
    const e=createMotionEngine({autoBlink:false,...(respiration===undefined?{}:{caudalRespiration:respiration})});
    e.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
    return {limiter,advance(){const raw=e.step(1/60),frame=limiter.apply(raw,1/60);return {raw,frame,W:evaluatePoseWorldMatrices(a.nodes,frame)};}};
  };
  // Preserve the original no-drive invariant in its isolated fixture. Default
  // idle now has its own caudal breathing, which may produce an unpressed profile.
  const quiet=make(false);let q;for(let k=0;k<180;k++)q=quiet.advance();
  assert.ok(q.frame.caudalElastic===null,'unforced caudal material must settle to null');
  // The real ordinary/default-breathing interaction still runs. A matched
  // untouched side/time is the control for the original <0.1mm cross-leaf bound.
  const subject=make(),control=make(),limiter=subject.limiter;
  let raw,frame,W,twin;
  function advance(){({raw,frame,W}=subject.advance());twin=control.advance();return frame;}
  for(let k=0;k<180;k++)advance();
  assert.ok(frame.caudalElastic!==null,'default respiratory profile remains present in the real fixture');
  assert.equal(frame.caudalElastic?.state.presses?.length??0,0);
  assert.equal(twin.frame.caudalElastic?.state.presses?.length??0,0);
  assert.equal(JSON.stringify(frame.caudalElastic?.state??null),JSON.stringify(twin.frame.caudalElastic?.state??null));
  const g=elasticGeometry(a);
  assert.ok(g.section?.typical.every(q=>q>.06&&q<.35));
  const bounds=g.section.stations[0],width=(k)=>bounds[k][1]-bounds[k][0];
  // Independent true-surface cuts at nearby spans (.55 ~249/235 mm, .75 ~180/179 mm).
  assert.ok(width(9)>.215&&width(9)<.265);assert.ok(width(12)>.175&&width(12)<.185);
  assert.ok(g.sectionForCapture({measuredChord:true,sectionVersion:2})===g.section,'current section identity');
  assert.ok(g.sectionForCapture({measuredChord:true})!==g.section,'legacy section must remain distinct');
  assert.ok(g.section.basis.every(x=>x>=0&&x<=1.16));
  assert.equal(limiter.noteElasticHit({mesh:g.mesh,primitive:g.primitive,triangle:-5,point:[0,0,0]},.5),false);
  const point=probe.outside(W,-1),hit=probe.query(W,point,.001);assert.ok(hit);assert.equal(g.sideOfTriangle(hit.triangle),'negative-x');assert.equal(limiter.noteElasticHit(hit,.65),true);
  const tissue=materialHit(g,hit,frame.rootYaw??0,.65),cap=Math.min(.012,.16*tissue.thickness);
  const hip=a.nodes.findIndex(n=>n.name===(form==='chibi'?'J_Bip_C_Hips':'hips'));assert.ok(hip>=0);
  let disp=0,other=0,untouchedPeak=0,hipDelta=0;
  for(let k=0;k<90;k++){advance();
    // Identity assertions on a full material profile can print a very large
    // geometry/typed-array graph when failing. Compare the boolean instead.
    assert.ok(limiter.apply(raw,1/60)===frame,'same raw body tick must reuse the frame');
    const f=frame.caudalElastic,c=twin.frame.caudalElastic;
    assert.equal(c?.state.presses?.length??0,0);
    hipDelta=Math.max(hipDelta,...W[hip].map((v,i)=>Math.abs(v-twin.W[hip][i])));
    const opposite=f?.state.leaves[1].chord??0,background=c?.state.leaves[1].chord??0;
    untouchedPeak=Math.max(untouchedPeak,Math.abs(background));
    other=Math.max(other,Math.abs(opposite-background));
    if(!f)continue;const contacts=f.state.presses;assert.ok(contacts.every(x=>x.side===-1));
    disp=Math.max(disp,...contacts.map(x=>x.depth));
    assert.equal(f.params.measuredChord,true);assert.ok(f.params.floorMix.every(v=>v>=0&&v<=1));
  }
  assert.equal(hipDelta,0,'material press must not change either body hip matrix');
  // The distal rim thins on the real Mature skin. Evaluate its transient against the actual local thickness, separately from the thick-site assay.
  assert.ok(disp>.12*cap&&disp<=.65*cap+.00001&&other<.0001,JSON.stringify({disp,cap,other,untouchedPeak}));
  for(let k=0;k<160;k++)advance();assert.ok(!frame.caudalElastic?.state.presses?.length);assert.ok(!twin.frame.caudalElastic?.state.presses?.length);
 });
}
