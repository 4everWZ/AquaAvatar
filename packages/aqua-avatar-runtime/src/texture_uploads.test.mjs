import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserGlRenderer,parseGlbBrowser,planTextureUploads} from './preview_gl.mjs';

function synthetic(){
  const images=[1,2].map(i=>({bytes:new Uint8Array([i]),mimeType:'image/png'}));
  const textures=[{source:0,sampler:0},{source:0,sampler:0},{source:0,sampler:0},{source:0,sampler:1},{source:1},{source:null},{source:9}];
  const materials=[{tex:1,alphaMode:'OPAQUE'},{tex:2,alphaMode:'MASK'},{tex:3,alphaMode:'BLEND'},{tex:null},{tex:6}];
  return {images,textures,materials,nodes:[],meshes:[],skins:[],height:1};
}
test('base-color slots keep original indices; only same source and sampler can share',()=>{
  const asset=synthetic();
  const sampled=planTextureUploads(asset,'sampled'),all=planTextureUploads(asset,'all');
  assert.deepEqual(sampled.slots,[null,1,1,3,null,null,null]);
  assert.deepEqual(all.slots,[0,1,2,3,4,null,null]);
  assert.equal(sampled.info.sampledSlots,3);assert.equal(sampled.info.selectedSlots,3);assert.equal(sampled.info.uniqueUploads,2);
  assert.equal(all.info.sampledSlots,3);assert.equal(all.info.selectedSlots,5);assert.equal(all.info.uniqueUploads,5);
  assert.deepEqual(planTextureUploads(asset),all);assert.throws(()=>planTextureUploads(asset,'unknown'),RangeError);
});
test('browser parser preserves default and different declared sampler identities',()=>{
  const j={asset:{version:'2.0'}, textures:[{source:0,sampler:0},{source:0,sampler:1},{source:0},{sampler:0}],
    samplers:[{wrapS:10497},{wrapS:33071}],materials:[],meshes:[]};
  const raw=new TextEncoder().encode(JSON.stringify(j)),size=(raw.length+3)&~3,bytes=new Uint8Array(20+size),d=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.length,size,0x4e4f534a].forEach((v,i)=>d.setUint32(4*i,v,true));bytes.fill(32,20);bytes.set(raw,20);
  assert.deepEqual(parseGlbBrowser(bytes).textures,[{source:0,sampler:0},{source:0,sampler:1},{source:0,sampler:null},{source:null,sampler:0}]);
});

// This is a recording WebGL-shaped object, not a GPU/context or pixel validation.
function mock(){
  let count=0,bound=null;const ids={};const uploaded=[],deleted=[],created=[],mips=[];
  const gl=new Proxy({
    createShader:()=>({}),getShaderParameter:()=>true,createProgram:()=>({}),getProgramParameter:()=>true,getUniformLocation:()=>({}),
    createTexture:()=>{const x=++count;created.push(x);return x;},bindTexture:(_,x)=>{bound=x;},deleteTexture:x=>deleted.push(x),
    texImage2D:(...a)=>{if(a.length===6){if(a[5].throwUpload)throw Error('synthetic upload failure');uploaded.push({bound,bitmap:a[5].id});}},
    generateMipmap:()=>mips.push(bound),
  },{get(o,k){if(k in o)return o[k];if(/^[A-Z0-9_]+$/.test(k))return ids[k]??=(100+Object.keys(ids).length);return ()=>{};}});
  return {canvas:{getContext:()=>gl},uploaded,deleted,created,mips};
}
function decoder(){
  const pending=[],closed=[];
  const previous=globalThis.createImageBitmap;
  globalThis.createImageBitmap=()=>new Promise((resolve,reject)=>pending.push({resolve,reject}));
  function resolve(i,throwUpload=false){pending[i].resolve({id:i,throwUpload,close:()=>closed.push(i)});}
  function restore(){if(previous===undefined)delete globalThis.createImageBitmap;else globalThis.createImageBitmap=previous;}
  return {pending,closed,resolve,restore};
}

test('sampled and all policies allocate/decode/upload expected counts; unique disposal',async()=>{
  for(const policy of ['all','sampled']){
    const gl=mock(),d=decoder();let renderer;
    try {
      renderer=createBrowserGlRenderer(gl.canvas,{texturePolicy:policy});renderer.setAsset(synthetic());
      const expected=policy==='all'?5:2;
      assert.equal(d.pending.length,expected);assert.equal(gl.created.length,expected+2); // joint/elastic lookup textures also exist
      for(let i=0;i<expected;i++)d.resolve(i);
      await renderer.whenTexturesReady();
      assert.equal(renderer.textureUploadInfo().completedUploads,expected);
      assert.equal(renderer.textureUploadInfo().failedUploads,0);
      assert.equal(gl.uploaded.length,expected);assert.equal(new Set(gl.uploaded.map(x=>x.bound)).size,expected);assert.equal(gl.mips.length,expected);
      assert.equal(d.closed.length,expected);
      renderer.dispose();renderer.dispose();
      assert.equal(gl.deleted.length,gl.created.length);assert.equal(new Set(gl.deleted).size,gl.deleted.length);
    } finally {renderer?.dispose();d.restore();}
  }
});

test('reload and dispose prevent stale bitmap upload; all resolved bitmaps close',async()=>{
  const gl=mock(),d=decoder();let view;
  try {
    view=createBrowserGlRenderer(gl.canvas,{texturePolicy:'sampled'});view.setAsset(synthetic());
    const oldReady=view.whenTexturesReady();view.setAsset(synthetic());const newReady=view.whenTexturesReady();
    assert.equal(d.pending.length,4);d.resolve(0);d.resolve(2);d.resolve(1);d.resolve(3);
    await Promise.all([oldReady,newReady]);assert.deepEqual(gl.uploaded.map(x=>x.bitmap),[2,3]);assert.equal(view.textureUploadInfo().completedUploads,2);
    view.setAsset(synthetic());const late=view.whenTexturesReady();view.dispose();d.resolve(4);d.resolve(5);await late;
    assert.deepEqual(gl.uploaded.map(x=>x.bitmap),[2,3]);assert.deepEqual(d.closed.slice().sort((a,b)=>a-b),[0,1,2,3,4,5]);
    assert.equal(new Set(gl.deleted).size,gl.deleted.length);assert.equal(gl.deleted.length,gl.created.length);
  } finally {view?.dispose();d.restore();}
});

test('decode and upload errors preserve original placeholder fallback and close new bitmap',async()=>{
  const gl=mock(),d=decoder();let view;
  try{
    view=createBrowserGlRenderer(gl.canvas,{texturePolicy:'sampled'});view.setAsset(synthetic());
    d.pending[0].reject(Error('decode failed'));d.resolve(1,true);await view.whenTexturesReady();
    assert.equal(view.textureUploadInfo().completedUploads,0);assert.equal(view.textureUploadInfo().failedUploads,2);
    assert.deepEqual(d.closed,[1]);assert.equal(gl.uploaded.length,0);assert.equal(gl.mips.length,0);
    // Keep allocated placeholder resources until the normal clear/dispose path.
    assert.equal(gl.deleted.length,0);view.dispose();assert.equal(gl.deleted.length,gl.created.length);
  }finally{view?.dispose();d.restore();}
});
