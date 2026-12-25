import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createFlukeProbe,nearestTrianglePoint} from './fluke_contact.mjs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {evaluatePoseWorldMatrices,prepareTailFloorSamples} from './pose_rotations.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';

const I=()=>[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const T=(x,y,z)=>{const m=I();m[12]=x;m[13]=y;m[14]=z;return m;};
const dist=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));
const centroid=p=>[0,1,2].map(i=>p.reduce((s,v)=>s+v[i],0)/p.length);
test('triangle contact includes face, edge, vertex and degenerate segment',()=>{
  const q=[[0,0,0],[1,0,0],[0,1,0]];
  assert.ok(dist(nearestTrianglePoint([.2,.2,.3],...q),[.2,.2,0])<1e-10);
  assert.deepEqual(nearestTrianglePoint([.5,-1.2,0],...q),[.5,0,0]);
  assert.deepEqual(nearestTrianglePoint([4,0,0],...q),[1,0,0]);
  assert.deepEqual(nearestTrianglePoint([.8,1,0],q[0],q[0],q[1]),[.8,0,0]);
  assert.deepEqual(nearestTrianglePoint([1,1,1],q[0],q[0],q[0]),[0,0,0]);
});
test('sphere hits a genuinely blended fluke, not the same XY behind it or an unrelated ribbon',()=>{
  const base={pos:[0,0,0,1,0,0,0,1,0],weights:Array(3).fill([.6,.4,0,0]).flat(),joints:Array(3).fill([0,1,0,0]).flat(),idx:[0,1,2]};
  const model={nodes:[{name:'Q fluke.L',parent:-1},{name:'skirt_ribbon_tail',parent:-1}],
    skins:[{joints:[0,1],ibms:[I(),I()]}],meshes:[{primitives:[base,{...base,joints:Array(12).fill(1)}]}]};
  const r=createFlukeProbe(model);assert.equal(r.triangles,1);
  const rest=[I(),I()],moved=[T(2,0,2),I()];
  assert.ok(r.query(rest,[.15,.15,.02],.04));
  assert.equal(r.query(rest,[.9,.9,0],.01),null); // inside AABB but outside triangle
  assert.equal(r.query(moved,[1.35,.15,0],.04),null);
  const h=r.query(moved,[1.35,.15,1.2],.02);assert.ok(h);assert.ok(dist(h.point,[1.35,.15,1.2])<1e-8);
  assert.equal(r.query(rest,[1.35,.15,1.2],.02),null);
  assert.equal(r.query(rest,[NaN,.1,0],.1),null);
  assert.equal(createFlukeProbe({...model,meshes:[{primitives:[{...base,targets:[{posDelta:[0,0,.2,0,0,0,0,0,0]}]}]}]}),null);
});

test('group-boundary faces share skin vertices while opaque non-leaf faces only occlude the full ray',()=>{
  const points=[[0,0,0],[1,0,0],[0,1,0],[3,0,0],[3,1,0],[1.5,-1,.4],[4,-1,.4],[3,2,.4],[999,0,0]];
  const skin={joints:[0,1],ibms:[I(),I()]};
  const prim={pos:points.flat(),mat:0,joints:points.flatMap((_,i)=>[i>=5&&i<=7?1:0,0,0,0]),
    weights:points.flatMap(()=>[1,0,0,0]),idx:[...Array.from({length:64},()=>[0,1,2]).flat(),1,3,4,5,6,7]};
  const asset={nodes:[{name:'Q fluke.L',parent:-1},{name:'tail_shaft',parent:-1}],skins:[skin],
    materials:[{doubleSided:false}],meshes:[{primitives:[prim]}]};
  const leaf=createFlukeProbe(asset),full=createFlukeProbe(asset,{tailMesh:0,tailPrimitive:0});
  const still=[I(),I()],uncovered=[I(),T(10,0,0)],eye=[2.4,.1,1],down=[0,0,-1];
  for(const probe of [leaf,full]){
    assert.equal(probe.triangles,65);
    assert.deepEqual(probe.outside(still,1),[3,0,0]); // Neither the occluder nor the dangling x=999 is an outer leaf.
    const hit=probe.query(still,[2.4,.1,.01],.02);
    assert.equal(hit.triangle,64);assert.deepEqual(hit.indices,[1,3,4]);
    assert.equal(probe.query(still,[2.4,.1,.4],.01),null);
  }
  const exposed=leaf.ray(still,eye,down);
  assert.equal(exposed.triangle,64);
  assert.equal(full.ray(still,eye,down),null);
  assert.deepEqual(full.ray(uncovered,eye,down),exposed);
});

function transform(m,p){return [0,1,2].map(k=>m[k]*p[0]+m[k+4]*p[1]+m[k+8]*p[2]+m[k+12]);}
// Independent material-based landmark. Apply inverse binds and posed matrices directly
// to every witness vertex, separately from the probe's flags, group bounds and caches.
function witnessPoints(rig,p,i,world){
  const sum=[0,0,0],src=p.pos.subarray(3*i,3*i+3),s=rig.skins[0];let total=0;
  for(let c=4*i;c<4*i+4;c++){const w=p.weights[c];if(!w)continue;
    const b=p.joints[c],a=transform(world[s.joints[b]],transform(s.ibms[b],src));
    sum.forEach((_,k)=>sum[k]+=w*a[k]);total+=w;}
  return sum.map(v=>v/total);
}
for(const form of ['chibi','mature']){
 const path=new URL(`../../../.local/models/${form}_milestones/r18_flow/aqua_${form}_r18_flow.glb`,import.meta.url);
 test(form+': real caudal lift meets a fixed 10 mm sphere; a matched depth near-miss never touches',{skip:!fs.existsSync(path)&&'requires this form of the r18 engineering rig'},t=>{
   const rig=parseGlbBrowser(fs.readFileSync(path));prepareTailFloorSamples(rig);
   const probe=createFlukeProbe(rig);assert.ok(probe?.triangles>200);
   const e=createMotionEngine({autoBlink:false}),poses=[],step=()=>e.step(1/60);
   for(let i=0;i<165;i++)step();poses.push(e.getState().frame);e.setTailIntent({lift:1,extension:1});
   for(let i=0;i<155;i++){const f=step();if(i%8===7||i===154)poses.push(f);}
   const worlds=poses.map(f=>evaluatePoseWorldMatrices(rig.nodes,f));
   const initial=worlds[0],end=worlds.at(-1),p=rig.meshes.flatMap(m=>m.primitives).find(p=>/sapphire.*fluke|sapphire whale tail/i.test(rig.materials[p.mat]?.name));
   assert.ok(p?.idx,'missing independently identified whale-tail material');
   const skin=rig.skins[0],ids=skin.joints.map(i=>/^(?:Q fluke|Aqua_fluke)[.][LR]$/i.test(rig.nodes[i].name));
   const samples=[];
   for(let i=0;i+2<p.idx.length;i+=3*31){
     const vs=Array.from(p.idx.subarray(i,i+3));if(!vs.every(v=>[0,1,2,3].reduce((s,j)=>s+(ids[p.joints[4*v+j]]?p.weights[4*v+j]:0),0)>.7))continue;
     const a=centroid(vs.map(v=>witnessPoints(rig,p,v,initial))),b=centroid(vs.map(v=>witnessPoints(rig,p,v,end)));
     samples.push({b,travel:dist(a,b)});
   }
   samples.sort((a,b)=>b.travel-a.travel);assert.ok(samples.length>5);
   const radius=.01,s=samples.find(({b})=>!probe.query(initial,b,radius)&&probe.query(end,b,radius));assert.ok(s,'no independent moving-surface contact');
   const {b,travel}=s,eye=[0,.58*rig.height,2.45*rig.height],ray=b.map((n,i)=>(n-eye[i])/dist(b,eye));
   const matched=[-.7,.7].map(factor=>b.map((n,i)=>n+ray[i]*factor*rig.height));
   // Both are on the *same perspective ray* as b, on opposite sides of the visible contact.
   for(const p of matched){const d=dist(p,eye);assert.ok(dist(ray,p.map((v,i)=>(v-eye[i])/d))<1e-12);}
   const started=performance.now();let first=-1,hits=0,repeated=0;
   for(let j=0;j<worlds.length;j++){
     if(probe.query(worlds[j],b,radius)){if(first<0)first=j;hits++;}
     for(const p of matched)if(probe.query(worlds[j],p,radius))repeated++;
   }
   assert.ok(first>0&&hits>0);assert.equal(repeated,0);
   const hit=probe.query(end,b,radius);assert.ok(hit&&dist(b,hit.point)<=radius);
   t.diagnostic(JSON.stringify({form,triangles:probe.triangles,snapshots:worlds.length,contactSnapshots:hits,nearMisses:2*worlds.length,falseContacts:repeated,landmarkTravelMm:+(travel*1000).toFixed(2),queryBatchMs:+(performance.now()-started).toFixed(2)}));
 });
}
