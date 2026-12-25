import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {createNavigation} from './navigation.mjs';
import {createDesktopSupportPlane,desktopLifeRoute} from './desktop_motion_route.mjs';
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
