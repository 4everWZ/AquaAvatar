import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices,createCaudalFrameLimiter,bindMatureFloorRest,getMatureFloorRestReadiness} from './pose_rotations.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';
import {MATURE_FLOOR_MODEL_SHA,createMatureFloorRestController} from './mature_floor_rest.mjs';
import {prepareMatureFloorRestSidecar} from './mature_floor_rear.mjs';
const file=new URL('../../../.local/reviews/volume-graft/tail-tip-rounding/planform-pass/mature-rounded-candidate.glb',import.meta.url);
const chart=new URL('../../../.local/reviews/volume-graft/ground-sit/mature-floor-rest-b90.chart.json',import.meta.url);
const receipt={enabled:true,modelSha256:MATURE_FLOOR_MODEL_SHA,chartSha256:'7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59'};
test('ordinary non-floor poses spend no mesh scan or upload on an optional fitted rear garment',{skip:!fs.existsSync(file)||!fs.existsSync(chart)},async()=>{
 const asset=parseGlbBrowser(fs.readFileSync(file));
 const source=fs.readFileSync(chart);
 assert.equal(await prepareMatureFloorRestSidecar(asset,source,MATURE_FLOOR_MODEL_SHA,{...receipt,enabled:false}),null);
 const fixture=await prepareMatureFloorRestSidecar(asset,source,MATURE_FLOOR_MODEL_SHA,receipt);
 assert.ok(fixture);const rear=fixture.rear,W=evaluatePoseWorldMatrices(asset.nodes,{})[rear.owner];
 for(let i=0;i<350;i++){const q=rear.sample(W,false);assert.equal(q.receipt.restored,true);assert.equal(q.changed,false);}
 assert.deepEqual(rear.stats(),{bound:true,active:false,solves:0,restores:0,cacheHits:0,sourceScans:0});
 assert.equal(rear.positions.every((v,i)=>v===rear.source.pos[i]),true);assert.equal(rear.normals.every((v,i)=>v===rear.source.nrm[i]),true);
});

// Actual source M material, not a tail joint-count or a change to the floor chart.
// The previously rate-bypassing first floor frame moved the visible tail >230mm.
// A half-way handoff must also retain the ground clearance and complete return.
test('M floor chart inherits a continuous source tail at entry, cancellation and exit with actual ground clearance',{skip:!fs.existsSync(file)||!fs.existsSync(chart)},async()=>{
 const a=parseGlbBrowser(fs.readFileSync(file)),fixture=await prepareMatureFloorRestSidecar(a,fs.readFileSync(chart),MATURE_FLOOR_MODEL_SHA,receipt);
 assert.ok(fixture&&bindMatureFloorRest(a.nodes,fixture.route));
 const p=a.meshes[0].primitives[0],skin=a.skins[0],used=[...new Set(p.idx)],terms=[];
 assert.equal(used.length,18914);
 for(const v of used){const inx=3*v,x=p.pos[inx],y=p.pos[inx+1],z=p.pos[inx+2],total=p.weights.slice(v*4,v*4+4).reduce((s,w)=>s+w,0),row=[];
  for(let k=v*4;k<v*4+4;k++){const w=p.weights[k]/total;if(!w)continue;const j=p.joints[k],m=skin.ibms[j];row.push([skin.joints[j],w*(m[0]*x+m[4]*y+m[8]*z+m[12]),w*(m[1]*x+m[5]*y+m[9]*z+m[13]),w*(m[2]*x+m[6]*y+m[10]*z+m[14]),w]);}terms.push(row);}
 function posed(world){const v=new Float64Array(3*used.length);let min=Infinity;for(let i=0;i<terms.length;i++){let x=0,y=0,z=0;for(const[j,a,b,c,w]of terms[i]){const m=world[j];x+=m[0]*a+m[4]*b+m[8]*c+m[12]*w;y+=m[1]*a+m[5]*b+m[9]*c+m[13]*w;z+=m[2]*a+m[6]*b+m[10]*c+m[14]*w;}v.set([x,y,z],i*3);min=Math.min(min,y);}return{v,min};}
 function motion(old,now){let max=0;for(let i=0;i<now.length;i+=3)max=Math.max(max,Math.hypot(now[i]-old[i],now[i+1]-old[i+1],now[i+2]-old[i+2]));return max;}
 for(const duration of [12,260]){
   const e=createMotionEngine({autoBlink:false,restYaw:0});e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});
   const limiter=createCaudalFrameLimiter(a,{cranial:true,swingSoleClearance:true,matureAuthoredRest:true}),floor=createMatureFloorRestController(fixture.route),dt=1/60;
   let last=null,held=false;function step(requested){const raw=e.step(dt,null,{footHeld:requested||floor.state().active}),hasFloor=requested||floor.state().active;let p0=raw;
    if(hasFloor){const q=floor.step(raw,dt,{admitted:getMatureFloorRestReadiness(a.nodes,raw),requested});assert.equal(q.failed,false);p0=q.pose;held||=q.held;}
    const frame=limiter.apply(p0,dt,{standingRest:!hasFloor}),world=evaluatePoseWorldMatrices(a.nodes,frame);return{world,frame,...posed(world)};}
   for(let i=0;i<420;i++)last=step(false);
   for(let i=0;i<duration;i++){const next=step(true);const move=motion(last.v,next.v);assert.ok(move<.020,`actual tail single-tick move ${move*1000}mm during floor entry ${i}`);assert.ok(next.min>=0,`actual tail floor clearance ${next.min*1000}mm`);last=next;}
   if(duration===260){assert.ok(held);const originalFloor=evaluatePoseWorldMatrices(a.nodes,{...last.frame,caudalKinematic:null});assert.ok(motion(last.v,posed(originalFloor).v)<1e-6,'held actual chart must remain the reviewed source tail');}
   for(let i=0;i<280;i++){const next=step(false);const move=motion(last.v,next.v);assert.ok(move<.020,`actual tail single-tick move ${move*1000}mm during floor release ${i}`);assert.ok(next.min>=0,`actual tail floor clearance ${next.min*1000}mm`);last=next;}
   assert.equal(floor.state().active,false);assert.ok(last.frame.caudalKinematic.authoredRest);assert.ok(last.min>0);
 }
});

// The reviewed derivative has the same complete skeleton and original floor
// sidecar geometry. The chart's source hash is intentionally not rewritten.
const heelFile=new URL('../../../.local/reviews/ground-walk/ordinary-raf/mature-sole-diagnostic/mature-heel-post-candidate.glb',import.meta.url);
test('actual heel derivative requires its own exact admission and the immutable original floor chart',{skip:!fs.existsSync(heelFile)||!fs.existsSync(chart)||!fs.existsSync(file)},async()=>{
 const {createHash}=await import('node:crypto'),{MATURE_HEEL_SUPPORT_RIG_SHA}=await import('./rig_sources.mjs');
 const {prepareOptionalModelArt}=await import('../../../apps/desktop-3d/src/desktop_model_presentation.mjs');
 const {HEEL_CONTACT_PHASE_PROFILE,ROUNDED_CONTACT_PHASE_PROFILE}=await import('../../../apps/desktop-3d/src/walking_profile.mjs');
 const source=fs.readFileSync(chart),raw=fs.readFileSync(heelFile),sha=createHash('sha256').update(raw).digest('hex');assert.equal(sha,MATURE_HEEL_SUPPORT_RIG_SHA);
 const old=fs.readFileSync(file);assert.equal(createHash('sha256').update(old).digest('hex'),MATURE_FLOOR_MODEL_SHA);
 const a=parseGlbBrowser(raw),newReceipt={...receipt,modelSha256:sha};
 assert.equal(await prepareMatureFloorRestSidecar(a,source,sha,receipt),null);
 assert.equal(await prepareMatureFloorRestSidecar(a,source,sha,{...newReceipt,chartSha256:'0'.repeat(64)}),null);
 assert.equal(await prepareMatureFloorRestSidecar(a,source,'unknown',newReceipt),null);
 const opts={form:'mature',asset:a,raw,modelDigest:async()=>sha,digestAvailable:true,deskEnabled:true,matureFloorStatus:newReceipt,readMatureChart:async()=>source};
 for(const ordinaryProfile of [null,ROUNDED_CONTACT_PHASE_PROFILE,'unknown']){
   const denied=await prepareOptionalModelArt({...opts,ordinaryProfile});assert.deepEqual(denied.cheekSides,[]);assert.equal(denied.matureRest,null);
 }
 const art=await prepareOptionalModelArt({...opts,ordinaryProfile:HEEL_CONTACT_PHASE_PROFILE});
 assert.deepEqual(art.cheekSides,['R']);assert.ok(art.matureRest);
 const route=art.matureRest.route;assert.equal(route.deckDigest,sha);assert.equal(route.chartDigest,receipt.chartSha256);
 assert.equal(art.matureRest.rear.sourceSha256,sha);assert.equal(art.matureRest.rear.chartSha256,receipt.chartSha256);
 const b=parseGlbBrowser(raw);assert.equal(bindMatureFloorRest(b.nodes,{...route,chartDigest:'0'.repeat(64)}),false);
 const oldAsset=parseGlbBrowser(old),oldFixture=await prepareMatureFloorRestSidecar(oldAsset,source,MATURE_FLOOR_MODEL_SHA,receipt);assert.ok(oldFixture&&bindMatureFloorRest(oldAsset.nodes,oldFixture.route));
 const wrongOld=await prepareOptionalModelArt({...opts,asset:parseGlbBrowser(old),modelDigest:async()=>MATURE_FLOOR_MODEL_SHA,matureFloorStatus:receipt,ordinaryProfile:HEEL_CONTACT_PHASE_PROFILE});assert.deepEqual(wrongOld.cheekSides,[]);assert.equal(wrongOld.matureRest,null);
 // Exact source and old chart produce the same actual skeletal pose through the
 // full controller. Test actual floor entry/hold/exit, not only bind result.
 const e=createMotionEngine({autoBlink:false,restYaw:0});e.relocate([0,0,0]);e.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});const dt=1/60;
 const ctrl=createMatureFloorRestController(route);let held=false,validSamples=0,restored=false;
 const shoes=[oldAsset,a].map(asset=>{const p=asset.meshes[15].primitives[4],skin=asset.skins[0];return {p,skin}});
 const changed=[...new Set(shoes[0].p.idx)].filter(i=>shoes[0].p.pos[3*i+1]!==shoes[1].p.pos[3*i+1]);
 assert.equal(changed.length,65);
 function yOf(shoe,index,W){const {p,skin}=shoe;let total=0,y=0;for(let c=0;c<4;c++){const k=index*4+c,w=p.weights[k];if(!w)continue;const j=p.joints[k],m=skin.ibms[j],b=W[skin.joints[j]],x=p.pos[index*3],yy=p.pos[index*3+1],z=p.pos[index*3+2];const u=m[0]*x+m[4]*yy+m[8]*z+m[12],v=m[1]*x+m[5]*yy+m[9]*z+m[13],s=m[2]*x+m[6]*yy+m[10]*z+m[14];y+=w*(b[1]*u+b[5]*v+b[9]*s+b[13]);total+=w;}return y/total;}
 let newlyBelow=0,lowest=Infinity,worst=0;
 for(let i=0;i<600;i++){
  const requested=i>=30&&i<300,raw=e.step(dt,null,{footHeld:requested||ctrl.state().active});
  const q=ctrl.step(raw,dt,{admitted:getMatureFloorRestReadiness(a.nodes,raw),requested});
  assert.equal(q.failed,false);held||=q.held;const f=q.pose,wn=evaluatePoseWorldMatrices(a.nodes,f),wo=evaluatePoseWorldMatrices(oldAsset.nodes,f);
  assert.ok(wn.every((m,k)=>m.every((v,j)=>v===wo[k][j])));
  for(const j of changed){const yo=yOf(shoes[0],j,wo),yn=yOf(shoes[1],j,wn);lowest=Math.min(lowest,yn);if(yo>=0&&yn<0)newlyBelow++;if(yo>=-.003&&yn<-.003)worst=Math.min(worst,yn);}
  if(q.held&&!validSamples){const rear=art.matureRest.rear.sample(wn[art.matureRest.rear.owner],true);assert.equal(rear.receipt.valid,true);validSamples++;}
  if(i===599){const rear=art.matureRest.rear.sample(wn[art.matureRest.rear.owner],false);restored=rear.receipt.restored;}
 }
 assert.ok(held&&validSamples&&restored);assert.equal(ctrl.state().active,false);
 assert.equal(newlyBelow,0,'new heel points below actual floor during chart '+lowest);assert.equal(worst,0,'new below -3mm');
});
