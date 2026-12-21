// desktop-v2 20f3123 interaction regressions, adjusted for the 3D canvas.
import { readFileSync } from 'node:fs'
import { base } from './pet_gesture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { corners, gesture, handleScale, relativePoint, petGesture } from './pet_gesture.mjs'

const sample = (x, ms, id = 1, y = 140) => ({ screenX: x, screenY: y, timeStamp: ms, pointerId: id })

test('regular gestures separate taps, a sustained stroke and a cancelled press', () => {
  const input = petGesture(gesture())
  input.begin(sample(50,0), false, 320)
  assert.equal(input.move(sample(54,20)), undefined)
  assert.equal(input.finish(sample(52,40)), 'tap')
  assert.equal(input.finish(sample(52,41)), undefined)
  input.begin(sample(50,0), false, 320)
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
  // Body/tail zone (>=0.45): 18px triggers hold and drop on finish
  input.begin(sample(100, 0), false, 320, { relY: 0.7, locked: false })
  assert.equal(input.move(sample(110, 10)), undefined)
  assert.deepEqual(input.move(sample(118, 20)), { action: 'hold', delta: { x: 18, y: 0 } })
  assert.deepEqual(input.move(sample(125, 30)), { action: 'move', delta: { x: 25, y: 0 } })
  assert.equal(input.finish(sample(125, 40)), 'drop')

  // Head zone (<0.45): short swipe strokes, >40px transitions to hold
  input.begin(sample(100, 0), false, 320, { relY: 0.25, locked: false })
  assert.equal(input.move(sample(125, 20)).action, 'stroke')
  assert.deepEqual(input.move(sample(145, 40)), { action: 'hold', delta: { x: 45, y: 0 } })
  assert.equal(input.finish(sample(145, 50)), 'drop')

  // Locked: never triggers hold in either zone, head swipe still strokes
  input.begin(sample(100, 0), false, 320, { relY: 0.7, locked: true })
  assert.equal(input.move(sample(180, 20)), undefined)
  assert.equal(input.finish(sample(180, 30)), undefined)

  input.begin(sample(100, 0), false, 320, { relY: 0.2, locked: true })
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

test('the edit frame and the transparent native canvas reserve the same tail clearance', () => {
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
