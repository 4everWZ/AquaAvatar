import {test} from 'node:test';
import assert from 'node:assert/strict';
import {originalQSurfaceEncoder,matchesSurfaceReceipt,encodeSweptSurface,matchesSweptSurfaceReceipt,armEnvelopeReceipt} from './forearm_surface_packet.mjs';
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

function sweepSample(){
 const {rig,s}=sample(),encode=originalQSurfaceEncoder(rig),from={...s,id:10,stamp:42},to={...s,id:11,stamp:45};
 const receipt={requestId:11,assetEpoch:1,poseFrameId:11,weightFrameId:11,demandedMask:3,suppliedMask:3,evaluatedMask:3,phase:'clear',countsExact:true,triangleIntersections:0,verifiedInsideVertices:0};
 return {encode,from,to,receipt,swept:{...receipt,swept:true,sweptClear:true,interpolation:'linear-vertex',fromPoseFrameId:10,fromWeightFrameId:10}};
}
test('sweep retains exactly two complete unchanged single-frame wire packets',()=>{
 const {encode,from,to}=sweepSample(),wire=encodeSweptSurface(encode,from,to,table,11),h=new DataView(wire.buffer);
 assert.equal(wire.length,117548);assert.equal(h.getUint32(0,true),0x53465141);
 assert.equal(h.getUint32(4,true),1);assert.equal(h.getUint32(8,true),117536);
 assert.deepEqual(wire.slice(12,58780),encode(from,table,11));
 assert.deepEqual(wire.slice(58780),encode(to,table,11));
});
test('sweep rejects stale order, different source/layers, and wrong request identity',()=>{
 const {encode,from,to}=sweepSample();
 for(const [a,b,id] of [[from,{...to,id:12},12],[from,{...to,meshEpoch:2},11],
    [from,{...to,surfaceLayers:7},11],[{...from,surfaceLayers:7},to,11],
    [from,{...to,stamp:41},11],[from,to,10],[to,from,10]])
    assert.throws(()=>encodeSweptSurface(encode,a,b,table,id));
});
test('endpoint-only or wrong/missing swept receipt cannot authorize display',()=>{
 const {from,to,receipt,swept}=sweepSample();
 assert.equal(matchesSurfaceReceipt(receipt,to,11),true);
 assert.equal(matchesSweptSurfaceReceipt(receipt,from,to,11),false);
 assert.equal(matchesSweptSurfaceReceipt(swept,from,to,11),true);
 for(const p of [{...swept,sweptClear:false},{...swept,phase:'unknown'},
    {...swept,fromPoseFrameId:9},{...swept,fromWeightFrameId:9},
    {...swept,interpolation:'samples'},{...swept,triangleIntersections:1},
    {...swept,evaluatedMask:1},{...swept,assetEpoch:2}])
    assert.equal(matchesSweptSurfaceReceipt(p,from,to,11),false);
});

test('full arm envelope is bound to the same exact frame and complete source region',()=>{
 const {from,to,receipt,swept}=sweepSample(),armEnvelope={
  L:{frameId:11,meshEpoch:1,count:18988,minY:.48,maxZ:.12},
  R:{frameId:11,meshEpoch:1,count:19011,minY:.49,maxZ:.11}
 };
 assert.deepEqual(armEnvelopeReceipt({...receipt,armEnvelope},to,11),armEnvelope);
 assert.deepEqual(armEnvelopeReceipt({...swept,armEnvelope},to,11,from),armEnvelope);
 assert.equal(armEnvelopeReceipt({...receipt,armEnvelope},to,11,from),null);
 for(const changes of [{frameId:10},{meshEpoch:2},{count:18987},{maxZ:NaN},{minY:Infinity}]){
  assert.equal(armEnvelopeReceipt({...swept,armEnvelope:{...armEnvelope,L:{...armEnvelope.L,...changes}}},to,11,from),null);
 }
 assert.equal(armEnvelopeReceipt({...swept,phase:'unknown',armEnvelope},to,11,from),null);
});
