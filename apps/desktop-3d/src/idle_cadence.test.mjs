import test from 'node:test';import assert from 'node:assert/strict';import {createIdleCadence,createIdleAdmission,pairedBodyDts,selectOrdinaryIdle,ordinaryIdleBody,ordinaryIdleReadback,idleModelDigest,DUAL_IDLE_PROFILE,ROUNDED_DUAL_IDLE_PROFILE} from './idle_cadence.mjs';
test('fresh away, unknown, delayed native reply, lost acknowledgement and revision',()=>{
 const a=createIdleAdmission();let t=a.ticket();
 assert.equal(a.busy(1),true);assert.equal(a.observe(t,false,1,2),true);assert.equal(a.busy(2),true);
 assert.equal(a.pointer(t,false,2,3),true);assert.equal(a.busy(3),false);
 assert.equal(a.busy(202),false);assert.equal(a.busy(203),true); // life receipt still valid
 assert.equal(a.pointer(t,false,3,204),false);assert.equal(a.state().pointer,null);
 assert.equal(a.pointer(t,false,204,205),true);assert.equal(a.busy(205),false);
 a.invalidate();assert.equal(a.pointer(t,false,206,207),false);assert.equal(a.observe(t,false,206,207),false);assert.equal(a.busy(207),true);
 t=a.ticket();assert.equal(a.observe(t,false,208,209),true);
 assert.equal(a.pointer(t,true,208,209),false);assert.equal(a.busy(209),true);
 assert.equal(a.pointer(t,null,210,211),false);assert.equal(a.state().pointer,null);
 assert.equal(a.pointer(t,false,209,211),false);assert.equal(a.state().pointer,null);
 assert.equal(a.pointer(t,false,212,213),true);assert.equal(a.busy(213),false);
 // A fresh pointer alone cannot revive an expired native life observation.
 assert.equal(a.pointer(t,false,2800,2801),true);assert.equal(a.busy(2801),true);
 a.reset();assert.equal(a.pointer(t,false,2801,2802),false);assert.equal(a.observe(t,false,2801,2802),false);assert.equal(a.busy(2802),true);
 assert.equal(a.observe(a.ticket(),false,3000,5001),false);assert.equal(a.busy(5001),true);
});
test('paired uses precisely the elapsed budget once, capped on long gaps',()=>{
 for(const dt of [0.01,.023,.032,.037,.046,.05,.061,.1]) {
   const steps=pairedBodyDts(dt);assert.equal(steps.length,2);
   assert.ok(steps.every(s=>s>=1/240&&s<=.05));
   assert.equal(steps.reduce((a,b)=>a+b,0),Math.min(dt,.075));
 }
 assert.deepEqual(pairedBodyDts(.005),[.005]);
 assert.deepEqual(pairedBodyDts(0),[]);assert.deepEqual(pairedBodyDts(NaN),[]);
});
test('quiet entry delay and approximate 30Hz from 165Hz callbacks',()=>{const c=createIdleCadence();let after=0,total=0;for(let i=0;i<1650;i++){const t=i*1000/165;const x=c.tick(t,true);if(t<2000)assert.equal(x,'normal');if(t>=2000){total++;after+=+(x==='paired');}}assert.ok(total>1200);assert.ok(after>=239&&after<=241);});
test('real wake and phase change resume next callback without backlog',()=>{const c=createIdleCadence();for(let i=0;i<200;i++)c.tick(i*15,true);assert.equal(c.reduced,true);c.wake(3001);assert.equal(c.tick(3002,true),'normal');assert.equal(c.tick(3010,false),'normal');assert.equal(c.tick(3020,true),'normal');});
test('long gap and reset never replay old timer or hold stale reduced state',()=>{const c=createIdleCadence();for(let i=0;i<200;i++)c.tick(i*15,true);assert.ok(c.reduced);assert.equal(c.tick(3400,true),'normal');assert.equal(c.reduced,false);for(let i=0;i<200;i++)c.tick(3400+i*15,true);assert.ok(c.reduced);c.reset();assert.equal(c.tick(10000,true),'normal');assert.equal(c.reduced,false);assert.equal(c.tick(9000,true),'normal');});
test('repeated natural expressions keep full draw cadence without resetting user-idle qualification',()=>{const c=createIdleCadence();let reduced=0,expressive=0;for(let i=0;i<850;i++){const t=i*6,blink=i%95<22,k=c.tick(t,true,blink);if(blink){expressive++;assert.equal(k,'normal');assert.equal(c.reduced,false);}else if(k==='paired'){reduced++;assert.ok(t>=2000);}}assert.ok(reduced>40);assert.equal(c.diagnostics().expressiveFrames,expressive);c.wake(5100);for(let i=1;i<110;i++)assert.equal(c.tick(5100+6*i,true,false),'normal');});
test('already throttled callbacks retain normal elapsed path',()=>{const c=createIdleCadence();for(let i=0;i<200;i++)assert.equal(c.tick(i*40,true),'normal');assert.equal(c.reduced,false);});

test('ordinary package marker independent from observer, rollback and other QA',()=>{
 const valid={idleProfile:'q-quiet-30hz',ownDeskCandidate:true,combinedQDeskPackage:true,verifying:false,figureFinish:'painted'};
 assert.deepEqual(selectOrdinaryIdle(valid),{observer:false,enabled:true});
 assert.deepEqual(selectOrdinaryIdle({...valid,verifying:true,idlePackageObserver:true}),{observer:true,enabled:true});
 for(const bad of [{idleProfile:null},{idleProfile:'wrong'},{combinedQDeskPackage:false},{ownDeskCandidate:false},{combinedQDeskTrial:true},{matureDeskTrial:true},{resourceCheck:true},{groundWalkCheck:{mode:'package'}},{verifying:true},{figureFinish:'skin-contact'}]){
  assert.equal(selectOrdinaryIdle({...valid,...bad}).enabled,false);
 }
 assert.deepEqual(selectOrdinaryIdle({...valid,verifying:true,idleProfile:null,idlePackageObserver:true}),{observer:true,enabled:false});
});
test('dual marker requires both original walking assets and the same paint path; old Q-only never admits M',()=>{
 const valid={idleProfile:DUAL_IDLE_PROFILE,walkingProfile:'r18-flow-ground-walk',rearHairPaint:{available:true,enabled:true,classic:false,quietIdleTrial:true},ownDeskCandidate:true,combinedQDeskPackage:true,verifying:false,figureFinish:'painted'};
 assert.deepEqual(selectOrdinaryIdle(valid),{observer:false,enabled:true});
 assert.deepEqual(selectOrdinaryIdle({...valid,verifying:true,idlePackageObserver:true}),{observer:true,enabled:true});
 for(const bad of [{walkingProfile:null},{rearHairPaint:null},{rearHairPaint:{...valid.rearHairPaint,enabled:false,classic:true}},{rearHairPaint:{...valid.rearHairPaint,quietIdleTrial:false}},{idleProfile:null},{groundWalkCheck:{mode:'package'}},{matureDeskTrial:true},{resourceCheck:true},{verifying:true}]){
  assert.equal(selectOrdinaryIdle({...valid,...bad}).enabled,false);
 }
 assert.equal(idleModelDigest('q-quiet-30hz','mature'),null);
 assert.equal(idleModelDigest(DUAL_IDLE_PROFILE,'chibi'),idleModelDigest('q-quiet-30hz','chibi'));
 assert.equal(idleModelDigest(DUAL_IDLE_PROFILE,'mature'),'95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe');
 assert.equal(idleModelDigest(DUAL_IDLE_PROFILE,'toString'),null);
 assert.equal(idleModelDigest(null,'mature'),null);
});
test('ordinary Q requires loaded digest, live permit, measured geometry and double-planted no route',()=>{
 const pose={locomotion:'ground',rootPosition:[0,0,0],footContacts:{L:{planted:true},R:{planted:true}}};
 const gate={modelBound:true,permitKnown:true,geometryKnown:true};
 assert.equal(ordinaryIdleBody(pose,gate),true);
 for(const bad of [{locomotion:'swim'},{rootPosition:[0,.03,0]},{rootPosition:[0,NaN,0]},{footContacts:{L:{planted:false},R:{planted:true}}},{routeSupport:{active:true}},{routeSupport:{failed:true}}]){
  assert.equal(ordinaryIdleBody({...pose,...bad},gate),false);
 }
 for(const k of Object.keys(gate))assert.equal(ordinaryIdleBody(pose,{...gate,[k]:false}),false);
});
test('ordinary native current epoch and permission/life must be known; active and stale never restore',()=>{
 const good={idleModelEpoch:7,idleInteraction:false,blocked:false,life:{posture:'idle'}};
 assert.equal(ordinaryIdleReadback(good,7,true,true),false);
 for(const bad of [{idleModelEpoch:6},{idleInteraction:undefined},{blocked:null},{life:undefined}])assert.equal(ordinaryIdleReadback({...good,...bad},7,true,true),undefined);
 for(const bad of [{idleInteraction:true},{blocked:true},{life:{posture:'read'}},{life:{posture:'idle',motion:{}}},{life:{posture:'idle',toys:{}}},{life:{posture:'idle',pending:'nap'}},{life:{posture:'idle',tail:{}}}])assert.equal(ordinaryIdleReadback({...good,...bad},7,true,true),true);
 assert.equal(ordinaryIdleReadback(good,7,false,true),undefined);assert.equal(ordinaryIdleReadback(good,7,true,false),undefined);
});

test('rounded dual quiet policy belongs to its own contact-phase pair only',()=>{
 const valid={idleProfile:ROUNDED_DUAL_IDLE_PROFILE,walkingProfile:'r18-contact-phase-mature-rounded',rearHairPaint:{available:true,enabled:true,classic:false,quietIdleTrial:true},ownDeskCandidate:true,combinedQDeskPackage:true,verifying:false,figureFinish:'painted'};
 assert.equal(selectOrdinaryIdle(valid).enabled,true);
 assert.equal(selectOrdinaryIdle({...valid,verifying:true,idlePackageObserver:true}).enabled,true);
 for(const bad of [{walkingProfile:'r18-contact-phase'},{walkingProfile:'r18-flow-ground-walk'},{idleProfile:DUAL_IDLE_PROFILE},{rearHairPaint:null},{groundWalkCheck:{mode:'package'}},{matureDeskTrial:true},{verifying:true},{figureFinish:'skin-contact'}]) assert.equal(selectOrdinaryIdle({...valid,...bad}).enabled,false);
 assert.equal(idleModelDigest(ROUNDED_DUAL_IDLE_PROFILE,'mature'),'b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b');
 assert.equal(idleModelDigest(ROUNDED_DUAL_IDLE_PROFILE,'chibi'),idleModelDigest(DUAL_IDLE_PROFILE,'chibi'));
 assert.equal(idleModelDigest(ROUNDED_DUAL_IDLE_PROFILE,'toString'),null);
});
