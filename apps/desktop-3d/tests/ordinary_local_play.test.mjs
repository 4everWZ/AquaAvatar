import test from 'node:test';
import assert from 'node:assert/strict';
import {readingEvidence,beadVisible,bubbleEvidence,readingFeetEvidence,ordinaryLocalPlayGate} from './ordinary_local_play.mjs';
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

test('Mature preparation requires same actual model generation and grounded both-foot successful draws',()=>{
 const feet={L:{planted:true,y:0},R:{planted:true,y:0}},anchor={modelEpoch:2,digest:'M'};
 const row={confirmed:true,form:'mature',modelEpoch:2,digest:'M',planModelEpoch:2,receiptSame:true,planSupport:'feet',planStatus:'selected',locomotion:'ground',navMoving:false,feet};
 const d={anchor,support:{count:5,invalid:0,maxRootXZ:0,maxFoot:0,maxNav:0,maxRootY:0},samples:[row]};
 assert.equal(readingFeetEvidence([d,d,d,d]).passed,true);
 assert.equal(readingFeetEvidence([d,d,d,{...d,support:{...d.support,invalid:1}}]).passed,false);
 assert.equal(readingFeetEvidence([d,d,d,{...d,samples:[{...row,feet:{...feet,R:{planted:false,y:0}}}]}]).passed,false);
 assert.equal(readingFeetEvidence([d,d,d,{...d,samples:[{...row,modelEpoch:1}]}]).passed,false);
 assert.equal(readingFeetEvidence([d,d,d,{...d,samples:[{...row,receiptSame:false}]}]).passed,false);
});

test('release Q evidence accepts real held book prep without content or fluke hit, rejects any missing ordinary leg',()=>{
 const model={confirmed:true,form:'chibi',modelEpoch:1,digest:'private-profile',locomotion:'ground',navMoving:false,speed:0,root:[0,0,0],nav:[.2,.4],feet:{L:{planted:true,x:-.062,y:0,z:0},R:{planted:true,x:.062,y:0,z:0}}};
 const held={...model,book:'book',read:1,png:'held.png'},free={...model,book:null,read:0,png:'free.png'};
 const reading=[{name:'read-book',initial:r('awaiting_book'),later:r('reading'),draw:{samples:[held]}},{name:'stop-book',life:r('shelved'),draw:{samples:[free]}},{name:'resume-book',resumedAfterDraw:r('reading'),draw:{samples:[held]}},{name:'stand',draw:{samples:[free]}}];
 const points=[{id:'pearl',point:[.2,.4]},{id:'coral',point:[.3,.4]}],pearl={id:'pearl',hit:true,rgba:[10,20,60,255]},coral={id:'coral',hit:true,rgba:[80,20,60,255]},at=[.2,.4];
 const toys=[{name:'offer-beads',life:{toys:{initiator:'owner',beads:points},motion:{point:at}}},{name:'beads-arrived',life:{toys:{phase:'beside',target:'pearl',beads:points},motion:null},at,last:{point:at,target:at,outcome:'arrived'},pixels:[pearl],beadEvidence:{materialPixels:{pearl,coral}}},{name:'beads-away',removed:{life:{},hidden:true,count:0}}];
 const active={...model,phase:'floating',at:1,png:'sphere.png',ball:{radius:.02,uv:[.5,.5]}},clear={...model,phase:'idle',at:3,ball:null};
 const plays=[{name:'bubble-natural',launch:{label:'吹个泡泡'},draw:{samples:[active,clear],pops:[],gaps:[]}},{name:'bubble-cancel',launch2:{label:'吹个泡泡'},cancel:{label:'收起泡泡'},draw:{samples:[active,clear],pops:[],gaps:[],stop:{at:2,phase:'floating'}}}];
 const rows=[...reading,...toys,...plays,{name:'gift-book',title:'book',shelf:{text:'book'},syntheticTextOnly:true}],good=ordinaryLocalPlayGate(rows);
 assert.equal(good.passed,true);
 for(const key of ['gift-book','read-book','stop-book','resume-book','stand','beads-away','bubble-natural','bubble-cancel'])assert.equal(ordinaryLocalPlayGate(rows.filter(r=>r.name!==key)).passed,false,key);
 const fail=mut=>{const copy=JSON.parse(JSON.stringify(rows));mut(copy);assert.equal(ordinaryLocalPlayGate(copy).passed,false);};
 fail(x=>x[2].resumedAfterDraw=r('awaiting_book'));fail(x=>x[1].draw.samples[0].feet.L.planted=false);
 fail(x=>x[2].draw.samples[0].root[0]=.01);fail(x=>x[5].beadEvidence.materialPixels.coral.hit=false);
 const early=JSON.parse(JSON.stringify(rows));early[7].draw.samples[1].feet.R.planted=false;early[7].draw.samples.push({...clear,at:4});
 assert.equal(ordinaryLocalPlayGate(early).passed,true,'early natural pop may clear before the same-position replant settles');
 fail(x=>x[7].draw.gaps=[{owned:.17}]);fail(x=>x[8].draw.stop=null);
});
