import test from 'node:test'
import assert from 'node:assert/strict'
import { roomCrops, roomCrop, seating, furniture, readingNook, roomPacket, paintRoom, paintReader } from '../src/readingScene.mjs'
import { localPlugins, standingMarker } from '../../../characters/dafeiyu/local.mjs'
import { standingPortraitPlugin } from '../../../plugins/reading-portrait/standing.mjs'
import { spritePetPlugin } from '../../../plugins/sprite-pet/index.mjs'
import { bodyPlugin } from '../../../plugins/body/index.mjs'

test('the desktop and viewer share the marked standing rig and preserve sprite precedence', () => {
  const marker = { format: 'aqua-standing-portrait', apiVersion: 1, pose: 'upright' }
  assert.deepEqual(standingMarker({ ...marker, notes: 'private' }), marker)
  assert.throws(() => standingMarker(null), /Unsupported/)
  assert.throws(() => standingMarker({ ...marker, pose: undefined }), /Unsupported/)
  assert.throws(() => standingMarker({ ...marker, apiVersion: 2 }), /Unsupported/)
  assert.throws(() => standingMarker({ ...marker, format: 'aqua-standing-tail' }), /Unsupported/)
  assert.deepEqual(localPlugins({ form: 'mature' }), [standingPortraitPlugin])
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
  assert.deepEqual(roomCrop(portrait, 'compact'), roomCrops.wide)
  assert.deepEqual(roomPacket(null, 'off'), new Uint8Array([0]))
})

test('registered rooms share one transform with the reader and add no second contact shadow', () => {
  const scene = { width: 2496, height: 1664, origin: [704, 64] }
  const backdrop = { width: 2496, height: 1664 }
  const portrait = {
    width: 1408, height: 1600, anchor: [696, 920], scene,
    draw(ctx) { return ctx.point(...this.anchor) },
  }
  assert.deepEqual(seating(portrait), [704, 64, 1])
  assert.deepEqual(roomCrop(portrait, 'close'), [600, 64, 1600, 900])
  assert.deepEqual(readingNook.map(item => item.id), furniture.map(item => item.id))
  const ctx = {
    canvas: { width: 1600, height: 900 },
    save() { this.s = 1; this.x = this.y = 0 },
    restore() {},
    scale(x, y) { assert.ok(Math.abs(x - y) < 1e-9); this.s *= x },
    translate(x, y) { this.x += x * this.s; this.y += y * this.s },
    point(x, y) { return [this.x + x * this.s, this.y + y * this.s].map(Math.round) },
    clearRect(...extent) {
      assert.deepEqual(extent, [0, 0, 1600, 900])
      this.cleared = true
    },
    drawImage(image, x, y, w, h) {
      assert.ok(this.cleared)
      this.cleared = false
      assert.equal(image, backdrop)
      assert.deepEqual([x, y, w, h], [0, 0, 2496, 1664])
      this.bounds = [this.point(x, y), this.point(w, h)]
      this.seat = this.point(1400, 984)
    },
  }
  for (const camera of ['compact', 'close', 'wide', 'compact']) {
    paintRoom(ctx, backdrop, camera, portrait)
    const expected = camera === 'close' ? [[-600, -64], [1896, 1600]] : [[125, 0], [1475, 900]]
    assert.deepEqual(ctx.bounds, expected)
    assert.deepEqual(paintReader(ctx, portrait, camera, {}), ctx.seat)
  }
  assert.throws(() => paintRoom(ctx, { width: 1600, height: 900 }, 'wide', portrait), /dimensions/)
  assert.throws(() => paintRoom(ctx, { width: 1600, height: 900 }, 'compact', portrait), /dimensions/)
  paintRoom(ctx, null, 'compact', portrait)
  assert.equal(ctx.cleared, true)
})
