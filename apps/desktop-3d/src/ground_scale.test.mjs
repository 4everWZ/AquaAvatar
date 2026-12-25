import test from 'node:test';
import assert from 'node:assert/strict';
import {groundWorkspaceSpan,createGroundCalibration,desktopGroundTravelReady} from './ground_scale.mjs';
import {createNavigation} from './navigation.mjs';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';

const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,a+' vs '+b);
test('one registered planted material point stays at the screen landmark across host spans and zoom',()=>{
  const stride=.062, d=.093;
  for(const pixelsPerMeter of [334,550])for(const dpi of [1,1.5,2])for(const work of [1440,2560,3840]){
    const host=640*dpi, travel=work-host,ankleWidth=.149;
    const project=([x])=>[.5+x*pixelsPerMeter*dpi/host,.85];
    const span=groundWorkspaceSpan(travel/host,stride,{ankleWidth,floorZ:.015},project);
    const plantedD=(project([-d*ankleWidth/(2*stride)])[0]-.5)*host;
    near(plantedD+d/span*travel,0);
  }
  assert.equal(groundWorkspaceSpan(1,.062,null,x=>x),null);
  assert.equal(groundWorkspaceSpan(1,.062,{ankleWidth:.1,floorZ:0},()=>null),null);
});
test('a change of rig/zoom preserves the moving body and native destination; stale geometry cannot rescale a replacement',async()=>{
  const engine=createMotionEngine({horizontalNavigationLimit:64});
  let actual=[.2,1], lastError;
  const nav=createNavigation(engine,async next=>actual=next??actual,e=>lastError=e);
  await nav.sync();nav.setGroundSpan(3.15,actual);nav.move([.88,1],{prompt:'walk',gazeTarget:[.7,.49,0]});
  for(let i=0;i<26;i++)await nav.follow(engine.step(1/60));
  const before=engine.getState();
  const onOtherDisplay=[actual[0]-.04,1];
  assert.ok(nav.setGroundSpan(1.75,onOtherDisplay));
  assert.deepEqual(engine.getState().v,before.v);assert.deepEqual(engine.getState().q,before.q);
  near(engine.getState().phase,before.phase);near(nav.windowPoint(before.frame.rootPosition)[0],onOtherDisplay[0]);
  for(let i=0;i<1500&&nav.moving();i++)await nav.follow(engine.step(1/60));
  assert.ok(nav.arrived());near(actual[0],.88);assert.equal(lastError,undefined);
  let resolves=[],applied=[];
  const view={projectPoint:([x])=>[.5+x,0]};
  const cal=createGroundCalibration(()=>({view,halfWidth:.062,nav:{setGroundSpan:(s)=>{applied.push(s);return true;}}}),
    ()=>new Promise(resolve=>resolves.push(resolve)));
  const old=cal.setRig({ankleWidth:.124,floorZ:0}),fresh=cal.setRig({ankleWidth:.248,floorZ:0});
  resolves[1]([[2,1],[.5,1]]);assert.equal(await fresh,true);
  resolves[0]([[9,1],[.5,1]]);assert.equal(await old,false);assert.equal(applied.length,1);near(applied[0],1);
});
test('wide workspace does not silently stop at the legacy 3.5 metre boundary',async()=>{
  const engine=createMotionEngine({horizontalNavigationLimit:64});let at=[.02,1];
  const nav=createNavigation(engine,async p=>at=p??at,assert.fail);
  nav.setGroundSpan(12);await nav.sync();nav.move([.97,1],{prompt:'walk'});
  assert.ok(engine.getState().target[0]>5);assert.ok(engine.getState().frame.rootPosition[0]<-5);
  for(let i=0;i<4000&&nav.moving();i++)await nav.follow(engine.step(1/60));
  assert.ok(nav.arrived());near(at[0],.97);
});
test('one outstanding ground placement blocks a new visible step; replacing it by an air journey does not fake arrival',async()=>{
  const engine=createMotionEngine();let done, native=[.22,1];
  const nav=createNavigation(engine,p=>p?new Promise(r=>done=()=>r(native=p)):Promise.resolve(native),assert.fail);
  await nav.sync();nav.setGroundSpan(3);nav.move([.83,1],{prompt:'walk'});let pending;
  for(let i=0;i<100&&!pending;i++)pending=nav.follow(engine.step(1/60));
  assert.ok(pending);assert.ok(nav.waitForGroundPlacement(engine.getState().frame));
  nav.move([.1,.35],{prompt:'swim'});assert.equal(nav.waitForGroundPlacement(engine.getState().frame),false);
  done();await pending;assert.ok(nav.moving());assert.ok(!nav.arrived());
});

test('ground calibration takes the actual native travel lattice, not rounded CSS width',async()=>{
  const args=[],view={projectPoint:([x])=>[.5+x,0]};
  const cal=createGroundCalibration(()=>({view,halfWidth:.062,physicalWidth:970.5,nav:{setGroundSpan:(...a)=>{args.push(a);return true;}}}),
    async()=>[[2056/970,1],[615/2056,.35],2056]);
  assert.equal(await cal.setRig({ankleWidth:.124,floorZ:0}),true);
  assert.equal(cal.verified(),true);
  assert.equal(args[0][2],2056);
  assert.deepEqual(args[0][1],[615/2056,.35]);
});


test('committed presentation may live through missing physical geometry; only verified travel is admitted',async()=>{
  let next=null;const applied=[],view={projectPoint:([x])=>[.5+x,0]};
  const cal=createGroundCalibration(()=>({view,halfWidth:.062,nav:{setGroundSpan:(...args)=>applied.push(args)}}),async()=>next);
  const committed=true;
  await cal.setRig({ankleWidth:.124,floorZ:0});
  assert.equal(desktopGroundTravelReady(true,committed,cal.verified()),false);
  next=[[2,1],[.3,.4],1400];await cal.refresh();
  assert.equal(desktopGroundTravelReady(true,committed,cal.verified()),true);
  assert.equal(applied[0][2],1400);
  assert.equal(desktopGroundTravelReady(true,false,cal.verified()),false);
  assert.equal(desktopGroundTravelReady(false,false,false),true);
});
