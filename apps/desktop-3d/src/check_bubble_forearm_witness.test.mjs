import {test} from 'node:test';import assert from 'node:assert/strict';
import {createBubbleForearmWitness,edgeAnnotation} from './check_bubble_forearm_witness.mjs';
const edge={edge:[100,180,160],body:[20,40,400,500],scale:1.25,physicalAbsent:false};
const gone={edge:null,physicalAbsent:true};
test('actual relative edge overlay, no inferred physical absence',()=>{
 assert.deepEqual(edgeAnnotation(edge),{kind:'edge',x0:.2,x1:.6,y:.28});
 assert.equal(edgeAnnotation(gone).kind,'absent');assert.equal(edgeAnnotation({edge:null}).kind,'unknown');
 assert.equal(edgeAnnotation({...edge,edge:[100,1000,160]}).kind,'unknown');
});
function fixture(){
 let tick={id:1,stamp:1,meshEpoch:1,surfaceLayers:3},copied=0,save=0;
 const makeCanvas=()=>({width:200,height:220,getContext:()=>({clearRect(){},drawImage(){copied++},getImageData(){return{data:new Uint8Array(1000).fill(255)}},fillRect(){},fillText(){},save(){},restore(){},setLineDash(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}}),toBlob(cb){cb({size:12,arrayBuffer:async()=>new ArrayBuffer(12)})}});
 const source=makeCanvas(),w=createBubbleForearmWitness({canvas:()=>source,readDrawnSurface:()=>tick,invoke:async(cmd,arg)=>{assert.equal(cmd,'desktop_pose_sheet');assert.equal(arg.kind,'bubble_forearm');save++;},makeCanvas});
 return{w,tick,set:t=>tick=t,copied:()=>copied,save:()=>save};
}
test('wrong frame, unknown geometry, and unconfirmed bilateral contact refuse pixels',()=>{
 const {w,tick,set,copied}=fixture();assert.equal(w.take('center-before',{pose:{},ticket:{...tick,id:9},geometry:edge}),null);
 assert.equal(w.take('center-after',{pose:{},ticket:tick,geometry:{edge:null}}),null);assert.equal(copied(),0);
 const t=w.take('center-held',{pose:{},ticket:tick,geometry:edge});
 assert.equal(w.commit(t,{ticket:tick,geometry:edge,proof:true,contact:false}),false);
 set({...tick,id:2});assert.equal(w.commit(t,{ticket:{...tick,id:2},geometry:edge,proof:true,contact:true}),false);
 assert.ok(w.missing().includes('center-held'));
});
test('only six actual frame ids commit once; encoding deferred to finish',async()=>{
 const {w,tick,set,save}=fixture();
 for(const [i,key]of ['center-before','center-held','center-after','center-settled','higher-before-close','higher-after-close'].entries()){
  const frame={...tick,id:i+1,stamp:i+10},geometry=key.includes('after')||key==='center-settled'?gone:edge;set(frame);
  const token=w.take(key,{pose:{},ticket:frame,geometry});assert.ok(token);
  assert.ok(w.commit(token,{ticket:frame,geometry,proof:true,contact:key==='center-held'}));
 }
 assert.equal(save(),0);const result=await w.finish();assert.equal(save(),1);assert.equal(result.panels.length,6);
});
