// The generator pipes decoded alpha pages, in manifest order, over stdin.
// Keep geometry, contact and mask checks on the same code paths as desktop.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateSpriteManifest, DESKTOP_CLIPS } from '../../packages/engine/sprite-manifest.mjs'
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs'
import { bindSpriteWalk } from '../../apps/desktop-v2/src/gaits.mjs'
import { silhouette } from '../../apps/desktop-v2/src/geometry.ts'
import { motionSources } from '../../characters/dafeiyu/locomotion.mjs'

const pack = validateSpriteManifest(JSON.parse(readFileSync(process.argv[2], 'utf8')), 'q')
assert.deepEqual(new Set(Object.keys(pack.clips)), new Set([...DESKTOP_CLIPS.filter(k => k !== 'tap_tail'), 'put_book']))
assert.equal(pack.hitZones.tail, undefined)
const bytes = readFileSync(0)
let offset = 0
const pages = new Map()
for (const [key, { width, height }] of Object.entries(pack.atlases)) {
  const end = offset + width * height
  pages.set(key, { width, height, alpha: bytes.subarray(offset, end) })
  offset = end
}
assert.equal(offset, bytes.length)
const sprite = spritePetPlugin.create({ spriteManifest: pack, initialAtlases: pages })
const pixels = new Uint8ClampedArray(160 * 210 * 4)
let checked = 0
for (const [clip, spec] of Object.entries(pack.clips)) {
  for (const [index, cell] of spec.frames.entries()) {
    const frame = { behavior: { clip, clipTime: (index + .25) / spec.fps, facing: 1 } }
    const [command] = sprite.buildFrame(frame)
    assert.deepEqual(frame.sprite, { clip, index, ready: true })
    assert.equal(command.sourceKey, cell.atlas)
    const [left, top, width, height] = cell.rect
    assert.deepEqual([...command.mesh.positions], [0, 0, width, 0, 0, height, width, height])
    const page = command.source
    for (let y = 0; y < 210; y++) {
      const row = (top + Math.floor((y + .5) * height / 210)) * page.width
      for (let x = 0; x < 160; x++) {
        pixels[(y * 160 + x) * 4 + 3] = page.alpha[row + left + Math.floor((x + .5) * width / 160)]
      }
    }
    assert.ok(silhouette(pixels, 160, 210, clip === 'walk' ? 0 : 8, 72).length, clip + ' ' + index)
    checked++
  }
}
const walk = bindSpriteWalk('q', pack, motionSources.q, '')
const cycle = walk.plan(false, true)
assert.equal(cycle.length, 17)
assert.equal(new Set(cycle.map(sample => sample.art)).size, 2)
assert.ok(cycle.every(sample => Math.abs(sample.x) < 1e-6 && Math.abs(sample.y) < 1e-6))
sprite.dispose()
console.log(checked, 'sprite frames and masks verified. Walk spans two atlases.')
