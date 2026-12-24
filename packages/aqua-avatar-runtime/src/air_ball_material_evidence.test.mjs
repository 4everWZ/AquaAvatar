import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {createAirBallProbe} from './air_ball_probe.mjs';import {createAirMaterialRecorder} from './air_ball_material_evidence.mjs';
import {parseGlbBrowser} from './preview_gl.mjs';import {evaluatePoseWorldMatrices,getAirBallArmBindings} from './pose_rotations.mjs';import {createMotionEngine} from '../../motion-engine/index.mjs';
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],owner={form:'chibi',modelSha256:'b'.repeat(64),modelOwnerEpoch:2};
const cube={center:[0,0,0],radius:.02,handToy:true},ctx={lease:4,revision:1,side:'L'};
const point=(v,b)=>[0,1,2].map(k=>b.reduce((a,w,i)=>a+w*v[i][k],0));
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const commit=(rec,frame,drawnPrimitives,ball=cube,epoch=1)=>rec.commit({frame,meshEpoch:epoch,vp:I,width:200,height:120,ball,drawnPrimitives});
function fixture(){
 const skin={joints:[0,1],ibms:[I,I]},asset={skins:[skin],nodes:[{name:'L',parent:-1},{name:'R',parent:-1}],materials:[{name:'skin'}]};
 const prim=(mi,j,x)=>{const src={pos:new Float32Array([x,-.02,-.01,x,.02,-.01,x,0,.02]),idx:[0,1,2],joints:[j,0,0,0,j,0,0,0,j,0,0,0],weights:[1,0,0,0,1,0,0,0,1,0,0,0]};return{mi,pi:0,src,mat:0,skin:true,blendedPos:new Float32Array(src.pos)};};
 const L=prim(0,0,.04),R=prim(1,1,-.04),prims=[L,R],drawn=new Set(prims),world=[I,I],p=createAirBallProbe(asset,prims,{L:[0,0,0],R:[1,1,1]},()=>world);
 return {L,R,drawn,world,p};
}
test('one actual outside material snapshot survives a later morph; legacy approximation remains untouched',()=>{
 const f=fixture(),rec=createAirMaterialRecorder(owner),a={timestampMs:16},b={timestampMs:32};commit(rec,a,f.drawn);
 const old=rec.bind(a,cube.center,cube.radius,'L',ctx);const far=f.p.hand(f.world,cube.center,'L',null,{outsideRadius:cube.radius,drawnPrimitives:f.drawn});
 assert(far.distance>cube.radius);rec.remember(old,far.outsideVertices);
 for(let i=0;i<f.L.blendedPos.length;i+=3)f.L.blendedPos[i]-=.025;
 commit(rec,b,f.drawn);const now=rec.bind(b,cube.center,cube.radius,'L',ctx),prior=rec.prior(now,a,old.draw.id);
 assert(prior);const hit=f.p.hand(f.world,cube.center,'L',f.world,{witness:true,outsideVertices:prior.vertices,drawnPrimitives:f.drawn});
 assert(hit.distance<cube.radius);assert(dist(hit.previous,cube.center)<cube.radius,'legacy reconstructed previous uses new morph');
 const plain=f.p.hand(f.world,cube.center,'L',f.world);assert.deepEqual(plain.previous,hit.previous);assert(!('material' in plain));
 const evidence=rec.finish(now,hit,prior,hit.point,3);assert(evidence.crossingObserved);assert(evidence.previous.distanceM>cube.radius);assert(evidence.trackingEligible===false);
 assert.equal(evidence.previous.drawId,1);assert.equal(evidence.current.drawId,2);assert.equal(evidence.current.rendererMeshEpoch,1);assert.equal(evidence.modelOwnerEpoch,2);
 assert(Math.abs(evidence.previous.point[0]-.04)<1e-7);assert(Math.abs(evidence.current.point[0]-.015)<1e-6);assert.equal(evidence.previous.exactTriangleVisibility,null);
 assert(dist(point(evidence.previous.triangleVertices,evidence.barycentric),evidence.previous.point)<1e-12);assert(dist(point(evidence.current.triangleVertices,evidence.barycentric),evidence.current.point)<1e-12);
});
test('wrong lease, draw, model epoch or undrawn primitive cannot create a historical material point',()=>{
 const f=fixture(),rec=createAirMaterialRecorder(owner),a={},b={};commit(rec,a,f.drawn);const old=rec.bind(a,cube.center,cube.radius,'L',ctx),far=f.p.hand(f.world,cube.center,'L',null,{outsideRadius:cube.radius,drawnPrimitives:new Set([f.R])});
 assert.equal(far.outsideVertices.size,0);rec.remember(old,far.outsideVertices);
 const visible=f.p.hand(f.world,cube.center,'L',null,{outsideRadius:cube.radius,drawnPrimitives:f.drawn});rec.remember(old,visible.outsideVertices);
 for(let i=0;i<f.L.blendedPos.length;i+=3)f.L.blendedPos[i]-=.025;
 commit(rec,b,f.drawn);const current=rec.bind(b,cube.center,cube.radius,'L',ctx);assert.equal(rec.prior(current,a,999),null);
 const hit=f.p.hand(f.world,cube.center,'L',f.world,{witness:true,drawnPrimitives:f.drawn});const knownCurrent=rec.finish(current,hit,null,hit.point,2);
 assert(knownCurrent.current);assert.equal(knownCurrent.previous,null);assert.equal(knownCurrent.crossingObserved,false);
 const newLease=rec.bind(b,cube.center,cube.radius,'L',{...ctx,lease:5});assert.equal(rec.prior(newLease,a,old.draw.id),null);
 commit(rec,b,f.drawn,cube,2);assert.equal(rec.prior(rec.bind(b,cube.center,cube.radius,'L',ctx),a,old.draw.id),null);rec.reset();assert.equal(rec.bind(b,cube.center,cube.radius,'L',ctx),null);
 const notDrawn=f.p.hand(f.world,cube.center,'L',f.world,{witness:true,drawnPrimitives:new Set([f.R])});assert(!notDrawn.material);
});
test('actual Q/M rigs: snapshot real hand triangle data for the existing reachable toy, without rendering', {skip:!process.env.AQUA_VERIFY_AIR_MATERIAL_RIG},()=>{
 const repo=process.env.AQUA_AIR_MATERIAL_TEST_ROOT??fileURLToPath(new URL('../../../',import.meta.url));
 for(const form of ['chibi','mature']){
  const data=fs.readFileSync(path.join(repo,`.local/models/${form}_milestones/r18_flow/aqua_${form}_r18_flow.glb`)),asset=parseGlbBrowser(data),arms=getAirBallArmBindings(asset.nodes),prims=[];
  for(const [mi,mesh] of asset.meshes.entries())for(const [pi,src] of mesh.primitives.entries())prims.push({mi,pi,src,mat:src.mat,owner:asset.nodes.findIndex(n=>n.mesh===mi),skin:!!(src.joints&&src.weights),blendedPos:src.pos});
  const evaluate=p=>evaluatePoseWorldMatrices(asset.nodes,p),p=createAirBallProbe(asset,prims,arms,evaluate),engine=createMotionEngine({restYaw:0});
  engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});let f;for(let i=0;i<180;i++)f=engine.step(1/60);
  const oldWorld=evaluate(f),proposal=p.proposal(oldWorld,f,'L');assert(proposal,form);
  const drawn=new Set(prims),before=p.hand(oldWorld,proposal.center,'L',null,{outsideRadius:proposal.radius,drawnPrimitives:drawn});assert(before.outsideVertices.size>0);
  const reached=evaluate({...f,toyReach:{side:'L',target:proposal.target,weight:proposal.contactWeight}}),hit=p.hand(reached,proposal.center,'L',oldWorld,{witness:true,outsideVertices:before.outsideVertices,drawnPrimitives:drawn});
  assert(hit?.material?.previousVertices?.length===3&&hit.distance<=proposal.radius,form);const a=point(hit.material.previousVertices,hit.material.barycentric),b=point(hit.material.currentVertices,hit.material.barycentric);
  assert(dist(a,proposal.center)>proposal.radius,form);assert(dist(b,hit.point)<1e-7,form);assert(dist(a,hit.previous)<1e-10,form);
  console.log(form,'captured hand vertices',[...before.outsideVertices.values()].reduce((n,x)=>n+x.size,0),'triangle',hit.mesh,hit.primitive,hit.triangle);
 }
});
