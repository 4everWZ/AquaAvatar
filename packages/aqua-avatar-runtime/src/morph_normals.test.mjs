import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseGlb} from './glb_loader.ts';
import {createWebGl2AvatarRenderer} from './webgl2_renderer.ts';
import {createBrowserGlRenderer,parseGlbBrowser} from './preview_gl.mjs';

// Two independent targets: a geometric offset and a sparse shading change.
// The second affects just the middle vertex. The position-only edition is a
// regression control for the already distributed, position-only character GLBs.
function file(withNormal=true){
  const positions=[-.4,0,0,.4,0,0,0,.7,0],normal=[0,0,1,0,0,1,0,0,1];
  const offset=[.25,0,0,0,0,0,0,0,0],index=new Uint8Array([1,0,0,0]),delta=[1,0,-1];
  const binary=new Uint8Array(124);let at=0;
  const views=[positions,normal,offset,index,delta].map((v,i)=>{
    const a=i===3?v:new Uint8Array(Float32Array.from(v).buffer),byteOffset=at;
    binary.set(a,at);at+=a.length;return {buffer:0,byteOffset,byteLength:i===3?1:a.length};
  });
  const dense=i=>({bufferView:i,componentType:5126,count:3,type:'VEC3'});
  const j={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],buffers:[{byteLength:binary.length}],bufferViews:views,
    accessors:[{...dense(0),min:[-.4,0,0],max:[.4,.7,0]},dense(1),{...dense(2),min:[0,0,0],max:[.25,0,0]},
      {componentType:5126,count:3,type:'VEC3',sparse:{count:1,indices:{bufferView:3,componentType:5121},values:{bufferView:4}}}],
    materials:[{doubleSided:true}],meshes:[{weights:withNormal?[0,0]:[0],extras:{targetNames:withNormal?['offset','bend']:['offset']},
      primitives:[{material:0,attributes:{POSITION:0,NORMAL:1},targets:withNormal?[{POSITION:2},{NORMAL:3}]:[{POSITION:2}]}]}]};
  const raw=new TextEncoder().encode(JSON.stringify(j)),n=(raw.length+3)&~3,buf=new Uint8Array(28+n+binary.length);
  const dv=new DataView(buf.buffer);[0x46546c67,2,buf.length,n,0x4e4f534a].forEach((x,i)=>dv.setUint32(i*4,x,true));
  buf.fill(32,20,20+n);buf.set(raw,20);dv.setUint32(20+n,binary.length,true);dv.setUint32(24+n,0x004e4942,true);buf.set(binary,28+n);return buf;
}

// Capture the production renderer's actual array uploads. Rasterization gets
// its own real WebGL check in the material review; this object isn't a display.
function record(){
  let bound=null,vao=null,mesh=null,ids={};
  const gl=new Proxy({
    createShader:()=>({}),getShaderParameter:()=>true,createProgram:()=>({}),getProgramParameter:()=>true,getUniformLocation:()=>({}),
    createTexture:()=>({}),createBuffer:()=>({writes:0}),bindBuffer:(_,v)=>{bound=v;},bufferData:(_,a,usage)=>{if(bound){bound.a=a.slice();bound.usage=usage;}},
    bufferSubData:(_,at,a)=>{assert.equal(at,0);bound.a=a.slice();++bound.writes;},
    createVertexArray:()=>({}),bindVertexArray:v=>{vao=v;},
    vertexAttribPointer:loc=>{if(vao){vao[loc]=bound;if(loc===1)mesh=vao;}}
  },{get(o,k){if(k in o)return o[k];if(/^[A-Z0-9_]+$/.test(k))return ids[k]??=(100+Object.keys(ids).length);return ()=>{};}});
  return {canvas:{width:96,height:96,getContext:()=>gl},gl,buffers:()=>mesh};
}
const pose=(offset,bend)=>({blendShapes:{offset,bend},rootPosition:[0,0,0],rootVelocity:[0,0,0]});
test('normal-only sparse target shares the position weight lifecycle, including release; geometry stays independent',()=>{
  const asset=parseGlbBrowser(file()),prim=asset.meshes[0].primitives[0],g=record();
  assert.equal(prim.targets[0].nrmDelta,null);assert.equal(prim.targets[1].posDelta,null);
  assert.deepEqual([...prim.targets[1].nrmDelta],[0,0,0,1,0,-1,0,0,0]);
  const view=createBrowserGlRenderer(g.canvas);try{
    view.setAsset(asset);const p=g.buffers()[0],n=g.buffers()[1];assert.equal(n.usage,g.gl.DYNAMIC_DRAW);
    assert.equal(view.render(pose(1,.5),0,false,undefined,false),true);
    assert.ok(Math.abs(p.a[0]-(prim.pos[0]+.25))<1e-6);assert.deepEqual([...n.a],[0,0,1,.5,0,.5,0,0,1]);
    view.render(pose(0,1),0,false,undefined,false);assert.deepEqual([...p.a],[...prim.pos]);assert.deepEqual([...n.a],[0,0,1,1,0,0,0,0,1]);
    view.render(pose(0,0),0,false,undefined,false);assert.deepEqual([...n.a],[...prim.nrm]);
    const writes=n.writes;view.render(pose(0,0),0,false,undefined,false);assert.equal(n.writes,writes);
  }finally{view.dispose();}
});
test('position-only primitives keep their existing static normal buffer',()=>{
  const asset=parseGlbBrowser(file(false)),g=record(),view=createBrowserGlRenderer(g.canvas);
  try{view.setAsset(asset);const p=g.buffers()[0],n=g.buffers()[1];view.render(pose(.5,1),0,false,undefined,false);assert.ok(p.writes>0);assert.equal(n.usage,g.gl.STATIC_DRAW);assert.equal(n.writes,0);assert.deepEqual([...n.a],[...asset.meshes[0].primitives[0].nrm]);}finally{view.dispose();}
});

test('embeddable WebGL renderer uses the same authored fold light and restores it',()=>{
  const g=record(),asset=parseGlb(file()),pr=asset.meshes[0].primitives[0],view=createWebGl2AvatarRenderer(g.canvas);
  try{view.setAsset(asset);const n=g.buffers()[1];
    assert.deepEqual([...pr.morphTargets[1].normalDeltas],[0,0,0,1,0,-1,0,0,0]);
    view.render(pose(0,.5));assert.deepEqual([...n.a],[0,0,1,.5,0,.5,0,0,1]);
    view.render(pose(1,0));assert.deepEqual([...n.a],[...pr.normals]);
    const simple=parseGlb(file(false));view.setAsset(simple);const still=g.buffers()[1];view.render(pose(1,1));
    assert.equal(still.usage,g.gl.STATIC_DRAW);assert.equal(still.writes,0);
  }finally{view.dispose();}
});
