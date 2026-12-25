import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createMatureShoeMaterialWitness,assertSubmittedShoeSurface,assertShoeMaterialOwner} from '../src/mature_shoe_material_witness.mjs';
import {parseGlbBrowser} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';

const source='b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b',candidate='04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809';
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],vp=I.slice();
test('M shoe surface validates separate view/receipt counters but rejects stale epoch, mixed draw, actual morph or alternate shoe position',()=>{
 const projection={frameId:22,meshEpoch:3,vp,width:960,height:780};
 const draw={id:7,meshEpoch:3,stamp:100,bodySurfaceLayers:7,matrices:Float32Array.from(I),morphs:[{mi:17,pi:0}],positionOverrides:[{mi:0,pi:0,kind:'elastic'},{mi:4,pi:1,kind:'rear-position'}]};
 const last={view:21,surface:6,epoch:3};
 assert.doesNotThrow(()=>assertSubmittedShoeSurface(draw,projection,{...projection},1,last));
 assert.throws(()=>assertSubmittedShoeSurface(draw,projection,{...projection,frameId:23},1,last),/mixed/);
 assert.throws(()=>assertSubmittedShoeSurface(draw,projection,{...projection,width:640},1,last),/raster/);
 assert.throws(()=>assertSubmittedShoeSurface({...draw,meshEpoch:4},projection,projection,1,last),/mixed/);
 assert.throws(()=>assertSubmittedShoeSurface(draw,projection,projection,1,{...last,surface:7}),/stale/);
 assert.throws(()=>assertSubmittedShoeSurface({...draw,morphs:[{mi:15,pi:4,weights:[.1]}]},projection,projection,1,last),/morph/);
 assert.throws(()=>assertSubmittedShoeSurface({...draw,positionOverrides:[{mi:15,pi:4,kind:'seated-palette'}]},projection,projection,1,last),/alternate/);
 assert.throws(()=>assertSubmittedShoeSurface({...draw,positionOverrides:undefined},projection,projection,1,last),/alternate/);
 assert.throws(()=>assertSubmittedShoeSurface({...draw,matureFloorRear:{mesh:15,primitive:4}},projection,projection,1,last),/alternate/);
 assert.throws(()=>assertSubmittedShoeSurface({...draw,matrices:[0]},projection,projection,1,last),/world/);
});
test('exact model owner, renderer and native generation are necessary',()=>{
 const asset={},view={},binding={asset,renderer:view,form:'mature',sourceSha256:source,modelEpoch:9},state={form:'mature',modelEpoch:9,ready:true,loading:false};
 assert.doesNotThrow(()=>assertShoeMaterialOwner(binding,binding,state,view,asset));
 assert.throws(()=>assertShoeMaterialOwner(binding,{...binding},state,view,asset),/owner/);
 assert.throws(()=>assertShoeMaterialOwner(binding,binding,{...state,modelEpoch:10},view,asset),/owner/);
 assert.throws(()=>assertShoeMaterialOwner(binding,binding,state,{},asset),/owner/);
 assert.throws(()=>createMatureShoeMaterialWitness(asset,{...binding,sourceSha256:'x'.repeat(64)}),/exact loaded owner/);
});
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const dir=path.join(root,'.local/reviews/ground-walk/ordinary-raf/mature-sole-diagnostic');
const files=[
 path.join(root,'.local/reviews/volume-graft/tail-tip-rounding/planform-pass/mature-rounded-candidate.glb'),
 path.join(dir,'mature-heel-post-candidate.glb'),
 path.join(dir,'aqua-heel-visual-source.json'),
 path.join(dir,'aqua-heel-cap-registration.json'),
 path.join(root,'.local/reviews/reading-attention/column-visual-diagnosis/wake-ordinary/settled-followup/support-physical/stand-sole-attribution.json')
];
const exists=files.every(f=>fs.existsSync(f));
test('optional actual archived J2 standing/read matrices vs exact b90 and authored cap GLB (CPU replay, no new native submission)',{skip:!exists&&'private authorized source/receipt files absent'},()=>{
 const [original,newModel,visual,registeredCap,registeredFore]=files;
 const worlds=JSON.parse(fs.readFileSync(visual,'utf8')).cases.filter(x=>['J2','read'].includes(x.name));
 const caps=JSON.parse(fs.readFileSync(registeredCap,'utf8')).sides,fore=JSON.parse(fs.readFileSync(registeredFore,'utf8'));
 assert.equal(worlds.length,2);
 const result={};
 for(const [file,sha] of [[original,source],[newModel,candidate]]){
  const b=fs.readFileSync(file);assert.equal(createHash('sha256').update(b).digest('hex'),sha);
  const asset=parseGlbBrowser(b);
  let receipt,projection,expected;const view={readDrawnSurface:p=>p===expected?receipt:null,viewProjection:()=>projection},binding={asset,renderer:view,form:'mature',sourceSha256:sha,modelEpoch:2},state={form:'mature',modelEpoch:2,ready:true,loading:false};
  const audit=createMatureShoeMaterialWitness(asset,binding);
  for(const s of ['foot.L','foot.R']){
    assert.deepEqual(audit.registration.cap[s],caps[s].rows.map(x=>x.sourceIndex));
    assert.deepEqual(audit.registration.forefoot[s],fore[s].forefootRegisteredIndices);
  }
  assert.deepEqual(audit.registration.legacySorted,{'foot.R':'L','foot.L':'R'});
  const measures={};
  for(const [i,caseData] of worlds.entries()){
   // Imported source matrices are the original actual archive; view and receipt
   // wrapper are a CPU fixture, not native. Shoe has no POSITION morph targets.
   expected=caseData.pose;
   projection={frameId:20+i,meshEpoch:1,vp,width:960,height:780};
   receipt={id:4+i,meshEpoch:1,stamp:999+i,bodySurfaceLayers:7,matrices:Float32Array.from(caseData.world.flat()),positionOverrides:[],morphs:(caseData.morphs??[]).map(m=>({mi:m.mesh,pi:m.primitive}))};
   const witness=audit.capture({current:binding,state,view,pose:expected,projection});
   assert.equal(witness.rows.filter(x=>audit.registration.cap['foot.L'].includes(x[0])).length,41);
   assert.equal(witness.rows.filter(x=>audit.registration.cap['foot.R'].includes(x[0])).length,24);
   assert.equal(witness.sourceDraw,projection.frameId);assert.equal(witness.surfaceDraw,receipt.id);
   measures[caseData.name]=Object.fromEntries(['foot.L','foot.R'].map(s=>[s,{capMm:1000*witness.minima.byOwner[s].cap.worldM[1],forefootMm:1000*witness.minima.byOwner[s].forefoot.worldM[1],logicalPlanted:witness.logicalPlanted[s],rows:witness.rows.length}]));
   console.log('archive CPU replay',sha.slice(0,7),caseData.name,'complete indexed',audit.registration.indexedSourceCount,'compact row count',witness.rows.length,'rowBytes',JSON.stringify(witness).length,measures[caseData.name]);
  }
  result[sha]=measures;
 }
 const near=(a,b,mm=.005)=>assert.ok(Math.abs(a-b)<=mm,a+' vs '+b);
 for(const k of ['J2','read']){
  near(result[source][k]['foot.L'].capMm,7.680745);near(result[source][k]['foot.R'].capMm,8.344309);
  near(result[candidate][k]['foot.L'].capMm,.186950);near(result[candidate][k]['foot.R'].capMm,.700742);
  for(const s of ['foot.L','foot.R'])near(result[source][k][s].forefootMm,result[candidate][k][s].forefootMm,.0001);
 }
});
