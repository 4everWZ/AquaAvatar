import test from 'node:test';
import assert from 'node:assert/strict';
import {createFloorSitOwner,presentSupportedActivity,releaseDesktopBodyAction} from './floor_sit_owner.mjs';
function stub(){
 let t=0;return {state:()=>({active:t>0,held:t>=2}),reset(){t=0;},step(p,d,{admitted,requested}){
  if(!admitted)return {failed:true};
  const before=t;t=Math.min(2,Math.max(0,t+(requested?1:-1)));
  return {pose:{...p,t},released:before>0&&!t};}};}
const p={activityPose:{seated:0}},old={activityPose:{seated:1}};
test('generic read/eat/sit never acquire invisible furniture or mutate semantic motor',()=>{
 for(const activity of [{read:1},{eat:1},{read:0,eat:0},{nap:1}]){
  const raw={activityPose:{seated:1,...activity},footContacts:{L:{planted:true},R:{planted:true}}};
  const shown=presentSupportedActivity(raw);
  assert.equal(raw.activityPose.seated,1);assert.equal(shown.activityPose.seated,0);
  assert.equal(shown.activityPose.nap,0);assert.equal(shown.activityPose.read,activity.read);
  assert.equal(shown.activityPose.eat,activity.eat);assert.equal(shown.footContacts,raw.footContacts);
 }
 const floor={activityPose:{seated:1},floorSquatReview:{version:'test'}};
 assert.equal(presentSupportedActivity(floor,true),floor);assert.equal(presentSupportedActivity(floor,false).activityPose.seated,0);
});
test('explicit nap overlays a held floor, then awake sit reuses the exact lower body before release',()=>{
 let t=0;const lower={hip:'unchanged'};
 const c=()=>({state:()=>({active:t>0,held:t>=2}),reset(){t=0;},step(p,d,{requested}){const before=t;t=Math.min(2,Math.max(0,t+(requested?1:-1)));return{held:t===2,released:before>0&&!t,pose:{...p,lower,activityPose:{seated:t/2},floorSquatReview:t?{version:'test'}:null}};}});
 const o=createFloorSitOwner({controller:c});o.bind(()=>true);assert.ok(o.request('nap'));
 assert.equal(o.sample(p,.1).certifiedFloorNap,undefined);
 let shown;for(let i=0;i<9;i++)shown=o.sample(p,.1);
 assert.ok(shown.certifiedFloorNap>.95);assert.equal(shown.lower,lower);assert.ok(shown.blendShapes.blink>.90);assert.equal(shown.activityPose.seated,1);
 o.request('sit');for(let i=0;i<9;i++)shown=o.sample(p,.1);
 assert.equal(shown.certifiedFloorNap,undefined);assert.equal(shown.activityPose.seated,1);assert.equal(o.state().held,true);
});
test('an unbound form is untouched; a real floor can enter only after the old seat clears',()=>{
 const o=createFloorSitOwner({controller:stub});assert.equal(o.request(),false);assert.equal(o.sample(p,.01),p);
 o.bind(()=>true);assert.equal(o.request(),true);assert.equal(o.sample(old,.01),old);assert.equal(o.state().active,false);
 assert.equal(o.sample(p,.01).t,1);assert.equal(o.sample(p,.01).t,2);o.reset();
});
test('support must rise before releasing to the next action; revocation cancels waiting',async()=>{
 const o=createFloorSitOwner({controller:stub});o.bind(()=>true);o.request();o.sample(p,1);o.sample(p,1);
 let done=null;const first=o.release().then(v=>done=v);assert.equal(o.request(),false);assert.equal(o.sample(p,1).t,1);
 await Promise.resolve();assert.equal(done,null);assert.equal(o.sample(p,1).t,0);await first;assert.equal(done,true);
 o.request();o.sample(p,1);const stale=o.release();o.reset();assert.equal(await stale,false);
});

test('switching to a different floor controller invalidates an old release before the next body is sampled',async()=>{
 const o=createFloorSitOwner({controller:stub});o.bind(()=>true);o.request();o.sample(p,.01);const oldRelease=o.release();
 o.bind(()=>true,{makeController:()=>{const c=stub();return {...c,state:()=>({...c.state(),kind:'mature'})};},releaseMs:6000});
 assert.equal(await oldRelease,false);assert.equal(o.state().kind,'mature');assert.equal(o.claimed(),false);
 o.request();assert.equal(o.sample(p,.01).t,1);const leave=o.release();o.sample(p,.01);assert.equal(await leave,true);
 o.bind(null);assert.equal(o.state().kind,undefined);assert.equal(o.request(),false);
});

test('release remains pending until the same renderer has submitted a restored standing garment',async()=>{
 const o=createFloorSitOwner({controller:stub});o.bind(()=>true,{requireRestoredDraw:true});o.request();o.sample(p,.01);o.sample(p,.01);
 let result=null;const release=o.release().then(v=>result=v);
 o.sample(p,.01);o.sample(p,.01);await Promise.resolve();assert.equal(result,null);assert.equal(o.needsRestoredDraw(),true);assert.equal(o.request(),false);
 assert.equal(o.restoredDraw(false),false);const second=o.release();assert.equal(o.restoredDraw(true),true);
 assert.equal(await release,true);assert.equal(await second,true);assert.equal(o.needsRestoredDraw(),false);assert.equal(o.restoredDraw(true),false);
});
test('a stalled return denies the next action and keeps the current pose until its own clock can continue',async()=>{
 const o=createFloorSitOwner({controller:stub,timeoutMs:12});o.bind(()=>true,{requireRestoredDraw:true});o.request();o.sample(p,.01);o.sample(p,.01);
 const wait=o.release();o.sample(p,.01);assert.equal(await wait,false);const d=o.state();assert.equal(d.active,true);assert.equal(d.lastFailure.release.samples,1);
 assert.equal(d.lastFailure.release.elapsedMs,10);assert.equal(o.sample(p,.01).t,0);assert.equal(o.state().active,false);
});

test('revoking a floor plan releases the real held pose continuously on the next body tick',()=>{
 const o=createFloorSitOwner({controller:stub});o.bind(()=>true,{requireRestoredDraw:true});o.request('sit');
 assert.equal(o.held(),false);o.sample(p,.01);o.sample(p,.01);assert.equal(o.held(),true);
 assert.equal(o.sample(p,.01,false).t,1);assert.equal(o.held(),false);assert.equal(o.state().wanted,false);
 assert.equal(o.sample(p,.01,false).t,0);assert.equal(o.needsRestoredDraw(),true);
 assert.equal(o.restoredDraw(true),true);assert.equal(o.claimed(),false);
});

test('body-owner release cannot replay a superseded courtesy or floor action',async()=>{
 let serial=1,epoch=1,resolve,pending=false;
 const opts={serial:1,kind:'courtesy',read:()=>({serial,epoch,active:true,blocked:false,verifying:false}),begin:()=>pending=true,clear:()=>pending=false,release:()=>new Promise(r=>resolve=r),notice:()=>assert.fail(),ownerState:()=>({})};
 const p=releaseDesktopBodyAction(opts);assert(pending);serial++;resolve(true);assert.equal(await p,false);assert(!pending);
 serial=1;const q=releaseDesktopBodyAction(opts);resolve(true);assert.equal(await q,true);
});


test('not-yet-held floor asks for a real prepare once, then only material readiness opens nap',()=>{
 const o=createFloorSitOwner({controller:stub});let issued=0,cancelled=0,valid=false;
 o.bind(()=>valid,{prepareGround:()=>{issued++;return true;},cancelGround:()=>{cancelled++;}});assert(o.request('nap'));
 assert.equal(o.sample(p,.016),p);assert.equal(issued,1);const moving={...p,routeSupport:{restSupport:true,active:true}};
 for(let i=0;i<20;i++)assert.equal(o.sample(moving,.016),moving);assert.equal(issued,1);assert.equal(o.state().active,false);
 valid=true;const landed={...p,routeSupport:{restSupport:true,settled:true,active:false}};assert.equal(o.sample(landed,.016).t,1);assert.equal(o.sample(landed,.016).t,2);assert(o.state().held);assert.equal(cancelled,0);
});
test('cancel before floor entry waits for an already-authorised replant and never lowers; a later request is independent',async()=>{
 const o=createFloorSitOwner({controller:stub});let issued=0,valid=false;
 o.bind(()=>valid,{prepareGround:()=>{issued++;return true;},requireRestoredDraw:true});o.request('sit');o.sample(p,.016);const moving={...p,routeSupport:{restSupport:true,active:true}};o.sample(moving,.016);
 let done=false;const leave=o.release().then(v=>{done=v});assert.equal(o.request('nap'),false);valid=true;
 assert.equal(o.sample(moving,.016),moving);await Promise.resolve();assert.equal(done,false);assert.equal(o.state().active,false);
 const landed={...p,routeSupport:{restSupport:true,settled:true,active:false}};assert.equal(o.sample(landed,.016),landed);assert(o.needsRestoredDraw());assert(!o.request());assert(o.restoredDraw(true));await leave;assert(done);assert(!o.claimed());assert.equal(issued,1);
 assert(o.request('nap'));assert(o.sample(landed,.016).t===1);
});
test('settled logical route without material floor admission is a finite reported refusal; no retry on old plan',()=>{
 const o=createFloorSitOwner({controller:stub});let issued=0,cancelled=0;
 o.bind(()=>false,{prepareGround:()=>{issued++;return true;},cancelGround:()=>{cancelled++;}});o.request();o.sample(p,.016);const landed={...p,routeSupport:{restSupport:true,settled:true,active:false}};assert.equal(o.sample(landed,.016),landed);
 assert.equal(issued,1);assert.equal(cancelled,1);assert.equal(o.claimed(),false);assert.match(o.takePreparationFailure(),/geometry/);assert.equal(o.takePreparationFailure(),null);
 for(let i=0;i<20;i++)assert.equal(o.sample(landed,.016),landed);assert.equal(issued,1);
});
