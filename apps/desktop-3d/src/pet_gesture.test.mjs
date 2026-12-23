// desktop-v2 20f3123 interaction regressions, adjusted for the 3D canvas.
import { readFileSync } from 'node:fs'
import { base } from './pet_gesture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { corners, gesture, handleScale, relativePoint, petGesture, visibleInkBounds, editorRectangle, inEditorRectangle, editorInkSnapshot, editorLine, tapArbiter } from './pet_gesture.mjs'

const sample = (x, ms, id = 1, y = 140) => ({ screenX: x, screenY: y, timeStamp: ms, pointerId: id })

test('single directional movement never becomes a pet; real visible reversal does',()=>{
  const input=petGesture(gesture());
  input.begin(sample(50,0),false,640,{part:'head',headSpan:80});
  assert.equal(input.move(sample(62,20)),undefined);
  assert.equal(input.move(sample(72,40)),undefined);
  assert.equal(input.move(sample(60,80)).action,'stroke');
  assert.equal(input.move(sample(75,100)),undefined);
  assert.equal(input.move(sample(55,270)).action,'stroke');
  assert.equal(input.finish(sample(50,310)),'stroke');
  input.begin(sample(50,0),false,640,{part:'head',headSpan:80});
  assert.equal(input.move(sample(70,20)),undefined);
  assert.equal(input.move(sample(90,40)).action,'hold');
  assert.equal(input.finish(sample(90,60)),'drop');
  input.begin(sample(50,0),false,640,{part:'head',headSpan:80});
  assert.equal(input.move(sample(72,50),{headInside:false}),undefined);
  assert.equal(input.move(sample(55,100),{headInside:false}),undefined);
  assert.equal(input.finish(sample(50,130)),undefined);
  input.begin(sample(50,0),false,640,{part:'head',headSpan:80});
  input.move(sample(72,40));input.cancel();
  assert.equal(input.finish(sample(50,80)),undefined);
});

test('body drag, small head tap, wrong pointer and locked rubbing are distinct',()=>{
  const input=petGesture(gesture());
  input.begin(sample(100,0),false,640,{part:'body'});
  assert.equal(input.move(sample(110,10)),undefined);
  assert.equal(input.move(sample(118,20)).action,'hold');
  assert.equal(input.finish(sample(125,40)),'drop');
  input.begin(sample(100,0),false,640,{part:'head',headSpan:45});
  assert.equal(input.move(sample(104,20)),undefined);
  assert.equal(input.finish(sample(102,40,2)),undefined);
  assert.equal(input.finish(sample(102,40)),'tap');
  input.begin(sample(100,0),false,640,{part:'tail',locked:true});
  assert.equal(input.move(sample(180,20)),undefined);
  assert.equal(input.finish(sample(180,30)),undefined);
  input.begin(sample(100,0),false,640,{part:'head',headSpan:45,locked:true});
  assert.equal(input.move(sample(112,40)).action,'stroke');
  assert.equal(input.move(sample(180,60),{headInside:false}),undefined);
  assert.equal(input.finish(sample(180,80)),'stroke');
});

test('native double click timing arbitrates pending receipts, including held-second and cancellation',()=>{
  let t=0,next=0;const timers=new Map(),events=[],canvas={},head={canvas,part:'head'},other={canvas,part:'body'};
  const queue=tapArbiter({doubleClickMs:600,now:()=>t,later:(fn,ms)=>{const id=++next;timers.set(id,{due:t+ms,fn});return id;},
    clear:id=>timers.delete(id),settle:e=>events.push('receipt '+e.part),reflect:e=>events.push('reflect '+e.part),open:()=>events.push('chat')});
  const advance=ms=>{const target=t+ms;for(;;){const ready=[...timers].filter(([,v])=>v.due<=target).sort((a,b)=>a[1].due-b[1].due)[0];if(!ready)break;
    t=ready[1].due;timers.delete(ready[0]);ready[1].fn();}t=target;};
  queue.tap(head);assert.deepEqual(events,['reflect head']);advance(639);
  assert.deepEqual(events,['reflect head']);advance(1);assert.deepEqual(events,['reflect head','receipt head']);
  events.length=0;queue.tap(head);advance(500);queue.hold(head);advance(700);
  queue.tap(head);assert.equal(queue.double(head),true);assert.equal(queue.double(head),false);
  advance(1000);assert.deepEqual(events,['reflect head','chat']);
  events.length=0;queue.tap(head);advance(50);queue.hold(other);queue.tap(other);advance(1000);
  assert.deepEqual(events,['reflect head','reflect body','receipt head','receipt body']);
  events.length=0;queue.tap(head);queue.cancel();advance(1000);assert.deepEqual(events,['reflect head']);
});
test('editing has one pickup, a series of absolute offsets and one drop, never chat', () => {
  const input = petGesture(gesture())
  input.begin(sample(-40,0), true, 320)
  assert.equal(input.move(sample(-44,10)), undefined)
  assert.deepEqual(input.move(sample(-60,20)), { action: 'hold', delta: {x:-20, y:0} })
  assert.deepEqual(input.move(sample(-32,40)), { action: 'move', delta: {x:8, y:0} })
  assert.equal(input.finish(sample(-40,50,2)), undefined)
  assert.equal(input.finish(sample(-40,60)), 'drop')
  assert.equal(input.finish(sample(-40,80)), undefined)
  input.begin(sample(5,0), true, 320)
  assert.equal(input.finish(sample(5,50)), undefined)
})

test('an outside point keeps its direction, including after a move or resize', () => {
  const bounds = { left: 80, top: 50, width: 320, height: 420 }
  assert.deepEqual(relativePoint(-80, 575, bounds), { x:-0.5, y:1.25 })
  assert.deepEqual(relativePoint(480, -160, bounds), { x:1.25, y:-0.5 })
  assert.deepEqual(relativePoint(240, 260, bounds), { x:0.5, y:0.5 })
  assert.equal(relativePoint(240, 260, {...bounds, width:0}), null)
})

test('the scale baseline matches the transparent native canvas; editor bounds are independent', () => {
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)))
  const main = config.app.windows.find(win => win.label === 'main')
  for (const key of ['width','height']) {
    assert.equal(main[key], base[key])
    assert.equal(main['min' + key[0].toUpperCase() + key.slice(1)], base[key] * .4)
  }
})

test('an outward pull on any handle enlarges continuously, inward shrinks', () => {
  for (const corner of corners) {
    const dx = corner.endsWith('e') ? 32 : -32
    const dy = corner.startsWith('n') ? -52 : 52
    assert.equal(handleScale(100, dx, dy, corner), 110)
    assert.equal(handleScale(100, -dx, -dy, corner), 90)
    assert.equal(handleScale(100, dx/4, dy/4, corner), 102.5)
    assert.equal(handleScale(100, dx*100, dy*100, corner), 220)
    assert.equal(handleScale(100, -dx*100, -dy*100, corner), 40)
  }
  assert.ok(handleScale(100, 0, -64, 'ne') > 100)
  assert.equal(handleScale(80, 40, -45, 'ne', { width: 800, height: 450 }), 90)
  assert.equal(handleScale(90, -28, 31.5, 'sw', { width: 560, height: 315 }), 100)
})

test('a tap with jitter can chat, a drag cannot turn back into a tap', () => {
  const pointer = gesture()
  pointer.begin(-80, 10, 1)
  assert.equal(pointer.move(-75, 8, 1), false)
  assert.equal(pointer.finish(2), false)
  assert.equal(pointer.finish(1), true)
  pointer.begin(0,0,3)
  assert.equal(pointer.move(9,0,3), true)
  assert.equal(pointer.move(0,0,3), false)
  assert.equal(pointer.finish(3), false)
  pointer.begin(0,0,4)
  pointer.cancel()
  assert.equal(pointer.finish(4), false)
})

test('editor alpha respects holes, bottom-up coordinates, invalid samples, and only the drawn outline',()=>{
  const w=8,h=6,rgba=new Uint8Array(w*h*4);
  for(const [x,y] of [[1,1],[6,4],[3,4]])rgba[(y*w+x)*4+3]=255;
  const ink=editorInkSnapshot(rgba,w,h);
  assert.ok(ink.hit([1.5/w,4.5/h]));
  assert.ok(ink.hit([6.5/w,1.5/h]));
  assert.equal(ink.hit([4.5/w,2.5/h]),false);
  assert.equal(ink.hit([NaN,.4]),false);assert.equal(ink.hit([1,.5]),false);
  rgba.fill(0);assert.ok(ink.hit([1.5/w,4.5/h]));
  assert.equal(editorInkSnapshot(rgba,w,h),null);
  const box={left:120,top:80,width:300,height:300};
  assert.equal(editorLine([.5,80/520],box,640,520),true);
  assert.equal(editorLine([.5,.5],box,640,520),false);
  assert.equal(editorLine([120/640,80/520],box,640,520),false);
});
test('editor uses visible owned-canvas ink, not transparent host dimensions',()=>{
  const w=640,h=520,rgba=new Uint8Array(w*h*4);
  // OpenGL bottom-up: rendered silhouette x=200..439, client y=60..439.
  for(let y=80;y<460;y++)for(let x=200;x<440;x++)rgba[(y*w+x)*4+3]=255;
  const ink=visibleInkBounds(rgba,w,h);
  assert.deepEqual(ink,{left:200/640,right:440/640,top:60/520,bottom:440/520});
  const edit=editorRectangle(ink,w,h);
  assert.ok((edit.right-edit.left)*w<320);
  assert.equal(inEditorRectangle([.01,.01],edit),false);
  assert.equal(inEditorRectangle([.5,.5],edit),true);
  assert.equal(visibleInkBounds(new Uint8Array(w*h*4),w,h),null);
  // High-DPI and narrow hosts are normalized, with no negative or outside bounds.
  const tight=editorRectangle({left:0,top:0,right:.4,bottom:.25},140,100);
  assert.equal(tight.left,0);assert.ok(tight.right<=1&&tight.bottom<=1);
});
