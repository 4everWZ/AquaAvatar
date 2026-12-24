import test from 'node:test';import assert from 'node:assert/strict';import {createDeskTicketBridge,createDeskApproach} from './desk_ticket_bridge.mjs';
const wait=()=>new Promise(r=>setImmediate(r));
function fake(){let v=null,id=0,starts=0,releases=0;const calls=[],c={epoch:1,model_epoch:1,repaired_q:true,visible:true,grounded_idle:true,conflict:false,enabled:true};const bridge=createDeskTicketBridge({context:()=>({...c}),start:()=>{starts++;return true;},release:()=>releases++,invoke:async(_,{req})=>{calls.push(req);switch(req.op){case'register':if(v&&(!c.enabled||c.conflict))v.phase='retreating';return v&&{...v};case'offer':v={id:++id,phase:'offered'};return {...v};case'cancel':if(v?.id!==req.ticket)return false;if(v.phase==='offered')v=null;else v.phase='retreating';return true;case'claim':if(v?.id!==req.ticket||v.phase!=='offered')return false;v.phase='starting';return true;case'receipt':if(req.ticket!==v?.id)return false;if(req.draw==='sampled_held')v.phase='held';if(req.draw==='retired')v=null;return true;case'scene_gone':if(v?.id===req.ticket)v=null;return true;}}});return{bridge,c,calls,get starts(){return starts;},get releases(){return releases;},offer(){v={id:++id,phase:'offered'};}};}
test('manual and approved invitation use claim, visible frame and one held receipt, not click acknowledgement',async()=>{const f=fake();f.bridge.toggle();await wait();assert.equal(f.starts,1);assert.equal(f.calls.find(x=>x.op==='receipt'),undefined);f.bridge.frame({id:1,attached:true});await wait();f.bridge.frame({id:2,attached:true,held:true});await wait();f.bridge.frame({id:3,attached:true,held:true});await wait();assert.deepEqual(f.calls.filter(x=>x.op==='receipt').map(x=>x.draw),['started','sampled_held']);f.bridge.stop();await wait();f.bridge.frame({id:4,attached:false});await wait();assert.equal(f.bridge.ticket,null);f.offer();await f.bridge.refresh();assert.equal(f.starts,2);});
test('combined Q uses its own explicit profile, never the legacy repaired flag',async()=>{const f=fake();f.c.repaired_q=false;f.c.profile='q_combined_dual_arm';f.bridge.toggle();await wait();assert.equal(f.starts,1);const reg=f.calls.find(x=>x.op==='register');assert.equal(reg.profile,'q_combined_dual_arm');assert.equal(reg.repaired_q,false);f.bridge.frame({id:1,attached:true});await wait();f.bridge.frame({id:2,attached:true,held:true});await wait();assert.deepEqual(f.calls.filter(x=>x.op==='receipt').map(x=>x.draw),['started','sampled_held']);});
test('no offer no action; invalid Q/context decline even offered',async()=>{const f=fake();await f.bridge.refresh();assert.equal(f.starts,0);f.c.repaired_q=false;f.offer();await f.bridge.refresh();assert.equal(f.starts,0);assert.equal(f.calls.some(x=>x.op==='claim'),false);});

function race(){let v=null,next=0,starts=0,delays=new Map(),clock=0;const c={epoch:1,model_epoch:1,repaired_q:true,visible:true,grounded_idle:true,conflict:false,enabled:true};let releases=0;const calls=[];
 const bridge=createDeskTicketBridge({context:()=>({...c}),now:()=>clock,start:()=>{starts++;return true;},release:()=>{releases++;},invoke:async(_,{req})=>{calls.push(req);let value;switch(req.op){case'register':value=v&&{...v};break;case'offer':v={id:++next,phase:'offered'};value={...v};break;case'claim':value=v?.id===req.ticket&&v.phase==='offered';if(value)v.phase='starting';break;case'cancel':value=v?.id===req.ticket;if(value){if(v.phase==='offered')v=null;else v.phase='retreating';}break;case'scene_gone':value=v?.id===req.ticket&&v.phase==='retreating';if(value)v=null;break;case'receipt':value=v?.id===req.ticket;if(value&&req.draw==='retired')v=null;break;}
 const d=delays.get(req.op);if(d){delays.delete(req.op);await d;}return value;}});
 return {bridge,c,calls,get view(){return v;},get starts(){return starts;},get releases(){return releases;},offer(){v={id:++next,phase:'offered'};return next;},delay(op){let resolve,reject;delays.set(op,new Promise((r,j)=>{resolve=r;reject=j;}));return {resolve,reject};},advance(ms){clock+=ms;}};
}
test('cancelled toggle during actual offer await cannot claim it; exact stale cancellation leaves newer offer',async()=>{const f=race(),d=f.delay('offer');f.bridge.toggle();await wait();assert.equal(f.view.id,1);f.bridge.toggle();d.resolve();await wait();assert.equal(f.view,null);assert.equal(f.starts,0);const newId=f.offer();await f.bridge.refresh();assert.equal(f.bridge.ticket,newId);assert.equal(f.starts,1);assert.deepEqual(f.calls.filter(x=>x.op==='cancel').map(x=>x.ticket),[1]);});
test('pending repaired-Q claim cannot start combined-Q controller',async()=>{const f=race();f.c.profile='q_repaired_dual_arm';const old=f.offer(),d=f.delay('claim'),run=f.bridge.refresh();await wait();f.c.profile='q_combined_dual_arm';f.c.repaired_q=false;f.c.model_epoch++;d.resolve();await run;assert.equal(f.starts,0);assert.equal(f.view,null);const next=f.offer();await f.bridge.refresh();assert.ok(next>old);assert.equal(f.bridge.ticket,next);assert.equal(f.starts,1);});
test('stop while claim awaits retires exact unrendered ticket, never sends a fake frame',async()=>{const f=race(),d=f.delay('claim');f.offer();const run=f.bridge.refresh();await wait();f.bridge.stop();d.resolve();await run;assert.equal(f.view,null);assert.equal(f.starts,0);assert.equal(f.calls.some(x=>x.op==='receipt'),false);});
test('late exact cancel never hits a replacement; rejected claim also clears only its own unrendered ticket',async()=>{const f=race(),d=f.delay('claim');f.offer();const run=f.bridge.refresh();await wait();f.bridge.stop();const id=f.offer();d.reject(Error('lost claim response'));await run;assert.equal(f.view.id,id);await f.bridge.refresh();assert.equal(f.bridge.ticket,id);assert.equal(f.starts,1);});
test('unknown offer response fails closed for original offer TTL; new explicit offer can recover',async()=>{const f=race(),d=f.delay('offer');f.bridge.toggle();await wait();d.reject(Error('lost offer response'));await wait();await f.bridge.refresh();assert.equal(f.starts,0);assert.equal(f.calls.some(x=>x.op==='cancel'),false);f.advance(3101);const id=f.offer();await f.bridge.refresh();assert.equal(f.bridge.ticket,id);assert.equal(f.starts,1);});
test('bare visual retirement permits new menu offer while old native ack is pending; release occurs once',async()=>{const f=race();f.offer();await f.bridge.refresh();const id=f.bridge.ticket;f.bridge.frame({id:1,attached:true});await wait();f.bridge.stop();await wait();await f.bridge.refresh();assert.equal(f.releases,1);const d=f.delay('receipt');f.bridge.frame({id:2,attached:false});await wait();f.bridge.toggle();assert.equal(f.bridge.pending,true);d.resolve();await wait();await f.bridge.refresh();assert.ok(f.bridge.ticket>id);assert.equal(f.starts,2);assert.equal(f.releases,1);});

test('only a redrawn new renderer retires the previous document ticket after reload',async()=>{
 let g=2,phase='retreating',old=1,id=18;const calls=[],witness=[];
 const c=()=>({epoch:1,model_epoch:g,profile:'q_repaired_dual_arm',enabled:true,visible:true,grounded_idle:true,conflict:false});
 const b=createDeskTicketBridge({context:c,start:()=>false,release:()=>{},onRecovered:v=>witness.push(v),
   invoke:async(_,{req})=>{if(req.op==='register')return phase?{id,model_epoch:old,phase}:null;
     calls.push(req);if(req.op==='scene_gone'&&phase==='retreating'&&req.ticket===id){phase=null;return true;}return false;}});
 await b.refresh();assert.deepEqual(calls,[]);
 b.frame({id:3,attached:true});await b.refresh();assert.deepEqual(calls,[]);
 old=g;b.frame({id:4,attached:false});await b.refresh();assert.deepEqual(calls,[]);
 old=1;phase='held';await b.refresh();assert.deepEqual(calls,[]);
 phase='retreating';g=3;await b.refresh();assert.deepEqual(calls,[]);
 b.frame({id:5,attached:false});await b.refresh();await wait();await b.refresh();
 assert.deepEqual(calls,[{op:'scene_gone',ticket:18}]);assert.deepEqual(witness,[{oldTicket:18,oldModelEpoch:1,newModelEpoch:3,frameId:5,attached:false,accepted:true}]);
});

test('explicit desk request first faces the prop, and offers exactly once only after the shared floor handoff',()=>{
  const f=facing();assert.equal(f.a.request(),'turning');assert.equal(f.faces,1);assert.equal(f.offers,0);
  f.pose.rootYaw=.012;f.pose.routeSupport={phase:'settle',active:true,handoffReady:false};f.a.advance();assert.equal(f.offers,0);
  f.pose.routeSupport={phase:'settled',active:false,handoffReady:true};f.pose.footContacts.L.planted=false;f.a.advance();assert.equal(f.offers,0);
  f.pose.footContacts.L.planted=true;f.a.advance();f.a.advance();assert.equal(f.offers,1);assert.equal(f.a.pending,false);
});
test('cancel, expiry, a conflicting activity, a changed form and failed garment handoff cannot offer the table',()=>{
  for(const which of ['click','time','activity','form','gesture','failed']){
    const f=facing();assert.equal(f.a.request(),'turning');
    if(which==='click')assert.equal(f.a.request(),'cancelled');
    else if(which==='time')f.clock=6700;
    else if(which==='activity')f.c.eligible=false;
    else if(which==='form')f.c.owner={};
    else if(which==='gesture')f.c.gesture++;
    else f.pose.routeSupport={failed:true};
    f.a.advance();assert.equal(f.offers,0,which);assert.equal(f.a.pending,false,which);
    assert.equal(f.aborts,which==='form'?0:1,which);
  }
  const f=facing();f.pose.rootYaw=0;assert.equal(f.a.request(),'offered');assert.equal(f.offers,1);assert.equal(f.faces,0);
});
function facing(){
  const pose={rootYaw:Math.PI/2,rootVelocity:[0,0,0],locomotion:'ground',footContacts:{L:{planted:true},R:{planted:true}}};
  const c={owner:{},model:1,gesture:0,eligible:true,pose};
  const f={c,pose,clock:0,offers:0,faces:0,aborts:0};
  f.a=createDeskApproach({snapshot:()=>c,face:y=>{assert.equal(y,0);f.faces++;return true;},abort:()=>f.aborts++,offer:()=>f.offers++,now:()=>f.clock});
  return f;
}
