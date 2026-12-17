import test from 'node:test'
import assert from 'node:assert/strict'
import { corners, gesture, handleScale, previewFrame, relativePoint, silhouette } from '../src/geometry.ts'
import { petGesture } from '../src/petGesture.ts'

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

test('silhouette threshold ignores faint ground shadow alpha when threshold is 72', () => {
  const pixels = new Uint8ClampedArray(10 * 10 * 4)
  pixels[(5 * 10 + 5) * 4 + 3] = 60
  assert.ok(silhouette(pixels, 10, 10, 0, 6).length > 0)
  assert.equal(silhouette(pixels, 10, 10, 0, 72).length, 0)
})

test('silhouette bands agree with dilating each opaque pixel, including the first and last row', () => {
  let seed = 123
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  const levels = [0, 6, 7, 71, 72, 73, 255]
  for (const [width, height] of [[1, 1], [7, 21], [48, 30]]) {
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = levels[random() % 95] ?? 0
    pixels[3] = pixels[pixels.length - 1] = 255
    for (const threshold of [6, 72]) for (const pad of [0, 1, 2, 8, 32]) {
      const rows = Array.from({ length: height }, () => new Uint8Array(width))
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (pixels[(y * width + x) * 4 + 3] <= threshold) continue
        for (let r = Math.max(0, y - pad); r <= Math.min(height - 1, y + pad); r++) {
          rows[r].fill(1, Math.max(0, x - pad), x + pad + 1)
        }
      }
      const expected = []
      rows.forEach((row, y) => {
        for (let x = 0; x < width;) {
          const left = x
          while (row[x]) x++
          if (x > left) expected.push([left, y, x, y + 1])
          x++
        }
      })
      assert.deepEqual(silhouette(pixels, width, height, pad, threshold), expected)
    }
  }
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

test('an outward pull on any handle enlarges continuously, inward shrinks', () => {
  for (const corner of corners) {
    const dx = corner.endsWith('e') ? 16 : -16
    const dy = corner.startsWith('n') ? -42 : 42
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

test('preview anchors the feet and clamps the full edit frame to the viewport', () => {
  const area = { width: 1200, height: 1000 }
  const initial = previewFrame(area,100)
  assert.deepEqual(initial.foot,{x:600,y:710})
  const changed = previewFrame(area,135,initial.foot)
  assert.deepEqual(changed.foot,initial.foot)
  assert.deepEqual(previewFrame(area,40,{x:-500,y:2000}),
    {foot:{x:64,y:1000},width:128,height:168,percent:40})
  const narrow = previewFrame({width:280,height:520},220)
  assert.equal(narrow.width,280)
  assert.equal(narrow.foot.x,140)
  assert.equal(narrow.height,367.5)
})

test('silhouette allows motion, preserves separated gaps and clips to the window', () => {
  const width = 48, height = 30
  const pixels = new Uint8ClampedArray(width*height*4)
  for (const [x,y] of [[2,0],[45,29]]) pixels[4*(y*width+x)+3] = 255
  const rows = silhouette(pixels,width,height,8)
  const hit = (x,y) => rows.some(([l,t,r,b]) => x >= l && x < r && y >= t && y < b)
  assert.ok(hit(0,0) && hit(10,8) && hit(47,29))
  assert.ok(!hit(24,14))
  assert.ok(rows.every(([l,t,r,b]) => l>=0 && t>=0 && l<r && r<=width && t<b && b<=height))
})

test('browser preview can switch from a conversation to its editor, without IPC', async () => {
  globalThis.window = new EventTarget()
  globalThis.location = {search:'?pet=2&form=mature'}
  try {
    const bridge = await import('../src/bridge.ts?preview')
    assert.equal(bridge.instance, '2')
    assert.equal(bridge.initialForm, 'mature')
    const events = []
    for (const name of ['aqua:edit','preview-bubble','aqua:scale']) {
      window.addEventListener(name,e => events.push([name,e.detail]))
    }
    await bridge.action('bubble')
    await bridge.action('edit',1)
    await bridge.action('scale',88.5)
    await bridge.action('edit',0)
    assert.deepEqual(events,[['preview-bubble',true],['preview-bubble',false],
      ['aqua:edit',true],['aqua:scale',88.5],['aqua:edit',false]])
  } finally {
    delete globalThis.window
    delete globalThis.location
  }
})

test('native IPC never accepts an instance ID from UI state', async () => {
  const calls = []
  globalThis.window = {__TAURI__:{core:{invoke:async (...args) => calls.push(args)}}}
  globalThis.location = {search:'?bubble=2'}
  try {
    const bridge = await import('../src/bridge.ts?native')
    assert.ok(bridge.isBubble)
    await bridge.action('edit',1)
    assert.deepEqual(calls,[['pet_action',{action:'edit',value:1}]])
  } finally {
    delete globalThis.window
    delete globalThis.location
  }
})

test('stride reports the accepted direction and ignores a move reply after the host released the anchor', async () => {
  const calls = []
  const move = Promise.withResolvers()
  const dataset = {}
  globalThis.document = { documentElement: { dataset } }
  globalThis.window = { __TAURI__: { core: { invoke: async (name, value) => {
    calls.push([name, value])
    if (value.action === 'move') return move.promise
    return value.action === 'begin' ? -1 : 0
  } } } }
  globalThis.location = { search: '?pet=2' }
  try {
    const bridge = await import('../src/bridge.ts?stride')
    await bridge.requestLife('snapshot', '', 4, true)
    await bridge.requestLife('snapshot', '', 4, false, true)
    assert.equal(await bridge.stride('begin', 5, .48), -1)
    assert.deepEqual(dataset, { stride: 'moving', direction: '-1' })
    const footfall = bridge.stride('move', 5, .11)
    await bridge.stride('end', 5, 0)
    move.resolve(-1)
    await footfall
    assert.deepEqual(dataset, { stride: 'idle', direction: '0' })
    assert.deepEqual(calls, [
      ['pet_life', { source: 'snapshot', value: '', revision: 4, canStroll: true, canPutBook: false }],
      ['pet_life', { source: 'snapshot', value: '', revision: 4, canStroll: false, canPutBook: true }],
      ['pet_stride', { action: 'begin', revision: 5, travel: .48 }],
      ['pet_stride', { action: 'move', revision: 5, travel: .11 }],
      ['pet_stride', { action: 'end', revision: 5, travel: 0 }],
    ])
    const rgba = Uint8ClampedArray.of(248, 30, 80, 119, 98, 99, 100, 0)
    const canvas = { width: 2, height: 1, getContext: () => ({
      getImageData(...args) {
        assert.deepEqual(args, [0, 0, 2, 1])
        return { data: rgba }
      },
    }) }
    await bridge.stride('move', 2 ** 32 + 9, .126, canvas)
    const [command, bytes] = calls.at(-1)
    assert.equal(command, 'pet_stride_frame')
    const packet = new DataView(bytes.buffer)
    assert.equal(packet.getBigUint64(0, true), 2n ** 32n + 9n)
    assert.equal(packet.getFloat64(8, true), .126)
    assert.equal(packet.getUint16(16, true), 0)
    assert.equal(packet.getUint16(18, true), 1)
    assert.deepEqual([...bytes.subarray(20)], [...rgba.subarray(0, 4)])
  } finally {
    delete globalThis.window
    delete globalThis.location
    delete globalThis.document
  }
})
