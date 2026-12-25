import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopWindowLifecycle} from './desktop_window_lifecycle.mjs';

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
