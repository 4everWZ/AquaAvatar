import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createDesktopMotion } from '../src/desktopMotion.ts'
import { aspect, bindSpriteWalk, desktopGaits } from '../src/gaits.mjs'
import { motionSources } from '../../../characters/dafeiyu/locomotion.mjs'

// A left-facing ground cycle with double support at cells 8 and 23.
function sprite() {
  const distance = 114 / 512
  const frames = Array.from({ length: 30 }, (_, i) => ({
    atlas: 'a', rect: [i * 32, 0, 32, 64], offset: [-16, -60],
  }))
  const samples = frames.map((_, i) => {
    const travel = i * distance / frames.length
    const contacts = {}
    if (i <= 8 || i >= 23) contacts.R = [(i <= 8 ? 0 : distance) - travel, 0]
    if (i >= 8 && i <= 23) contacts.L = [distance / 2 - travel, 0]
    return { travel, contacts, floor: .95 }
  })
  const clip = { fps: 30, mirrorable: true, facing: 'side', loop: true, faceOverlay: 'none',
    pivot: [.5, 1], frames }
  const data = {
    apiVersion: 1, format: 'aqua-sprite-pack', profile: 'full', form: 'q', defaultClip: 'idle',
    designWidth: 128, designHeight: 128, bounds: [0, 0, 128, 128], padding: 0,
    hitZones: { head: [0, 0, 1, .5], body: [0, .5, 1, 1] },
    clips: { idle: clip, walk: { ...clip, gait: { direction: -1, kind: 'ground', distance, samples } } },
    atlases: { a: { file: 'a.png', mime: 'image/png', width: 960, height: 64 } },
  }
  return { form: 'q', stable: new Map(), resolved: bindSpriteWalk('q', data, motionSources.q, '') }
}

const [portrait] = desktopGaits(file => file, {}, { mature: motionSources.mature })

// Exercise the actual canvas transforms and asynchronous host boundary.
// The host can acknowledge between refreshes. No two moves may overlap.
async function walk(t, source, direction, height, delay, short = false) {
  globalThis.Image = class {
    async decode() {
      this.naturalWidth = this.src === 'a.png' ? 960 : 1024
      this.naturalHeight = this.src === 'a.png' ? 64 : 1536
    }
  }
  t.after(() => { delete globalThis.Image })
  const strip = source.resolved.plan(false, short)
  const calls = [], samples = [], paints = []
  let pending, clock = 0, inFlight = false, x = 0, index = -1, alphaCleared = false
  let origin = 0, scale = 1, saved = false
  const ctx = {
    save() { assert.ok(!saved); saved = true; origin = 0; scale = 1 },
    scale(sx, sy) { assert.ok(sy > 0); scale *= sx },
    translate(dx, dy) { origin += dx * scale; assert.equal(dy, 0) },
    clearRect(...args) { assert.deepEqual(args, [0, 0, 480, 630]); alphaCleared = true },
    drawImage(image, ...args) {
      assert.ok(saved && alphaCleared && !inFlight)
      alphaCleared = false
      const id = args.length === 8 ? args[0] / 32 : image.src
      const due = paints.length ? strip.findIndex(key => key.travel === calls.at(-1)[2]) : 0
      assert.ok(due > index, 'duplicate pose or reversed travel')
      index = due
      const key = strip[index]
      assert.equal(id, key.frame ?? key.art)
      const [dx, dy, width] = args.slice(-4)
      assert.equal(dy, key.y)
      const left = (origin + scale * dx) / 630
      const right = (origin + scale * (dx + width)) / 630
      assert.ok(Math.min(left, right) >= -1e-8 && Math.max(left, right) <= aspect + 1e-8)
      const pivot = key.rect ? aspect / 2 : 0
      for (const [foot] of Object.values(key.contacts)) {
        const local = pivot + source.resolved.direction * foot
        const actual = direction * x + (origin + scale * local) * height / 630
        const base = scale < 0 ? aspect - pivot : pivot
        const expected = (base + direction * (key.travel + foot)) * height
        assert.ok(Math.abs(actual - expected) <= .500001, 'loaded shoe moved on ' + id)
      }
      paints.push(index)
    },
    restore() { saved = false },
  }
  let notifications = 0
  const motion = createDesktopMotion({ width: 480, height: 630, getContext: () => ctx },
    async (op, revision, travel) => {
      calls.push([op, revision, travel])
      if (op === 'begin' && short && calls.length === 1) return 0
      if (op === 'move') {
        assert.ok(!inFlight)
        inFlight = true
        if (delay) await new Promise(resolve => { pending = { resolve, due: clock + delay } })
        inFlight = false
        x = Math.round(travel * height)
        samples.push(x)
      }
      return direction
    }, [source], () => {
      assert.ok(!saved && !alphaCleared)
      assert.equal(++notifications, paints.length)
    })
  t.after(() => motion.dispose())
  motion.sync({ revision: 1, step: 'stroll' }, source.form)
  await setImmediate()
  let ticks = 0
  for (; ticks < 240; ticks++) {
    const time = ticks * 1000 / 60
    while (pending && pending.due <= time + 1e-6) {
      clock = pending.due
      pending.resolve()
      pending = undefined
      await setImmediate()
    }
    clock = time
    const result = motion.frame(1 / 60, false, false, false)
    await setImmediate()
    assert.ok(!result.blocked)
    if (result.done) break
  }
  assert.equal(notifications, paints.length)
  assert.equal(index, strip.length - 1)
  const distance = strip.at(-1).travel
  assert.deepEqual(calls[short ? 1 : 0], ['begin', 1, distance])
  assert.deepEqual(calls.at(-2), ['move', 1, distance])
  assert.deepEqual(calls.at(-1), ['end', 1, 0])
  const duration = strip.reduce((sum, k) => sum + k.ms, 0)
  assert.ok(Math.abs(clock - duration) <= delay * 2 + 34, 'clock drift ' + (clock - duration))
  const jumps = samples.map((pos, i) => pos - (samples[i - 1] ?? 0))
  assert.ok(jumps.every(jump => jump >= 0))
  assert.equal(samples.length, paints.length - 1)
  if (delay <= 1000 / 30) {
    assert.deepEqual(paints, strip.map((_, index) => index))
  } else {
    assert.ok(paints.length < strip.length && paints.length >= 1000 / delay * 1.8)
    for (const [i, key] of strip.entries()) {
      if (Object.keys(key.contacts).length === 2) assert.ok(paints.includes(i), 'missing landing at ' + i)
    }
  }
  return { clock, count: paints.length }
}

for (const source of [portrait, sprite()]) {
  test(source.form + ' keeps both feet planted at turnover in both directions and after a short-route retry', async t => {
    for (const direction of [-1, 1]) {
      for (const height of [252, 420, 630, 1386]) await walk(t, source, direction, height, 0)
      await walk(t, source, direction, 420, 0, true)
    }
  })
  test(source.form + ' preserves authored poses with one-refresh-late host responses', async t => {
    await walk(t, source, 1, 420, 1000 / 60)
  })
}

test('a slow host drops only expired swing poses and preserves walking speed', async t => {
  for (const delay of [20, 1000 / 28, 50]) {
    const { clock, count } = await walk(t, sprite(), -1, 420, delay)
    if (delay < 40) assert.ok(count * 1000 / clock >= 25)
  }
})

test('native motion presents only acknowledged pixels and releases the layer on interruption', async t => {
  globalThis.Image = class { naturalWidth = 960; naturalHeight = 64; async decode() {} }
  t.after(() => { delete globalThis.Image })
  const commands = [], painted = [], prepared = []
  const ctx = {
    save() {}, restore() {}, scale() {}, clearRect() {},
    drawImage(_source, sx) { prepared.push(sx) },
  }
  const canvas = { width: 480, height: 630, getContext: () => ctx }
  const replies = []
  const player = createDesktopMotion(canvas, async (op, rev, x, layer) => {
    commands.push([op, rev, x])
    if (op === 'move') {
      assert.equal(layer, canvas)
      assert.equal(prepared.length, replies.length + 1)
      const next = Promise.withResolvers()
      replies.push(next)
      return next.promise
    }
    return -1
  }, [sprite()], native => painted.push(native), true)
  player.sync({ revision: 42, step: 'walk' }, 'q')
  await setImmediate()
  player.frame(0, false, false, false)
  await setImmediate()
  assert.equal(player.nativeVisible, false)
  for (let i = 0; i < 12; i++) player.frame(1 / 60, false, false, false)
  assert.deepEqual(commands[1], ['move', 42, 0])
  assert.deepEqual(painted, [])
  replies[0].resolve(-1)
  await setImmediate()
  assert.deepEqual(painted, [true])
  assert.equal(player.nativeVisible, true)
  player.sync({ revision: 42, step: 'walk' }, 'q')
  assert.equal(player.presentedClip, 'walk')
  assert.equal(replies.length, 1, 'first transmission does not skip visible steps')
  assert.equal(player.nativeVisible, true)
  player.frame(.04, false, false, false)
  assert.equal(replies.length, 2)
  player.reset()
  assert.equal(player.nativeVisible, false)
  assert.equal(player.presentedClip, undefined)
  replies[1].resolve(-1)
  await setImmediate()
  assert.deepEqual(commands.map(c => c[0]), ['begin', 'move', 'move', 'end'])
  assert.deepEqual(painted, [true])
  player.dispose()
})

test('a pending pose cannot repaint after a lock or a change of revision', async t => {
  globalThis.Image = class { naturalWidth = 1024; naturalHeight = 1536; async decode() {} }
  t.after(() => { delete globalThis.Image })
  for (const lock of [true, false]) {
    const calls = []
    let notify = 0, reply
    const ctx = { clearRect() {}, save() {}, scale() {}, restore() {}, translate() {}, drawImage() {} }
    const motion = createDesktopMotion({ width: 480, height: 630, getContext: () => ctx },
      async op => {
        calls.push(op)
        return op === 'move' ? new Promise(resolve => { reply = resolve }) : 1
      }, [portrait], () => { notify++ })
    motion.sync({ revision: 1, step: 'walk' }, 'mature')
    await setImmediate()
    motion.frame(0, false, false, false)
    await setImmediate()
    for (let i = 0; i < 20; i++) motion.frame(1 / 60, false, false, false)
    assert.equal(notify, 1)
    if (lock) assert.ok(motion.frame(1 / 60, false, true, false).blocked)
    else motion.sync({ revision: 2, step: 'stable', posture: 'idle' }, 'mature')
    reply(1)
    await setImmediate()
    assert.deepEqual(calls, ['begin', 'move', 'end'])
    assert.equal(notify, 1)
    motion.dispose()
  }
})
