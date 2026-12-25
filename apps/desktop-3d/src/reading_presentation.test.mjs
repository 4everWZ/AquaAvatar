import test from 'node:test';
import assert from 'node:assert/strict';
import {readingPreparation,createReadingPresentation} from './reading_presentation.mjs';
import {installDesktopActivityPresentation} from '../../../packages/engine/activity_presentation.mjs';
import {PluginHub} from '../../../packages/engine/plugin_hub.mjs';
function scene(){
 const d=installDesktopActivityPresentation(new PluginHub());
 const sample=(revision,phase)=>{
   const plan=d.accept({revision,posture:'sit',display_posture:'read',reading:{phase}}, {modelEpoch:4});
   d.observeDraw(plan,{plan,object:'book'},{rendered:true});
   const foot={x:.05,y:0,z:0,planted:true};
   return {plan,receipt:d.receipt(),eligible:true,pose:{activityPlan:plan,readingAnchor:true,activityPose:{read:1},locomotion:'ground',rootVelocity:[0,0,0],footContacts:{L:foot,R:foot}}};
 };
 return {sample};
}
const flush=()=>new Promise(ok=>setTimeout(ok,0));
test('existing activity receipt, actual supported book pose and native phase grant only preparation',()=>{
 const {sample}=scene(),book=sample(1,'awaiting_book');
 assert.deepEqual(readingPreparation(book),{kind:'take_book'});
 for(const invalid of [{...book,eligible:false},{...book,receipt:null},{...book,pose:{...book.pose,locomotion:'swim'}},{...book,pose:{...book.pose,readingAnchor:false}},{...book,pose:{...book.pose,activityPose:{read:.7}}},{...book,pose:{...book.pose,footContacts:{L:{planted:true,x:.05,y:0,z:0}}}}])assert.equal(readingPreparation(invalid),null);
 assert.deepEqual(readingPreparation(sample(2,'awaiting_seat')),{kind:'begin_reading',support:'standing'});
 assert.equal(readingPreparation(sample(3,'reading')),null);
});
test('one current read preparation receipt, stale owner cannot apply or replay it',async()=>{
 const {sample}=scene(),commands=[],accepted=[];let finish,owned=true;
 const b=createReadingPresentation({send:x=>{commands.push(x);return new Promise(ok=>{finish=ok;});},accept:x=>accepted.push(x)});
 const first=sample(11,'awaiting_book');assert.equal(b.observe(first,()=>owned),true);
 for(let i=0;i<10;i++)assert.equal(b.observe(first,()=>owned),false);
 await flush();assert.equal(commands.length,1);owned=false;finish({revision:12});await flush();assert.equal(accepted.length,0);
 owned=true;assert.equal(b.observe(first,()=>owned),false);
 const second=sample(12,'awaiting_seat');assert.equal(b.observe(second,()=>owned),true);await flush();finish({revision:13});await flush();
 assert.deepEqual(commands.map(x=>x.action.kind),['take_book','begin_reading']);assert.deepEqual(accepted,[{revision:13}]);
});
