import assert from 'node:assert/strict';
import test from 'node:test';
import {createApronMaterialGuide} from '../scripts/apron_material_guide.mjs';

function source() {
  const us=[0,.5,1],vs=[0,.25,.5,.75,1],uv=us.flatMap(u=>vs.flatMap(v=>[u,v]));
  return {us,vs,uv,U:[0,.5,1],UI:[0,1,2],x:us.flatMap(u=>vs.map(()=>u*80-40)),
    sag:us.flatMap(()=>vs.map(v=>60*v)),seam:[0,5,10],detail:new Float32Array(uv.length/2*3)};
}
const carrier=[-40,60,0,0,60,0,40,60,0];
const close=(a,b,e=1e-4)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const pt=(a,i)=>Array.from(a.slice(i*3,i*3+3));
const translate=(a,d)=>a.map((v,j)=>v+d[j%3]);

test('loose hem hangs from its own live seam with original material length and coordinates',()=>{
  const d=source(),g=createApronMaterialGuide(d);
  const p=g.solve([0,30,-40],carrier);
  for(let i=0;i<3;i++) {
    assert.deepEqual(pt(p,5*i),carrier.slice(3*i,3*i+3));
    const q=pt(p,5*i+4);close(q[0],carrier[i*3]);close(q[1],0);close(q[2],0);
  }
});

test('a real support at one side of the skirt redirects only those panel columns; removing it restores the hem',()=>{
  const d=source(),g=createApronMaterialGuide(d);
  const underLeft=[-40,52,17,-40,45,40,-40,20,50];
  const p=g.solve(underLeft,carrier).slice();
  assert.ok(pt(p,4)[2]>20);close(pt(p,9)[2],0);close(pt(p,14)[2],0);
  for(const i of [0,5,10])assert.deepEqual(pt(p,i),carrier.slice(i/5*3,i/5*3+3));
  const shifted=g.solve(translate(underLeft,[8,6,3]),translate(carrier,[8,6,3])).slice();
  for(let i=0;i<p.length;i++)close(shifted[i],p[i]+[8,6,3][i%3]);
  const q=g.solve([0,30,-40],carrier);close(pt(q,4)[2],0);
  assert.ok(p[14]>20 && q[14]===0); // the copied earlier pose remains available after current support disappears.
});

test('source artwork offsets survive on a free vertex, and cannot displace its sewn waist',()=>{
  const d=source();d.detail[3*6+0]=2.5;d.detail[3*5]=90;
  const q=createApronMaterialGuide(d).solve([0,30,-40],carrier);
  close(pt(q,6)[0],2.5);assert.deepEqual(pt(q,5),[0,60,0]);
});

test('incomplete geometry and a nonmonotone material curve are rejected',()=>{
  const d=source(),g=createApronMaterialGuide(d);
  assert.throws(()=>g.solve([],carrier));assert.throws(()=>g.solve([0,1,2],[3,4,5]));
  d.sag[3]=1;assert.throws(()=>createApronMaterialGuide(d),/Reversed/);
  const uneven=source();uneven.vs[1]=.42;assert.throws(()=>createApronMaterialGuide(uneven),/Invalid/);
});

test('reusing the work grid after long, short and rejected supports gives the same material surface as a fresh solve',()=>{
  const d=source(), persistent=createApronMaterialGuide(d);
  const long=[-40,52,17,-40,45,150,-40,5,245,0,43,206];
  const short=[-40,52,17,0,56,7], none=[0,30,-40];
  for(const current of [long,short,none,short,long]) {
    const wanted=createApronMaterialGuide(d).solve(current,carrier);
    assert.deepEqual(persistent.solve(current,carrier),wanted);
  }
  assert.throws(()=>persistent.solve([...long,-40,12,1400],carrier),/scale/);
  assert.deepEqual(persistent.solve(short,carrier),createApronMaterialGuide(d).solve(short,carrier));
});
