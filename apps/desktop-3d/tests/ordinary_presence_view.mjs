// Read only the page belonging to the fresh, loopback-only private WebView2 profile.
// Keyboard input uses Aqua's normal edit/switch/finish controls. No app-state mutation.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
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
// Ordinary production HTML, no verifier, solver mutation, custom marker or injected pointer handler.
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
 // This normalized point is the depth-verified near cheek of the same actual model and framing.
 const [x,y]=[box[0]+box[2]*.50859375,box[1]+box[3]*.175961538461538];const events=[];
 let last=0;
 for(let i=0;i<3;i++){
   await delay(Math.max(0,last+2500-Date.now()));
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
   await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
   await delay(55);await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});last=Date.now();
   const seen=await until(snapshot,s=>s.interactions.length===i+1&&s.interactions.every(v=>v==='pet'),1600);
   const accepted=Date.now();events.push({up:last,receipt:accepted,count:seen.interactions.length});
   if(i===0){await delay(155);await capture('after-one-touch');}
   if(i===2){await delay(1010);await capture('raised');await delay(1450);await capture('returned');}
 }
 const after=await snapshot();assert.equal(after.turns,initial.turns);assert.notEqual(after.fixture,true);
 await fs.writeFile(path.join(out,'ordinary-contact.json'),JSON.stringify({argv:[],input:'Chromium trusted mouse events in the isolated application WebView',box,point:[x,y],initial,events,after},null,2));
}
try{
 await call('Page.enable');const start=await until(read,x=>x?.ready&&x.life&&x.visible==='visible'&&x.w>100&&x.h>100,28000);
 assert.notEqual(start.life,'小憩','Opening the ordinary companion restored a legacy unattended nap');
 const rows=[{t:0,...start}];await delay(950);await capture('opened');
 await key('F2','F2',113);await until(read,x=>x.editing);await key('f','KeyF',70);
 const switched=await until(read,x=>x.ready&&x.form!==start.form,15000);assert.ok(switched.editing);
 await key('Escape','Escape',27);await until(read,x=>!x.editing);await delay(900);await capture('switched');rows.push({t:1,...await read()});
 if(mode==='--with-cheek-response')await observeCheek();
 const end=Date.now()+observe*1000, began=Date.now();let previous=rows.at(-1).life;
 while(Date.now()<end){await delay(520);const state=await read();if(state.life!==previous){rows.push({t:(Date.now()-began)/1000,...state});previous=state.life}};
 await capture('settled');rows.push({t:observe,...await read()});
 assert.ok(rows.every(r=>r.life!=='小憩'),'ordinary open/switch slipped back to sleep during owner presence');
 await fs.writeFile(path.join(out,'ordinary.json'),JSON.stringify({scope:'No application arguments; actual wall clock, ordinary menu and renderer; isolated persisted legacy desktop_nap',localTime:new Date().toString(),observations:rows},null,2));
 console.log(JSON.stringify({initial:start.life,afterSwitch:switched.life,last:rows.at(-1).life,forms:[start.form,switched.form],observedSeconds:observe}));
} finally{ws.close()}
