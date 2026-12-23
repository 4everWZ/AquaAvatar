import test from'node:test';import assert from'node:assert/strict';import{createAirBallInteraction}from'./air_ball_interaction.mjs';
function rig(){
 let time=0,ready=true,lease=1,prior=null,requests=[],ball;const c=createAirBallInteraction({now:()=>time,ready:()=>ready,request:async a=>{requests.push(a);if(a.kind==='offer'){ball={lease:lease++,revision:1,center:a.center,radius:a.radius,spent:false};return ball;}if(a.kind==='cancel')return null;if(a.kind==='nudge'||a.kind==='contact'){assert.equal(a.lease,ball.lease);assert.equal(a.revision,ball.revision);ball={...ball,revision:2,spent:true,from:ball.center,center:[.1,0,0]};return ball;}throw Error('action');}});
 const proposal={center:[0,0,0],target:[.1,.1,.1],radius:.02,side:'L'},far={distance:.023,point:[.023,0,0]},near={distance:.019,point:[.019,0,0],mesh:1,primitive:0,triangle:5,clearance:.03};
 return{c,proposal,far,near,requests,ball:()=>ball,time:t=>time=t,ready:x=>ready=x};
}
test('the offer gate follows visible idle readiness and is false while an active lease exists',async()=>{
 const f=rig();assert(f.c.canOffer());f.ready(false);assert(!f.c.canOffer());assert(!await f.c.offer(f.proposal,7));assert.equal(f.requests.length,0);
 f.ready(true);await f.c.offer(f.proposal,7);assert(!f.c.canOffer());f.c.cancel();assert(f.c.canOffer());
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
