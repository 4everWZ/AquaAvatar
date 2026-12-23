import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bubbleLeanGeometry as map} from './bubble_lean_geometry.mjs';
const base={topDip:[80,240,170],ownerDip:[320,480],scale:1.25,viewport:[320,480],canvas:[12,20,296,440],dpr:1.25};
test('owner-relative DIP to physical canvas and edge, no guessed absolute origin',()=>assert.deepEqual(map(base),{edge:[100,212.5,200],body:[15,25,370,550],scale:1.25}));
test('one physical pixel rounding only',()=>{assert.ok(map({...base,viewport:[320.5,480]}));assert.equal(map({...base,viewport:[322,480]}),null);});
test('normal side-separated bubble, no overlap or clipped top fail closed',()=>{for(const topDip of [null,[-394,-14,100],[334,614,100],[80,90,170],[80,240,0],[80,240,470]])assert.equal(map({...base,topDip}),null);});
test('stale DPI or impossible layout rejects',()=>{assert.equal(map({...base,dpr:1}),null);assert.equal(map({...base,canvas:[12,20,330,440]}),null);});
