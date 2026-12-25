// Read only the page belonging to the fresh, loopback-only private WebView2 profile.
// Keyboard input uses Aqua's normal edit/switch/finish controls. No app-state mutation.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {boundedCdp} from './owned_capture_transport.mjs';
import {ROUNDED_CONTACT_PHASE_PROFILE,HEEL_CONTACT_PHASE_PROFILE,walkingModelDigest} from '../src/walking_profile.mjs';
const [profile,out,arg,mode]=process.argv.slice(2), observe=Number(arg);
const expectedProfile=process.argv.includes('--expect-mature-heel-support')?HEEL_CONTACT_PHASE_PROFILE:ROUNDED_CONTACT_PHASE_PROFILE;
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const until=async (read,ok,timeout=16000)=>{const end=Date.now()+timeout;let value;while(Date.now()<end){try{value=await read();if(ok(value))return value;}catch{}await delay(120)}throw Error('Timed out: '+JSON.stringify(value));};
const port=await until(async()=>{for(const sub of ['','EBWebView']){try{const s=await fs.readFile(path.join(profile,sub,'DevToolsActivePort'),'utf8');return Number(s.split(/\r?\n/)[0]);}catch{}}},v=>Number.isInteger(v)&&v>0&&v<65536);
const target=await until(()=>fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).then(rows=>rows.find(t=>t.type==='page'&&/^https?:\/\/tauri\.localhost(?=[:/]|$)|^tauri:\/\/localhost(?=[:/]|$)/.test(t.url))),t=>!!t?.webSocketDebuggerUrl);
const addr=new URL(target.webSocketDebuggerUrl);assert.ok(['localhost','127.0.0.1'].includes(addr.hostname)&&Number(addr.port)===port);
const ws=new WebSocket(addr);await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',rej,{once:true})});
let id=0;const pending=new Map();ws.addEventListener('message',({data})=>{const e=JSON.parse(data);const ret=pending.get(e.id);if(!ret)return;pending.delete(e.id);e.error?ret.reject(Error(e.error.message)):ret.resolve(e.result);});
const legacyCall=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
let unexpectedPrivatePause=false;
const localTransport=['--with-local-functions','--with-local-play','--with-local-rest'].includes(mode)?boundedCdp(ws,e=>{
 if(['--with-local-play','--with-local-rest'].includes(mode)&&e.method==='Debugger.paused'){unexpectedPrivatePause=true;localTransport.call('Debugger.resume').catch(()=>{});}
}):null;
const call=localTransport?.call??legacyCall;
const view=async expr=>{const e=await call('Runtime.evaluate',{expression:expr,returnByValue:true});if(e.exceptionDetails)throw Error('Cannot read private app');return e.result.value;};
const read=()=>view("({visible:document.visibilityState, form:localStorage.getItem('aqua.form')||'chibi', editing:document.querySelector('.editor')?.hidden===false, life:document.querySelector('#activity')?.textContent||'', notice:document.querySelector('#notice')?.textContent||'',ready:document.querySelector('#form')?.disabled===false,w:document.querySelector('canvas')?.width,h:document.querySelector('canvas')?.height})");
const key=async (key,code,n)=>{for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:n});};
const capture=async name=>{const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true});const bytes=Buffer.from(shot.data,'base64');assert.ok(bytes.length>15000,'blank WebView capture');await fs.writeFile(path.join(out,name+'.png'),bytes);};
// Ordinary production HTML, no verifier, solver mutation, custom marker or call to the app's input handler.
// The private compositor image records the outcome; world_state is read only to
// distinguish confirmed taps from an unaccepted click. This sends pointer input
// to this WebView's CDP target, not to the owner's system cursor or other windows.
async function observeCheek() {
 const snapshot=async()=>{const r=await call('Runtime.evaluate',{expression:
   "window.__TAURI__.core.invoke('desktop_status').then(s=>({verifying:s.verifying,fixture:s.cheekPhraseCheck,form:localStorage.getItem('aqua.form'),interactions:s.chat.world_state.interactions.slice(),turns:s.chat.messages.length,screen:[innerWidth,innerHeight]}))",
   returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails);return r.result.value;};
 const initial=await snapshot();assert.equal(initial.verifying,false);assert.notEqual(initial.fixture,true);assert.equal(initial.form,'mature');
 assert.deepEqual(initial.interactions,[],'the synthetic profile must start without owner touches');
 const box=await view("(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return [b.left,b.top,b.width,b.height]})()");
 const measure=(name,aim=false)=>JSON.parse(execFileSync(process.env.AQUA_OBSERVER_PYTHON||'python',['-B',fileURLToPath(new URL('ordinary_presence_pixels.py',import.meta.url)),path.join(out,name+'.png'),...(aim?['--aim']:[])],{encoding:'utf8'}));
 const events=[],images={quiet:measure('switched')};const stand=async()=>assert.equal((await read()).life,'站立','competing life activity: the standing free-arm scenario no longer applies');await stand();
 const diagnostic='__aquaIsolatedContactWitness';
 // Observe the browser's own delivery without calling any input or motion handler.
 await view(`(()=>{const key=${JSON.stringify(diagnostic)};window[key]=[];for(const n of ['pointerdown','pointerup','pointercancel','lostpointercapture'])document.addEventListener(n,e=>{const a=window[key];if(a.length<15)a.push({type:n,trusted:e.isTrusted,primary:e.isPrimary,tag:e.target.tagName,x:e.clientX,y:e.clientY,buttons:e.buttons,at:performance.now()});},{capture:true,passive:true});return true})()`);
 // CDP can read the same current, depth-tested public surface used by the real
 // pointer before a tap. It cannot choose the response or manufacture receipts.
 // The test-only logpoint is scoped to this private WebView and never pauses it.
 const marker='if(!pressed){rememberMouse(e);return;}';
 const src=await fs.readFile(new URL('../src/pet_controls.mjs',import.meta.url),'utf8');
 const line=src.split(/\r?\n/).findIndex(v=>v.includes(marker));assert.ok(line>=0);
 await call('Debugger.enable');
 const lookup="(()=>{const z=window.__aquaObservedCheek;if(!z||z.done)return false;z.done=true;z.hits=[];for(let j=-3;j<=3;j++)for(let i=-4;i<=4;i++){const x=z.u+i*.00225,y=z.v+j*.0034;const d=ui.contactDetail({x,y,part:'head'});if(d?.region==='face'&&d.side==='R')z.hits.push({i,j,x,y});}return false})()";
 const observation=await call('Debugger.setBreakpointByUrl',{urlRegex:'pet_controls[.]mjs$',lineNumber:line,condition:lookup});
 async function exposed(spot){
   await view('window.__aquaObservedCheek='+JSON.stringify({u:spot.u,v:spot.v,done:false}));
   // The calibration move has no press, no local actuator and no semantic touch.
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:box[0]+spot.u*box[2],y:box[1]+spot.v*box[3],buttons:0});
   const region=await until(()=>view('window.__aquaObservedCheek'),z=>z?.done,1500),hits=region.hits??[];
   const cells=new Set(hits.map(p=>p.i+','+p.j));
   for(const q of hits){q.near=0;for(let di=-1;di<=1;di++)for(let dj=-1;dj<=1;dj++)q.near+=Number(cells.has((q.i+di)+','+(q.j+dj)));}
   hits.sort((a,b)=>b.near-a.near||Math.hypot(a.i,a.j)-Math.hypot(b.i,b.j));
   assert(hits[0]?.near>=4,'No stable material patch of the chosen cheek is exposed; do not replace it with hair');return hits[0];
 }
 let last=0;
 try{for(let i=0;i<3;i++){
   await delay(Math.max(0,last+2200-Date.now()));
   await stand();await capture('aim');const spot=await exposed(measure('aim',true)),x=box[0]+spot.x*box[2],y=box[1]+spot.y*box[3];
   await delay(Math.max(0,last+2500-Date.now()));
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
   await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
   await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});last=Date.now();
   const seen=await until(snapshot,s=>s.interactions.length===i+1&&s.interactions.every(v=>v==='pet'),1600);
   const accepted=Date.now();events.push({point:[x,y],visibleCheekNeighbors:spot.near,up:last,receipt:accepted,count:seen.interactions.length});
   if(i===0){await delay(155);await capture('after-one-touch');images.one=measure('after-one-touch');}
   if(i===2){await delay(1010);await capture('raised');images.raised=measure('raised');await delay(1450);await capture('returned');images.returned=measure('returned');}
 }}finally{
  await call('Debugger.removeBreakpoint',{breakpointId:observation.breakpointId});await call('Debugger.disable');
  const dom=await view(`window[${JSON.stringify(diagnostic)}]`),ui=await read();
  await fs.writeFile(path.join(out,'ordinary-contact-input.json'),JSON.stringify({dom,ui,box,events,images},null,2));
 }
 const after=await snapshot();assert.equal(after.turns,initial.turns);assert.notEqual(after.fixture,true);
 await fs.writeFile(path.join(out,'ordinary-contact.json'),JSON.stringify({argv:[],input:'Chromium trusted mouse events in the isolated application WebView',box,initial,events,images,after},null,2));
 const neutral=Math.max(images.quiet.handPixels,images.one.handPixels,images.returned.handPixels);
 assert.ok(images.raised.handPixels-neutral>images.quiet.pixels*.00012,
   'Three registered touches alone do not prove the near hand became visible: '+JSON.stringify(images));
}

// Observe the same production binding at its genuine model-load boundary.
// A non-input desktop cannot supply the ordinary system cursor sample, so
// this test deliberately does not synthesize or replace the passive probe.
async function beginQBinding(){
 const diagnostic='__aquaPrivateQBindingWitness';
 const status=async()=>{const r=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('desktop_status').then(s=>({verifying:s.verifying,fixture:s.anatomicalQAffection===true,walking:s.walkingProfile,form:localStorage.getItem('aqua.form')||'chibi'}))",returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails);return r.result.value;};
 const initial=await status();assert.equal(initial.verifying,false);assert.equal(initial.fixture,false);assert.equal(initial.walking,expectedProfile);
 const source=await fs.readFile(new URL('../src/desktop.mjs',import.meta.url),'utf8'),line=source.split(/\r?\n/).findIndex(v=>v.includes('engine.setQAffectionEnabled(qAffectionReady,'));
 assert.ok(line>=0,'actual Q model-binding admission is not in this source');
 await view('window['+JSON.stringify(diagnostic)+']=[]');
 await call('Debugger.enable');
 const condition="(()=>{const a=window["+JSON.stringify(diagnostic)+"];if(!Array.isArray(a)||a.length>=4)return false;const p=desktopPlugins.getRegistry('motion_policy');a.push({next,digest,ready:qAffectionReady,rest:nextRest.emptyArms,ordinary:walking.ordinary,source:walking.modelDigest(next),contactPhase:walking.contactPhase(next),verifying,fixture:previewStatus?.anatomicalQAffection===true,capabilities:p.getMeta('regional_contact').capabilities.slice(),generation:p.generation('regional_contact')});return false})()";
 const breakpoint=await call('Debugger.setBreakpointByUrl',{urlRegex:'desktop[.]mjs$',lineNumber:line,condition});
 return async()=>{
   try{
     const seen=await until(()=>view('window['+JSON.stringify(diagnostic)+']'),rows=>rows?.some(x=>x.next==='chibi')&&rows.some(x=>x.next==='mature'),5000);
     const q=seen.find(x=>x.next==='chibi'),m=seen.find(x=>x.next==='mature'),final=await status();
     const sha='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d';
     assert.equal(q.digest,sha);assert.equal(q.source,sha);assert.equal(q.ready,true);assert.equal(q.rest,true);assert.equal(q.ordinary,true);assert.equal(q.contactPhase,true);assert.equal(q.verifying,false);assert.equal(q.fixture,false);
     assert.equal(m.ready,false);assert.equal(m.verifying,false);assert.equal(m.fixture,false);assert.equal(final.form,'chibi');assert.equal(final.verifying,false);assert.equal(final.fixture,false);
     assert.ok(q.capabilities.includes('contact:groom')&&q.capabilities.includes('contact:free_hand')&&Number.isSafeInteger(q.generation));
     await fs.writeFile(path.join(out,'ordinary-q-binding.json'),JSON.stringify({passed:true,argv:[],scope:'ordinary no-argument exact Q form binding and current registered capabilities, read-only logpoint; no cursor sample, no physical or synthetic rub, no actuator claim',initial,bindings:seen,final},null,2));
   }finally{await call('Debugger.removeBreakpoint',{breakpointId:breakpoint.breakpointId});await call('Debugger.disable');}
 };
}

async function beginQCourtesyBinding(){
 const diagnostic='__aquaOrdinaryCourtesyBindingWitness',key=JSON.stringify(diagnostic);
 // Ordinary read-only allowance, not a recognized hover, policy acquire or
 // synthetic grant. Existing native polling is observed in-place below.
 const status=async()=>{const r=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('desktop_status').then(async s=>({verifying:s.verifying,fixture:s.qCourtesyCandidate===true,anatomical:s.anatomicalTouchLivePath===true,preview:s.ownDeskCandidate===true,ordinaryBody:s.ordinaryBodyPackage===true,walking:s.walkingProfile,form:localStorage.getItem('aqua.form')||'chibi',life:s.chat.world_state.life.display_posture||s.chat.world_state.life.posture,interactions:s.chat.world_state.interactions.slice(),turns:s.chat.messages.length,passiveAvailable:await window.__TAURI__.core.invoke('desktop_passive_attention')}))",returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails);return r.result.value;};
 const initial=await status(),base=()=>initial.verifying===false&&!initial.fixture&&!initial.anatomical&&initial.preview&&initial.ordinaryBody&&initial.walking===expectedProfile&&initial.form==='chibi';
 assert.ok(base(),'exact ordinary no-argument rounded-profile preview required');assert.deepEqual(initial.interactions,[],'private fixture must have no touch ledger');
 await view('window['+key+']={stage:"boot",stages:{},bindings:[],probes:{},activeDraws:0,unexpectedVisits:0}');
 await call('Debugger.enable');const breakpoints=[];
 async function watch(file,marker,condition){
  const source=await fs.readFile(new URL('../src/'+file,import.meta.url),'utf8'),lines=source.split(/\r?\n/),ids=lines.flatMap((v,i)=>v.includes(marker)?[i]:[]);
  assert.equal(ids.length,1,'ambiguous/missing actual observer boundary '+file+': '+marker);
  const r=await call('Debugger.setBreakpointByUrl',{urlRegex:file.replace('.mjs','[.]mjs')+'$',lineNumber:ids[0],condition});
  breakpoints.push(r.breakpointId);
  assert.equal(r.locations.length,1,'require one resolved script on this own WebView '+file);
  const loc=r.locations[0],actual=await call('Debugger.getScriptSource',{scriptId:loc.scriptId});
  assert.ok(actual.scriptSource.split(/\r?\n/)[loc.lineNumber]?.includes(marker),'actual packaged source boundary differs from observer source '+file);
 }
 const probeHead='const o=window['+key+'];if(!o)return false;const p=o.probes[o.stage]??=( {started:0,outside:0,local:0,exception:0,fixture:0,visitRoute:0} );';
 try{
  // The editor DOM is shown synchronously. Observe the native revocation and
  // drained position writer before placing this isolated window at the floor.
  await watch('desktop.mjs','return revoked;',
   '(()=>{const o=window['+key+'];if(!o||o.stage!=="floor-placement")return false;(o.placement??={})[editing?"edit":"release"]={form,epoch:deskModelEpoch,revoked,allowed:lastPermitAllowed,grant,moving:nav.moving(),measured:nav.measured()};return false})()');
  // This executes immediately after enable/reset with the actual loaded rig.
  await watch('desktop.mjs','idleModelBound=nextIdleBound&&',
   '(()=>{const o=window['+key+'];if(!o||o.bindings.length>=8)return false;const r=desktopPlugins.getRegistry("motion_policy");o.bindings.push({next,digest,expected:walking.modelDigest(next),ordinary:walking.ordinary,ordinaryVisits:walking.ordinaryVisits,enabled:typeof courtesyChart==="function",epoch:deskModelEpoch,rest:nextRest.emptyArms,verifying,fixture:previewStatus?.qCourtesyCandidate===true,config:r.getConfig("regional_contact").visit??null,policyEnabled:r.isEnabled("regional_contact"),generation:r.generation("regional_contact"),capabilities:r.getMeta("regional_contact").capabilities.slice(),active:engine.qCourtesyActive()});return false})()');
  // Only the ordinary, successful, owner-matching render of the actual pose:
  // no trace flag, no new draw, no replay/matrix substitute. We sample the
  // submitted pose and existing visual owner receipt, not DWM photon times.
  await watch('desktop.mjs','if(drew===true&&view===renderer&&canvas.isConnected&&floorSitOwner.needsRestoredDraw())',
   '(()=>{const o=window['+key+'];if(!o||drew!==true||view!==renderer||displayPose!==frame||!canvas.isConnected||editing||loading||!active())return false;const p=displayPose,plan=p.activityPlan,r=view.activityDrawReceipt(p),t=performance.now(),s=o.stages[o.stage]??={draws:0,visits:0,samples:[],firstStable:null,lastStable:null,maxStableMs:0,chartTests:0,lastChartAt:0,chart:null,root0:null,rootTravelMm:0,calibratedStep:{draws:0,L:0,R:0,unloaded:0}};'+
   'o.activeDraws++;s.draws++;if(p.routeSupport?.restSupport){const a=s.calibratedStep;a.draws++;if(!p.footContacts?.L?.planted)a.L++;if(!p.footContacts?.R?.planted)a.R++;if(!p.footContacts?.L?.planted&&!p.footContacts?.R?.planted)a.unloaded++;}if(p.qCourtesy||engine.qCourtesyActive()){o.unexpectedVisits++;s.visits++;}'+
   'const stable=p.locomotion==="ground"&&Math.abs(p.rootPosition[1])<=.001&&Math.hypot(...p.rootVelocity)<.001&&["L","R"].every(k=>p.footContacts?.[k]?.planted===true&&Math.abs(p.footContacts[k].y)<.001)&&!p.routeSupport?.active&&!p.tailSupport&&!p.floorSquatReview&&!p.matureFloorRest&&!p.tactile&&currentLife==="idle"&&currentPosture==="idle"&&plan?.status==="selected"&&plan.support==="feet"&&plan.activity==="idle"&&plan.modelEpoch===deskModelEpoch&&r?.plan===plan&&r.object===null;'+
   'if(stable){if(s.firstStable===null){s.firstStable=t;s.root0=p.rootPosition.slice();s.rootTravelMm=0;}s.lastStable=t;s.maxStableMs=Math.max(s.maxStableMs,t-s.firstStable);s.rootTravelMm=Math.max(s.rootTravelMm,1000*Math.hypot(...p.rootPosition.map((v,i)=>v-s.root0[i])));}else {s.firstStable=null;s.chart=null;}'+
   'if(!s.samples.length||t-s.samples.at(-1).at>=180){if(s.samples.length>=26)s.samples.splice(4,1);s.samples.push({at:t,form,epoch:deskModelEpoch,verifying,ordinary:walking.ordinary,ordinaryVisits:walking.ordinaryVisits,enabled:typeof courtesyChart==="function",stable,yaw:p.rootYaw,root:p.rootPosition.slice(),velocity:p.rootVelocity.slice(),feet:p.footContacts,locomotion:p.locomotion,plan:plan?{status:plan.status,activity:plan.activity,support:plan.support,revision:plan.revision,modelEpoch:plan.modelEpoch}:null,receipt:r?{same:r.plan===plan,object:r.object}:null,fixture:previewStatus?.qCourtesyCandidate===true,visible:!document.hidden,active:engine.qCourtesyActive(),marker:!!p.qCourtesy});'+
   'if(stable&&t-s.firstStable>=1200&&form==="chibi"&&courtesyChart&&s.chart?.ready!==true&&t-s.lastChartAt>=250){s.chartTests++;s.lastChartAt=t;s.chart=courtesyChart(p);if(!s.firstChart)s.firstChart={value:s.chart,yaw:p.rootYaw,feet:p.footContacts,root:p.rootPosition.slice()};}}return false})()');
  // No native cursor API is invoked by the observer, and no position is
  // recorded. Local means only that the existing own-window API returned
  // an inside-window sample, never that its point was on the character.
  await watch('pet_controls.mjs',"const point = await cursor.read(()=>ui.verifying ? sample : invoke('desktop_cursor'));",
   '(()=>{'+probeHead+'p.started++;p.fixture+=ui.verifying?1:0;p.visitRoute+=visitEnabled?1:0;return false})()');
  await watch('pet_controls.mjs','if(point!==null&&(!Array.isArray(point)',
   '(()=>{'+probeHead+'if(point===null)p.outside++;else p.local++;return false})()');
  await watch('pet_controls.mjs',"resetPassive('probe-exception');",
   '(()=>{'+probeHead+'p.exception++;return false})()');
 }catch(e){for(const breakpointId of breakpoints)await call('Debugger.removeBreakpoint',{breakpointId}).catch(()=>{});await call('Debugger.disable');throw e;}
 const confirmations=[];
 const readWitness=()=>view('window['+key+']');
 async function observe(stage,form){
  await view('window['+key+'].stage='+JSON.stringify(stage));
  // No pointer into a held position. Pass only a continuous interval of
  // ordinary genuine quiet submissions after each real form transition.
  // Landing from a live walk can still move the body several mm with both
  // feet down. Check the current skirt chart after that motion has settled.
  await until(()=>view('(()=>{const o=window['+key+'],s=o.stages['+JSON.stringify(stage)+'],p=s?.samples?.at(-1);return {quiet:s?.firstStable===null?0:s?.lastStable-s?.firstStable,stable:p?.stable,form:p?.form,chart:s?.chart?.ready===true,probes:o.probes['+JSON.stringify(stage)+']?.started??0}})()'),x=>x?.quiet>=1200&&x.stable&&x.form===form&&(form!=="chibi"||x.chart)&&x.probes>0,11000);
  const seen=await readWitness();
  const s=seen.stages[stage],p=s.samples.at(-1),native=await status();
  const c={stage,form,native,epoch:p.epoch,quietMs:s.lastStable-s.firstStable,draws:s.draws,rootTravelMm:s.rootTravelMm,calibratedStep:s.calibratedStep,visits:s.visits,chart:s.chart,submitted:p,probe:seen.probes[stage]};
  confirmations.push(c);
  assert.ok(native.verifying===false&&!native.fixture&&!native.anatomical&&native.preview&&native.ordinaryBody&&native.walking===initial.walking&&native.form===form&&native.life==='idle'&&native.passiveAvailable===true,'ordinary native conditions not established');
  assert.deepEqual(native.interactions,initial.interactions);assert.equal(native.turns,initial.turns);
  assert.ok(p.ordinary&&p.ordinaryVisits&&p.enabled===(form==='chibi')&&!p.fixture&&!p.verifying&&p.visible&&p.receipt?.same&&p.receipt.object===null);
  assert.equal(s.calibratedStep.unloaded,0,'ground reacquisition must retain at least one supported foot');
  assert.ok(s.rootTravelMm<=2&&s.visits===0&&seen.unexpectedVisits===0&&c.probe.fixture===0&&c.probe.visitRoute>0&&c.probe.outside+c.probe.local+c.probe.exception>0,'ordinary no-input/probe/visit route mismatch');
  if(form==='chibi')assert.ok(s.chart?.ready===true&&s.chart.rootCount===14,'actual submitted Q neutral chart not ready');
  else assert.equal(s.chart,null,'Mature must not have a Q chart');
  return c;
 }
 async function report(error=null){
  const witness=await readWitness().catch(()=>null),final=await status().catch(()=>null);
  let failure=error?String(error):null;
  if(!failure)try{
   const rows=witness.bindings,q=rows.find(x=>x.next==='chibi'),m=rows.find(x=>x.next==='mature');
   const shaQ=walkingModelDigest(expectedProfile,'chibi'),shaM=walkingModelDigest(expectedProfile,'mature');
   assert.ok(q&&m&&rows.length===2&&q.digest===shaQ&&q.expected===shaQ&&m.digest===shaM&&m.expected===shaM&&q.enabled&&q.rest&&!m.enabled&&!m.rest);
   assert.ok(rows.every(x=>x.ordinary&&x.ordinaryVisits&&!x.verifying&&!x.fixture&&x.policyEnabled&&x.config==='courtesy'&&x.capabilities.includes('social:acknowledge_visit')&&Number.isSafeInteger(x.generation)&&!x.active));
   assert.equal(q.generation,m.generation,'read-only policy generation changed during form roundtrip');
   assert.deepEqual(confirmations.map(c=>c.form),['chibi','mature','chibi']);
   assert.ok(confirmations[0].epoch<confirmations[1].epoch&&confirmations[1].epoch<confirmations[2].epoch&&m.epoch===confirmations[1].epoch&&q.epoch===confirmations[2].epoch,'actual model epochs did not retire across switches');
   assert.ok(witness.unexpectedVisits===0&&final.form==='chibi'&&!final.verifying&&!final.fixture&&!final.anatomical&&final.ordinaryBody&&final.walking===initial.walking);
   assert.deepEqual(final.interactions,initial.interactions);assert.equal(final.turns,initial.turns);
  }catch(e){failure=String(e);}
  const output={passed:!failure,argv:[],scope:'Actual ordinary exact Q/M/Q binding, acknowledged editor floor placement and successful owned draw receipt, native passive availability and unchanged registered ordinary probe; no mouse event submitted by observer, no cursor sample replaced, no positive hover or physical OS pointer claim',initial,confirmations,witness,final,...(failure?{failure}:{})};
  await fs.writeFile(path.join(out,'ordinary-q-courtesy-binding.json'),JSON.stringify(output,null,2));
  if(failure&&!error)throw Error(failure);
 }
 async function close(){for(const breakpointId of breakpoints)await call('Debugger.removeBreakpoint',{breakpointId}).catch(()=>{});await call('Debugger.disable').catch(()=>{});}
 async function placement(action){
  if(action==='begin'){await view('window['+key+'].stage="floor-placement"');return;}
  const seen=await until(()=>view('window['+key+'].placement?.['+JSON.stringify(action)+']'),s=>s?.revoked===true&&s.allowed===false&&s.moving===false&&s.form==='chibi'&&Array.isArray(s.measured),6000);
  return seen;
 }
 return {observe,report,close,placement};
}


// The ordinary no-argument entry cannot inject Win32's held-button state
// on a non-input desktop. This uses the real shared native positioning chart
// while editing, and Chromium's actual F2/scale/form keys. The existing
// private editor probe separately exercises Win32 drag and pass-through.

async function observeLocalStroll(form, position) {
 const folder=path.join(out,'ordinary-stroll-'+form);await fs.mkdir(folder);
 const report=path.join(folder,'report.json'),K=JSON.stringify('__aquaOrdinaryStrollWitness');
 const source=await fs.readFile(new URL('../src/desktop.mjs',import.meta.url),'utf8');
 const anchor='dragBody.normalDraw(displayPose,view,canvas,form);const plan=displayPose.activityPlan;';
 const line=source.split(/\r?\n/).findIndex(v=>v.includes(anchor));
 assert.ok(line>=0&&source.split(anchor).length===2,'one actual ordinary draw point');
 const status=async()=>{
   const x=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('desktop_status').then(s=>({walking:s.walkingProfile,verifying:s.verifying,form:localStorage.getItem('aqua.form'),life:s.chat.world_state.life}))",returnByValue:true,awaitPromise:true});
   assert.ok(!x.exceptionDetails);return x.result.value;
 };
 const sampler=spawn(process.env.AQUA_OBSERVER_PYTHON,['-u',fileURLToPath(new URL('./ordinary_presence_host.py',import.meta.url)),'--stream-owned-shell'],{stdio:['pipe','pipe','pipe'],windowsHide:true});
 const rl=createInterface({input:sampler.stdout});let pendingSample=null,samplerError='',samplerDone=false;
 sampler.stderr.on('data',d=>{samplerError=(samplerError+d).slice(-3000)});
 const samplerExit=new Promise(resolve=>sampler.once('close',resolve));
 sampler.on('error',e=>{samplerDone=true;pendingSample?.reject(e);pendingSample=null;});
 sampler.on('close',()=>{samplerDone=true;pendingSample?.reject(Error('Own HWND sampler exited: '+samplerError));pendingSample=null;});
 sampler.stdin.on('error',e=>{pendingSample?.reject(e);pendingSample=null;});
 rl.on('line',s=>{const p=pendingSample;if(!p)return;pendingSample=null;try{p.resolve(JSON.parse(s))}catch(e){p.reject(e)}});
 const native=()=>new Promise((resolve,reject)=>{
   if(samplerDone||pendingSample)return reject(Error('Own HWND sampler unavailable or busy'));
   const timer=setTimeout(()=>{pendingSample=null;reject(Error('Own HWND sample timed out'));},2500);
   pendingSample={resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}};
   sampler.stdin.write('sample\n');
 });
 const getLatest=()=>view('window['+K+'].draws.at(-1)||null'),records=()=>view('window['+K+'].draws');
 const wall=()=>performance.timeOrigin+performance.now(),frames=[],buttons=[];
 let breakpoint,initial,accepted,finished,positionStart,positionEnd,clickMs,error=null;
 const save=async()=>{
   let draws=[];try{draws=await records();}catch{}
   await fs.writeFile(report,JSON.stringify({argv:[],scope:'Ordinary zero-argument own WebView and real HWND. Original public buttons activated without changing hidden state, invoking posture directly or injecting solver state. Client captures bracketed by actual own HWND reads, not per-frame DWM presentation identity.',form,initial,accepted,finished,positionStart,positionEnd,clickMs,buttons,frames,draws,error,passed:!error&&!!finished},null,2));
   return draws;
 };
 const activate=async selector=>{
   const target=JSON.stringify(selector);
   const info=await view('(()=>{const e=document.querySelector('+target+');if(!e||e.tagName!=="BUTTON"||e.disabled)return null;const r=e.getBoundingClientRect();return {visible:r.width>0&&r.height>0&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e,x:r.x+r.width/2,y:r.y+r.height/2,text:e.textContent};})()');
   assert.ok(info,'ordinary action button unavailable '+selector);
   if(info.visible){
     await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:info.x,y:info.y,buttons:0});
     await call('Input.dispatchMouseEvent',{type:'mousePressed',x:info.x,y:info.y,button:'left',buttons:1,clickCount:1});
     await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:info.x,y:info.y,button:'left',buttons:0,clickCount:1});
     buttons.push({selector,mode:'Chromium trusted ordinary visible button',at:wall()});
   }else{
     // Native hover opens the toolbar only on a native pointer sample.
     // On this non-input desk do not move/read the owner's physical
     // cursor or unhide the DOM. Activate the original button/listener.
     await view('(()=>{document.querySelector('+target+').click();return true})()');
     buttons.push({selector,mode:'ordinary DOM button activation (native hover not exercised)',at:wall()});
   }
 };
 const sample=async()=>{
   const a=await native(),start=wall();
   const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true});
   const end=wall(),b=await native(),raw=Buffer.from(shot.data,'base64');
   assert.ok(raw.length>15000&&raw.readUInt32BE(0)===0x89504e47,'blank/non-PNG ordinary capture');
   const file='frame-'+String(frames.length).padStart(3,'0')+'.png';
   await fs.writeFile(path.join(folder,file),raw);
   frames.push({file,captureStartMs:start,captureEndMs:end,captureMidMs:(start+end)/2,nativeBefore:a,nativeAfter:b,pngSize:[raw.readUInt32BE(16),raw.readUInt32BE(20)]});
 };
 try{
   initial=await status();assert.equal(initial.verifying,false);assert.equal(initial.walking,expectedProfile);assert.equal(initial.form,form);
   await view('window['+K+']={draws:[]}');await call('Debugger.enable');
   const cond="(()=>{const o=window["+K+"];if(!o||o.draws.length>=3000)return false;const p=displayPose,rs=p.routeSupport,stamp=performance.timeOrigin+performance.now(),edge=[stroll,nav.moving(),nav.arrived(),rs?.phase,rs?.failed].join('|');if(stamp-(o.lastAt??0)<1000/30&&edge===o.lastEdge)return false;o.lastAt=stamp;o.lastEdge=edge;const feet=p.footContacts;o.draws.push({serial:o.draws.length,at:stamp,form,active:!!active(),verifying,admitted:walking.contactPhase(form),permit:lastPermitAllowed,stroll,moving:nav.moving(),arrived:nav.arrived(),revision:nav.revision(),ownerEpoch:deskModelEpoch,posture:currentPosture,life:currentLife,root:p.rootPosition,yaw:p.rootYaw,locomotion:p.locomotion,feet:{L:feet?.L,R:feet?.R},phase:p.phaseMotion?.mode??null,sourceSwing:!!rs?.plannedSwing?.phaseArc,routeActive:!!rs?.active,routePhase:rs?.phase??null,handoffReady:rs?.handoffReady??null,failed:!!rs?.failed,pixelSpan:nav.physicalTravelPx(),settled:rs?.settled===true,supportLine:nav.supportLine(),measured:nav.measured(),desired:nav.presentedWindowPoint(p)});return false})()";
   const bp=await call('Debugger.setBreakpointByUrl',{urlRegex:'desktop[.]mjs$',lineNumber:line,condition:cond});breakpoint=bp.breakpointId;
   assert.equal(bp.locations.length,1,'ordinary packaged draw source mismatch');
   const loc=bp.locations[0],src=await call('Debugger.getScriptSource',{scriptId:loc.scriptId});assert.ok(src.scriptSource.split(/\r?\n/)[loc.lineNumber]?.includes(anchor));
   positionStart=await position(null);assert.ok(positionStart[1]>.10&&positionStart[1]<.9,'must exercise actual non-bottom y');
   const ready=d=>d?.active&&d.verifying===false&&d.admitted&&d.permit&&!d.moving&&d.form===form&&d.posture==='idle'&&d.life==='idle'&&d.locomotion==='ground'&&Math.abs(d.supportLine-positionStart[1])<.002&&d.feet.L?.planted&&d.feet.R?.planted;
   const startDraw=await until(getLatest,ready,5000);const span=startDraw.pixelSpan;assert.ok(Number.isInteger(span)&&span>0,'native physical travel unavailable');
   await sample();clickMs=wall();await activate('[data-action=actions]');
   assert.ok(await view("document.querySelector('[data-action=actions]').getAttribute('aria-expanded')==='true'&&!document.querySelector('#actions').hidden"),'ordinary action submenu did not open');
   await activate('[data-posture=stroll]');
   let stoppedAt=null,started=false;
   // Native ACKs and client screenshots consume wall time, not solver dt.
   // Budget from the exact requested physical route, not an assumed 12s
   // room for every scale; still require actual contact-owner settlement.
   let ends=wall()+12000;
   const accept=until(status,s=>s.life.motion_source==='manual'&&s.life.motion,3500).then(s=>{
     accepted=s;const pixels=Math.abs(s.life.motion.point[0]-positionStart[0])*span;
     ends=clickMs+Math.min(35000,Math.max(12000,5000+pixels*25));
   }).catch(e=>{error=String(e);});
   while(wall()<ends&&frames.length<540){
     const t=wall();await sample();const d=await getLatest();
     if(d?.stroll!=null&&d.moving)started=true;
     if(started&&d?.stroll==null&&!d?.moving&&d?.locomotion==='ground'&&d?.feet.L?.planted&&d?.feet.R?.planted)stoppedAt??=wall();
     else stoppedAt=null;
     if(stoppedAt!=null&&wall()-stoppedAt>=650)break;
     await delay(Math.max(0,1000/15-(wall()-t)));
   }
   await accept;assert.ok(accepted&&started&&stoppedAt!==null,'Ordinary menu route did not start and settle '+String(error||''));
   positionEnd=await position(null);finished=await status();
   const goal=accepted.life.motion.point,receipt=finished.life.recent_motion?.at(-1);
   assert.ok(receipt&&receipt.outcome==='arrived'&&Math.hypot(receipt.target[0]-goal[0],receipt.target[1]-goal[1])<1e-7,'Actual ordinary motion receipt not arrived');
   assert.ok(Math.abs(positionEnd[0]-goal[0])*span<=1+1e-8,'Native final target farther than one actual pixel');
   assert.ok(Math.abs(goal[1]-positionStart[1])<1e-7,'Ordinary stroll chose another height');
   assert.ok(Math.abs(positionEnd[1]-positionStart[1])<1e-7&&Math.abs(positionEnd[0]-positionStart[0])>=.065,'Actual HWND did not complete a lateral stroll at its own height');
   const nativeY=frames[0].nativeBefore.client[1],ys=frames.flatMap(f=>[f.nativeBefore.client[1],f.nativeAfter.client[1]]);
   assert.ok(ys.every(y=>Math.abs(y-nativeY)<=1),'Actual native client wandered vertically during a ground stroll');
   const draws=await records(),moving=draws.filter(d=>d.moving&&d.stroll!=null);
   assert.ok(draws.some(d=>d.stroll===accepted.life.revision&&d.settled&&d.feet.L?.planted&&d.feet.R?.planted),'The actual submitted contact owner did not settle');
   assert.ok(moving.length>12&&moving.every(d=>d.locomotion==='ground'),'Actual ordinary submitted walk became airborne');
   const swings=moving.filter(d=>d.phase==='swing'&&d.sourceSwing);
   assert.ok(swings.some(d=>!d.feet.L?.planted&&d.feet.R?.planted)&&swings.some(d=>d.feet.L?.planted&&!d.feet.R?.planted),'Actual source did not submit alternating support feet');
 }catch(e){error=String(e);throw e;}finally{
   try{await save();}finally{
     if(breakpoint)await call('Debugger.removeBreakpoint',{breakpointId:breakpoint}).catch(()=>{});
     await call('Debugger.disable').catch(()=>{});
     rl.close();sampler.stdin.end();
     await Promise.race([samplerExit,delay(2000)]);if(!samplerDone)sampler.kill();
   }
 }
 return {form,positionStart,positionEnd,frames:frames.length,report:'ordinary-stroll-'+form+'/report.json'};
}

async function observeWindowLayout(start) {
 const localStroll=process.argv.includes('--with-local-stroll'),walks=[];
 const rows=[];
 const shell=()=>JSON.parse(execFileSync(process.env.AQUA_OBSERVER_PYTHON,[fileURLToPath(new URL('./ordinary_presence_host.py',import.meta.url)),'--read-owned-shell'],{encoding:'utf8',timeout:2500}));
 const layout=()=>view(`(()=>{const e=document.querySelector('.editor'),b=e.getBoundingClientRect();return {form:localStorage.getItem('aqua.form'),q:localStorage.getItem('aqua.scale.chibi'),m:localStorage.getItem('aqua.scale.mature'),label:document.querySelector('#form').textContent,percent:parseInt(document.querySelector('.percent').textContent),rect:[b.left,b.top,b.right,b.bottom],w:innerWidth,h:innerHeight,dpr:devicePixelRatio,editing:!e.hidden}})()`);
 const position=async target=>{const x=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('window_location',"+JSON.stringify({target,stroll:null})+")",returnByValue:true,awaitPromise:true});assert.ok(!x.exceptionDetails);return x.result.value;};
 const snap=async(name,expected,edge=null)=>{
   const v=await layout(),native=shell(),location=await position(null);
   const screenRect=v.rect.map((n,i)=>native.client[i%2]+n*v.dpr);
   await capture(name);const borderAttribute=native.dwmBorder===0xfffffffe?'suppressed':native.dwmBorder===null?'unavailable':'not-suppressed';const row={name,...v,native,location,screenRect,borderAttribute};rows.push(row);
   await fs.writeFile(path.join(out,'ordinary-window-layout.json'),JSON.stringify({argv:[],complete:false,rows},null,2));
   assert.equal(v.form,expected);assert.equal(v.label,expected==='chibi'?'Q 版':'常规版');
   assert.equal(native.maximized,false);
   assert.ok(native.nonClientFrameless===true&&native.nonClientMask===0&&native.nonClientExMask===0,'actual main HWND restored a forbidden caption/edge style');
   assert.equal(native.topmost,true,'main topmost style was lost');
   if(native.dwmBorder!==null)assert.equal(native.dwmBorder,0xfffffffe,'supported DWM border attribute was not suppressed');
   // This private desktop is not an active-compositor screen capture, even on supported DWM.
   assert.ok(Math.abs(v.w*v.dpr-native.client[2])<3&&Math.abs(v.h*v.dpr-native.client[3])<3,'native/WebView raster mismatch');
   if(v.editing)assert.ok(screenRect.every((n,i)=>i<2?n>=native.work[i]-3:n<=native.work[i]+3),'visible edit controls clipped by workspace');
   if(edge==='left')assert.ok(location[0]<.005&&(native.work[0]!==native.monitor[0]?native.outer[0]>=native.work[0]:native.outer[0]<native.work[0]),'left limit ignores content or taskbar');
   if(edge==='right')assert.ok(location[0]>.995&&(native.work[2]!==native.monitor[2]?native.outer[2]<=native.work[2]:native.outer[2]>native.work[2]),'right limit ignores content or taskbar');
   return row;
 };
 const edit=async()=>{await key('F2','F2',113);await until(read,x=>x.editing);};
 const done=async()=>{await key('Escape','Escape',27);await until(read,x=>!x.editing);await delay(220);};
 const toggle=async form=>{await key('f','KeyF',70);await until(read,x=>x.ready&&x.form===form&&x.editing,15000);};
 const grow=async()=>{const n=(await layout()).percent;await key('=','Equal',187);await until(layout,x=>x.percent!==n,2500);};
 await edit();const q0=await snap('Q-default-edit','chibi');
 await grow();const q1=await snap('Q-custom-edit','chibi');assert.ok(q1.percent>q0.percent);
 await position([0,.35]);await snap('Q-left-edit','chibi','left');await done();
 await capture('opened');
 if(localStroll)walks.push(await observeLocalStroll('chibi',position));
 await edit();await toggle('mature');const m0=await snap('M-default-edit','mature');
 // The same physical scale policy is not a fixed host rectangle. Inspect the
 // original normal-size PNGs too; the explicit visible rectangle is not a
 // substitute for the actual artwork size.
 assert.ok(m0.h>q1.h*1.12,'Mature did not acquire its own taller client');
 assert.equal(Math.round(Number(m0.q)),q1.percent,'Q persisted preference changed on form switch');
 await grow();const m1=await snap('M-custom-edit','mature');assert.ok(m1.percent>m0.percent);
 await position([1,localStroll?.57:.35]);await snap('M-right-edit','mature','right');await done();
 await capture('switched');
 if(localStroll)walks.push(await observeLocalStroll('mature',position));
 await edit();await toggle('chibi');const back=await snap('Q-returned-edit','chibi');
 assert.equal(back.percent,q1.percent);assert.ok(Math.abs(back.h-q1.h)<=1);assert.equal(back.m,m1.m);await done();
 await capture('settled');
 const result={scope:'Real zero-argument ordinary model switch/size/visible edit, explicit private placement by shared native chart; no actual OS pointer injection, no DWM desktop screenshot claim',argv:[],complete:true,rows,walks,borderAttribute:rows.every(r=>r.borderAttribute==='suppressed')?'suppressed':'unverified',compositedDesktopBlackBorder:'unverified'};
 await fs.writeFile(path.join(out,'ordinary-window-layout.json'),JSON.stringify(result,null,2));
 await fs.writeFile(path.join(out,'ordinary.json'),JSON.stringify({scope:result.scope,observations:[start,...rows]},null,2));
 return result;
}

async function observeFormRecovery(start){
 const K=JSON.stringify('__aquaOrdinaryFormRecovery'),points=[],rows=[],py=process.env.AQUA_OBSERVER_PYTHON;
 const host=fileURLToPath(new URL('./ordinary_presence_host.py',import.meta.url));
 const file=action=>JSON.parse(execFileSync(py,[host,`--${action}-own-mature`],{encoding:'utf8',timeout:5000}));
 const shell=()=>JSON.parse(execFileSync(py,[host,'--read-owned-shell'],{encoding:'utf8',timeout:2500}));
 const state=async()=>{const r=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('desktop_status').then(s=>({verifying:s.verifying,ordinary:s.ordinaryBodyPackage,walking:s.walkingProfile,nativeForm:s.chat.world_state.form,life:s.chat.world_state.life,ledger:s.chat.world_state.interactions,turns:s.chat.messages.length}))",returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails);return r.result.value;};
 const witness=()=>view(`(()=>{const o=window[${K}];return {stage:o.stage,attempts:o.attempts,commits:o.commits,bindings:o.bindings,permissions:o.permissions,draws:o.draws}})()`);
 const phase=stage=>view(`window[${K}].stage=${JSON.stringify(stage)}`);
 const report={argv:[],scope:'Actual ordinary TrialOnly model failure/recovery, normal UI keyboard on own non-input WebView; native command replies observed in-place, no product fixture or native desktop pointer',rows};
 const measure=async(name)=>{const ui=await read(),native=shell(),status=await state();const r={name,ui,native,status};rows.push(r);return r;};
 const ordinary=s=>s?.verifying===false&&s.ordinary===true&&s.walking===expectedProfile;
 const freshDraw=async(stage,form,epoch=null)=>{
  return until(async()=>{const w=await witness(),a=w.draws.filter(d=>d.stage===stage&&d.form===form&&(epoch===null||d.epoch===epoch));return a.slice(a.findLastIndex(d=>!d.active||d.editing||d.loading||d.moving)+1);},a=>a.length>=3&&a.at(-1).at-a[0].at>=160&&a.at(-1).timestamp>a[0].timestamp&&a.every(d=>d.active&&!d.editing&&!d.loading&&!d.moving),12000);
 };
 const settleEdit=async()=>{await key('F2','F2',113);await until(read,x=>x.editing&&x.ready);await until(async()=>{const w=await witness();return w.permissions.at(-1);},v=>v?.stage&&v.body.allowed===false&&v.body.visible===false,4000);};
 async function watch(marker,body){
  const source=await fs.readFile(new URL('../src/desktop.mjs',import.meta.url),'utf8'),lines=source.split(/\r?\n/),indices=lines.flatMap((l,i)=>l.includes(marker)?[i]:[]);assert.equal(indices.length,1,'missing/ambiguous ordinary recovery witness '+marker);
  const r=await call('Debugger.setBreakpointByUrl',{urlRegex:'desktop[.]mjs$',lineNumber:indices[0],condition:`(()=>{const o=window[${K}];if(!o)return false;${body};return false})()`});points.push(r.breakpointId);
  assert.equal(r.locations.length,1,'expected exactly one actual packaged observer line');const loc=r.locations[0],actual=await call('Debugger.getScriptSource',{scriptId:loc.scriptId});assert.ok(actual.scriptSource.split(/\r?\n/)[loc.lineNumber]?.includes(marker),'actual packaged source differs from observer '+marker);
 }
 let error=null,hidden=false;
 try{
  assert.equal(start.form,'chibi');const initial=await state();report.initial=initial;assert.ok(ordinary(initial)&&initial.nativeForm==='q');
  await view(`window[${K}]={stage:'initial',attempts:[],commits:[],bindings:[],permissions:[],draws:[],ids:new WeakMap(),nextId:0,lastAt:0}`);await call('Debugger.enable');
  await watch("const raw = await invoke('avatar_asset'",`if(o.attempts.length<12)o.attempts.push({stage:o.stage,next,epoch:nextEpoch,recovering,at:performance.now()})`);
  // After the actual native avatar_form response; native epoch accepted as a
  // successful command, not inferred from mutable DOM labels or old renderer.
  await watch('if (stroll != null && life.motion)',`if(o.commits.length<12)o.commits.push({stage:o.stage,next,epoch:nextEpoch,recovering,digest,lifeRevision:life.revision,at:performance.now()})`);
  await watch('engine.setQAffectionEnabled(qAffectionReady,',`if(o.bindings.length<12)o.bindings.push({stage:o.stage,next,epoch:deskModelEpoch,recovering,digest,ready:walkingRigReady,at:performance.now()})`);
  // Read only the real desktop_control request body and returned native grant
  // at existing acceptance. Ordinary status deliberately does not expose the
  // verification-only walkOwnerControl and combinedQDeskLoad fields.
  await watch('accept(value){grant=value;',`if(o.permissions.length<40)o.permissions.push({stage:o.stage,grant:value,body:{visible:body.visible,allowed:body.allowed},at:performance.now()})`);
  await watch('if(drew===true&&view===renderer&&canvas.isConnected&&floorSitOwner.needsRestoredDraw())',`const at=performance.now();if(drew!==true||view!==renderer||!canvas.isConnected||!active()||at-o.lastAt<90||o.draws.length>=160)return false;o.lastAt=at;for(const x of [view,canvas])if(!o.ids.has(x))o.ids.set(x,++o.nextId);o.draws.push({stage:o.stage,form,epoch:deskModelEpoch,grant,allowed:lastPermitAllowed,view:o.ids.get(view),canvas:o.ids.get(canvas),at,timestamp:displayPose.timestampMs,active:!!active(),editing,loading,moving:nav.moving(),ready:walkingRigReady})`);
  const initialDraws=await freshDraw('initial','chibi');const q0=initialDraws.at(-1);assert.ok(q0.ready&&Number.isSafeInteger(q0.epoch)&&q0.epoch>0);await capture('initial-Q');
  await phase('edit-before');await settleEdit();const before=await measure('initial-Q-edit');
  // Move only the exact already launched TrialOnly candidate's sealed M file.
  // The Python parent independently restores it even when this observer fails.
  report.hiddenFile=file('hide');hidden=true;assert.equal(report.hiddenFile.missing,true);
  await phase('missing');await key('f','KeyF',70);
  const recovery=await until(witness,w=>w.bindings.some(b=>b.stage==='missing'&&b.next==='chibi'&&b.recovering&&b.ready),15000);
  await until(read,x=>x.ready&&x.editing&&x.form==='chibi'&&x.notice.includes('已恢复原形态'),4000);
  const missing=recovery.attempts.filter(x=>x.stage==='missing'),committed=recovery.commits.filter(x=>x.stage==='missing');
  assert.deepEqual(missing.map(x=>[x.next,x.recovering]),[['mature',false],['chibi',true]]);
  assert.ok(q0.epoch<missing[0].epoch&&missing[0].epoch<missing[1].epoch);
  assert.equal(committed.length,1);assert.equal(committed[0].next,'chibi');assert.equal(committed[0].epoch,missing[1].epoch);assert.equal(committed[0].digest,walkingModelDigest(expectedProfile,'chibi'));
  assert.ok(recovery.permissions.filter(x=>x.stage==='missing').length>=2,'actual native revocation acknowledgements missing');assert.ok(recovery.permissions.filter(x=>x.stage==='missing').every(x=>!x.body.allowed&&!x.body.visible&&Number.isSafeInteger(x.grant)&&x.grant>q0.grant),'old permission survived failed form attempt');
  const after=await measure('recovered-Q-edit');assert.ok(ordinary(after.status)&&after.status.nativeForm==='q');
  assert.equal(after.native.dpi,before.native.dpi);assert.deepEqual(after.native.work,before.native.work);assert.ok(after.native.client.every((v,i)=>Math.abs(v-before.native.client[i])<=1),'failed switch moved/resized actual HWND');
  assert.equal(after.ui.w,before.ui.w);assert.equal(after.ui.h,before.ui.h);
  // Explicit editor release is a fresh user action, not automatic old-grant
  // restoration. It allows the recovered ordinary renderer to submit frames.
  await phase('release-recovery');await key('Escape','Escape',27);await until(read,x=>!x.editing);const q=await freshDraw('release-recovery','chibi',missing[1].epoch);const q1=q.at(-1);assert.notEqual(q1.view,q0.view);assert.notEqual(q1.canvas,q0.canvas);assert.ok(q1.ready&&q1.grant>q0.grant);await capture('recovered-Q');
  await measure('recovered-Q-live');
  report.restoredFile=file('restore');hidden=false;assert.equal(report.restoredFile.missing,false);assert.equal(report.restoredFile.sha256,report.hiddenFile.sha256);
  await phase('edit-retry');await settleEdit();await phase('retry');await key('f','KeyF',70);await until(read,x=>x.ready&&x.form==='mature'&&x.editing,15000);
  const retry=await until(witness,w=>w.bindings.some(b=>b.stage==='retry'&&b.next==='mature'&&!b.recovering&&b.ready),4000),attempt=retry.attempts.filter(a=>a.stage==='retry'),m=retry.commits.filter(a=>a.stage==='retry');
  assert.equal(attempt.length,1);assert.equal(m.length,1);assert.equal(m[0].epoch,attempt[0].epoch);assert.ok(m[0].epoch>q1.epoch);assert.equal(m[0].digest,walkingModelDigest(expectedProfile,'mature'));
  const mature=await measure('restored-M-edit');assert.ok(ordinary(mature.status)&&mature.status.nativeForm==='mature');
  await phase('release-mature');await key('Escape','Escape',27);await until(read,x=>!x.editing);const mDraw=await freshDraw('release-mature','mature',m[0].epoch);assert.notEqual(mDraw.at(-1).view,q1.view);await capture('restored-M');const final=await measure('restored-M-live');assert.ok(ordinary(final.status)&&final.status.nativeForm==='mature');assert.deepEqual(final.status.ledger,initial.ledger);assert.equal(final.status.turns,initial.turns);report.passed=true;
 }catch(e){error=String(e);throw e;}finally{
  try{if(hidden)report.restoredFile=file('restore');}finally{
   report.witness=await witness().catch(()=>null);report.failure=error;await fs.writeFile(path.join(out,'ordinary-form-recovery.json'),JSON.stringify(report,null,2));
   for(const breakpointId of points)await call('Debugger.removeBreakpoint',{breakpointId}).catch(()=>{});await call('Debugger.disable').catch(()=>{});
  }
 }
}

async function observeSkinContactBinding(start){
 const rollback=process.argv.includes('--skin-rollback'),argv=['--figure-finish=skin-contact',...(rollback?['--full-rate']:[])],K=JSON.stringify('__aquaOrdinarySkinContactBinding'),bp=[],forms=[];
 const idleProfile=expectedProfile===HEEL_CONTACT_PHASE_PROFILE?'qm-quiet-30hz-mature-heel-support':'qm-quiet-30hz-mature-rounded';
 const status=async()=>{const q=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('desktop_status').then(s=>({verifying:s.verifying,observer:s.idlePackageObserver===true,ordinary:s.ordinaryBodyPackage,walking:s.walkingProfile,finish:s.figureFinish,idleProfile:s.idleProfile??null,nativeForm:s.chat.world_state.form}))",returnByValue:true,awaitPromise:true});assert.ok(!q.exceptionDetails);return q.result.value;};
 const needStatus=(s,form)=>assert.ok(s.verifying===false&&!s.observer&&s.ordinary===true&&s.walking===expectedProfile&&s.finish==='skin-contact'&&s.idleProfile===(rollback?null:idleProfile)&&s.nativeForm===(form==='chibi'?'q':form),'ordinary exact user flag qualification '+JSON.stringify(s));
 async function watch(marker,body){const source=await fs.readFile(new URL('../src/desktop.mjs',import.meta.url),'utf8'),lines=source.split(/\r?\n/),ids=lines.flatMap((l,i)=>l.includes(marker)?[i]:[]);assert.equal(ids.length,1);const r=await call('Debugger.setBreakpointByUrl',{urlRegex:'desktop[.]mjs$',lineNumber:ids[0],condition:`(()=>{const o=window[${K}];if(!o)return false;${body};return false})()`});bp.push(r.breakpointId);assert.equal(r.locations.length,1);const loc=r.locations[0],actual=await call('Debugger.getScriptSource',{scriptId:loc.scriptId});assert.ok(actual.scriptSource.split(/\r?\n/)[loc.lineNumber]?.includes(marker));}
 const observe=async form=>{
  const a=await until(()=>view(`window[${K}].draws.filter(d=>d.form===${JSON.stringify(form)})`),r=>r.length>=2&&r.at(-1).timestamp>r[0].timestamp,8000),d=a.at(-1),s=await status();needStatus(s,form);
  assert.ok(d.ordinary&&d.visits&&d.contactPhase&&d.figureFinish==='skin-contact'&&d.modelBound===!rollback&&d.idleEnabled===!rollback&&d.courtesy===(form==='chibi')&&d.cranial&&d.source===walkingModelDigest(expectedProfile,form));
  forms.push({form,native:s,draws:a.length,submitted:d});await capture(form==='chibi'?'skin-Q':'skin-M');return d;
 };
 let failure=null;
 try{
  assert.equal(start.form,'chibi');needStatus(await status(),'chibi');await view(`window[${K}]={draws:[],bindings:[],lastAt:0}`);await call('Debugger.enable');
  await watch('engine.setQAffectionEnabled(qAffectionReady,',`if(o.bindings.length<4)o.bindings.push({next,digest,epoch:deskModelEpoch,qAffectionReady})`);
  await watch('if(drew===true&&view===renderer&&canvas.isConnected&&floorSitOwner.needsRestoredDraw())',`const t=performance.now();if(drew!==true||view!==renderer||!canvas.isConnected||!active()||t-o.lastAt<120||o.draws.length>=80)return false;o.lastAt=t;o.draws.push({form,epoch:deskModelEpoch,timestamp:displayPose.timestampMs,figureFinish:view.figureFinish,ordinary:walking.ordinary,visits:walking.ordinaryVisits,contactPhase:walking.contactPhase(form),modelBound:idleModelBound,idleEnabled:ordinaryIdleProfile,courtesy:typeof courtesyChart==='function',cranial:modelDynamics.cranial,source:form==='chibi'?rearHairReceipt().sourceSha256:o.bindings.findLast(b=>b.next===form&&b.epoch===deskModelEpoch)?.digest})`);
  const q=await observe('chibi');await key('F2','F2',113);await until(read,x=>x.editing);await key('f','KeyF',70);await until(read,x=>x.ready&&x.form==='mature'&&x.editing,15000);await key('Escape','Escape',27);await until(read,x=>!x.editing);const m=await observe('mature');assert.ok(m.epoch>q.epoch);
 }catch(e){failure=String(e);throw e;}finally{
  await fs.writeFile(path.join(out,'ordinary-skin-contact-binding.json'),JSON.stringify({argv,forms,passed:!failure,failure,scope:'Real ordinary user flags, own actual successful submitted form draws and native status; not 30Hz timing or physical input'},null,2));for(const breakpointId of bp)await call('Debugger.removeBreakpoint',{breakpointId}).catch(()=>{});await call('Debugger.disable').catch(()=>{});
 }
}

let courtesyWitness=null;
try{
 await call('Page.enable');const start=await until(read,x=>x?.ready&&x.life&&x.visible==='visible'&&x.w>100&&x.h>100,28000);
 assert.notEqual(start.life,'小憩','Opening the ordinary companion restored a legacy unattended nap');
 const rows=[{t:0,...start}];
 if(['--with-local-functions','--with-local-play','--with-local-rest'].includes(mode)){const {observeOrdinaryLocalFunctions}=await import('./ordinary_local_functions.mjs');await observeOrdinaryLocalFunctions({mainTransport:localTransport,mainTarget:target,port,out,playOnly:mode==='--with-local-play',restOnly:mode==='--with-local-rest',matureReadingOnly:process.argv.includes('--mature-reading-only'),validTiming:()=>!unexpectedPrivatePause});}
 else if(mode==='--with-skin-contact-binding'){await observeSkinContactBinding(start);process.exitCode=0;}
 else if(mode==='--with-form-recovery'){await observeFormRecovery(start);process.exitCode=0;}
 else if(mode==='--with-window-layout'){await observeWindowLayout(start);process.exitCode=0;}else{
 const qBinding=mode==='--with-q-binding'?await beginQBinding():null;
 if(mode==='--with-q-courtesy-binding')courtesyWitness=await beginQCourtesyBinding();
 if(qBinding||courtesyWitness)assert.equal(start.form,'chibi','fresh ordinary Q should be initial form');
 // The ordinary companion may legitimately start mid-air. The near-hand
 // response requires both feet: place this private window at its actual work
 // area floor, then let the normal edit/form transition measure that position.
 if(mode==='--with-cheek-response'||courtesyWitness){
   const position=async target=>{const c=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('window_location',"+JSON.stringify({target,stroll:null})+")",returnByValue:true,awaitPromise:true});assert.ok(!c.exceptionDetails);return c.result.value;};
   const original=await position(null);
   if(courtesyWitness){await courtesyWitness.placement('begin');await key('F2','F2',113);await until(read,x=>x.editing);await courtesyWitness.placement('edit');}
   await position([.5,1]);const at=await position(null);assert.ok(at[1]>.985,'private companion could not reach the real screen floor');rows[0].workspace={original,at};
   if(courtesyWitness){
    await key('Escape','Escape',27);await until(read,x=>!x.editing);const release=await courtesyWitness.placement('release'),after=await position(null);
    assert.ok(release.measured[1]>.985&&after[1]>.985,'the real resumed navigation and HWND must both still be on the work-area floor');rows[0].workspace.after=after;
    await courtesyWitness.observe('initial-Q','chibi');
   }
 }
 await delay(950);await capture('opened');
 await key('F2','F2',113);await until(read,x=>x.editing);await key('f','KeyF',70);
 const switched=await until(read,x=>x.ready&&x.form!==start.form,15000);assert.ok(switched.editing);
 await key('Escape','Escape',27);await until(read,x=>!x.editing);await delay(900);await capture('switched');rows.push({t:1,...await read()});
 if(mode==='--with-cheek-response')await observeCheek();
 if(courtesyWitness)await courtesyWitness.observe('M-control','mature');
 if(qBinding||courtesyWitness){
   await key('F2','F2',113);await until(read,x=>x.editing);await key('f','KeyF',70);
   await until(read,x=>x.ready&&x.form==='chibi'&&x.editing,15000);
   await key('Escape','Escape',27);await until(read,x=>!x.editing);await delay(450);
   if(qBinding)await qBinding();if(courtesyWitness)await courtesyWitness.observe('returned-Q','chibi');rows.push({t:2,...await read()});
 }
 const end=Date.now()+observe*1000, began=Date.now();let previous=rows.at(-1).life;
 while(Date.now()<end){await delay(520);const state=await read();if(state.life!==previous){rows.push({t:(Date.now()-began)/1000,...state});previous=state.life}};
 await capture('settled');rows.push({t:observe,...await read()});
 assert.ok(rows.every(r=>r.life!=='小憩'),'ordinary open/switch slipped back to sleep during owner presence');
 if(courtesyWitness)await courtesyWitness.report();
 await fs.writeFile(path.join(out,'ordinary.json'),JSON.stringify({scope:'No application arguments; actual wall clock, ordinary owner menu and renderer; private '+(mode==='--with-cheek-response'||qBinding||courtesyWitness?'fresh awake rest':'legacy saved nap'),localTime:new Date().toString(),observations:rows},null,2));
 console.log(JSON.stringify({initial:start.life,afterSwitch:switched.life,last:rows.at(-1).life,forms:[start.form,switched.form],observedSeconds:observe}));}
} catch(error){if(courtesyWitness)await courtesyWitness.report(error).catch(()=>{});throw error;}finally{if(courtesyWitness)await courtesyWitness.close();ws.close()}
