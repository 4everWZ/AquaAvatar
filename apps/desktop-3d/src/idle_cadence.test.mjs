import test from 'node:test';import assert from 'node:assert/strict';import {createIdleCadence,createIdleAdmission,pairedBodyDts} from './idle_cadence.mjs';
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
