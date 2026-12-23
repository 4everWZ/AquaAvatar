import {parseGlbBrowser,createBrowserGlRenderer} from './packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {createCaudalFrameLimiter} from './packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createMotionEngine} from './packages/motion-engine/index.mjs';
import {installControls} from './apps/desktop-3d/src/pet_controls.mjs';
window.__TAURI__={core:{invoke:async()=>null},event:{listen:async()=>{},emit:async()=>{}}};
try{
const result={};let on={};const trace=[];
const c=document.querySelector('canvas');const renderer=createBrowserGlRenderer(c);if(!renderer)throw Error('WebGL unavailable');
const calls={touch:0,reflect:0,drag:0,bubble:0,begin:0,release:0,refresh:0};
const ui={verifying:true,prefs:()=>({lock:false}),doubleClickMs:500,
 ink:(x,y)=>{const h=renderer.contactAt(x,y);return h.part==='prop'?null:h.part;},
 prepareLeafHold:point=>{const leaf=renderer.pickElasticLeaf(point.x,point.y);return leaf?{leaf,yaw:on.frame.rootYaw??0}:null;},
 beginLeafHold:(initial,point)=>{const leaf=renderer.pickElasticLeaf(point.x,point.y),ticket=on.limiter.beginElasticHold(initial.leaf,.65,initial.yaw);if(!ticket)return null;if(!on.limiter.refreshElasticHold(ticket,leaf,on.frame.rootYaw??0)){on.limiter.releaseElasticHold(ticket);return null;}calls.begin++;return {ticket,limiter:on.limiter};},
 refreshLeafHold:(entry,point)=>{calls.refresh++;const hit=renderer.pickElasticLeaf(point.x,point.y);const ok=on.limiter.refreshElasticHold(entry.ticket,hit,on.frame.rootYaw??0);trace.push({ok,triangle:hit?.triangle,point:hit?.point,anchor:entry.ticket.anchor,time:performance.now()});return ok;},
 releaseLeafHold:entry=>{calls.release++;return entry.limiter.releaseElasticHold(entry.ticket)},
 reflect:()=>calls.reflect++,touch:async()=>calls.touch++,drag:async()=>calls.drag++,bubble:async()=>calls.bubble++,pointer:()=>{},error:e=>{throw Error(String(e))}};
const controls=installControls(ui);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function pointer(type,x,y,id=1){c.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,screenX:x,screenY:y,button:0,buttons:type==='pointerdown'||type==='pointermove'?1:0,isPrimary:true,pointerId:id,pointerType:'mouse'}));}
function dbl(x,y){c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:x,clientY:y,button:0}));}
function assert(x,error){if(!x)throw Error(error)}
for(const form of ['chibi','mature']){
 controls.cancelInput();const model=parseGlbBrowser(await(await fetch(form+'.glb')).arrayBuffer()),engine=createMotionEngine({autoBlink:false,restYaw:0}),limiter=createCaudalFrameLimiter(model,{elastic:true,cloth:true,shaftTissue:true});
 on={model,engine,limiter};renderer.setAsset(model);await renderer.whenTexturesReady();engine.relocate([0,0,0]);engine.setIntent({prompt:'idle',mood:'calm',urgency:.18,spatialTarget:[0,0,0]});on.frame=limiter.apply(engine.getState().frame,0);for(let i=0;i<180;i++)on.frame=limiter.apply(engine.step(1/60),1/60);
 const stored=await(await fetch(form+'-on.json')).json(),plan=stored.plan[1],yaw=plan.inputYaw*Math.PI/180;
 function step(n){for(let i=0;i<n;i++)on.frame=limiter.apply(engine.step(1/60),1/60);}
 function render(){if(!renderer.render(on.frame,yaw,false))throw Error('render');}
 const depth=()=>Math.max(0,...(on.frame.caudalElastic?.state?.presses??[]).map(e=>e.depth));
 render();const [bx,by]=plan.initialScreen;const probes=[];let selected=null;
for(const [dx,dy] of [[0,0],[0,4],[0,8],[-5,4],[5,4],[-8,8],[8,8],[0,12],[0,-4]]){
 const nx=bx+dx/800,ny=by+dy/800;const target=renderer.pickElasticLeaf(nx,ny);if(!target)continue;
 const ticket=limiter.beginElasticHold(target,.65,on.frame.rootYaw??0);if(!ticket)continue;
 step(60);render();const next=renderer.pickElasticLeaf(nx,ny),ok=limiter.refreshElasticHold(ticket,next,on.frame.rootYaw??0);
 probes.push({dx,dy,triangle:target.triangle,side:ticket.anchor.side,ok,depth:depth()});
 limiter.releaseElasticHold(ticket);step(120);render();
 if(ok&&ticket.anchor.side===plan.material.side){selected={nx,ny,target};break;}
}
assert(selected,'no persistent visible site '+form+' '+JSON.stringify(probes));
const {nx,ny,target}=selected,x=nx*800,y=ny*800;const first={...calls};
 const shots=[];async function shot(tick){const sheet=document.createElement('canvas');sheet.width=800;sheet.height=800;const ctx=sheet.getContext('2d');ctx.fillStyle='#f3f7fa';ctx.fillRect(0,0,800,800);ctx.drawImage(c,0,0);const blob=await new Promise(ok=>sheet.toBlob(ok,'image/png'));await fetch('image-'+form+'-0-'+String(tick).padStart(3,'0'),{method:'POST',body:blob});shots.push({tick,depthMm:depth()*1000});}
 pointer('pointerdown',x,y);await sleep(100);step(6);render();assert(depth()===0,'before threshold pressure');await shot(0);
 await sleep(440);step(10);render();assert(calls.begin===first.begin+1&&depth()>0,'hold not activated '+JSON.stringify({calls,first,depth:depth(),x,y,viewport:[innerWidth,innerHeight],element:document.elementFromPoint(x,y)?.tagName}));await shot(1);
 for(let n=0;n<3;n++){await sleep(155);step(10);render();}
 const held=depth();await shot(2);assert(held>0&&calls.refresh>first.refresh,'hold did not remain active '+JSON.stringify({held,calls,first,trace,shots}));
 pointer('pointerup',x,y);step(12);render();await shot(3);assert(depth()<held,'release not relaxing');step(120);render();await shot(4);assert(depth()<.00002,'did not settle');await sleep(560);
 assert(calls.touch===first.touch&&calls.begin===first.begin+1&&calls.release===first.release+1&&calls.reflect===first.reflect+1,'duplicate receipt');
 // wrong pointer must not release, real pointer cancel must.
 pointer('pointerdown',x,y);await sleep(540);const start=calls.release;pointer('pointerup',x,y,2);assert(calls.release===start,'foreign pointer release');pointer('pointercancel',x,y);assert(calls.release===start+1,'cancel did not release');step(120);render();
 // quick tap and double click retain original routes.
 let q={...calls};pointer('pointerdown',x,y);pointer('pointerup',x,y);await sleep(560);assert(calls.touch===q.touch+1&&calls.begin===q.begin,'quick tap corrupted');
 q={...calls};pointer('pointerdown',x,y);pointer('pointerup',x,y);pointer('pointerdown',x,y);pointer('pointerup',x,y);dbl(x,y);await sleep(560);assert(calls.bubble===q.bubble+1&&calls.touch===q.touch&&calls.begin===q.begin,'double tap corrupted');
 // pointer drift cancels, then ordinary native drag path, no delayed touch.
 q={...calls};pointer('pointerdown',x,y);await sleep(540);pointer('pointermove',x+20,y);pointer('pointerup',x+20,y);await sleep(560);assert(calls.release===q.release+1&&calls.drag===q.drag+1&&calls.touch===q.touch,'drag cancellation');
 step(120);render();
 // Own-render occlusion or window departure cancels via existing cursor probe.
 q={...calls};pointer('pointerdown',x,y);await sleep(540);await controls.probe([0.01,0.01]);assert(calls.release===q.release+1,'stationary screen drift');pointer('pointerup',x,y);await sleep(560);assert(calls.touch===q.touch,'canceled hold emitted tap');step(120);render();
  // Test opposite genuine anatomical leaf with an independent visible ray.
 let positive=null;
 for(const [dx,dy] of [[0,4],[0,8],[0,12],[-5,4],[5,4],[-8,8],[8,8],[0,0]]){
  const nx=1-bx+dx/800,ny=by+dy/800;const hit=renderer.pickElasticLeaf(nx,ny);if(!hit)continue;
  const ticket=limiter.beginElasticHold(hit,.65,on.frame.rootYaw??0);if(!ticket)continue;
  step(60);render();const ok=ticket.anchor.side===1&&limiter.refreshElasticHold(ticket,renderer.pickElasticLeaf(nx,ny),on.frame.rootYaw??0);
  limiter.releaseElasticHold(ticket);step(120);render();if(ok){positive={nx,ny,triangle:hit.triangle};break;}
 }
 assert(positive,'no opposite visible stable site '+form);
 let other={...calls};pointer('pointerdown',positive.nx*800,positive.ny*800);await sleep(535);step(20);render();
 assert(on.frame.caudalElastic?.state.presses[0]?.side===1&&depth()>0,'opposite side not genuinely pressed');const positiveDepth=depth();
 window.dispatchEvent(new Event('blur'));assert(calls.release===other.release+1,'blur not released');pointer('pointerup',positive.nx*800,positive.ny*800);step(120);render();await sleep(560);assert(calls.touch===other.touch,'blur generated ledger');
 // Explicit form/epoch/visibility reset releases; no late tap.
 other={...calls};pointer('pointerdown',x,y);await sleep(540);controls.cancelInput();assert(calls.release===other.release+1,'explicit reset did not release');pointer('pointerup',x,y);step(120);render();await sleep(560);assert(calls.touch===other.touch,'reset produced ledger');
 result[form]={positive:{...positive,depthMm:positiveDepth*1000},shots,counts:{...calls},testedTriangle:target.triangle,probes,side:plan.material.side,material:plan.material};
}
renderer.dispose();await fetch('done',{method:'POST',body:JSON.stringify(result)});
}catch(e){await fetch('done',{method:'POST',body:JSON.stringify({error:String(e.stack??e)})});}
