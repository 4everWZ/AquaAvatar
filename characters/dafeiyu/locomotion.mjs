// All displacements and destinations are fractions of the physical window
// height. The drawing and the native window always advance by the same sample.
export const aspect = 480 / 630
export const qScale = aspect / 512

// Sole centres in the original left-facing Blender cycle, measured relative
// to its pivot. At double support (3 and 9) change feet without changing x.
const far = [-41, -38, -26, -13, 0, 10, 12]
const near = [-30, -26, -16, 1, 17, 26, 31]
const floor = [382, 381, 377, 380, 381, 381, 380, 384, 379, 380, 379, 379]

export function chibiSteps(lively, short = false) {
  const loops = short ? 1 : lively ? 3 : 2
  const result = []
  let travel = 0
  for (let n = 0; n <= 12 * loops; n++) {
    const frame = n % 12
    if (n) {
      const track = frame >= 4 && frame <= 9 ? far : near
      const k = (n + 2) % 6
      travel += (track[k+1] - track[k]) * qScale
    }
    const ms = n === 0 || n === 12 * loops ? 125 : lively ? 64 : 83
    const contacts = {}
    if (frame >= 3 && frame <= 9) contacts.far = [-far[frame - 3] * qScale, 0.829]
    if (frame <= 3 || frame >= 9) contacts.near = [-near[(frame + 3) % 12] * qScale, 0.829]
    result.push({ art: 'q', frame, floor: floor[frame], travel, ms, contacts })
  }
  return result
}

// [top of hair, grounded sole y, loaded shoe x, landing shoe x].
// The original art stays rigid. The active shoe, not the picture centre,
// determines where it is registered as the knee swings through.
const soles = {
  settle: [21, 1477, 627],
  pass: [51, 1418, 609],
  reach: [49, 1407, 575],
  stride: [42, 1382, 488, 812],
  trail: [40, 1381, 460, 840],
  through: [136, 1369, 842],
  side: [151, 1344, 742],
}

export const walkArt = Object.keys(soles)

export function matureSteps(lively, short = false) {
  const result = []
  let contact = 0
  let foot = 0
  function pose(art, displacement, ms) {
    const [top, floor, loaded, landing] = soles[art]
    const scale = 0.80 / (floor - top)
    const travel = contact + displacement
    const x = 0.452 + contact - travel - loaded * scale
    const y = 0.934 - floor * scale
    const contacts = { [foot]: [x + loaded * scale, y + floor * scale] }
    if (landing) {
      foot = 1 - foot
      contacts[foot] = [x + landing * scale, y + floor * scale]
      contact += (landing - loaded) * scale
    }
    result.push({ art, x, y, scale, travel, ms: lively ? Math.round(ms * 0.86) : ms, contacts })
  }
  pose('settle', 0, 155)
  for (const key of short ? ['stride'] : ['stride', 'trail']) {
    pose('pass', 0.016, 115)
    pose('reach', 0.046, 110)
    pose(key, 0.085, 140)
    pose('through', -0.105, 105)
    pose('side', -0.065, 125)
    pose('settle', 0, 140)
  }
  return result
}

export const gaits = Object.entries({ q: chibiSteps, mature: matureSteps }).map(([form, steps]) => ({
  id: 'dafeiyu.' + form, domain: 'locomotion', apiVersion: 1, kind: 'ground',
  plan: ({ lively, short }) => steps(lively, short),
}))

// Only the original Blender bake has measured soles for this fallback.
export const motionSources = {
  q: {
    plugin: gaits[0], direction: -1, baseline: 0.829,
    legacySize: [512, 512], legacyFrames: floor.length,
  },
  mature: {
    plugin: gaits[1], direction: 1, plates: 'motion/', stable: ['nap'],
  },
}
