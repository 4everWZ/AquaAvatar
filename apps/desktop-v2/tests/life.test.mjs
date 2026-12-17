import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import fixture from '../../../packages/contracts/bedtime.json' with { type: 'json' }
import { createLifePlayer } from '../src/life.ts'

function snapshot(index) {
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
  const player = createLifePlayer(async (source, value, rev) => {
    if (source === 'snapshot') return snapshot(index)
    assert.equal(rev, index + 1)
    if (source === 'invite') assert.equal(value, 'nap')
    else {
      assert.equal(source, 'complete')
      assert.equal(value, fixture.steps[index].id)
    }
    calls.push([source, value])
    return snapshot(++index)
  }, (s, clip) => displayed.push(clip), text => notices.push(text))
  t.after(() => player.dispose())
  player.visible(true)
  await setImmediate()
  await player.invite()
  const frame = (clip, ready = true) => player.frame({ dt: .1, sprite: { clip, ready } })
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
    frame(step.clip)
    frame(step.clip)
    assert.equal(calls.length, before + 1)
    await setImmediate()
  }
  assert.deepEqual(displayed, fixture.steps.map(step => step.clip))
  assert.deepEqual(notices, ['好呀，准备休息'])
  player.accept(snapshot(1))
  assert.equal(displayed.at(-1), 'nap')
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
  player.accept(snapshot(6))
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
