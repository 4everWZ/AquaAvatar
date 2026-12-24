import assert from 'node:assert/strict';
import test from 'node:test';
import {PluginHub,PluginRegistry} from './plugin_hub.mjs';
import {installDesktopActivityPresentation} from './activity_presentation.mjs';
import {presentedHandActivity} from '../contracts/activity_presentation.mjs';

const host={modelEpoch:3,floor:true,blocked:false};
const life=(revision,activity,extra={})=>({revision,posture:activity,display_posture:activity,book:'unconfirmed',...extra});
function scene(){const hub=new PluginHub(),display=installDesktopActivityPresentation(hub);return {hub,display,registry:hub.getRegistry('activity')};}
const alternate=(id,choose,cap='read')=>({meta:{id,name:id,domain:'activity',capabilities:['present:'+cap]},choose});

test('native life selects rest, hand activity and route owners; real display acknowledges separately',()=>{
 const {hub,display}=scene();
 assert.deepEqual(hub.domains(),['activity']);
 const nap=display.accept(life(20,'nap'),host);
 assert.equal(nap.provider,'desktop_ground_rest');assert.equal(nap.support,'floor');assert.equal(nap.motor,'idle');
 assert.equal(display.receipt(),null);assert.equal(display.observeDraw(nap,{plan:nap,object:null},{rendered:true,floorHeld:false}),true);assert.equal(display.receipt().floorHeld,false);
 display.observeDraw(nap,{plan:nap,object:null},{rendered:true,floorHeld:true});assert.equal(display.receipt().floorHeld,true);
 const read=display.accept(life(21,'sit',{display_posture:'read',reading:{phase:'awaiting_book'}}),host);
 assert.equal(read.provider,'desktop_hand_activity');assert.equal(read.motor,'read');assert.equal(read.object,'book');assert.equal(read.support,'feet');
 assert.equal(display.receipt(),null);assert.equal(display.observeDraw(nap,{plan:nap,object:null},{rendered:true,floorHeld:true}),false);
 assert.equal(display.observeDraw(read,{plan:read,object:'book'},{rendered:false}),false);
 assert.equal(display.observeDraw(read,{plan:nap,object:'book'},{rendered:true}),false);
 assert.equal(display.observeDraw(read,{plan:read,object:'snack'},{rendered:true}),false);
 assert.equal(display.observeDraw(read,{plan:read,object:'book'},{rendered:true,floorHeld:true}),true);
 assert.deepEqual([display.receipt().object,display.receipt().floorHeld,display.receipt().revision],['book',false,21]);
 const noFloor=display.accept(life(22,'sit'),{...host,floor:false});
 assert.equal(noFloor.support,'feet');assert.deepEqual(presentedHandActivity({read:1,eat:.8},noFloor),{read:0,eat:0});
 const nav=display.accept(life(23,'walk',{motion:{target:[1,0]}}),host);assert.equal(nav.status,'route_owned');assert.equal(nav.object,null);
 const toy=display.accept(life(24,'sit',{toys:{phase:'beside'}}),host);assert.equal(toy.status,'toy_owned');
 const gated=display.accept(life(25,'read'),{...host,blocked:true});assert.equal(gated.status,'blocked');assert.equal(gated.object,null);
});

test('replace, disable, reenable and stale deliveries cannot reuse a granted render',()=>{
 const {hub,registry,display}=scene();let calls=0;
 const pick=alternate('alternate_reader',c=>{calls++;assert.ok(Object.isFrozen(c));return {support:'feet',motor:'read',object:'book'};});
 registry.register(pick);assert.equal(display.select('eat','alternate_reader'),false);assert.equal(display.select('read','alternate_reader'),true);
 const intent=life(12,'read'),r=display.accept(intent,host);
 for(let i=0;i<200;i++){assert.equal(display.current(),r);assert.equal(display.accept(intent,host),r);}
 assert.equal(calls,1);
 hub.setEnabled('activity','desktop_ground_rest',false);assert.equal(display.current(),r);
 hub.setEnabled('activity','alternate_reader',false);
 assert.equal(display.current().object,null);assert.equal(display.observeDraw(r,{plan:r,object:'book'},{rendered:true}),false);
 hub.setEnabled('activity','alternate_reader',true);assert.equal(display.current().object,null);
 const again=display.accept(intent,host);assert.notEqual(again,r);assert.equal(again.object,'book');assert.equal(calls,2);
 hub.setConfig('activity','alternate_reader',{density:'low'});assert.equal(display.current().object,null);
 registry.register(alternate('alternate_reader',()=>({support:'feet',motor:'idle',object:null})),{replace:true});
 const rest=display.accept(intent,host);assert.equal(rest.object,null);assert.equal(rest.motor,'idle');assert.notEqual(rest.generation,r.generation);
 const later=display.accept(life(15,'eat'),host);assert.equal(later.object,'snack');assert.equal(display.accept(life(14,'read'),host),null);
 assert.equal(display.current(),later);assert.equal(display.accept(life(99,'read'),{...host,modelEpoch:2}),null);
 assert.equal(display.current(),later);assert.equal(display.accept(life(1,'idle'),{...host,modelEpoch:4}).activity,'idle');
});

test('throwing or invalid activity providers fail closed without suppressing siblings',()=>{
 const {display,registry}=scene(),bad='isolated_rest';
 registry.register(alternate(bad,()=>{throw Error('unsupported rig');},'sit'));assert.equal(display.select('sit',bad),true);
 assert.equal(display.accept(life(10,'sit'),host).status,'unavailable');assert.equal(registry.listHealth().find(r=>r.plugin_id===bad).status,'degraded');
 const food=display.accept(life(11,'eat'),host);assert.equal(food.object,'snack');assert.deepEqual(presentedHandActivity({read:.98,eat:.5},food),{read:0,eat:.5});
 registry.register(alternate(bad,()=>({support:'floor',motor:'read',object:'book'}),'sit'),{replace:true});
 const impossible=display.accept(life(12,'sit'),host);assert.deepEqual([impossible.motor,impossible.support,impossible.object],['idle','feet',null]);
 display.reset();assert.equal(display.receipt(),null);assert.equal(display.current().revision,0);
});

test('settled frames use the existing lease without registry calls; replacing the whole domain revokes it',()=>{
 const {display,hub,registry}=scene(),r=display.accept(life(11,'read'),host);
 const saved=registry.generation.bind(registry);
 registry.generation=()=>{throw Error('frame attempted a registry query');};
 for(let i=0;i<1000;i++)assert.equal(display.current(),r);
 registry.generation=saved;
 hub.registerRegistry('activity',new PluginRegistry('activity',{trackGrants:true}));
 assert.equal(display.current().object,null);
 assert.equal(display.observeDraw(r,{plan:r,object:'book'},{rendered:true}),false);
 assert.equal(display.accept(life(12,'read'),host).status,'unavailable');
});
