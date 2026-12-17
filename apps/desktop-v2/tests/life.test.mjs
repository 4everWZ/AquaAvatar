import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import fixture from '../../../packages/contracts/bedtime.json' with { type: 'json' }
import { createLifePlayer } from '../src/life.ts'
import { createDesktopMotion } from '../src/desktopMotion.ts'
import { supportsPosture } from '../src/gaits.mjs'

function snapshot(step) {
  const index = typeof step === 'number' ? step : fixture.steps.findIndex(s => s.id === step)
  const { id, posture, location } = fixture.steps[index]
  const pending = index > 0 && index < fixture.steps.length - 1
  return {
    revision: index + 1, step: pending ? id : 'stable', posture, location,
    pending: pending ? 'nap' : null, next_at: 0, save_error: false,
  }
}

test('acknowledges only visible ready clips, once per revision, through nap', async t => {
  const displayed = [], calls = [], notices = []
  let index = 0
  const player = createLifePlayer(async (source, value, rev, _, canPutBook) => {
    if (source === 'snapshot') return snapshot(index)
    assert.equal(rev, index + 1)
    if (source === 'invite') assert.equal(value, 'nap')
    else {
      assert.equal(source, 'complete')
      assert.equal(value, fixture.steps[index].id)
      assert.equal(canPutBook, value === 'close_book' || value === 'put_book')
    }
    calls.push([source, value])
    return snapshot(++index)
  }, (s, clip) => displayed.push(clip), text => notices.push(text), undefined, () => ({ frames: 3, loop: false }))
  t.after(() => player.dispose())
  player.visible(true)
  await setImmediate()
  await player.invite()
  const frame = (clip, ready = true, index = 0) => player.frame({ dt: .1, sprite: { clip, ready, index } })
  player.visible(false)
  for (let i = 0; i < 20; i++) frame('read_out')
  player.visible(true)
  await setImmediate()
  for (const step of fixture.steps.slice(1, -1)) {
    const before = calls.length
    for (let i = 0; i < 10; i++) {
      frame(step.clip, false)
      frame('pet_head')
    }
    for (let n = 100; n < step.durationMs; n += 100) frame(step.clip)
    assert.equal(calls.length, before)
    frame(step.clip, true, 2)
    frame(step.clip, true, 2)
    if (step.id === 'walk') {
      // Matching the old timed sprite must not advance a real window walk.
      assert.equal(calls.length, before)
      player.motion(snapshot(index).revision, .1, { active: true, ready: true, done: true, clip: step.clip })
    }
    assert.equal(calls.length, before + 1)
    await setImmediate()
  }
  assert.deepEqual(displayed, fixture.steps.map(step => step.clip))
  assert.deepEqual(notices, ['好呀，准备休息'])
  player.accept(snapshot(1))
  assert.equal(displayed.at(-1), 'nap')
})

test('a frozen last pose, hidden frames and unloaded cells cannot confirm a book handoff', async t => {
  const calls = [], displayed = []
  const player = createLifePlayer(async (source, step, rev, _, canPutBook) => {
    if (source === 'snapshot') return snapshot('put_book')
    calls.push([source, step, rev, canPutBook])
    return snapshot('stand')
  }, (_, clip, replay) => displayed.push([clip, replay]), () => {}, undefined, () => ({ frames: 4, loop: false }))
  t.after(() => player.dispose())
  const frame = (index, ready = true, clip = 'put_book') => player.frame({ dt: .1, sprite: { index, ready, clip } })
  player.visible(true)
  await setImmediate()
  for (let i = 0; i < 30; i++) frame(3)
  assert.deepEqual(displayed, [['put_book', undefined], ['put_book', true]]) // one explicit retry
  player.visible(false)
  frame(0)
  player.visible(true)
  await setImmediate()
  for (let i = 0; i < 30; i++) frame(3)
  assert.deepEqual(calls, [])
  for (let i = 0; i < 25; i++) {
    frame(1)
    frame(3, false)
    frame(3, true, 'pet_head')
  }
  assert.deepEqual(calls, [])
  frame(3)
  frame(3)
  await setImmediate()
  frame(3)
  assert.deepEqual(calls, [['complete', 'put_book', snapshot('put_book').revision, true]])
  assert.deepEqual(displayed.at(-1), ['idle', undefined])
})

test('without a usable handoff the old pack skips it, and a replaced pack cancels it', async t => {
  for (const info of [undefined, { frames: 1, loop: false }, { frames: 4, loop: true }]) {
    for (const step of ['close_book', 'put_book']) {
      const calls = []
      const player = createLifePlayer(async (source, value, rev, _, canPutBook) => {
        if (source === 'snapshot') return snapshot(step)
        calls.push([source, value, rev, canPutBook])
        return { ...snapshot('read'), revision: rev + 1 }
      }, () => {}, () => {}, undefined, () => info)
      t.after(() => player.dispose())
      player.visible(true)
      await setImmediate()
      for (let i = 0; i < 12; i++) player.frame({ dt: .1, sprite: { clip: 'read_out', ready: true } })
      assert.deepEqual(calls, [[step === 'close_book' ? 'complete' : 'cancel', step, snapshot(step).revision, false]])
    }
  }
})

const stride = { active: true, ready: true, clip: 'walk', done: false, blocked: false }
const stroll = { ...snapshot(0), step: 'stroll', posture: 'walk', location: 'room', revision: 12 }

// Drive the real decoder/control flow with synthetic plates and atlas cells.
// A two-second tick simulates a slow WebView and must never skip a key pose.
function motionFixture(t, form, sequence) {
  const loaded = [], painted = [], travel = [], commands = []
  let index = 0
  let state
  const frames = Array.from({ length: 12 }, (_, i) => ({
    atlas: 'walk', rect: [i * 16, 0, 16, 16], offset: [-8, 0],
  }))
  const clip = { fps: 12, loop: true, facing: 'side', mirrorable: true, faceOverlay: 'none', pivot: [0.5, 1], frames }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({
    apiVersion: 1, format: 'aqua-sprite-pack', profile: 'full', form: 'q', defaultClip: 'idle',
    designWidth: 512, designHeight: 512, bounds: [0, 0, 512, 512], padding: 0,
    hitZones: { head: [0, 0, 1, .5], body: [0, .5, 1, 1], tail: [0, .5, .1, 1] },
    clips: { idle: clip, walk: clip },
    atlases: { walk: { file: 'walk.webp', mime: 'image/webp', width: 1024, height: 1536 } },
  }) }))
  globalThis.document = { baseURI: 'https://example.test/' }
  globalThis.Image = class {
    naturalWidth = 1024
    naturalHeight = 1536
    async decode() { loaded.push(this.src.split('/').at(-1)) }
  }
  const ctx = {
    save() {}, restore() {}, clearRect() {}, scale() {}, translate() {},
    drawImage(img, ...coords) {
      assert.ok(coords.every(Number.isFinite))
      painted.push(img.src.split('/').at(-1))
    },
  }
  const motion = createDesktopMotion({ width: 480, height: 630, getContext: () => ctx }, async (action, revision, distance) => {
    travel.push([action, revision, distance])
    return -1
  })
  const player = createLifePlayer(async (source, step, revision) => {
    if (source !== 'snapshot') {
      commands.push([source, step, revision])
      index++
    }
    return sequence[index]
  }, next => {
    state = next
    motion.sync(state, form)
  }, () => {}, () => motion.canStroll(form))
  t.after(() => {
    player.dispose()
    motion.dispose()
    delete globalThis.document
    delete globalThis.Image
  })
  player.visible(true)
  return {
    loaded, painted, travel, commands, motion,
    async tick(paused = false) {
      await setImmediate()
      const frame = motion.frame(2, paused, false, false)
      if (!paused) player.motion(state.revision, 2, frame)
      return frame
    },
  }
}

test('only Chibi offers sitting and snacks, and stale activities never load Mature plates', async t => {
  const actions = ['eat', 'sit', 'nap', 'read', 'stroll', 'idle']
  const offered = (form, reading) => actions.filter(name => supportsPosture(form, name, reading))
  assert.deepEqual(offered('q', false), actions)
  assert.deepEqual(offered('mature', true), ['nap', 'read', 'stroll', 'idle'])
  assert.deepEqual(offered('mature', false), ['nap', 'stroll', 'idle'])
  const scene = motionFixture(t, 'mature', [{ ...snapshot(0), posture: 'sit' }])
  assert.equal((await scene.tick()).active, false)
  assert.equal(scene.motion.sync({ ...snapshot(0), revision: 2, posture: 'eat', step: 'deferred' }, 'mature'), false)
  assert.equal((await scene.tick()).active, false)
  assert.deepEqual(scene.loaded, [])
  assert.deepEqual(scene.commands, [])
})

test('the last Mature drawing stays visible during decode without counting as the next step', async t => {
  const scene = motionFixture(t, 'mature', [snapshot('nap')])
  await scene.tick()
  scene.motion.sync(stroll, 'mature')
  assert.ok(scene.motion.holding)
  assert.equal(scene.motion.frame(0.1, false, false, false).ready, false)
  await setImmediate()
  assert.equal(scene.motion.frame(0.1, false, false, false).ready, false)
  await setImmediate()
  assert.ok(scene.motion.frame(0.1, false, false, false).ready)
  assert.equal(scene.motion.holding, false)
  assert.deepEqual(scene.painted, ['nap.png', 'settle.png'])
  assert.equal(scene.motion.sync(snapshot('stand'), 'q'), false)
  assert.equal(scene.motion.holding, false)
})

test('a transition absent from this form cancels without painting or completing it', async t => {
  const scene = motionFixture(t, 'mature', [snapshot(1), snapshot(0)])
  assert.equal((await scene.tick()).blocked, true)
  assert.deepEqual(scene.painted, [])
  assert.deepEqual(scene.commands, [['cancel', 'close_book', 2]])
})

test('Mature reaches nap after a real walk, without credit for paused time', async t => {
  const sequence = [snapshot('walk'), snapshot('nap')]
  const scene = motionFixture(t, 'mature', sequence)
  for (let i = 0; i < 20; i++) await scene.tick(true)
  assert.deepEqual(scene.painted, [])
  assert.deepEqual(scene.commands, [])
  const clips = new Set()
  for (let i = 0; i < 120; i++) {
    const frame = await scene.tick()
    if (frame.ready) clips.add(frame.clip)
    if (frame.ready && frame.clip === 'nap') break
  }
  assert.deepEqual([...clips], ['walk', 'nap'])
  assert.deepEqual(scene.commands, sequence.slice(0, -1).map(s => ['complete', s.step, s.revision]))
  assert.equal(scene.painted.at(-1), 'nap.png')
  assert.equal(scene.painted.length, 14)
  assert.equal(scene.travel[0][0], 'begin')
  assert.equal(scene.travel.at(-1)[0], 'end')
})

for (const form of ['q', 'mature']) {
  test(form + ' stroll waits for native displacement, freezes when paused and finishes on the last painted step', async t => {
    const scene = motionFixture(t, form, [stroll, { ...snapshot(0), posture: 'idle', revision: 13 }])
    for (let i = 0; i < 8; i++) await scene.tick()
    await setImmediate() // Paint the last move already accepted by the host.
    const before = [scene.travel.length, scene.painted.length]
    assert.ok(before.every(n => n > 1))
    for (let i = 0; i < 15; i++) await scene.tick(true)
    assert.deepEqual([scene.travel.length, scene.painted.length], before)
    assert.deepEqual(scene.commands, [])
    for (let i = 0; i < 100 && !scene.commands.length; i++) await scene.tick()
    const moves = scene.travel.filter(([action]) => action === 'move').map(([, , d]) => d)
    assert.ok(moves.length > 4 && moves.every((d, i) => d > (moves[i - 1] ?? 0)))
    assert.deepEqual(scene.travel[0], ['begin', 12, moves.at(-1)])
    assert.deepEqual(scene.travel.at(-1), ['end', 12, 0])
    assert.deepEqual(scene.commands, [['complete', 'stroll', 12]])
    assert.equal((await scene.tick()).active, false)
  })
}

test('only the visible active revision can acknowledge a stroll, exactly once after the last step', async t => {
  const calls = []
  const player = createLifePlayer(async (source, value, revision, available) => {
    calls.push([source, value, revision, available])
    return source === 'snapshot' ? stroll : { ...snapshot(0), revision: 13 }
  }, () => {}, () => {}, () => true)
  t.after(() => player.dispose())
  player.visible(true)
  await setImmediate()
  player.motion(11, .1, { ...stride, done: true })
  player.motion(12, .1, { ...stride, ready: false, done: true })
  player.motion(12, .1, { ...stride, active: false, done: true })
  for (let n = 0; n < 80; n++) player.motion(12, .1, stride)
  player.visible(false)
  player.motion(12, .1, { ...stride, done: true })
  assert.deepEqual(calls, [['snapshot', '', 0, true]])
  player.visible(true)
  await setImmediate()
  for (let n = 0; n < 2; n++) player.motion(12, .1, { ...stride, done: true })
  await setImmediate()
  player.interrupt(12)
  assert.deepEqual(calls.slice(1), [['snapshot', '', 12, true], ['complete', 'stroll', 12, false]])
})

test('blocked walks distinguish a skipped bedside displacement from failed art and a cancelled stroll', async t => {
  for (const [state, ready, command] of [
    [stroll, true, 'cancel'], [stroll, false, 'cancel'], [snapshot('walk'), true, 'complete'],
    [snapshot('walk'), false, 'cancel'], [snapshot(1), false, 'cancel'],
  ]) {
    const calls = []
    const player = createLifePlayer(async (source, value, revision) => {
      if (source === 'snapshot') return state
      calls.push([source, value, revision])
      return { ...snapshot(0), revision: state.revision + 1 }
    }, () => {}, () => {})
    t.after(() => player.dispose())
    player.visible(true)
    await setImmediate()
    player.motion(state.revision, .01, { ...stride, ready, blocked: true })
    await setImmediate()
    assert.deepEqual(calls, [[command, state.step, state.revision]])
  }
})

test('a late snapshot can neither swallow an interruption nor cancel the next activity', async t => {
  for (const replaced of [false, true]) {
    const reply = Promise.withResolvers()
    const calls = []
    const player = createLifePlayer(async (source, value, revision) => {
      if (source === 'snapshot') return reply.promise
      calls.push([source, value, revision])
      return { ...snapshot(0), revision: 13 }
    }, () => {}, () => {})
    t.after(() => player.dispose())
    player.accept(stroll)
    player.visible(true)
    player.interrupt(12)
    player.visible(false)
    if (replaced) player.accept({ ...stroll, revision: 13 })
    reply.resolve(stroll)
    await setImmediate()
    assert.deepEqual(calls, replaced ? [] : [['cancel', 'stroll', 12]])
  }
})

test('Mature overlay clips use the same visible duration and revision checks as sprite transitions', async t => {
  const calls = []
  const player = createLifePlayer(async (source, value, revision) => {
    if (source === 'snapshot') return snapshot(1)
    calls.push([source, value, revision])
    return snapshot(2)
  }, () => {}, () => {})
  t.after(() => player.dispose())
  player.visible(true)
  await setImmediate()
  const close = { ...stride, clip: 'read_out' }
  for (let i = 0; i < 10; i++) {
    player.motion(1, .1, close)
    player.motion(2, .1, { ...close, ready: false })
    player.motion(2, .1, stride)
  }
  for (let i = 0; i < 8; i++) player.motion(2, .1, close)
  assert.deepEqual(calls, [])
  player.motion(2, .1, close)
  assert.deepEqual(calls, [['complete', 'close_book', 2]])
})

test('interrupting a new stroll while a previous acknowledgement is pending still releases the new revision', async t => {
  const reply = Promise.withResolvers()
  const calls = []
  const player = createLifePlayer(async (source, value, revision) => {
    if (source === 'snapshot') return stroll
    calls.push([source, value, revision])
    if (source === 'complete') return reply.promise
    return { ...snapshot(0), revision: 15 }
  }, () => {}, () => {})
  t.after(() => player.dispose())
  player.visible(true)
  await setImmediate()
  player.motion(12, .1, { ...stride, done: true })
  player.accept({ ...stroll, revision: 14 })
  player.interrupt(14)
  reply.resolve({ ...snapshot(0), revision: 13 })
  await setImmediate()
  assert.deepEqual(calls, [['complete', 'stroll', 12], ['cancel', 'stroll', 14]])
})

test('deferred invitation keeps book, supports cancellation and ignores stale IPC after disposal', async () => {
  const shown = []
  const calls = []
  const player = createLifePlayer(async (source, value, revision) => {
    calls.push([source, value, revision])
    return { ...snapshot(0), revision: revision + 1,
      ...(source === 'invite' ? { step: 'deferred', outcome: 'deferred', pending: 'nap' } : {}) }
  }, (s, clip) => shown.push(clip), () => {})
  player.accept(snapshot(0))
  await player.invite()
  await player.invite()
  player.dispose()
  player.accept(snapshot('nap'))
  assert.deepEqual(calls, [['invite', 'nap', 1], ['cancel', '', 2]])
  assert.deepEqual(shown, ['read', 'read', 'read'])
})

test('a queued sofa invitation stays read and furniture cannot cancel a pending bedtime', async t => {
  const calls = []
  const answer = Promise.withResolvers()
  const player = createLifePlayer(async (source, value) => {
    if (source === 'snapshot') return answer.promise
    calls.push([source, value])
    return { ...snapshot(0), revision: 2 }
  }, () => {}, () => {})
  t.after(() => player.dispose())
  player.accept(snapshot(0))
  player.visible(true)
  player.furniture('read')
  answer.resolve(snapshot(0))
  await setImmediate()
  player.accept(snapshot(2))
  await player.furniture('nap')
  await player.furniture('read')
  assert.deepEqual(calls, [['invite', 'read']])
})

test('a cancellation arriving during a completion applies to the same plan only', async t => {
  for (const overridden of [false, true]) {
    const calls = []
    const ack = Promise.withResolvers()
    const player = createLifePlayer(async (source, value, rev) => {
      calls.push([source, rev])
      if (source === 'snapshot') return snapshot(1)
      if (source === 'complete') return ack.promise
      return { ...snapshot(0), revision: 4 }
    }, () => {}, () => {})
    t.after(() => player.dispose())
    player.visible(true)
    await setImmediate()
    for (let i = 0; i < 9; i++) player.frame({ dt: .1, sprite: { clip: 'read_out', ready: true } })
    player.invite()
    if (overridden) player.accept({ ...snapshot(0), revision: 4 })
    ack.resolve(snapshot(2))
    await setImmediate()
    assert.deepEqual(calls.filter(([s]) => s === 'cancel'), overridden ? [] : [['cancel', 3]])
  }
})
