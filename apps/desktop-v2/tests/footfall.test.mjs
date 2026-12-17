import assert from 'node:assert/strict'
import test from 'node:test'
import { aspect, chibiSteps, matureSteps, walkArt, qScale, gaits } from '../../../characters/dafeiyu/locomotion.mjs'
import { createLocomotionRegistry } from '../../../packages/engine/locomotion.mjs'

test('both Aqua forms register all speed and space variants without fallback', () => {
  const registry = createLocomotionRegistry(gaits, (_, error) => { throw error })
  for (const [form, plan] of [['q', chibiSteps], ['mature', matureSteps]]) {
    for (const lively of [true, false]) for (const short of [true, false]) {
      assert.deepEqual(registry.get('dafeiyu.' + form, lively, short), plan(lively, short))
    }
  }
})

test('both gaits reserve only the distance they actually cover, at any speed', () => {
  for (const plan of [chibiSteps, matureSteps]) {
    for (const lively of [true, false]) {
      const full = plan(lively)
      const short = plan(lively, true)
      assert.ok(short.at(-1).travel < full.at(-1).travel)
      for (const strip of [short, full]) {
        assert.equal(strip[0].travel, 0)
        assert.ok(strip.at(-1).travel <= 0.56)
        for (let i = 1; i < strip.length; i++) {
          assert.ok(strip[i].ms > 0)
          assert.ok(strip[i].travel >= strip[i - 1].travel)
          if (plan === matureSteps) {
            const { art, x, y, scale } = strip[i]
            assert.ok(walkArt.includes(art))
            assert.ok(x >= 0 && x + 1024 * scale <= aspect)
            assert.ok(y + 1536 * scale <= 1.08) // transparent margin below the shoes
          }
        }
      }
    }
  }
})

// Use sole centres measured on the source drawings. Compare screen space,
// including the integer rounding performed by SetWindowPos on Windows.
function planted(samples) {
  for (const height of [252, 420, 630, 1386]) {
    for (const dir of [-1, 1]) {
      const x = samples.map(([window, foot]) => Math.round(dir * window * height) + dir * foot * height)
      assert.ok(Math.max(...x) - Math.min(...x) <= 1.000001)
    }
  }
}

test('each loaded shoe stays on one desktop point through both weight transfers', () => {
  const m = matureSteps(false)
  const spots = (start, soles) => soles.map((x, i) => {
    const k = m[start + i]
    return [k.travel, k.x + k.scale * x]
  })
  assert.equal(m[0].art, 'settle')
  assert.equal(m.at(-1).art, 'settle')
  planted(spots(0, [627, 609, 575, 488]))
  planted(spots(3, [812, 842, 742, 627, 609, 575, 460]))
  planted(spots(9, [840, 842, 742, 627]))
  for (const k of m) {
    const floor = { settle: 1477, pass: 1418, reach: 1407, stride: 1382, trail: 1381, through: 1369, side: 1344 }
    assert.ok(Math.abs(k.y + k.scale * floor[k.art] - 0.934) < 1e-6)
  }
  const q = chibiSteps(true)
  const support = (start, xs) => planted(xs.map((x, i) => [q[start+i].travel, -x * qScale]))
  support(0, [1, 17, 26, 31])
  for (let i = 3; i + 6 < q.length; i += 12) {
    support(i, [-41, -38, -26, -13, 0, 10, 12])
    if (i + 12 < q.length) support(i + 6, [-30, -26, -16, 1, 17, 26, 31])
  }
})
