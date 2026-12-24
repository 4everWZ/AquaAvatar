import test from'node:test';import assert from'node:assert/strict';import{createAirBallInteraction}from'./air_ball_interaction.mjs';
function rig(){
 let time=0,ready=true,lease=1,prior=null,requests=[],notices=[],ball;const c=createAirBallInteraction({now:()=>time,ready:()=>ready,notice:x=>notices.push(x),request:async a=>{requests.push(a);if(a.kind==='offer'||a.kind==='self_offer'){ball={lease:lease++,revision:1,center:a.center,radius:a.radius,spent:false};return ball;}if(a.kind==='cancel')return null;if(a.kind==='nudge'||a.kind==='contact'){assert.equal(a.lease,ball.lease);assert.equal(a.revision,ball.revision);ball={...ball,revision:2,spent:true,from:ball.center,center:[.1,0,0]};return ball;}throw Error('action');}});
 const proposal={center:[0,0,0],target:[.1,.1,.1],radius:.02,side:'L'},far={distance:.023,point:[.023,0,0]},near={distance:.019,point:[.019,0,0],mesh:1,primitive:0,triangle:5,clearance:.03};
 return{c,proposal,far,near,requests,ball:()=>ball,time:t=>time=t,ready:x=>ready=x,notices};
}
test('the offer gate follows visible idle readiness and is false while an active lease exists',async()=>{
 const f=rig();assert(f.c.canOffer());f.ready(false);assert(!f.c.canOffer());assert(!await f.c.offer(f.proposal,7));assert.equal(f.requests.length,0);
 f.ready(true);await f.c.offer(f.proposal,7);assert(!f.c.canOffer());f.c.cancel();assert(f.c.canOffer());
});
test('self-play requires a native ticket, measures the same surface and skips unobtainable play quietly',async()=>{
 const f=rig();assert(!await f.c.offer(f.proposal,7,0));assert(!await f.c.offer(f.proposal,7,1.5));assert.equal(f.requests.length,0);
 assert(await f.c.offer(f.proposal,7,17));assert.deepEqual(f.requests[0],{kind:'self_offer',ticket:17,life:7,center:f.proposal.center,radius:f.proposal.radius});
 await f.c.afterRender(()=>f.far);assert(!await f.c.afterRender(()=>({...f.near,clearance:.001})));assert.equal(f.requests.length,1);assert.deepEqual(f.notices,[]);
 const good=rig();assert(await good.c.offer(good.proposal,7,18));await good.c.afterRender(()=>good.far);assert(await good.c.afterRender(()=>good.near));assert.equal(good.requests.at(-1).kind,'contact');
});
test('a short hover invalidates a pending private offer but leaves an explicit toy alone',async()=>{
 let release;const rows=[],c=createAirBallInteraction({ready:()=>true,request:async a=>{rows.push(a);return a.kind==='self_offer'?new Promise(ok=>{release=ok;}):null;}}),p=rig().proposal;
 const pending=c.offer(p,7,12);c.cancelOwn();release({lease:27,revision:1,center:p.center,radius:p.radius,spent:false});assert(!await pending);assert(!c.active());assert.deepEqual(rows.map(v=>v.kind),['self_offer','cancel']);
 const m=rig();await m.c.offer(m.proposal,7);m.c.cancelOwn();assert(m.c.active());
});
test('one actual crossing emits one current native receipt and differs from bare polling',async()=>{
 const f=rig();assert(await f.c.offer(f.proposal,7));f.time(550);assert(f.c.body({}).toyReach?.weight>0);
 assert(!await f.c.afterRender(()=>f.far));assert(await f.c.afterRender(()=>f.near));assert(!await f.c.afterRender(()=>f.near));
 assert.equal(f.requests.filter(a=>a.kind==='contact').length,1);assert.equal(f.c.view().center[0],0);f.time(1450);assert.equal(f.c.view().center[0],.1);
});
test('a late render cannot skip the witnessed contact surface or advance unseen physics ticks',async()=>{
 const f=rig(),p={...f.proposal,contactWeight:.4,maxStep:.03};await f.c.offer(p,7);
 f.time(700);assert.equal(f.c.body({}).toyReach.weight,.03);f.time(1100);
 for(let i=0;i<25;i++)assert.equal(f.c.body({}).toyReach.weight,.03);
 await f.c.afterRender(()=>f.far);assert.equal(f.c.body({}).toyReach.weight,.06);
 for(let i=0;i<25;i++){await f.c.afterRender(()=>f.far);f.c.body({});}
 assert(Math.abs(f.c.body({}).toyReach.weight-.445)<1e-10);assert.equal(f.requests.length,1);
});
test('a subpixel tangency waits for a visible surface patch and uses the same skin point from the last outside frame',async()=>{
 const f=rig();await f.c.offer(f.proposal,7);f.time(500);
 const outside={...f.far,frame:{tick:1}},inside={...f.near,frame:{tick:2}};
 await f.c.afterRender(()=>outside);
 assert(!await f.c.afterRender((c,r,side,verify)=>verify?null:inside));
 assert.equal(f.requests.filter(a=>a.kind==='contact').length,0);
 let checked=false;
 assert(await f.c.afterRender((c,r,side,verify,prior)=>{
  if(!verify)return {...inside,frame:{tick:3}};
  assert.equal(prior,outside.frame);checked=true;return {...f.near,point:[.018,.002,0],previous:[.023,.002,0],visiblePixels:2};
 }));
 assert(checked);assert.deepEqual(f.requests.at(-1).previous,[.023,.002,0]);
});
test('an expired render cancels unspent reach instead of fast-forwarding across the toy',async()=>{
 const f=rig();await f.c.offer(f.proposal,7);await f.c.afterRender(()=>f.far);f.time(2100);
 assert.equal(f.c.body({}).toyReach,undefined);assert(!f.c.active());assert(!await f.c.afterRender(()=>f.near));
 assert.deepEqual(f.requests.map(x=>x.kind),['offer','cancel']);
});
test('occlusion, nudge, chat, stale or lost grants cannot submit a touch',async()=>{
 for(const mode of ['blocked','nudge','chat','loss']){
 const f=rig();await f.c.offer(f.proposal,7);f.time(420);await f.c.afterRender(()=>f.far);
 if(mode==='blocked')assert(!await f.c.afterRender(()=>({...f.near,clearance:.005})));
 if(mode==='nudge')await f.c.nudge();
 if(mode==='chat')f.c.cancel();
 if(mode==='loss')f.ready(false);
 assert(!await f.c.afterRender(()=>f.near));assert.equal(f.requests.filter(a=>a.kind==='contact').length,0);
 }
});


test('prospective capture binds the selected outside draw and the same spent receipt without changing authorization',async()=>{
 const rows=[],requests=[],center=[0,0,0],radius=.02,controller=createAirBallInteraction({captureMaterial:true,ready:()=>true,observe:e=>rows.push(e),request:async a=>{
  requests.push(a);return a.kind==='offer'?{lease:4,revision:1,center,radius,spent:false}:{lease:4,revision:2,spent:true,center:[.1,0,0],from:center,radius};}});
 assert(await controller.offer({center,radius,target:[.1,0,0],side:'L'},7));const prior={tick:1},current={tick:2};
 await controller.afterRender((c,r,s,v,frame,ctx)=>{assert.deepEqual(ctx,{lease:4,revision:1,side:'L'});return {point:[.023,0,0],distance:.023,frame:prior,materialDrawId:41};});
 assert(await controller.afterRender((c,r,s,v,frame,ctx)=>{
  if(!v)return {point:[.019,0,0],distance:.019,frame:current,materialDrawId:42};
  assert.equal(frame,prior);assert.deepEqual(ctx,{lease:4,revision:1,side:'L',priorDrawId:41});
  return {point:[.019,0,0],distance:.019,previous:[.023,0,0],mesh:2,primitive:3,triangle:4,clearance:.03,visiblePixels:5,
   materialEvidence:{lease:4,offerRevision:1,side:'L',mesh:2,primitive:3,triangle:4,radius,center,current:{drawId:42,point:[.019,0,0]},previous:{drawId:41,point:[.025,0,0]}}};
 }));
 assert.deepEqual(requests.at(-1).previous,[.023,0,0]);const event=rows.find(e=>e.stage==='contact');assert.equal(event.materialEvidence?.receiptRevision,2);assert.deepEqual(event.materialEvidence.previous.point,[.025,0,0]);
});

test('mismatched prospective witness is unknown, not a reason to change accepted native contact',async()=>{
 const rows=[],center=[0,0,0],radius=.02,controller=createAirBallInteraction({captureMaterial:true,ready:()=>true,observe:e=>rows.push(e),request:async a=>a.kind==='offer'?{lease:4,revision:1,center,radius,spent:false}:{lease:4,revision:2,spent:true,center:[.1,0,0],from:center,radius}});
 await controller.offer({center,radius,target:[.1,0,0],side:'L'},7);await controller.afterRender(()=>({point:[.023,0,0],distance:.023,frame:{},materialDrawId:1}));
 assert(await controller.afterRender((c,r,s,v)=>v?{point:[.019,0,0],distance:.019,previous:[.023,0,0],mesh:1,primitive:0,triangle:9,clearance:.03,visiblePixels:2,materialEvidence:{lease:7,offerRevision:1,current:{drawId:2},previous:{drawId:1}}}:{point:[.019,0,0],distance:.019,frame:{tick:2},materialDrawId:2}));
 assert.equal(rows.find(e=>e.stage==='contact').materialEvidence,null);
});

test('the optional look consumes only the visibly drawn current offer and never changes hand timing',async()=>{
 let t=0,ready=true,lease=0,ball;const looks=[],requests=[];
 const c=createAirBallInteraction({now:()=>t,ready:()=>ready,onLook:x=>looks.push(x),request:async a=>{
  requests.push(a);if(a.kind==='offer'){ball={lease:++lease,revision:1,center:a.center,radius:a.radius,spent:false};return ball;}
  if(a.kind==='cancel')return null;if(a.kind==='nudge'){ball={...ball,revision:2,from:ball.center,center:[.1,0,0],spent:true};return ball;}throw Error(a.kind);
 }});
 const p={center:[0,0,0],target:[.1,.1,0],radius:.02,side:'L'},look=[.4,.2,.8];
 assert(await c.offer(p,7));assert.deepEqual(looks,[]);assert.equal(c.body({}).toyReach,undefined);
 const first=c.view();assert(!c.afterDraw({...first},()=>look));assert.deepEqual(looks,[]);
 assert(c.afterDraw(first,()=>look));assert.deepEqual(looks,[look]);assert.equal(c.body({}).toyReach,undefined);
 t=70;c.beforeStep();assert.equal(c.body({}).toyReach,undefined);
 t=100;assert(c.body({}).toyReach.weight>0);assert(await c.nudge());assert.equal(looks.at(-1),null);
 const next=c.view();assert(c.afterDraw(next,v=>v.center));assert(!c.afterDraw(first,()=>look));assert.deepEqual(looks.at(-1),next.center);
 t=350;const moving=c.view();assert(c.afterDraw(moving,v=>v.center));assert(moving.center[0]>0&&moving.center[0]<.1);
 t=610;c.beforeStep();assert.equal(looks.at(-1),null);assert(!c.afterDraw(c.view(),()=>look));
 c.cancel();assert(await c.offer(p,8));const fresh=c.view();assert(c.afterDraw(fresh,()=>look));c.interruptLook();
 assert.equal(looks.at(-1),null);assert(c.active(),'gaze interruption must not mutate lease');assert(!c.afterDraw(c.view(),()=>look));
 c.cancel();assert(await c.offer(p,9));assert(c.afterDraw(c.view(),()=>look));t+=201;c.beforeStep();assert.equal(looks.at(-1),null);
 assert(c.afterDraw(c.view(),()=>look));assert(!c.afterDraw(c.view(),()=>{throw Error('unavailable visual target');}));assert(c.active());assert.equal(looks.at(-1),null);
 assert(c.afterDraw(c.view(),()=>look));ready=false;c.beforeStep();assert.equal(looks.at(-1),null);
 assert.equal(requests.filter(a=>a.kind==='contact').length,0);
});

test('direct nudge requires a recently presented manual lease and consumes it once',async()=>{
 const f=rig();await f.c.offer(f.proposal,7);
 const v=f.c.view();assert.equal(f.c.tapToken(),null);
 f.c.markDraw(v);const key=f.c.tapToken();assert(key);
 f.time(201);assert.equal(f.c.tapToken(),null);assert(!await f.c.nudge(key));
 f.c.markDraw(f.c.view());assert(await f.c.nudge(key));assert(!await f.c.nudge(key));
 assert.equal(f.requests.filter(a=>a.kind==='nudge').length,1);
 f.c.cancel();await f.c.offer(f.proposal,7);f.c.markDraw(f.c.view());assert(!await f.c.nudge(key));
 f.c.cancel();await f.c.offer(f.proposal,7,9);f.c.markDraw(f.c.view());assert.equal(f.c.tapToken(),null);
});
