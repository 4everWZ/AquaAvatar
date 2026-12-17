import { test } from 'node:test'
import assert from 'node:assert/strict'
import { voicePerformance } from '../src/voicePerformance.ts'

test('read and listen outlive playout, cancellation and stale speech', () => {
  const changes = [], levels = []
  const voice = voicePerformance(s => changes.push(s), n => levels.push(n))
  const state = state => voice.receive({ state })
  state('connecting')
  voice.text('speaking')
  state('listening')
  state('thinking')
  state('speaking')
  assert.equal(levels.at(-1), 0)
  voice.receive({speech: .4})
  voice.receive({speech: 0})
  voice.receive({speech: .7})
  voice.receive({interrupted: true})
  voice.receive({speech: .8})
  assert.deepEqual(levels.slice(-4), [.4, 0, .7, 0])
  assert.deepEqual(changes, ['idle', 'idle', 'thinking', 'speaking', 'idle'])
  state('error')
  voice.receive({speech:.3})
  assert.equal(levels.at(-1), null)
  voice.text('speaking')
  assert.equal(changes.at(-1), 'speaking')
})
