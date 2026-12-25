import test from 'node:test';
import assert from 'node:assert/strict';
import {PluginHub} from '../../../packages/engine/plugin_hub.mjs';
import {installDesktopContactPolicy,createDesktopTouchPresenter,createOwnedDrag,readEditorInk,offerStableVisit} from './desktop_touch_presenter.mjs';
import {createBodyTouchGate} from './body_touch_attention.mjs';
import {prepareOptionalModelArt,prepareDeskModelBinding} from './desktop_model_presentation.mjs';
import {runDesktopVerification} from './desktop_verification_host.mjs';

const torso={broadPart:'body',region:'torso',side:null};
const point={part:'body',x:.4,y:.5,detail:torso};
function harness(invoke=async()=>({accepted:true,mood:'calm'})){
  const events=[],ticks=[],gestures={attempts:0,receipts:0,accepted:0},sample={alpha:[]},state={active:true,epoch:3,sequence:0,grant:11,frame:{rootPosition:[0,0,0],rootYaw:0},limiter:{},form:'mature',currentPosture:'read',mood:'old'};
  let hits=0,reflexOwner=null;
  state.renderer={contactAt(){hits++;return {part:'body',detail:torso,alpha:255};},contactsOnRow:()=>[{part:'prop'},{part:'body'}],bodyTouchSight:()=>({side:'L',target:[-.1,.6,.3],raisedFromBook:true})};
  const g=createBodyTouchGate({now:()=>0}),context=()=>({eligible:true,owner:state.renderer,limiter:state.limiter,epoch:state.epoch,revision:5,posture:state.currentPosture});
  const presenter=createDesktopTouchPresenter({
    engine:{previewTouch:(token,d)=>{events.push(['preview-reflex',d]);return true;},noteTouch:(kind,opt)=>{events.push(['actuator',kind,opt]);return true;},passiveTouch:d=>{events.push(['passive',d]);return true;}},
    invoke,read:()=>({...state}),surface:()=>({renderer:state.renderer,frame:state.frame}),eligible:()=>state.active,
    passive:()=>({active:state.active,lively:true,controlsHidden:true,currentLife:'read',currentPosture:'read',bubble:'idle'}),
    gate:g,context,gaze:{start:(target,raised,t)=>{events.push(['gaze',raised,t]);return true;},clear:t=>events.push(['gaze-clear',t]),reflect:()=>false,leafToken:()=>null},
    reflex:{owner:()=>reflexOwner,set:t=>{reflexOwner=t;},cancel:t=>{if(t&&t===reflexOwner)reflexOwner=null;}},
    effects:{wake:r=>events.push(['wake',r]),interruptPrivateTouch:()=>{state.sequence++;events.push(['interrupt']);},acceptMood:m=>{state.mood=m;events.push(['mood',m]);},poll:async()=>events.push(['poll'])},
    flags:{anatomicalPassiveLivePath:true},timing:e=>ticks.push(e.kind),contactCheck:{current:sample},gestureCheck:gestures
  });
  return {presenter,state,events,ticks,gestures,sample,hits:()=>hits,reflex:()=>reflexOwner};
}
test('visible contact cache is tied to the actual frame and renderer; props stay non-body',()=>{
  const h=harness(),{presenter:p,state:s}=h;
  assert.equal(p.ink(point.x,point.y),'body');
  assert.equal(p.contactDetail(point),torso);assert.equal(h.hits(),1);
  s.frame={...s.frame};assert.equal(p.contactDetail(point),torso);assert.equal(h.hits(),2);
  s.renderer={...s.renderer,contactAt:()=>({part:'prop',detail:torso,alpha:255})};
  assert.equal(p.contactDetail(point),null);assert.equal(p.ink(point.x,point.y),null);
  assert.deepEqual(p.inkRow([.1,.2],.5),[null,'body']);assert.equal(h.sample.alpha.length,2);
});
test('trusted release previews, one accepted native receipt owns same body; detailed central side remains null',async()=>{
  const calls=[],h=harness(async(name,args)=>{calls.push([name,args]);return {accepted:true,mood:'calm',woke:true};}),{presenter:p}=h;
  const q=p.prepareTouch(point,true);assert.ok(q.bodyAttention);
  p.reflect('poke',q);assert.equal(calls.length,0);assert.equal(h.reflex(),q.bodyAttention);
  await p.touch('poke',q);
  assert.deepEqual(calls,[['desktop_touch',{kind:'poke',revision:5}]]);
  const a=h.events.find(e=>e[0]==='actuator');assert.equal(a[2].side,null);assert.equal(a[2].previewToken,q.bodyAttention);
  assert.equal(h.gestures.accepted,1);assert.equal(h.gestures.directedTouches,1);assert.equal(h.state.sequence,1);assert.equal(h.reflex(),null);
  assert.deepEqual(h.ticks,['reflect','reflexPreview','preview','attempt','receipt','actuator']);assert.ok(h.events.some(e=>e[0]==='poll'));
  await p.touch('poke',q);assert.equal(calls.length,1);assert.equal(h.events.filter(e=>e[0]==='actuator').length,1);
});
test('native receipt and passive permission cannot actuate a replaced render epoch',async()=>{
  let done;const h=harness(()=>new Promise(res=>done=res)),p=h.presenter;
  const q=p.prepareTouch(point,true);p.reflect('poke',q);const pending=p.touch('poke',q);h.state.epoch++;done({accepted:true,mood:'calm'});await pending;
  assert.equal(h.events.some(x=>x[0]==='actuator'),false);assert.equal(h.state.mood,'old');assert.equal(h.reflex(),null);
  const start=harness(()=>new Promise(res=>done=res)),r=start.presenter;
  const passive=r.onPassiveGesture({detail:torso,kind:'rub',point,dwellMs:30});start.state.grant++;done(true);await passive;
  assert.equal(start.events.some(x=>x[0]==='passive'),false);assert.deepEqual(start.ticks,['passiveRecognized','passivePermission']);
});
test('owned drag keeps interruption before native begin and resumes even on failure',async()=>{
  const order=[],request=async(name,p)=>{order.push(p.action);return {token:2};};
  const drag=createOwnedDrag({allowed:()=>true,before:()=>order.push('before'),begin:()=>order.push('start'),resume:async()=>order.push('resume'),interrupt:async()=>order.push('interrupt'),invoke:request});
  const ticket=await drag();await ticket.move();await ticket.end();assert.deepEqual(order,['before','start','interrupt','begin','move','end','resume']);
  const fixture={dragRequests:0},f=createOwnedDrag({allowed:()=>true,before:()=>order.push('fixture'),gestureCheck:fixture,begin:()=>assert.fail('must not drag'),resume:()=>{},interrupt:()=>{},invoke:()=>{}});
  await f();assert.equal(fixture.dragRequests,1);
  const failed=createOwnedDrag({allowed:()=>true,before:()=>{},begin:()=>{},resume:async()=>order.push('failure-resume'),interrupt:async()=>{},invoke:async()=>{throw Error('native');}});
  await assert.rejects(failed(),/native/);assert.equal(order.at(-1),'failure-resume');
});
test('unknown or unavailable source does not read a rear chart or admit a desk asset',async()=>{
  const deny=()=>{assert.fail('unexpected chart read');};
  const z=await prepareOptionalModelArt({form:'chibi',asset:{},raw:null,modelDigest:async()=>('0'.repeat(64)),digestAvailable:true,deskEnabled:true,rearHairStatus:{enabled:true},readMatureChart:deny,readRearHairChart:deny});
  assert.deepEqual(z,{matureRest:null,qRearHairPaint:null,paintSource:'0'.repeat(64),cheekSides:[]});
  const {MATURE_CHEEK_SHA}=await import('../../../packages/aqua-avatar-runtime/src/mature_cheek_contact.mjs');
  for(const sha of ['0'.repeat(64),MATURE_CHEEK_SHA]){
    const art=await prepareOptionalModelArt({form:'mature',asset:{},modelDigest:async()=>sha,digestAvailable:true,deskEnabled:false});
    assert.deepEqual(art.cheekSides,[],'a digest without calibrated anatomy does not grant an arm');
  }
  assert.equal(await prepareDeskModelBinding({form:'chibi',asset:{},modelDigest:async()=>('0'.repeat(64)),digestAvailable:true,deskEnabled:true,combined:true}),null);
  assert.equal(await prepareDeskModelBinding({form:'mature',asset:{},modelDigest:deny,digestAvailable:false,deskEnabled:true}),null);
});
test('a non-admitted verification name does not invoke an executable path',async()=>{
  await assert.rejects(runDesktopVerification('ordinary',{}, {invoke:()=>assert.fail('must never invoke')},{}),/Unadmitted/);
});

test('only the admitted desktop policy selects a courtesy for the same real visit',()=>{
 const visit={kind:'visit',source:'passive-visit',gesture:'hover',region:'torso',side:'L',dwellMs:1230,mood:'calm'};
 for(const visits of [false,true]){
   const hub=new PluginHub(), policy=installDesktopContactPolicy(hub,{visits});
   const grant=policy.acquire('social:acknowledge_visit');
   assert.equal(grant.decide(visit),visits?'courtesy':null);
   hub.setEnabled('motion_policy','regional_contact',false);
   assert.equal(grant.valid(),false);
 }
});

test('visit admission requires current no-prop receipt, exact calibrated common drape and ongoing scene lease',()=>{
 const plan={status:'selected',activity:'idle',object:null,support:'feet'},token={plan,receipt:{plan,object:null},frame:{},geometry:true};
 let alive=true,seen=null,ready=true,rootCount=14;
 const opts={snapshot:()=>token,eligible:t=>alive&&t===token,chart:()=>({ready,rootCount}),offer:(e,valid)=>{seen=valid;return true;}};
 assert(offerStableVisit({side:'L'},opts));assert(seen());
 alive=false;assert(!seen());assert(!offerStableVisit({},opts));alive=true;
 token.receipt={plan:{...plan},object:null};assert(!offerStableVisit({},opts));
 token.receipt={plan,object:'book'};assert(!offerStableVisit({},opts));
 token.receipt={plan,object:null};rootCount=13;assert(!offerStableVisit({},opts));rootCount=14;ready=false;assert(!offerStableVisit({},opts));
});
