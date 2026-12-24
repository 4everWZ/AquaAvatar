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

import {observeDrawnMaterial} from './material_observation.mjs';
import {drawnRay,certifyOne} from './material_depth_certificate.mjs';
test('material observation distinguishes exact front surface, nearby ambiguity, obstruction and loss',()=>{
  const plan={mesh:4,primitive:1,triangle:9},point=[0,0,0],vp=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  const view={vp,size:100,crop:[0,0,100,100],cropWidth:200,panelTop:50,panelHeight:100,modelHeight:1};
  const hit={...plan,point:[0,0,0],barycentric:[.24,.51,.25]};
  const render=(pick,part='body')=>({projectPoint:()=>[.5,.5],pickElasticLeaf:pick,contactAt:()=>({part})});
  const visible=observeDrawnMaterial(render(()=>hit),plan,point,view);
  assert.equal(visible.visible,true);assert.deepEqual(visible.xy,[100,100]);assert.deepEqual(visible.winningBarycentric,hit.barycentric);
  const edge=observeDrawnMaterial(render((x)=>x<.5?hit:null),plan,point,view);
  assert.equal(edge.kind,'surface-neighbor');assert.equal(edge.visible,null);assert.equal(edge.xy,null);
  const blocked=observeDrawnMaterial(render(()=>null),plan,point,view);assert.equal(blocked.visible,false);assert.equal(blocked.kind,'foreground-region');assert.equal(blocked.xy,null);
  const other=observeDrawnMaterial(render(()=>({...hit,triangle:8})),plan,point,view);assert.equal(other.visible,null);assert.equal(other.xy,null);
  const outside=observeDrawnMaterial({...render(()=>hit),projectPoint:()=>null},plan,point,view);assert.equal(outside.kind,'out-of-view');assert.equal(outside.xy,null);
  assert.throws(()=>observeDrawnMaterial({...render(()=>hit),projectPoint:()=>[.5,.8]},plan,point,view),/shader uniform/);
});


test('calibrated opaque depth certifies a nearer real triangle, retaining alias disagreements and unknowns',()=>{
  const vp=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], p=[.1,-.2,.3];
  const ray=drawnRay(vp,p);assert.deepEqual(ray.direction,[0,0,1]);assert.deepEqual(ray.origin,[.1,-.2,-1]);
  const raw={visible:null,kind:'unresolved-pixel',xy:null},site={mesh:4,primitive:0,triangle:9};
  const other={...site,triangle:8,barycentric:[.3,.3,.4],point:[.1,-.2,.15]};
  const certified=certifyOne(raw,site,p,ray,other,1.2);
  assert.equal(certified.visible,false);assert.equal(certified.kind,'opaque-tail-self-occlusion');assert.equal(certified.block.aheadMm,150);
  assert.equal(certifyOne(raw,site,p,ray,{...other,point:[.1,-.2,.299]},1.2).visible,null);
  assert.equal(certifyOne(raw,site,p,ray,{...other,point:[.1,-.2,.4]},1.2).visible,null);
  assert.equal(certifyOne(raw,site,p,ray,null,1.2).visible,null);
  assert.equal(certifyOne({...raw,visible:true,kind:'surface-pixel',xy:[4,8]},site,p,ray,other,1.2).kind,'subpixel-depth-conflict');
  // Perspective camera looks down -Z with a 0.1 near plane.
  const persp=[1,0,0,0,0,1,0,0,0,0,-1.002,-1,0,0,-.2002,0],q=[.12,.06,-1.2],oblique=drawnRay(persp,q);
  assert(Math.abs(oblique.origin[2]+.1)<1e-9);assert(oblique.direction[2]<0);
  assert(Math.hypot(...oblique.origin.map((x,i)=>x+oblique.range*oblique.direction[i]-q[i]))<1e-9);
});
