import test from 'node:test';
import assert from 'node:assert/strict';
import {readingEvidence,beadVisible,bubbleEvidence} from './ordinary_local_play.mjs';
const r=(phase,offset=0,id='gift')=>({reading:{phase,book:{key:{id,edition:'1'},bookmark:{through:0,offset}}}});
test('visible book preparatory stage and zero bookmark are not confirmed reading or continuation',()=>{
 const v=readingEvidence(r('awaiting_book'),r('awaiting_book'),r('shelved'),r('awaiting_book'));
 assert.equal(v.sameBook,true);assert.equal(v.retained,true);assert.equal(v.progressConfirmed,false);assert.equal(v.preparationConfirmed,false);
 const pose=readingEvidence(r('awaiting_book'),r('reading'),r('shelved'),r('reading'));assert.equal(pose.preparationConfirmed,true);assert.equal(pose.progressConfirmed,false);
 const good=readingEvidence(r('reading',1),r('reading',2),r('paused',2),r('reading',2));
 assert.equal(good.progressConfirmed,true);assert.equal(good.retained,true);
 assert.equal(readingEvidence(r('reading',1),r('reading',2),r('paused',2),r('reading',2,'wrong')).sameBook,false);
});
test('actual bead evidence requires visible center hit and correct opaque material color',()=>{
 assert.equal(beadVisible({id:'pearl',hit:true,rgba:[10,20,60,255]},'pearl'),true);
 assert.equal(beadVisible({id:'coral',hit:true,rgba:[80,20,60,255]},'coral'),true);
 assert.equal(beadVisible({id:'pearl',hit:false,rgba:[10,20,60,255]},'pearl'),false);
 assert.equal(beadVisible({id:'pearl',hit:true,rgba:[10,20,60,10]},'pearl'),false);
 assert.equal(beadVisible({id:'coral',hit:true,rgba:[10,20,60,255]},'coral'),false);
});
test('ordinary bubble proof separates same-source drawn sphere, real pop and later clear from phase labels',()=>{
 const o={modelEpoch:1,form:'chibi',digest:'Q'};
 const a={...o,at:1,phase:'floating',png:'floating.png',ball:{radius:.02,uv:[.5,.5]}};
 const b={...o,at:2,phase:'idle',ball:null};
 assert.equal(bubbleEvidence([a,b],[],'natural').submittedVisibleSphere,true);
 assert.equal(bubbleEvidence([a,b],[],'natural').cleared,true);
 assert.equal(bubbleEvidence([a,b],[],'natural').actualMaterialPop,false);
 assert.equal(bubbleEvidence([a,{...b,modelEpoch:2}],[],'natural').cleared,false);
 assert.equal(bubbleEvidence([a,b],[{triangle:17,point:[0,0,0]}],'natural').actualMaterialPop,true);
 assert.equal(bubbleEvidence([{...a,png:null},b],[],'natural').submittedVisibleSphere,false);
});
