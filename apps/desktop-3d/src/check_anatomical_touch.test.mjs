import test from 'node:test';
import assert from 'node:assert/strict';
import {freshPointerEvent,matchingTactile,hairResponseGate,registerMatureTailRest,matureTailRestWitness} from './check_anatomical_touch.mjs';
const e=(seq,over={})=>({seq,type:'pointermove',p:[.5,.25],canvas:true,trusted:true,buttons:0,...over});
test('coalesced same-coordinate move cannot pass from prior sequence; ring truncation not used',()=>{
 const old=[e(100),e(101)];assert.equal(freshPointerEvent(old,101,'pointermove',[.5,.25],[640,520],true,0),undefined);
 const newer=[e(101),e(102,{p:[.02,.02]}),e(103,{p:[.5004,.2502]})];
 assert.equal(freshPointerEvent(newer,101,'pointermove',[.5,.25],[640,520],true,0)?.seq,103);
 assert.equal(freshPointerEvent(newer,103,'pointermove',[.5,.25],[640,520],true,0),undefined);
});
test('only coordinate matched canvas trusted mouse state receives witness',()=>{
 const list=[e(1,{trusted:false}),e(2,{canvas:false}),e(3,{type:'pointerup'}),e(4,{p:[.54,.25]}),e(5,{buttons:1})];
 assert.equal(freshPointerEvent(list,0,'pointermove',[.5,.25],[640,520],true,0),undefined);
 assert.equal(freshPointerEvent([...list,e(6)],5,'pointermove',[.5,.25],[640,520],true,0)?.seq,6);
});
test('central real texture anatomy null is not any anatomically sided receipt',()=>{
 assert(matchingTactile({region:'torso',side:null},{region:'torso',side:null}));
 assert(!matchingTactile({region:'torso',side:null},{region:'torso',side:'L'}));
 assert(!matchingTactile({region:'torso',side:null},{region:'sleeve',side:null}));
 assert(!matchingTactile({region:'hair',side:'L'},{region:'hair',side:'R'}));
});
test('center vs side hair uses correct axis and direct weighted joint threshold',()=>{
 const center={headPitch:.5425,headRoll:-.0031,'secondary.hairBack':-.7852};
 assert(hairResponseGate(null,center,.11));
 assert(!hairResponseGate('L',center,.11));
 assert(!hairResponseGate(null,center,.09));
 const side={headPitch:0,headRoll:1.4,'secondary.hairR':.35};
 assert(hairResponseGate('R',side,.2));assert(!hairResponseGate(null,side,.2));
 assert(hairResponseGate('R',{...side,'secondary.hairR':0},1));
 assert(!hairResponseGate(null,{...center,headPitch:.149},1));
 assert(hairResponseGate(null,{headPitch:4.469,headRoll:0,'secondary.hairBack':0},.98));
});

test('Mature actual-tail material witnesses are sparse, same-draw, and require measured height plus authored ownership',()=>{
 const I=()=>Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
 const asset=()=>{
  const nodes=['Aqua_fluke.L','Aqua_fluke.R','foot.L','foot.R','Aqua Mature | Pelvis-to-flukes'].map((name,i)=>({name,i,parent:-1}));
  nodes[4].mesh=0;nodes[4].skin=0;
  const primitive=(y,joints,mat)=>({mat,pos:Float32Array.from(joints.flatMap((b,i)=>[(b%2?1:-1)*.04,(y),(i%3)*.006])),idx:Uint16Array.from([0,1,2,3,4,5]),joints:Uint16Array.from(joints.flatMap(j=>[j,0,0,0])),weights:Float32Array.from(joints.flatMap(()=>[1,0,0,0])),targets:[]});
  return {nodes,skins:[{joints:[0,1,2,3],ibms:[I(),I(),I(),I()]}],materials:[{name:'Aqua Mature v2 | Sapphire whale tail'},{name:'patent shoes'}],
   meshes:[{name:'Aqua Mature v2 | C2 S-curve twin flukes',primitives:[primitive(.01,[0,0,0,1,1,1],0)]},{name:'shoes',primitives:[primitive(0,[2,2,2,3,3,3],1)]}]};
 };
 const a=asset(),b=registerMatureTailRest(a);assert(b);assert.equal(registerMatureTailRest(a),b);
 assert.equal(new Set([...b.samples.L,...b.samples.R].map(x=>x.i)).size,6);
 const draw={id:4,meshEpoch:2,stamp:5,bodySurfaceLayers:7,matrices:Float32Array.from(a.nodes.flatMap(()=>Array.from(I()))),morphs:[]},camera={frameId:4,meshEpoch:2,vp:Array.from(I()),width:640,height:520},p={caudalKinematic:{authoredRest:true}};
 const read=(d=draw,c=camera,pose=p)=>matureTailRestWitness(a,d,c,pose),ok=read();assert(ok?.ok);
 assert(Math.abs(ok.leaves.L.minMm-10)<1e-4&&Math.abs(ok.leaves.R.minMm-10)<1e-4);
 const moved={...draw,matrices:draw.matrices.slice()};moved.matrices[13]=.09;
 assert.equal(read(moved).ok,false,'owner flag cannot certify raised geometry');
 assert.equal(read(draw,camera,{caudalKinematic:{}}).ok,false,'height alone cannot certify restored owner');
 assert.equal(read(draw,{...camera,frameId:3}),null);assert.equal(read(draw,{...camera,meshEpoch:3}),null);
 assert.equal(read(draw,camera,{...p,caudalElastic:{}}),null);
 assert.equal(read({...draw,morphs:[{mi:0,pi:0,weights:[1]}]}),null);
 const wrong=asset();wrong.meshes[0].primitives[0].joints[0]=2;wrong.meshes[0].primitives[0].joints[4]=2;
 assert.equal(registerMatureTailRest(wrong),null,'cannot invent missing low leaf vertices');
});
