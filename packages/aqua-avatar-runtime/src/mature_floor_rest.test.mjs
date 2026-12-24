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
