import {test} from 'node:test';
import assert from 'node:assert/strict';
import {targetFromOwnedEdge,createOwnedForearmLedge} from './forearm_ledge.mjs';
const project=([x,y,z])=>[.5+x,.8-y],depth={zMin:.15,zMax:.28,xMin:-.15,xMax:.15,thickness:.025},modelHeight=1,edge=[130,120,140],body=[0,0,400,400],grant={id:'owned-one',revision:1,expires:5000};
const observation=(overrides={})=>{
  const row={now:0,stamp:0,grant,owned:true,edge,body,scale:1,...overrides};
  if(!('pose'in row))row.pose={id:row.now,stamp:row.witness?.stamp??row.now};
  if(row.pose)row.pose={meshEpoch:1,surfaceLayers:1,...row.pose};
  if(row.witness)row.witness={meshEpoch:1,surfaceLayers:1,frameId:row.pose?.id,...row.witness};
  return row;
};
function prime(bridge){let q;for(let t=0;t<=500;t+=100)q=bridge.observe(observation({now:t,stamp:t}));return q;}
test('inverse maps only explicit calibrated depth, includes both own-edge endpoints',()=>{const q=targetFromOwnedEdge({edge,body,scale:1,project,depth,modelHeight});assert.ok(q);assert.ok(Math.abs(q.y-.5)<1e-8);assert.equal(q.zMin,.15);assert.equal(targetFromOwnedEdge({edge:[145,120,110],body,scale:1,project,depth,modelHeight}),null);assert.equal(targetFromOwnedEdge({edge,body,scale:1,project,depth:null,modelHeight}),null);});
test('two isolated contact witnesses separated by a stall cannot manufacture dwell',()=>{
  const b=createOwnedForearmLedge({project,modelHeight,depth}),r=prime(b),side={near:6,span:.58,longitudinal:[.18,.25,.55,.76],minGap:.7,tilt:0};
  const sample=(now,stamp=now)=>b.observe(observation({now,stamp:now,witness:{targetId:r.target.id,stamp,triangleIntersections:0,verifiedInsideVertices:0,footSupported:true,sides:{L:side,R:side}}}));
  assert.equal(sample(520).contact,false);assert.equal(sample(640).contact,false);assert.equal(sample(660,640).contact,false);
  assert.equal(sample(670,630).phase,'approach/unknown');for(const t of [680,710,740,770])assert.equal(sample(t).contact,false);
  assert.equal(sample(800).contact,true);assert.equal(sample(880).contact,false);
});
test('a current window target cannot reuse a superseded pose, missing ticket, or newly stamped copy of one static draw',()=>{
  const b=createOwnedForearmLedge({project,modelHeight,depth}),r=prime(b);
  const side={near:8,span:.58,longitudinal:[.18,.25,.55,.76],minGap:.7,tilt:0};
  const sample=(now,pose,witnessId,witnessTime)=>b.observe(observation({now,stamp:now,pose,witness:{
    targetId:r.target.id,frameId:witnessId,stamp:witnessTime,triangleIntersections:0,verifiedInsideVertices:0,footSupported:true,sides:{L:side,R:side}
  }}));
  assert.equal(sample(520,{id:7,stamp:518},7,518).phase,'contact-pending');
  assert.equal(sample(525,{id:8,stamp:524},7,518).phase,'approach/unknown');
  assert.equal(sample(529,{id:7,stamp:518},7,518).phase,'approach/unknown');
  assert.equal(sample(531,{id:8,stamp:524},8,531).phase,'approach/unknown');
  assert.equal(sample(536,{id:8,stamp:536},8,536).phase,'approach/unknown');
  assert.equal(sample(540,null,9,539).phase,'approach/unknown');
  for(let i=0;i<4;i++){const t=550+30*i;assert.equal(sample(t,{id:10+i,stamp:t-4},10+i,t-4).contact,false);}
  assert.equal(sample(670,{id:14,stamp:666},14,666).contact,true);
});

test('changing rig or activating a vertex deformation that the certificate did not evaluate cannot prove contact',()=>{
  const b=createOwnedForearmLedge({project,modelHeight,depth}),r=prime(b);
  const side={near:8,span:.58,longitudinal:[.18,.25,.55,.76],minGap:.7,tilt:0};
  const sample=(now,meshEpoch,requested,computed,proofEpoch=meshEpoch)=>b.observe(observation({now,stamp:now,
    pose:{id:now,stamp:now,meshEpoch,surfaceLayers:requested},witness:{frameId:now,stamp:now,targetId:r.target.id,meshEpoch:proofEpoch,surfaceLayers:computed,triangleIntersections:0,verifiedInsideVertices:0,footSupported:true,sides:{L:side,R:side}}}));
  for(const t of [520,550,580,610])assert.equal(sample(t,1,1,1).contact,false);
  assert.equal(sample(640,1,1,1).contact,true);
  assert.equal(sample(650,2,1,1,1).phase,'approach/unknown');
  assert.equal(sample(660,2,3,1).phase,'approach/unknown');
  assert.equal(sample(670,2,5,1).phase,'approach/unknown');
  assert.equal(sample(680,2,9,9).phase,'approach/unknown');
  assert.equal(sample(690,2,5,5).phase,'contact-pending');
});

test('optional 428-frame held-out Q forearm skin: dense, missing and superseded measurement replays',{skip:!process.env.AQUA_FOREARM_WITNESS},async()=>{
  const {readFile}=await import('node:fs/promises'), rows=JSON.parse(await readFile(process.env.AQUA_FOREARM_WITNESS,'utf8'));
  assert.equal(rows.length,428);
  function replay(mode){
    const b=createOwnedForearmLedge({project,depth,modelHeight}),g={...grant,expires:30000}; let state;
    for(let now=0;now<=500;now+=20)state=b.observe(observation({now,stamp:now,grant:g}));
    const targetId=state.target.id,held=[];
    for(const r of rows){
      const t=560+r.tick*1000/60;
      const sides=Object.fromEntries(Object.entries(r.sides).map(([k,v])=>[k,{...v,tilt:v.forearmTilt}]));
      const tested=mode!=='gap'||r.tick<253||r.tick>259;
      const witness=r.valid&&tested?{targetId,frameId:r.tick-(mode==='late'?1:0),stamp:t,sides,triangleIntersections:r.triangleIntersections,verifiedInsideVertices:r.verifiedInsideVertices,footSupported:r.footSupported}:null;
      const v=b.observe(observation({now:t+3,stamp:t,grant:r.contactPermission?g:null,owned:r.contactPermission,pose:{id:r.tick,stamp:t},witness}));if(v.contact)held.push(r.tick);
    }
    return held;
  }
  assert.deepEqual(replay('dense'),Array.from({length:17},(_,i)=>252+i));
  assert.deepEqual(replay('gap'),[252,268]);assert.deepEqual(replay('late'),[]);
});

test('a disposed camera cannot keep an actionable target',()=>{const b=createOwnedForearmLedge({project:()=>{throw Error('disposed');},modelHeight,depth});assert.equal(prime(b).phase,'released');assert.equal(b.observe(observation({now:520,stamp:520})).contact,false);});
test('ownership and stable lease alone do not claim support',()=>{const b=createOwnedForearmLedge({project,modelHeight,depth});assert.equal(b.observe(observation({owned:false})).phase,'released');assert.equal(b.observe(observation()).contact,false);const c=createOwnedForearmLedge({project,modelHeight,depth});const t=prime(c);assert.equal(t.phase,'ready-to-plan');assert.equal(t.contact,false);assert.equal(c.observe(observation({now:520,stamp:520})).phase,'approach/unknown');});
test('fresh two-surface proof, dwell and matching target are necessary',()=>{const c=createOwnedForearmLedge({project,modelHeight,depth});const r=prime(c);const side={near:12,span:.58,longitudinal:[.18,.25,.55,.76],minGap:.7,tilt:1};const w={targetId:r.target.id,stamp:520,triangleIntersections:0,verifiedInsideVertices:0,footSupported:true,sides:{L:side,R:side}};assert.equal(c.observe(observation({now:520,stamp:520,witness:w})).phase,'contact-pending');assert.equal(c.observe(observation({now:520,stamp:520,witness:w})).contact,false);for(const t of [550,580,610])assert.equal(c.observe(observation({now:t,stamp:t,witness:{...w,stamp:t}})).contact,false);assert.equal(c.observe(observation({now:640,stamp:640,witness:{...w,stamp:640}})).contact,true);assert.equal(c.observe(observation({now:660,stamp:660,witness:{...w,stamp:660,triangleIntersections:1}})).contact,false);assert.equal(c.observe(observation({now:680,stamp:680,witness:{...w,stamp:680,targetId:999}})).contact,false);assert.equal(c.observe(observation({now:700,stamp:700,witness:{...w,stamp:700,sides:{L:side,R:{...side,minGap:null}}}})).contact,false);});
test('window drift, malformed, stale or revoked sample releases; same grant cannot reapproach',()=>{const c=createOwnedForearmLedge({project,modelHeight,depth});const t=prime(c);assert.equal(c.observe(observation({now:520,stamp:520,edge:[130,122,140]})).contact,false);assert.equal(c.observe(observation({now:530,stamp:530})).phase,'released');const d=createOwnedForearmLedge({project,modelHeight,depth});prime(d);assert.equal(d.observe(observation({now:600,stamp:200})).phase,'released');const e=createOwnedForearmLedge({project,modelHeight,depth});prime(e);assert.equal(e.observe(observation({now:520,stamp:520,edge:'invalid'})).phase,'released');const b=createOwnedForearmLedge({project,modelHeight,depth});prime(b);assert.equal(b.observe(observation({now:520,stamp:520,grant:null,owned:false})).contact,false);});

test('cuff-only, duplicate vertices, absent inside proof, inside vertices or depth cannot support',()=>{const b=createOwnedForearmLedge({project,modelHeight,depth});const t=prime(b),side={near:12,span:.58,longitudinal:[.18,.25,.55,.76],minGap:.7,tilt:1};const base={targetId:t.target.id,triangleIntersections:0,verifiedInsideVertices:0,footSupported:true,sides:{L:side,R:side}};for(const [i,w]of [{...base,sides:{L:side,R:{...side,longitudinal:[.74,.75,.77,.8]}}},{...base,sides:{L:side,R:{...side,longitudinal:[.18,.18,.76,.76]}}},{...base,verifiedInsideVertices:undefined},{...base,verifiedInsideVertices:1},{...base,sides:{L:side,R:{...side,minGap:-.31}}}].entries()){const now=520+i*20;assert.equal(b.observe(observation({now,stamp:now,witness:{...w,stamp:now}})).phase,'approach/unknown');}});
test('same numeric rectangle with new DPI releases; monotonic revisions reject delayed old grants',()=>{const b=createOwnedForearmLedge({project,modelHeight,depth});prime(b);assert.equal(b.observe(observation({now:520,stamp:520,scale:1.25})).phase,'released');assert.equal(b.observe(observation({now:540,stamp:540,scale:1})).phase,'released');const next={...grant,id:'owned-two',revision:2};let q;for(let now=560;now<=1060;now+=100)q=b.observe(observation({now,stamp:now,grant:next}));assert.equal(q.phase,'ready-to-plan');assert.equal(b.observe(observation({now:1080,stamp:1080})).phase,'ignored');assert.equal(b.observe(observation({now:1100,stamp:1100,grant:next})).phase,'approach/unknown');assert.equal(b.observe(observation({now:1120,stamp:1120,grant:null,owned:false})).phase,'released');assert.equal(b.observe(observation({now:1140,stamp:1140,grant:next})).phase,'released');assert.equal(b.observe(observation({now:1160,stamp:1160})).phase,'ignored');});
