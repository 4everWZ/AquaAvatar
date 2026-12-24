import test from 'node:test';
import assert from 'node:assert/strict';
import {freshPointerEvent,matchingTactile,hairResponseGate} from './check_anatomical_touch.mjs';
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
