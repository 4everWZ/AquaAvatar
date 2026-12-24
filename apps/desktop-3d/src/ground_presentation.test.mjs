import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGroundPresentation,groundPresentationDts} from './ground_presentation.mjs';
test('one proposed pose cannot replace the physically acknowledged one until the exact receipt', async()=>{
  const h=createGroundPresentation();let finish;
  const p=new Promise(r=>{finish=r;});const a={root:[0,0,0]},b={root:[.01,0,0]};
  let visible=a;
  h.stage(b,7,p);assert.equal(h.take(7),null);assert.equal(visible,a);assert.throws(()=>h.stage(b,7));finish({accepted:true,actual:[.4,1]});await p;await Promise.resolve();
  const tx=h.take(7);if(tx?.accepted)visible=tx.pose;assert.equal(visible,b);assert.equal(h.busy(),false);
});
test('discard denied or stale receipt, preserve new owner',async()=>{
  const h=createGroundPresentation();let resolve;
  const p=new Promise(r=>{resolve=r});h.stage({root:[1,0,0]},7,p);resolve({accepted:true});await p;await Promise.resolve();
  assert.equal(h.take(8).accepted,false);
  h.stage({},8,Promise.resolve({accepted:false}));await Promise.resolve();assert.equal(h.take(8).accepted,false);
  let old;const wait=new Promise(r=>{old=r});h.stage({},8,wait);h.reset();const next={root:[.4,0,0]};h.stage(next,9);old({accepted:true});await wait;
  assert.equal(h.take(9).pose,next);assert.equal(h.busy(),false);
});
test('real elapsed capped, no synthetic ticks or catch-up',()=>{
  assert.deepEqual(groundPresentationDts(.001),[]);
  assert.deepEqual(groundPresentationDts(1/60),[1/60]);
  assert.equal(groundPresentationDts(.11).length,2);assert.equal(groundPresentationDts(.11).reduce((a,b)=>a+b,0),1/30);
});

import {createNavigation} from './navigation.mjs';
test('ground commit admits native rounding, but rejects a many-pixel constrained receipt without moving default tolerance', async()=>{
  const engine={getState:()=>({frame:{rootPosition:[0,0,0]}}),setIntent:()=>{},relocate:()=>{}};
  for(const [err,strict,accepted] of [[.0003,true,true],[.005,true,false],[.005,false,true]]){
    let actual=[.4,1];
    const nav=createNavigation(engine,async target=>target?(actual=[target[0]+err,target[1]]):actual,()=>{},.02);
    await nav.sync();nav.setGroundSpan(2,actual,1600);nav.move([.6,1],{prompt:'walk'});
    const f={rootPosition:[.2,0,0],locomotion:'ground'};
    const receipt=await nav.follow(f,strict);
    assert.equal(receipt.accepted,accepted);
  }
});
