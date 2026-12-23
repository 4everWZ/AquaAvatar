import {test} from 'node:test';import assert from 'node:assert/strict';import {ownDesk,ownDeskMesh} from './own_desk.mjs';
const table={xMin:-.14,xMax:.14,y:.4972590851824759,zMin:.14909,zMax:.28038,thickness:.025};
test('same slab outer size and integral rounded cap, fixed real floor and center strip',()=>{
 const g=ownDesk(table),m=ownDeskMesh(g);assert.deepEqual(g.pieces[0].bounds,table);assert.equal(g.pieces.length,5);assert.equal(g.contactBounds.xMin,table.xMin+.006);
 for(let i=0;i<m.vertices.length;i+=6){const [x,y,z,...n]=m.vertices.subarray(i,i+6);assert.ok(x>=table.xMin-1e-7&&x<=table.xMax+1e-7&&y>=-1e-7&&y<=table.y+1e-7&&z>=table.zMin-1e-7&&z<=table.zMax+1e-7);assert.ok(Math.abs(Math.hypot(...n)-1)<1e-6);}
 assert.ok(m.vertices.some((v,i)=>i%6===1&&v===0));assert.ok(g.pieces.filter(p=>p.id.startsWith('sled')).every(p=>p.bounds.y-p.bounds.thickness===0));
 for(const side of ['0','1']){const l=g.pieces.find(p=>p.id==='leg-'+side+'1').bounds,s=g.pieces.find(p=>p.id==='sled-'+side).bounds;assert.ok(Math.abs(l.y-l.thickness-s.y)<1e-12&&Math.abs(l.y-(table.y-table.thickness))<1e-12&&s.xMin<=l.xMin&&s.xMax>=l.xMax&&s.zMax>=l.zMax&&s.zMin<=l.zMin);}
});
test('translating minimum-size local desks preserves eligibility without rounding geometry',()=>{
 const t={...table,xMin:.031197124719619745+.35,xMax:.23119712471961976+.35,zMin:.5,zMax:.6};
 assert.ok(t.xMax-t.xMin<.20&&t.zMax-t.zMin<.10); // binary subtraction on the actual translated boundaries
 const g=ownDesk(t);assert.ok(g);assert.deepEqual(g.pieces[0].bounds,t);
 assert.equal(ownDesk({...t,xMax:t.xMin+.20-1e-10}),null);
 assert.equal(ownDesk({...t,zMax:t.zMin+.10-1e-10}),null);
 assert.equal(ownDesk({...t,xMax:t.xMin+.18}),null);
});
test('source round cut corners are absent; true center strip top reaches full calibrated depth',()=>{
 const g=ownDesk(table),m=ownDeskMesh(g),n=m.groups[0].count+m.groups[1].count;
 let front=false,back=false;
 for(let i=0;i<n*6;i+=6){const [x,y,z]=m.vertices.subarray(i,i+3);if(Math.abs(y-table.y)>1e-6)continue;
  assert.ok(!(Math.abs(x-table.xMin)<1e-6&&Math.abs(z-table.zMin)<1e-6));assert.ok(!(Math.abs(x-table.xMax)<1e-6&&Math.abs(z-table.zMax)<1e-6));
  if(Math.abs(z-table.zMin)<1e-6)front=true;if(Math.abs(z-table.zMax)<1e-6)back=true;
 }
 assert.ok(front&&back);
});
test('scaled five-piece profile retains a grounded independent sled footprint',()=>{
 const scale=1.5,spans=[[.10,.30],[.14,.30]],g=ownDesk({...table,zMin:.14,zMax:.28},'rear-cantilever',scale,spans);
 assert.equal(g.pieces.length,5);assert.equal(g.contactBounds.xMin,table.xMin+.006*scale);
 for(const [i,span] of spans.entries()){
  const l=g.pieces.find(p=>p.id==='leg-'+i+'1').bounds,s=g.pieces.find(p=>p.id==='sled-'+i).bounds;
  assert.equal(s.y-s.thickness,0);assert.equal(s.zMin,span[0]);assert.equal(s.zMax,span[1]);
  assert.ok(l.zMin>s.zMin&&l.zMax<s.zMax);assert.ok(Math.abs(l.y-l.thickness-s.y)<1e-12);
 }
 const m=ownDeskMesh(g);assert.ok(m.vertices.some((v,i)=>i%6===1&&v===0));
 assert.equal(ownDesk(table,'rear-cantilever',0),null);
 assert.equal(ownDesk(table,'rear-cantilever',scale,[[.28,.29],[.10,.3]]),null);
});
