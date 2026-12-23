import test from 'node:test';
import assert from 'node:assert/strict';
import {rankLeafSites} from './soft_motion_camera.mjs';

function surface(order){
  const rows=[
    {id:'root',s:-.40,c:.5,d:.85,t:.04,side:'negative-x'},
    {id:'outer',s:-.79,c:.5,d:.85,t:.04,side:'negative-x'},
    {id:'opposite',s:.4,c:.5,d:.85,t:.04,side:'positive-x'},
    {id:'knife',s:-.8,c:.97,d:.85,t:.002,side:'negative-x'},
    {id:'shaft',s:-.13,c:.5,d:.85,t:.04,side:'negative-x'},
    {id:'reverse',s:-.4,c:.5,d:.1,t:.04,side:'negative-x'},
    {id:'other-root',s:-.51,c:.34,d:.70,t:.04,side:'negative-x'}
  ];
  const pos=[],idx=[],material=[],labels=[],sides=[];
  for(const row of order.map(i=>rows[i])){
    const n=pos.length/3;pos.push(row.s,0,0,row.s+.004,0,0,row.s,0,.004);idx.push(n,n+1,n+2);
    for(let i=0;i<3;i++)material.push(row.s,row.c,row.d,row.t);
    labels.push(row.id);sides.push(row.side);
  }
  return {g:{indentation:{material:Float32Array.from(material)},sideOfTriangle:i=>sides[i]},p:{pos:Float32Array.from(pos),idx:Uint32Array.from(idx)},labels};
}
test('same anatomical sites survive mesh triangle and vertex reordering; invalid surfaces do not qualify',()=>{
  for(const order of [[0,1,2,3,4,5,6],[5,6,4,2,0,3,1]]){
    const a=surface(order),root=rankLeafSites(a.g,a.p,'near-root'),tip=rankLeafSites(a.g,a.p,'outer-leaf');
    assert.deepEqual(root.map(x=>a.labels[x.triangle]),['root','other-root']);
    assert.deepEqual(tip.map(x=>a.labels[x.triangle]),['outer']);
    assert.deepEqual(root,rankLeafSites(a.g,a.p,'near-root')); // no random selection
  }
});
