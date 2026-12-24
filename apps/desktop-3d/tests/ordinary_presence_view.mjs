// Read only the page belonging to the fresh, loopback-only private WebView2 profile.
// Keyboard input uses Aqua's normal edit/switch/finish controls. No app-state mutation.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const [profile,out,arg,mode]=process.argv.slice(2), observe=Number(arg);
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));
const until=async (read,ok,timeout=16000)=>{const end=Date.now()+timeout;let value;while(Date.now()<end){try{value=await read();if(ok(value))return value;}catch{}await delay(120)}throw Error('Timed out: '+JSON.stringify(value));};
const port=await until(async()=>{for(const sub of ['','EBWebView']){try{const s=await fs.readFile(path.join(profile,sub,'DevToolsActivePort'),'utf8');return Number(s.split(/\r?\n/)[0]);}catch{}}},v=>Number.isInteger(v)&&v>0&&v<65536);
const target=await until(()=>fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).then(rows=>rows.find(t=>t.type==='page'&&/^https?:\/\/tauri\.localhost(?=[:/]|$)|^tauri:\/\/localhost(?=[:/]|$)/.test(t.url))),t=>!!t?.webSocketDebuggerUrl);
const addr=new URL(target.webSocketDebuggerUrl);assert.ok(['localhost','127.0.0.1'].includes(addr.hostname)&&Number(addr.port)===port);
const ws=new WebSocket(addr);await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',rej,{once:true})});
let id=0;const pending=new Map();ws.addEventListener('message',({data})=>{const e=JSON.parse(data);const ret=pending.get(e.id);if(!ret)return;pending.delete(e.id);e.error?ret.reject(Error(e.error.message)):ret.resolve(e.result);});
const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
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
 const initial=await status();assert.equal(initial.verifying,false);assert.equal(initial.fixture,false);assert.equal(initial.walking,'r18-contact-phase-mature-rounded');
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

try{
 await call('Page.enable');const start=await until(read,x=>x?.ready&&x.life&&x.visible==='visible'&&x.w>100&&x.h>100,28000);
 assert.notEqual(start.life,'小憩','Opening the ordinary companion restored a legacy unattended nap');
 const rows=[{t:0,...start}];
 const qBinding=mode==='--with-q-binding'?await beginQBinding():null;
 if(qBinding)assert.equal(start.form,'chibi','fresh ordinary Q should be initial form');
 // The ordinary companion may legitimately start mid-air. The near-hand
 // response requires both feet: place this private window at its actual work
 // area floor, then let the normal edit/form transition measure that position.
 if(mode==='--with-cheek-response'||qBinding){
   const position=async target=>{const c=await call('Runtime.evaluate',{expression:"window.__TAURI__.core.invoke('window_location',"+JSON.stringify({target,stroll:null})+")",returnByValue:true,awaitPromise:true});assert.ok(!c.exceptionDetails);return c.result.value;};
   const original=await position(null);await position([.5,1]);const at=await position(null);assert.ok(at[1]>.985,'private companion could not reach the real screen floor');rows[0].workspace={original,at};
 }
 await delay(950);await capture('opened');
 await key('F2','F2',113);await until(read,x=>x.editing);await key('f','KeyF',70);
 const switched=await until(read,x=>x.ready&&x.form!==start.form,15000);assert.ok(switched.editing);
 await key('Escape','Escape',27);await until(read,x=>!x.editing);await delay(900);await capture('switched');rows.push({t:1,...await read()});
 if(mode==='--with-cheek-response')await observeCheek();
 if(qBinding){
   await key('F2','F2',113);await until(read,x=>x.editing);await key('f','KeyF',70);
   await until(read,x=>x.ready&&x.form==='chibi'&&x.editing,15000);
   await key('Escape','Escape',27);await until(read,x=>!x.editing);await delay(450);
   await qBinding();rows.push({t:2,...await read()});
 }
 const end=Date.now()+observe*1000, began=Date.now();let previous=rows.at(-1).life;
 while(Date.now()<end){await delay(520);const state=await read();if(state.life!==previous){rows.push({t:(Date.now()-began)/1000,...state});previous=state.life}};
 await capture('settled');rows.push({t:observe,...await read()});
 assert.ok(rows.every(r=>r.life!=='小憩'),'ordinary open/switch slipped back to sleep during owner presence');
 await fs.writeFile(path.join(out,'ordinary.json'),JSON.stringify({scope:'No application arguments; actual wall clock, ordinary owner menu and renderer; private '+(mode==='--with-cheek-response'||qBinding?'fresh awake rest':'legacy saved nap'),localTime:new Date().toString(),observations:rows},null,2));
 console.log(JSON.stringify({initial:start.life,afterSwitch:switched.life,last:rows.at(-1).life,forms:[start.form,switched.form],observedSeconds:observe}));
} finally{ws.close()}
