import test from 'node:test';
import assert from 'node:assert/strict';
import {restStageEvidence} from './ordinary_local_rest.mjs';
const anchor=[.4,.35],model={form:'chibi',modelEpoch:1,meshEpoch:1,digest:'Q',planEpoch:1,planRevision:9,confirmed:true,sameReceipt:true,nav:anchor,support:'floor',object:null,held:true,floorHeld:true,geometryFloor:true,qFloor:true,mFloor:false,seat:1,drawProps:false};
const open={...model,label:'open',at:1,blink:0,morph:[{name:'EA_blink',bucket:0}],png:'open.png'};
const blink={...model,label:'blink',at:2,blink:.94,morph:[{name:'EA_blink',bucket:.94}],png:'blink.png'};
const reopen={...open,label:'reopen',at:3,png:'reopen.png'};
const life={revision:9,posture:'sit',display_posture:'sit'};
test('awake actual ordinary floor open-close-open with same native revision and position',()=>{
 const good={draws:100,badMove:0,selected:[open,blink,reopen],last:reopen};
 assert.equal(restStageEvidence(good,life,'chibi','sit',anchor,anchor),true);
 assert.equal(restStageEvidence({...good,badMove:1},life,'chibi','sit',anchor,anchor),false);
 assert.equal(restStageEvidence(good,{...life,revision:10},'chibi','sit',anchor,anchor),false);
 assert.equal(restStageEvidence({...good,selected:[open,{...blink,morph:[]},reopen]},life,'chibi','sit',anchor,anchor),false);
 assert.equal(restStageEvidence({...good,selected:[open,{...blink,geometryFloor:false},reopen]},life,'chibi','sit',anchor,anchor),false);
 assert.equal(restStageEvidence(good,life,'chibi','sit',anchor,[.41,.35]),false);
});
test('visible nap or snack requires actual pose, eyes and object rather than menu status',()=>{
 const nap={...blink,label:'held',napCertified:true},n={draws:10,badMove:0,selected:[nap],last:nap};
 assert.equal(restStageEvidence(n,{...life,posture:'nap',display_posture:'nap'},'chibi','nap',anchor,anchor),true);
 const snack={...open,label:'held',support:'feet',seat:0,held:false,floorHeld:false,qFloor:false,geometryFloor:false,eat:1,object:'snack',drawProps:true};
 const s={draws:10,badMove:0,selected:[snack],last:snack};
 assert.equal(restStageEvidence(s,{...life,posture:'eat',display_posture:'eat'},'chibi','eat',anchor,anchor),true);
 assert.equal(restStageEvidence({...s,selected:[{...snack,object:null}]},{...life,posture:'eat',display_posture:'eat'},'chibi','eat',anchor,anchor),false);
});
