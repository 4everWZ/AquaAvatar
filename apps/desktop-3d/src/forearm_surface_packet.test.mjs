import {test} from 'node:test';
import assert from 'node:assert/strict';
import {originalQSurfaceEncoder,matchesSurfaceReceipt} from './forearm_surface_packet.mjs';
const table={xMin:-.14,xMax:.14,y:.497,zMin:.149,zMax:.280,thickness:.025};
function sample(){
  const rig={nodes:Array.from({length:329},(_,i)=>({mesh:i<191?190-i:null})),meshes:Array.from({length:191},(_,i)=>({primitives:[i<33?{targets:Array(141)}:{}]}))};
  const s={id:7,stamp:42,meshEpoch:1,surfaceLayers:3,matrices:new Float32Array(329*16),morphs:Array.from({length:33},(_,mi)=>({mi,pi:0,upload:2,weights:new Float64Array(141)}))};
  s.morphs[32].weights[7]=.3611001;s.matrices[9]=.25;return {rig,s};
}
test('wire order follows actual node primitives and retains unrounded bound weights',()=>{
 const {rig,s}=sample(),p=originalQSurfaceEncoder(rig)(s,table,12),v=new DataView(p.buffer),o=92+329*16*4;
 assert.equal(p.byteLength,58768);assert.equal(v.getUint32(0,true),0x33465141);assert.equal(v.getUint32(12,true),12);
 assert.equal(v.getUint32(o,true),158);assert.equal(v.getUint32(o+4,true),141);assert.equal(v.getUint32(o+8,true),2);
 assert.equal(v.getFloat64(o+12+7*8,true),.3611001);assert.equal(v.getFloat32(92+9*4,true),.25);
 assert.equal(v.getFloat64(44+8,true),table.y-table.thickness);
});
test('missing, aliased or incomplete source data cannot mint a packet',()=>{
 const {rig,s}=sample(),put=originalQSurfaceEncoder(rig);assert.throws(()=>put({...s,matrices:new Float32Array(16)},table,1));
 assert.throws(()=>put({...s,morphs:[s.morphs[1],...s.morphs.slice(1)]},table,1));
 assert.throws(()=>put(s,{...table,xMax:table.xMin},1));assert.throws(()=>put(s,table,0));
 rig.nodes[0].mesh=32;assert.throws(()=>originalQSurfaceEncoder(rig));
});
test('a receipt binds its request, asset, frame and all demanded surface layers',()=>{
 const {s}=sample(),r={requestId:8,assetEpoch:1,poseFrameId:7,weightFrameId:7,demandedMask:3,suppliedMask:3,evaluatedMask:3,countsExact:true,phase:'clear',triangleIntersections:0,verifiedInsideVertices:0};
 assert.equal(matchesSurfaceReceipt(r,s,8),true);
 for(const wrong of [{assetEpoch:2},{poseFrameId:8},{weightFrameId:6},{evaluatedMask:1},{phase:'unknown'},{countsExact:false},{triangleIntersections:1}])assert.equal(matchesSurfaceReceipt({...r,...wrong},s,8),false);
 assert.equal(matchesSurfaceReceipt(r,s,9),false);assert.equal(matchesSurfaceReceipt(r,{...s,surfaceLayers:7},8),false);
});
