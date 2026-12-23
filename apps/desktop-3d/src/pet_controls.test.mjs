import test from 'node:test'
import assert from 'node:assert/strict'
import { installControls } from './pet_controls.mjs'

// Drive the very same delegated handlers as the 3D package. Only the native
// cursor, WebGL coverage and OS commands are fixtures; no user's screen or pet.
function fixture(t) {
  const doc = new EventTarget(), win = new EventTarget(), elements = new Map()
  function element(name) {
    if (!elements.has(name)) {
      const node = {
        hidden: true, title: '', dataset: {}, style:{}, setAttribute() {}, append() {},
        querySelectorAll: () => [], matches: s => name === s,
        getBoundingClientRect: () => ({left:0, top:0, width:640, height:520}),
        hasPointerCapture: () => false, closest: () => null,
      }
      elements.set(name, node)
    }
    return elements.get(name)
  }
  doc.querySelector = element
  doc.createElement = element
  doc.hidden = false
  win.__TAURI__ = {core:{invoke:async () => null}, event:{listen:async () => {}, emit:async () => {}}}
  for (const [key,value] of Object.entries({document:doc, window:win, innerWidth:640, innerHeight:520})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
    t.after(() => { if (previous) Object.defineProperty(globalThis,key,previous); else delete globalThis[key] })
  }
  let locked = false, ink = (x,y) => x >= .35 && x <= .65 && y >= .2 && y <= .8 ? 'body' : null
  const seen = {touch:[], drag:0, bubble:[], edit:[]}, points=[]
  const ui = {verifying:true, doubleClickMs:100, prefs:() => ({lock:locked}), ink:(x,y) => ink(x,y),
    touch:async (kind,point) => {seen.touch.push(kind);points.push(point)},  drag:async () => {seen.drag++},
    bubble:async action => {seen.bubble.push(action)}, edit:async enabled => {seen.edit.push(enabled)},
    editorInk:()=>({left:.35,right:.65,top:.2,bottom:.8,hit:point=>Boolean(ink(point[0],point[1]))}),
    visible:async () => {}, error:error => {throw error}}
  const controls = installControls(ui)
  function pointer(type, x=320, y=310, opts={}) {
    const e = new Event(type, {bubbles:true,cancelable:true})
    const {target=element('canvas'), ...fields} = opts
    const common = {target, clientX:x, clientY:y, screenX:x, screenY:y,
      button:0, buttons:type === 'pointerdown' || type === 'pointermove' ? 1 : 0, isPrimary:true, pointerId:1 }
    for (const [k,v] of Object.entries({...common,...fields})) Object.defineProperty(e,k,{value:v})
    doc.dispatchEvent(e)
  }
  const tap=(x,y) => {pointer('pointerdown',x,y); pointer('pointerup',x,y)}
  const settleSingles=()=>new Promise(resolve=>setTimeout(resolve,180)); // 100ms native pairing window + 40ms delivery margin
  return {seen,points,pointer,tap,settleSingles,controls,setInk(fn){ink=fn},lock(){locked=true},replacement(){elements.delete('canvas')}}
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
