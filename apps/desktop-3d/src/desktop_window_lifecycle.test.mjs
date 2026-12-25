import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopWindowLifecycle,createExternalGroundRest} from './desktop_window_lifecycle.mjs';

function fixture(){
  const state={active:true,owner:1,generation:0,grant:1,moving:false,draws:0,polls:0,stops:0,done:0,hidden:0};
  const requests=[];
  const host=createDesktopWindowLifecycle({
    prepare(allowed){
      const action=++state.generation,owner=state.owner;
      const body={visible:state.active,allowed};
      return {body,owns:()=>owner===state.owner&&body.visible===state.active,
        accept(value){state.grant=value;state.moving=body.visible&&allowed;},
        current:()=>action===state.generation};
    },
    send(body){return new Promise((resolve,reject)=>requests.push({body,resolve,reject}));}
  },{
    suspend:()=>state.stops++,interrupt:async()=>{},active:()=>state.active,
    clearHidden:()=>state.hidden++,owner:()=>{const owner=state.owner;return()=>owner===state.owner;},
    allowMovement:()=>true,resume:()=>state.draws++,poll:async()=>state.polls++,done:()=>state.done++,
  });
  return {state,host,requests};
}
const turn=()=>new Promise(r=>setImmediate(r));

test('Escape and immediately choosing Stand keep the actual native grant and restart drawing without replaying a poll',async()=>{
  const {state,host,requests}=fixture();const restored=host.visibility();await turn();
  assert.equal(requests.length,1);
  ++state.generation; // the accepted posture owns current life decisions, not permission or rendering
  requests[0].resolve(7);await restored;
  assert.equal(state.grant,7);assert.equal(state.draws,1);assert.equal(state.polls,0);assert.equal(state.done,1);
});
test('a later hide or a replaced model cannot restart the old view',async()=>{
  for(const change of ['hide','rebind']){
    const {state,host,requests}=fixture();const old=host.visibility();await turn();
    if(change==='hide'){state.active=false;await host.visibility();assert.equal(state.hidden,1);}else state.owner++;
    requests[0].resolve(6);await old;
    assert.equal(state.grant,1);assert.equal(state.draws,0);assert.equal(state.polls,0);
  }
});
test('a newer movement revocation wins over an old grant, while the visible body can continue drawing',async()=>{
  const {state,host,requests}=fixture();const restored=host.visibility();await turn();
  const stopped=host.permit(false);requests[1].resolve(9);assert.equal(await stopped,true);
  requests[0].resolve(8);await restored;
  assert.equal(state.grant,9);assert.equal(state.moving,false);assert.equal(state.draws,1);assert.equal(state.polls,0);
});
test('an uninterrupted show has one draw owner and one refresh; stale show cannot schedule a second clock',async()=>{
  const {state,host,requests}=fixture();
  const a=host.visibility();await turn();const b=host.visibility();await turn();
  requests[1].resolve(9);await b;requests[0].resolve(8);await a;
  assert.equal(state.grant,9);assert.equal(state.draws,1);assert.equal(state.polls,1);assert.equal(state.done,2);
});
test('failed or malformed native receipts never grant or start a drawing loop',async()=>{
  for(const invalid of ['throws',0,NaN]){
    const {state,host,requests}=fixture();const restored=host.visibility();await turn();
    if(invalid==='throws')requests[0].reject(new Error('native unavailable'));else requests[0].resolve(invalid);
    await assert.rejects(restored);assert.equal(state.grant,1);assert.equal(state.draws,0);assert.equal(state.polls,0);
  }
});

test('external ground placement requires acknowledged interruption and permission',async()=>{
  const calls=[];
  const state={active:true,owner:1};
  for(const [revoked,requested,current] of [[true,true,true],[false,true,true],[true,false,true],[true,true,false]]){
    const host=createDesktopWindowLifecycle({prepare:()=>({body:{},owns:()=>true,accept:()=>{},current:()=>current}),send:async()=>7},
      {suspend(){},interrupt:async()=>revoked,active:()=>true,owner:()=>()=>true,allowMovement:()=>true,resume:v=>calls.push(v),poll(){},done(){}});
    await host.visibility(false,requested);
  }
  assert.deepEqual(calls,[true,false,false,false]);
});
test('external ground rest is one witnessed preparation, never a draw-rate chart query or social event',()=>{
  const plan={revision:46,modelEpoch:1,status:'selected',activity:'idle',support:'feet',object:null};
  const receipt={plan,object:null},pose={locomotion:'ground',rootYaw:.29,rootPosition:[0,0,0],rootVelocity:[0,0,0],
    footContacts:{L:{planted:true,x:-.062,y:0,z:0},R:{planted:true,x:.062,y:0,z:0}}};
  const p=createExternalGroundRest({now:()=>t});
  let t=1,valid=true,checks=0,requests=0,cancels=0,ready=false,rootCount=14;
  const binding={valid:()=>valid,modelEpoch:1,chart:()=>({rootCount,ready:(checks++,ready)}),request:()=>{requests++;return true;},cancel:()=>cancels++};
  const d={pose,plan,receipt,eligible:true},sample=(extra={})=>p.observe({...d,...extra});
  assert(p.arm(binding));sample({plan:{revision:0}});sample({receipt:null});sample({pose:{...pose,rootPosition:[0,.02,0]}});sample({pose:{...pose,routeSupport:{active:true}}});
  assert.equal(checks,0);sample();assert.equal(requests,1);sample();sample({pose:{...pose,routeSupport:{restSupport:true,active:true}}});sample();assert.equal(checks,1);
  sample({pose:{...pose,routeSupport:{restSupport:true,settled:true}}});assert(!p.pending());assert.equal(cancels,0);
  for(const rejected of [{plan:{...plan,modelEpoch:2}},{plan:{...plan,activity:'read',object:'book'}},{eligible:false}]){
    p.arm(binding);sample(rejected);sample();assert(!p.pending());
  }
  // No chart call after invalidation or timeout; an already-ready chart and
  // missing chart record cannot move a foot.
  p.arm(binding);valid=false;sample();valid=true;p.arm(binding);t+=3001;sample();assert.equal(checks,1);
  for(const [r,count]of [[true,14],[false,13]]){ready=r;rootCount=count;p.arm(binding);sample();sample();assert(!p.pending());}
  assert.equal(checks,3);assert.equal(requests,1);
  ready=false;rootCount=14;p.arm(binding);sample();valid=false;sample();assert.equal(cancels,1);assert(!p.pending());
});

test('a failed calibrated replant releases its controller without reviving a replaced plan',()=>{
  const plan={modelEpoch:4,revision:3,status:'selected',activity:'idle',support:'feet',object:null};
  const activePose={locomotion:'ground',rootYaw:0,rootPosition:[0,0,0],rootVelocity:[0,0,0],footContacts:{L:{x:-.06,y:0,z:0,planted:true},R:{x:.06,y:0,z:0,planted:true}}};
  let cancel=0,request=0;const gate=createExternalGroundRest({now:()=>0}),binding={modelEpoch:4,valid:()=>true,chart:()=>({ready:false,rootCount:14}),request:()=>++request,cancel:()=>cancel++};
  const observe=(pose,ref=plan)=>gate.observe({pose,plan:ref,receipt:{plan:ref,object:null},eligible:true});
  gate.arm(binding);observe(activePose);observe({...activePose,routeSupport:{restSupport:true,failed:true}});
  assert.deepEqual([gate.pending(),request,cancel],[false,1,1]);
  gate.arm(binding);observe({...activePose,locomotion:'swim'});observe(activePose,{...plan,revision:4});
  assert.deepEqual([gate.pending(),request,cancel],[false,1,1]);
});
