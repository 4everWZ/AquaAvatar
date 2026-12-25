import test from 'node:test'
import assert from 'node:assert/strict'
import { installControls } from './pet_controls.mjs'

// Drive the very same delegated handlers as the 3D package. Only the native
// cursor, WebGL coverage and OS commands are fixtures; no user's screen or pet.
function fixture(t,{passiveTest=false,visitTest=false,dragStart=null}={}) {
  const doc = new EventTarget(), win = new EventTarget(), elements = new Map()
  let captured=false;const releases=[];
  function element(name) {
    if (!elements.has(name)) {
      const node = {
        hidden: true, title: '', dataset: {}, style:{}, setAttribute() {}, append() {},
        querySelectorAll: () => [], querySelector:()=>null, matches: s => name === s,
        getBoundingClientRect: () => ({left:0, top:0, width:640, height:520}),
        hasPointerCapture: () => captured, releasePointerCapture:id=>{captured=false;releases.push(id);}, closest: () => null,
      }
      elements.set(name, node)
    }
    return elements.get(name)
  }
  doc.querySelector = element
  doc.createElement = element
  doc.elementFromPoint=()=>element('canvas')
  doc.hidden = false
  const native=[],pointerSignals=[];let failBridge=false;
  win.__TAURI__ = {core:{invoke:async (method,args) => {if(method!=='set_click_through')return null;native.push(args.enabled);if(failBridge)throw Error('bridge offline');return args.enabled;}}, event:{listen:async () => {}, emit:async () => {}}}
  for (const [key,value] of Object.entries({document:doc, window:win, innerWidth:640, innerHeight:520})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
    t.after(() => { if (previous) Object.defineProperty(globalThis,key,previous); else delete globalThis[key] })
  }
  let clock=0,allowed=true,detail=point=>({broadPart:point.part,region:point.part==='head'?'head-top':'torso',side:'center'});
  let locked = false, ink = (x,y) => x >= .35 && x <= .65 && y >= .2 && y <= .8 ? 'body' : null
  const seen = {touch:[], drag:0, bubble:[], edit:[]}, points=[];let ballKey="1";const nudges=[];
  const ui = {verifying:true, doubleClickMs:100, prefs:() => ({lock:locked}), ink:(x,y) => ink(x,y),
    ballToken:()=>ballKey,nudgeBall:key=>nudges.push(key), touch:async (kind,point) => {seen.touch.push(kind);points.push(point)},  drag:async () => {seen.drag++;return dragStart?.()},
    bubble:async action => {seen.bubble.push(action)}, edit:async enabled => {seen.edit.push(enabled)},
    editorInk:()=>({left:.35,right:.65,top:.2,bottom:.8,hit:point=>Boolean(ink(point[0],point[1]))}),
    visible:async () => {}, pointer:(p,busy)=>pointerSignals.push({p,busy}), error:error => {throw error}}
  const passive=[],visitCancels=[];
  if(passiveTest)Object.assign(ui,{passiveNow:()=>clock,canPassiveGesture:()=>allowed,
    contactDetail:point=>detail(point),onPassiveGesture:event=>passive.push(event)});
  if(visitTest)Object.assign(ui,{visitAcknowledgement:true,cancelVisit:()=>visitCancels.push(clock)});
  const controls = installControls(ui)
  function pointer(type, x=320, y=310, opts={}) {
    const e = new Event(type, {bubbles:true,cancelable:true})
    const {target=element('canvas'), ...fields} = opts
    const common = {target, clientX:x, clientY:y, screenX:x, screenY:y,
      button:0, pointerType:'mouse', buttons:type === 'pointerdown' || type === 'pointermove' ? 1 : 0, isPrimary:true, pointerId:1 }
    for (const [k,v] of Object.entries({...common,...fields})) Object.defineProperty(e,k,{value:v})
    doc.dispatchEvent(e)
  }
  const tap=(x,y) => {pointer('pointerdown',x,y); pointer('pointerup',x,y)}
  const settleSingles=()=>new Promise(resolve=>setTimeout(resolve,180)); // 100ms native pairing window + 40ms delivery margin
  return {seen,points,pointer,tap,settleSingles,controls,native,pointerSignals,passive,visitCancels,releases,nudges,setBallKey:k=>ballKey=k,capture(){captured=true;},
    setTime(v){clock=v},setAllowed(v){allowed=v},setDetail(fn){detail=fn},
    async free(x,y,at,opts={}){clock=at;pointer('pointermove',x,y,{buttons:0,...opts});return controls.probe([x/640,y/520]);},
    async sample(x,y,at){clock=at;return controls.probe([x/640,y/520]);},
    failBridge(v){failBridge=v},setInk(fn){ink=fn},lock(){locked=true},replacement(){elements.delete('canvas')}}
}

test('a transparency or toolbar-bridge race cannot start a touch, edit, chat or pickup', t => {
  const f=fixture(t)
  f.tap(320,465); f.tap(320,465); f.pointer('dblclick',320,465)
  f.pointer('contextmenu',320,465)
  f.pointer('pointerdown',20,310); f.pointer('pointermove',100,310); f.pointer('pointerup',100,310)
  assert.deepEqual(f.seen,{touch:[],drag:0,bubble:[],edit:[]})
})

test('a moving silhouette, capture cancellation or replaced canvas cannot confirm an old press', t => {
  const f=fixture(t)
  f.pointer('pointerdown'); f.setInk(() => false); f.pointer('pointerup')
  f.setInk(() => 'body'); f.pointer('pointerdown'); f.pointer('pointercancel'); f.pointer('pointerup')
  f.pointer('pointerdown'); f.replacement(); f.pointer('pointermove',355,310); f.pointer('pointerup')
  assert.deepEqual(f.seen.touch,[])
  assert.equal(f.seen.drag,0)
})

test('an anatomically different surface moving into the same screen pixel cannot inherit a press', async t => {
  const f=fixture(t);
  f.setInk(()=>'head');f.pointer('pointerdown',320,201);
  f.setInk(()=>'tail');f.pointer('pointerup',320,201);assert.deepEqual(f.seen.touch,[]);
  f.tap(320,201);f.setInk(()=>'body');f.tap(320,201);f.setInk(()=>'head');f.tap(320,201);
  assert.deepEqual(f.seen.touch,[]);await f.settleSingles();
  assert.deepEqual(f.seen.touch,['tail','poke','pet']);
  assert.equal(f.points.length,3);assert.deepEqual(f.points[0],{x:.5,y:201/520,part:'tail'});
});

test('only completed visible taps permit native double-click; a drag ending back on the pet never opens it', async t => {
  const f=fixture(t)
  f.tap(); f.pointer('pointerdown'); f.pointer('pointermove',355,310)
  await Promise.resolve(); f.pointer('pointerup'); f.pointer('dblclick')
  assert.equal(f.seen.drag,1)
  await f.settleSingles();assert.deepEqual(f.seen.touch,['poke'])
  assert.deepEqual(f.seen.bubble,[])
  f.tap(); f.tap(); assert.deepEqual(f.seen.bubble,[])
  f.pointer('dblclick')
  assert.deepEqual(f.seen.bubble,['chat-open']);await f.settleSingles()
  assert.deepEqual(f.seen.touch,['poke']) // double-click opens exactly once and adds no touches
})

test('locked body drag remains locked, right-click on the visible pet still enables editing', async t => {
  const f=fixture(t); f.lock()
  f.pointer('pointerdown'); f.pointer('pointermove',355,310); f.pointer('pointerup'); f.pointer('dblclick')
  assert.deepEqual(f.seen,{touch:[],drag:0,bubble:[],edit:[]})
  f.pointer('contextmenu')
  assert.deepEqual(f.seen.edit,[true])
  await f.controls.command('hide'); await f.controls.command('show')
  assert.deepEqual(f.seen.bubble,[])
})

test('a failed or slow native cursor sample relinquishes the host; only a fresh hit recovers', async t => {
  const f=fixture(t),body=[.5,.5],blank=[.01,.01];
  for(const editing of [false,true]){
    if(editing)await f.controls.command('edit');
    assert.equal(await f.controls.probe(body),false);
    assert.equal(await f.controls.probe(Promise.reject(Error('cursor unavailable'))),true);
    assert.deepEqual(f.pointerSignals.at(-1),{p:null,busy:true});assert.equal(f.native.at(-1),true);
    assert.equal(await f.controls.probe(body),false);
    let late;const stuck=new Promise(r=>{late=r;});
    assert.equal(await f.controls.probe(stuck),true);assert.equal(await f.controls.probe(body),undefined);
    late(body);await Promise.resolve();await Promise.resolve();
    assert.equal(f.native.at(-1),true);assert.equal(await f.controls.probe(body),false);
    // Failed bridge acknowledgements are not reported as passing.
    f.failBridge(true);assert.equal(await f.controls.probe(Promise.reject(Error('cursor unavailable'))),null);
    f.failBridge(false);assert.equal(await f.controls.probe(blank),true);assert.equal(await f.controls.probe(body),false);
  }
  assert.deepEqual(f.seen.touch,[]);assert.deepEqual(f.seen.bubble,[]);assert.equal(f.seen.drag,0);
});

test('a temporarily unacknowledged handoff is retried without consuming a stale cursor result',async t=>{
  const f=fixture(t),body=[.5,.5];let release;
  assert.equal(await f.controls.probe(body),false);
  f.failBridge(true);
  const stuck=new Promise(resolve=>{release=resolve;});
  assert.equal(await f.controls.probe(stuck),null);
  assert.equal(await f.controls.probe(body),undefined);
  f.failBridge(false);await new Promise(r=>setTimeout(r,240));
  assert.equal(await f.controls.probe(body),true);
  assert.deepEqual(f.native,[true,true]);
  release(body);await Promise.resolve();await Promise.resolve();
  assert.equal(f.native.at(-1),true);
  assert.equal(await f.controls.probe(body),false);
  assert.deepEqual(f.native,[true,true,false]);
});

test('broken hit projection cancels a still-pressed gesture but preserves its older completed tap',async t=>{
  const f=fixture(t);f.tap();
  f.setInk(()=>{throw Error('projection failed');});
  assert.equal(await f.controls.probe([.5,.5]),true);
  f.setInk(()=>'body');f.pointer('pointerdown');
  assert.equal(await f.controls.probe(Promise.reject(Error('cursor unavailable'))),true);
  f.pointer('pointermove',400,310);f.pointer('pointerup');f.pointer('dblclick');
  await f.settleSingles();assert.deepEqual(f.seen.touch,['poke']);assert.equal(f.seen.drag,0);assert.deepEqual(f.seen.bubble,[]);
});

test('native probe and free mouse movement cooperate: stable real hover once, never repeated while stationary',async t=>{
  const f=fixture(t,{passiveTest:true});f.setInk(()=> 'head');
  await f.free(290,180,0);await f.free(310,180,50);
  for(let at=150;at<1250;at+=100)await f.sample(310,180,at);
  await f.sample(310,180,1249);assert.deepEqual(f.passive,[]);
  await f.sample(310,180,1250);
  assert.equal(f.passive.length,1);assert.equal(f.passive[0].kind,'hover');
  assert.equal(f.passive[0].dwellMs,1200);assert.equal(f.passive[0].detail.region,'head-top');
  assert.deepEqual(f.seen.touch,[]);assert.equal(f.seen.drag,0);assert.deepEqual(f.seen.bubble,[]);
  for(let at=1450;at<=48250;at+=200)await f.sample(310,180,at);
  assert.equal(f.passive.length,1);
});

test('real head and torso sweeps produce distinct local rubs; cooldown and cursor jitter do not replay',async t=>{
  const f=fixture(t,{passiveTest:true});f.setInk(()=> 'head');
  for(const [x,at] of [[290,0],[310,50],[326,100],[310,150],[330,200]])await f.free(x,180,at);
  assert.deepEqual(f.passive.map(e=>e.kind),['rub']);assert.equal(f.passive[0].detail.broadPart,'head');
  for(const [x,at] of [[310,250],[330,300],[310,350],[330,400]])await f.free(x,180,at);
  assert.equal(f.passive.length,1); // rub cooldown
  assert.deepEqual(f.seen.touch,[]);assert.equal(f.seen.drag,0);
  f.controls.cancelInput();f.setInk(()=> 'body');
  for(const [x,at] of [[290,9000],[310,9050],[326,9100],[310,9150],[330,9200]])await f.free(x,180,at);
  assert.equal(f.passive.length,2);assert.equal(f.passive[1].detail.region,'torso');
  f.controls.cancelInput();f.setInk(()=> 'head');
  for(const [x,at] of [[300,10000],[302,10050],[300,10100],[303,10150],[301,10200],[305,10250]])await f.free(x,180,at);
  assert.equal(f.passive.length,2);
});

test('blank and moving host/skin, stale cursor, buttons and denied scenes cannot acquire a free gesture',async t=>{
  const f=fixture(t,{passiveTest:true});f.setInk(()=>null);
  await f.free(290,180,0);await f.free(310,180,50);assert.equal(f.native.at(-1),true);
  f.setInk(()=> 'head'); // Aqua moved under an unmoving pointer
  for(let at=100;at<=1500;at+=100)await f.sample(310,180,at);
  assert.deepEqual(f.passive,[]);
  await f.free(290,180,1550);await f.free(310,180,1600);
  // The host moved its local origin beneath the same real screen coordinates.
  await f.free(330,180,1650,{screenX:310});
  for(let at=1700;at<=3100;at+=100)await f.sample(330,180,at);
  assert.deepEqual(f.passive,[]);
  f.setAllowed(false);await f.free(290,180,3200);await f.free(310,180,3250);
  f.setAllowed(true);for(let at=3350;at<=4700;at+=100)await f.sample(310,180,at);
  assert.deepEqual(f.passive,[]);
  await f.free(290,180,4800);await f.free(310,180,4850);
  await f.free(326,180,4900,{buttons:1});
  for(let at=4950;at<=6450;at+=100)await f.sample(326,180,at);
  assert.deepEqual(f.passive,[]);
  await f.free(290,180,6550);await f.free(310,180,6600);
  await f.controls.probe(Promise.reject(Error('unknown')));
  for(let at=6650;at<=8100;at+=100)await f.sample(310,180,at);
  assert.deepEqual(f.passive,[]);
});

test('detailed release-time skin identity preserves tap/double/drag arbitration and rejects a switched side', async t=>{
  const f=fixture(t,{passiveTest:true});
  f.setDetail(p=>({broadPart:p.part,region:'hand',side:'left'}));
  f.setTime(10);f.pointer('pointerdown');f.setTime(35);f.pointer('pointerup');
  await f.settleSingles();
  assert.deepEqual(f.seen.touch,['poke']);assert.equal(f.points[0].detail.region,'hand');
  assert.equal(f.points[0].detail.side,'left');assert.equal(f.points[0].dwellMs,25);
  f.pointer('pointerdown');f.setDetail(p=>({broadPart:p.part,region:'hand',side:'right'}));f.pointer('pointerup');
  await f.settleSingles();assert.deepEqual(f.seen.touch,['poke']);
  f.tap();f.tap();f.pointer('dblclick');await f.settleSingles();
  assert.deepEqual(f.seen.bubble,['chat-open']);assert.deepEqual(f.seen.touch,['poke']);
  f.pointer('pointerdown');f.pointer('pointermove',355,310);f.pointer('pointerup');await f.settleSingles();
  assert.equal(f.seen.drag,1);assert.deepEqual(f.seen.touch,['poke']);assert.deepEqual(f.passive,[]);
});

test('a sustained diagonal rub stays on its actual body region and yields at most two local continuations',async t=>{
  const f=fixture(t,{passiveTest:true});f.setInk(()=> 'tail');
  let side='L';f.setDetail(p=>({broadPart:p.part,region:'leaf',side}));
  // Each stroke is diagonal. A still cursor and a change of anatomical
  // side cannot inherit the previous half-stroke or touch the relationship ledger.
  for(let at=0,i=0;at<=3300;at+=50,i++)await f.free(300+(i%4===1?16:i%4===3?-16:0),181+(i%4===1?12:i%4===3?-12:0),at);
  assert.deepEqual(f.passive.map(e=>[e.kind,e.continuation]),[['rub',false],['rub',true],['rub',true]]);
  assert.ok(f.passive.every(e=>e.detail.side==='L'&&e.detail.region==='leaf'&&e.tempo>0&&e.tempo<=1));
  const before=f.passive.length;side='R';
  for(let i=0;i<12;i++)await f.sample(300,181,3350+i*50);
  assert.equal(f.passive.length,before);
  assert.deepEqual(f.seen.touch,[]);assert.equal(f.seen.drag,0);
});

test('switching anatomical sides on every sweep never turns cursor travel into one rub',async t=>{
  const f=fixture(t,{passiveTest:true});f.setInk(()=> 'head');
  let side='L';f.setDetail(p=>({broadPart:p.part,region:'fin',side}));
  for(let i=0;i<25;i++){side=i%2?'L':'R';await f.free(300+(i%2?15:-15),180,i*55);}
  assert.deepEqual(f.passive,[]);assert.deepEqual(f.seen.touch,[]);
});

test('same physical rub and quiet timeline at 30/1000Hz and split/coalesced delivery yields one bounded episode, independent of mouse pressure',async t=>{
  const {createEmbodiedTouch}=await import('../../../packages/motion-engine/embodied_touch.mjs');
  const variants=[];
  for(const hz of [30,1000])for(const batch of [0,17]){
    const f=fixture(t,{passiveTest:true});f.setInk(()=> 'head');f.setDetail(p=>({broadPart:p.part,region:'hair',side:'R'}));
    const path=ms=>[310+24*Math.sin(ms*Math.PI*2/420),184+3*Math.sin(ms*Math.PI*2/420)];
    let event=0,prev=0,last=path(0),nextBatch=0,offered=[];
    for(let at=0;at<=3000;at+=45){
      let queue=[];
      while(event*1000/hz<=at+1e-7){
        const ms=event++*1000/hz;queue.push(ms);
        if(!batch||ms>=nextBatch){
          const sample=queue.at(-1);queue=[];nextBatch=ms+batch;
          last=path(sample);f.setTime(sample);f.pointer('pointermove',...last,{buttons:0,pressure:hz===30?.5:.08});
        }
      }
      if(queue.length){const sample=queue.at(-1);last=path(sample);f.setTime(sample);f.pointer('pointermove',...last,{buttons:0,pressure:.5});}
      await f.sample(...last,at);
      while(prev<f.passive.length)offered.push({at,...f.passive[prev++]});
    }
    const label=hz+'Hz/'+batch;assert.deepEqual(offered.map(v=>v.continuation),[false,true,true],label);
    const body=createEmbodiedTouch();let clock=0,peak=0;
    for(const v of offered){
      body.step((v.at-clock)/1000);body.offer({...v.detail,gesture:'rub',...v});
      body.step(.12);clock=v.at+120;peak=Math.max(peak,body.apply({}).tactile.guarded);
    }
    body.step(20);assert.equal(body.apply({}).tactile,undefined,label);
    body.offer({region:'hair',side:'R',gesture:'tap'});body.step(.12);assert.equal(body.apply({}).tactile.guarded,0,label);
    const n=f.passive.length;f.pointer('pointerdown',...last);f.pointer('pointercancel',...last);
    for(let at=3045;at<=4700;at+=45)await f.sample(...last,at);
    assert.equal(f.passive.length,n,label);assert.equal(f.seen.touch.length,0,label);
    variants.push({at:offered.map(v=>v.at),peak});
  }
  t.diagnostic('30/1000 Hz × split/coalesced landmarks and guard: '+JSON.stringify(variants));
  for(const v of variants){assert.ok(v.peak>.12);assert.ok(Math.abs(v.peak-variants[0].peak)<.10);assert.ok(v.at.every((e,i)=>Math.abs(e-variants[0].at[i])<=135),JSON.stringify(variants));}
});


test('owned pointer drag retains kickoff capture, coalesces one pending write and ends once',async t=>{
  let start,moveDone;const calls=[];let f;
  f=fixture(t,{dragStart:()=>{
    // Actual desktop.interrupt(false,true) suppresses only its own reset.
    f.controls.cancelInput('host-clearTouch',true);
    return new Promise(ok=>start=ok);
  }});
  const turn=()=>new Promise(ok=>setImmediate(ok));
  f.pointer('pointerdown',320,310);f.capture();
  f.pointer('pointermove',350,310);
  f.pointer('pointermove',385,310);f.pointer('pointermove',395,310);
  assert.equal(f.seen.drag,1);assert.deepEqual(f.releases,[]);
  start({move:()=>{calls.push('move');return new Promise(ok=>moveDone=ok);},end:async()=>calls.push('end')});
  await turn();assert.deepEqual(calls,['move']);
  f.pointer('pointermove',415,310);f.pointer('pointermove',425,310);
  assert.deepEqual(calls,['move']); // No second native write in flight.
  f.pointer('pointerup',425,310);assert.deepEqual(f.releases,[1]);
  f.pointer('pointermove',455,310,{buttons:0});moveDone();await turn();await turn();
  assert.deepEqual(calls,['move','end']);assert.deepEqual(f.seen.touch,[]);
});

test('early owner drag cancellation while native begin is pending cannot move or become a click',async t=>{
  let start;const calls=[];let f;
  f=fixture(t,{dragStart:()=>new Promise(ok=>start=ok)});
  const turn=()=>new Promise(ok=>setImmediate(ok));
  f.pointer('pointerdown',320,310);f.capture();f.pointer('pointermove',350,310);
  f.pointer('pointermove',370,310);f.controls.cancelInput('host-hide');
  assert.deepEqual(f.releases,[1]);
  start({move:async()=>calls.push('move'),end:async()=>calls.push('end')});
  await turn();await turn();f.pointer('pointerup',370,310);await turn();
  assert.deepEqual(calls,['end']);assert.deepEqual(f.seen.touch,[]);
});

test('direct ball ownership consumes only a matched press/release, no body or drag',async t=>{
 const f=fixture(t);f.setInk((x,y)=>x<.2?'hand-ball':x>.4&&x<.6?'body':null);
 assert.equal(await f.controls.probe([.1,.5]),false);assert.equal(await f.controls.probe([.3,.5]),true);
 f.tap(64,260);assert.deepEqual(f.nudges,['1']);
 f.pointer('pointerdown',64,260);f.pointer('pointermove',80,260);f.pointer('pointerup',64,260);
 f.pointer('pointerdown',64,260);f.setBallKey('2');f.pointer('pointerup',64,260);
 f.pointer('pointerdown',64,260);f.pointer('pointerup',320,260);
 f.pointer('pointerdown',64,260);f.pointer('pointercancel',64,260);f.pointer('pointerup',64,260);
 f.pointer('dblclick',64,260);f.pointer('contextmenu',64,260);
 assert.deepEqual(f.nudges,['1']);assert.deepEqual(f.seen,{touch:[],drag:0,bubble:[],edit:[]});
});

test('only optional real stable dwell issues a current visit token; physical displacement retires it and never fabricates a new tap',async t=>{
 const f=fixture(t,{passiveTest:true,visitTest:true});f.setDetail(p=>({broadPart:p.part,region:'shoulder',side:'L'}));
 await f.free(290,310,0);await f.free(310,310,50);
 for(let at=150;at<=1250;at+=100)await f.sample(310,310,at);
 assert.equal(f.passive.length,1);const visit=f.passive[0].visit;assert(visit.current());assert(Number.isSafeInteger(visit.serial));
 const old=f.visitCancels.length;await f.free(321,310,1300);assert(!visit.current());assert(f.visitCancels.length>old);
 for(let at=1400;at<5000;at+=100)await f.sample(321,310,at);
 assert.equal(f.passive.length,1);assert.deepEqual(f.seen.touch,[]);assert.equal(f.seen.drag,0);
});
