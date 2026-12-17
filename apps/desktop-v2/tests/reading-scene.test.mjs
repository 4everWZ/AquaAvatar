import test from 'node:test'
import assert from 'node:assert/strict'
import { roomCrops, seating, furniture, roomPacket } from '../src/readingScene.mjs'
import { localPlugins, isStandingTail } from '../../../characters/dafeiyu/local.mjs'
import { standingBodyPlugin } from '../../../plugins/reading-portrait/standing.mjs'
import { spritePetPlugin } from '../../../plugins/sprite-pet/index.mjs'
import { bodyPlugin } from '../../../plugins/body/index.mjs'

test('the desktop and viewer share the marked standing rig and preserve sprite precedence', () => {
  assert.equal(isStandingTail({ format: 'aqua-standing-tail', apiVersion: 1 }), true)
  assert.equal(isStandingTail(null), false)
  assert.equal(isStandingTail({ format: 'aqua-standing-tail', apiVersion: 2 }), false)
  assert.equal(localPlugins({ form: 'mature' })[0], standingBodyPlugin)
  assert.equal(localPlugins({ form: 'q' })[0], bodyPlugin)
  assert.equal(localPlugins({ form: 'mature', spriteManifest: {} })[1], spritePetPlugin)
})

test('the sofa and the whole drawing including both flukes stay in both crops without rescaling parts', () => {
  const portrait = { width: 1024, height: 1536, anchor: [455, 905] }
  const [left, top, scale] = seating(portrait)
  assert.deepEqual([left + 455 * scale, top + 905 * scale], [765, 624])
  for (const [x, y, w, h] of Object.values(roomCrops)) {
    assert.equal(w * 9, h * 16)
    for (const [px, py] of [[463, 64], [394, 1506], [517, 1467], [1014, 1468]]) {
      const u = (left + px * scale - x) / w
      const v = (top + py * scale - y) / h
      assert.ok(u > 0 && u < 1 && v > 0 && v < 1)
    }
  }
  assert.deepEqual(furniture.map(({ id }) => id), ['read', 'nap'])
  assert.deepEqual(roomPacket(null, 'off'), new Uint8Array([0]))
})
