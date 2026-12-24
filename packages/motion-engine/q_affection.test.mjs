import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createQAffection} from './q_affection.mjs';
import {PluginHub} from '../engine/plugin_hub.mjs';
import {installContactMotionPolicy} from '../engine/contact_motion_policy.mjs';
import {regionalContact} from '../../plugins/motion/regional_contact.mjs';
const actor=()=>{const p=createQAffection(),hub=new PluginHub(),port=installContactMotionPolicy(hub,[regionalContact],regionalContact.meta.id);p.enable(true,()=>port.acquire('contact:groom'));return p;};
const make=()=>({locomotion:'ground',rootVelocity:[0,0,0],rootPosition:[0,0,0],rootYaw:0,footContacts:{L:{planted:true,x:-.06,y:0,z:0},R:{planted:true,x:.06,y:0,z:0}},activityPose:{read:0,eat:0,nap:0,seated:0,bite:0},blendShapes:{blink:0}});
const rub=(side='L',extra={})=>({source:'passive-skin',posture:'idle',region:'hair',gesture:'rub',side,mood:'calm',tempo:.32,dwellMs:480,...extra});
function sequence(p,dt=1/60,t=2){const frames=[];for(let i=0;i<Math.ceil(t/dt);i++){const f=make(),feet=JSON.stringify(f.footContacts);p.apply(f,dt);assert.equal(JSON.stringify(f.footContacts),feet);assert.deepEqual(f.rootPosition,[0,0,0]);frames.push(f);}return frames;}
test('confirmed Q gentle head rub leans once on its actual side then naturally retires',()=>{
 for(const side of ['L','R',null]){
  const p=actor();p.offer(rub(side),0);const a=sequence(p),peak=a.reduce((x,y)=>(x.qAffection?.weight??0)>(y.qAffection?.weight??0)?x:y);
  assert.equal(peak.qAffection.side,side);assert.equal(peak.qAffection.weight,1);
  const sign=side==='L'?-1:side==='R'?1:0;
  assert(Math.abs(peak.headRoll+sign*.20)<1e-12);assert.equal(peak.qAffection.lateral,sign*.006);
  assert(peak.headPitch>0&&peak.blendShapes.blink>=.68);
  assert(!a.at(-1).qAffection&&!p.needsFrame());
  assert.equal(a.filter((f,i)=>f.qAffection&&!a[i-1]?.qAffection).length,1);
 }
});
test('hover, fast, guarded, mature, held, unsupported, and continuation cannot acquire Q lean',()=>{
 for(const [options,guard,held,extra] of [
  [rub('L',{gesture:'hover'}),0,false,{}],[rub('L',{tempo:.9}),0,false,{}],[rub('L'),.7,false,{}],
  [rub('L',{source:'button'}),0,false,{}],[rub('L'),0,true,{}],[rub('L',{continuation:true}),0,false,{}],
  [rub('L'),0,false,{tactile:{foot:{side:'L'}}}],[rub('L'),0,false,{routeSupport:{active:true}}],[rub('L'),0,false,{activityPose:{read:1}}],
  [rub('L',{mood:'pouty'}),0,false,{}]
 ]){
  const p=actor();p.offer(options,guard);const f={...make(),...extra};p.apply(f,1/60,held);assert(!f.qAffection&&!p.needsFrame());
 }
});
test('same bout continuation/another owner never restarts and only releases quiet head; no load on reserved stance',()=>{
 const p=actor();p.offer(rub('R'),0);const up=sequence(p,1/60,.52).at(-1);assert(up.qAffection.weight>.6);
 p.offer(rub('R',{continuation:true}),.6);
 let f=make();p.apply(f,1/60,false,true);assert.equal(f.qAffection.phase,'return');assert.equal(f.qAffection.lateral,0);
 assert(!f.chestPitch);assert(!f.qAffection.blocksActivity);
 const rest=sequence(p,1/60,.8).at(-1);assert(!rest.qAffection&&!p.needsFrame());
 p.offer(rub('R',{continuation:true}),0);assert(!sequence(p,1/60,.3).some(x=>x.qAffection));
});

test('a shoe reaction takes stance, trunk and head without waiting on a grooming release',()=>{
 const p=actor();p.offer(rub('L'),0);sequence(p,1/60,.53);
 let f={...make(),tactile:{foot:{side:'R'}}};p.apply(f,1/60);
 assert.equal(f.qAffection.phase,'return');assert.equal(f.qAffection.lateral,0);
 assert(!f.headRoll&&!f.chestYaw&&!f.chestPitch);assert.equal(f.blendShapes.blink,0);
});
