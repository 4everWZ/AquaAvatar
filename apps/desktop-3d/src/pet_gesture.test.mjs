// desktop-v2 20f3123 interaction regressions, adjusted for the 3D canvas.
import { readFileSync } from 'node:fs'
import { base } from './pet_gesture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { corners, gesture, handleScale, relativePoint, petGesture, visibleInkBounds, editorRectangle, inEditorRectangle, editorInkSnapshot, editorLine } from './pet_gesture.mjs'

const sample = (x, ms, id = 1, y = 140) => ({ screenX: x, screenY: y, timeStamp: ms, pointerId: id })

test('regular gestures separate taps, a sustained stroke and a cancelled press', () => {
  const input = petGesture(gesture())
  input.begin(sample(50,0), false, 320)
  assert.equal(input.move(sample(54,20)), undefined)
  assert.equal(input.finish(sample(52,40)), 'tap')
  assert.equal(input.finish(sample(52,41)), undefined)
  input.begin(sample(50,0),false,320,{part:'head'})
  assert.equal(input.move(sample(78,30,2)), undefined)
  assert.equal(input.move(sample(62,40)), undefined)
  assert.equal(input.move(sample(78,60)).action, 'stroke')
  assert.equal(input.move(sample(52,90)), undefined)
  assert.equal(input.move(sample(71,150)).action, 'stroke')
  assert.equal(input.finish(sample(50,180)), undefined)
  input.begin(sample(50,0), false, 320)
  assert.equal(input.finish(sample(100,2)), undefined)
  input.begin(sample(50,0), false, 320)
  input.cancel()
  assert.equal(input.finish(sample(50,2)), undefined)
})

test('zone-aware drag holds body after 16px, head after 40px, and respects locked state', () => {
  const input = petGesture(gesture())
  // A body click becoming an 18px drag drops on release
  input.begin(sample(100, 0), false, 320, { part: 'body', locked: false })
  assert.equal(input.move(sample(110, 10)), undefined)
  assert.deepEqual(input.move(sample(118, 20)), { action: 'hold', delta: { x: 18, y: 0 } })
  assert.deepEqual(input.move(sample(125, 30)), { action: 'move', delta: { x: 25, y: 0 } })
  assert.equal(input.finish(sample(125, 40)), 'drop')

  // A short head swipe strokes; >40px transitions to hold
  input.begin(sample(100, 0), false, 320, { part: 'head', locked: false })
  assert.equal(input.move(sample(125, 20)).action, 'stroke')
  assert.deepEqual(input.move(sample(145, 40)), { action: 'hold', delta: { x: 45, y: 0 } })
  assert.equal(input.finish(sample(145, 50)), 'drop')

  // Locked: never triggers hold in either zone, head swipe still strokes
  input.begin(sample(100, 0), false, 320, { part: 'tail', locked: true })
  assert.equal(input.move(sample(180, 20)), undefined)
  assert.equal(input.finish(sample(180, 30)), undefined)

  input.begin(sample(100, 0), false, 320, { part: 'head', locked: true })
  assert.equal(input.move(sample(130, 20)).action, 'stroke')
  assert.equal(input.move(sample(180, 40)), undefined)
})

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
