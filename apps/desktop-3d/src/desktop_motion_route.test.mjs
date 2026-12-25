import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {createNavigation} from './navigation.mjs';
import {createDesktopSupportPlane,desktopLifeRoute,desktopGroundActivity} from './desktop_motion_route.mjs';
import {followLife} from './autonomous_motion.mjs';

test('native desk line is measured, not the absolute desktop bottom',()=>{
  const p=createDesktopSupportPlane(true);
  assert.equal(p.sync([.4,.43]),true);assert.equal(p.rootY(.43),0);
  assert.equal(p.windowY(0),.43);
  assert.equal(p.route([.6,.43],'walk',[.4,.43]),false);
  assert.throws(()=>p.route([.6,.43],'walk',[.4,.5]));
  assert.equal(p.line(),.43);
  assert.equal(p.route([.6,.1],'travel',[.4,.43]),false);
  assert.equal(p.line(),.43);assert.equal(p.rootY(.1),.43-.1);
  assert.equal(p.route([.6,.8],'travel',[.6,.1]),true);
  assert.equal(p.line(),1);assert(Math.abs(p.rootY(.43)-.57)<1e-12);
  p.sync([.6,.1]);assert.equal(p.line(),1); // deliberate flight survives a non-placement refresh
  p.sync([.6,.1],true);assert.equal(p.line(),.1);assert.equal(p.rootY(.1),0);
  assert.equal(desktopLifeRoute({motion_source:'manual'}),'walk');
  assert.equal(desktopLifeRoute({motion_source:'offline'}),'travel');
});

test('same real screen Y ground stroll keeps feet on local ground and moves only along the desk',async()=>{
  const engine=createMotionEngine();let point=[.39,.43],writes=[];
  const nav=createNavigation(engine,async p=>p?(writes.push(p),point=p):point,assert.fail,.02,{localGround:true});
  await nav.sync();assert(Math.abs(nav.windowPoint(engine.getState().frame.rootPosition)[0]-point[0])<1e-6);assert.equal(nav.windowPoint(engine.getState().frame.rootPosition)[1],point[1]);
  const m={revision:3,step:'stroll',motion_source:'manual',motion:{point:[.64,.43],prompt:'慢慢走去看看',urgency:.35,gaze:[.64,.43]}};
  assert.equal(followLife(nav,m,null),3);assert(nav.groundRoute());
  for(let i=0;i<720&&nav.moving();i++)await nav.follow(engine.step(1/60));
  assert(nav.arrived());assert(writes.length>5);assert(writes.every(p=>p[1]===.43));
  assert(Math.abs(engine.getState().frame.rootPosition[1])<.002);
  assert.equal(nav.supportLine(),.43);assert(nav.atSupportLine());
  nav.move([.7,.8],{prompt:'swim'},'travel');
  assert.equal(nav.supportLine(),1);assert(Math.abs(nav.windowPoint(engine.getState().frame.rootPosition)[1]-.43)<1e-6);
  assert(!nav.groundRoute());
  for(let i=0;i<720&&nav.moving();i++)await nav.follow(engine.step(1/60));
  assert(nav.arrived());assert(Math.abs(point[1]-.8)<1e-6);
  await nav.sync({anchorGround:true});assert.equal(nav.supportLine(),.8);
  assert.equal(engine.getState().frame.rootPosition[1],0);
});

test('actual position changes revoke the selected support, stale native writes drain before re-anchoring',async()=>{
  const engine=createMotionEngine();let point=[.2,.61],pending;
  const nav=createNavigation(engine,async p=>{if(!p)return point;await new Promise(r=>{pending=r});point=p;return point;},()=>{},.02,{localGround:true});
  await nav.sync();nav.setGroundSpan(3,point,1600);nav.move([.7,.61],{prompt:'walk'},'walk');
  let old;for(let i=0;i<120&&!old;i++)old=nav.follow(engine.step(1/60));assert.equal(typeof pending,'function');
  assert(nav.waitForGroundPlacement(engine.getState().frame));const sync=nav.sync({anchorGround:true});
  pending();await old;await sync;assert(!nav.moving());
  point=[.25,.37];await nav.sync({anchorGround:true});assert.equal(nav.supportLine(),.37);
  assert.equal(nav.move([.7,.61],{prompt:'walk'},'walk'),false);assert(!nav.moving());
  nav.move([.7,.37],{prompt:'walk'},'walk');nav.setGroundSpan(3,[.25,.42],1600);
  assert(!nav.moving());assert(!nav.arrived());
});

test('physical ordinary target uses the nearest native cell but keeps the exact domain receipt and actual support gate',async()=>{
  const px=2056,span=3.88066981229448,line=.35,point=[.3,line],writes=[],notices=[];
  let xy=[0,line],root=[0,0,0],goal,tolerance;
  const engine={getState:()=>({frame:{rootPosition:root,locomotion:'ground'}}),relocate:p=>root=p,
    setGroundRouteArrivalTolerance:v=>tolerance=v,setIntent:v=>goal=v.spatialTarget};
  const nav=createNavigation(engine,async p=>{if(p){writes.push(p);xy=[Math.round(p[0]*px)/px,p[1]];}return [...xy];},s=>notices.push(s),.02,{localGround:true});
  await nav.sync();nav.setGroundSpan(span,xy,px);await nav.sync({anchorGround:true});
  nav.move(point,{prompt:'walk'},'walk');
  assert.ok(tolerance<.5*span/px&&tolerance<=.002);
  assert.ok(Math.abs(nav.windowPoint(goal)[0]-617/px)<1e-10);
  assert.deepEqual(point,[.3,line]);
  // Crossing a real native pixel is significant even below the old
  // normalized 0.0005 cutoff. Body bob does not move the screen Y.
  let f={rootPosition:[root[0]+.6*span/px,-.001,0],locomotion:'ground',routeSupport:{settled:false}};
  await nav.follow(f);assert.equal(Math.round(xy[0]*px),1);assert.equal(xy[1],line);
  const before=writes.length;await nav.follow(f);assert.equal(writes.length,before);
  f={rootPosition:[...goal],locomotion:'ground',routeSupport:{settled:false}};
  await nav.follow(f);assert.equal(nav.arrived(),false);assert.equal(nav.moving(),true);
  f.routeSupport.settled=true;await nav.follow(f);assert.equal(nav.arrived(),true);
  assert.ok(Math.abs(xy[0]-point[0])*px<=1);
  assert.equal(notices.length,0);
  await nav.sync();assert.equal(tolerance,undefined);
});

test('physical ordinary ACK cannot accept the legacy dozens-of-pixels error',async()=>{
  const engine={getState:()=>({frame:{rootPosition:[0,0,0],locomotion:'ground'}}),relocate:()=>{},setIntent:()=>{}};
  let point=[.4,.35];const notices=[],px=2000;
  const nav=createNavigation(engine,async p=>p?(point=[p[0]+2/px,p[1]]):point,s=>notices.push(s),.02,{localGround:true});
  await nav.sync();nav.setGroundSpan(4,point,px);nav.move([.6,.35],{prompt:'walk'},'walk');
  const r=await nav.follow({rootPosition:[.1,0,0],locomotion:'ground',routeSupport:{settled:false}});
  assert.equal(r.accepted,false);assert.equal(nav.moving(),false);assert.equal(nav.arrived(),false);assert.equal(notices.length,1);
});


test('actual aerial travel can idle; a ground activity adopts the existing screen position without window motion',async()=>{
 const engine=createMotionEngine();let at=[.4,.35],writes=[];
 const nav=createNavigation(engine,async target=>target?(writes.push(target),at=target):at,assert.fail,.02,{localGround:true});
 await nav.sync();nav.move([.5,.64],{prompt:'swim'},'travel');
 for(let i=0;i<1000&&nav.moving();i++)await nav.follow(engine.step(1/60));
 assert(nav.arrived());assert.equal(engine.getState().frame.locomotion,'swim');
 assert.equal(desktopGroundActivity('idle'),false);assert.equal(desktopGroundActivity('invite',true),false);
 const before=at.slice(),count=writes.length;assert.equal(desktopGroundActivity('read'),true);
 await nav.sync({finishGroundSupport:true,anchorGround:true});
 assert.equal(nav.supportLine(),before[1]);assert.deepEqual(at,before);assert.equal(writes.length,count);
 assert.equal(engine.getState().frame.rootPosition[1],0);assert.equal(engine.getState().frame.locomotion,'ground');
 for(const action of ['idle','stroll','nap','sit','eat','read'])assert.equal(desktopGroundActivity(action,true),true);
});
