import { mountAvatar } from '../../packages/engine/index.mjs'
import { behaviorPlugin } from '../../plugins/behavior/index.mjs'
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs'
import { silhouette } from '../../apps/desktop-v2/src/geometry.ts'

// Synthetic 12-cell, 8 fps reading pose. The alternate take has a separate
// mouth atlas. No character files, audio, network model or microphone.
const atlas = document.createElement('canvas')
atlas.width = 1024
atlas.height = 1152
const ctx = atlas.getContext('2d')
const frames = Array.from({ length: 12 }, (_, i) => {
  const x = (i % 4) * 256, y = Math.floor(i / 4) * 384
  const bob = Math.round(4 * Math.sin(i * Math.PI / 6))
  ctx.fillStyle = '#24d1ec'
  ctx.beginPath()
  ctx.ellipse(x + 128, y + 175 + bob, 116, 150, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#33425b'
  ctx.fillRect(x + 73, y + 105 + bob, 24, 20)
  ctx.fillRect(x + 160, y + 105 + bob, 24, 20)
  ctx.fillStyle = '#bd4768'
  ctx.fillRect(x + 40, y + 210 + bob, 176, 96)
  return { atlas: 'body', rect: [x, y, 256, 384], offset: [-128, -330],
    head: { x: .5, y: (274 + bob) / 512, scale: 1, rot: 0 } }
})
const body = atlas.toDataURL()
atlas.width = 256
atlas.height = 32
const mouths = {}
for (const [index, key] of ['closed', 'A', 'I', 'U', 'E', 'O'].entries()) {
  ctx.fillStyle = '#752044'
  ctx.fillRect(32 * index + 3, 14 - index, 25, 3 + 2 * index)
  mouths[key] = [index * 32, 0, 32, 32]
}
const mouth = atlas.toDataURL()
const cell = { fps: 8, loop: true, facing: 'front', mirrorable: true,
  pivot: [.5, .9], faceOverlay: 'none', frames }
const manifest = {
  apiVersion: 1, format: 'aqua-sprite-pack', profile: 'full', form: 'q',
  designWidth: 512, designHeight: 512, bounds: [0, 0, 512, 512], defaultClip: 'idle', padding: 0,
  hitZones: { head: [.3, .2, .7, .5], body: [.25, .5, .75, .9] },
  atlases: {
    body: { file: 'body.png', mime: 'image/png', width: 1024, height: 1152 },
    face: { file: 'face.png', mime: 'image/png', width: 256, height: 32 },
  },
  face: { front: { atlas: 'face', baseSize: [32, 32], anchor: [.5, .5], irisRange: [2, 2],
    eyes: {}, brows: {}, iris: [0, 0, 32, 32], mouths } },
  clips: { idle: cell, read: cell, voiced: { ...cell, faceOverlay: 'mouth-only', faceView: 'front' } },
}
const canvas = document.createElement('canvas')
canvas.style.cssText = 'width:320px;height:420px'
document.body.append(canvas)
const mask = document.createElement('canvas')
mask.width = 160
mask.height = 210
const readback = mask.getContext('2d', { willReadFrequently: true })
let gpu
const nativeFrame = window.requestAnimationFrame.bind(window)
const round = x => Math.round(x * 1000) / 1000

const expected = []
async function run(coalesce, full) {
  let stats, lastMask, lastCell, visible, tick = 0
  const completed = Promise.withResolvers()
  const avatar = await mountAvatar(canvas, {
    autoplay: false, pointer: false, externalLook: true, cpuMaterials: true,
    maxCachedAtlases: 3, maxTextureExtent: 1024, pixelRatio: 1,
    character: { defaultForm: 'q', forms: { q: { spritePack: { manifest: 'manifest.json' } } } },
    plugins: full ? [behaviorPlugin, full.plugin, spritePetPlugin] : [behaviorPlugin, spritePetPlugin],
    reportSpriteFace: true,
    coalesceSpriteClips: coalesce ? ['read', 'voiced'] : [],
    resolveResource: (_, file) => full?.sources?.[file] ?? ({ 'body.png': body, 'face.png': full?.image ?? mouth }[file] ?? file),
    fetch: async () => ({ ok: true, json: async () => full?.manifest ?? manifest }),
    onError: completed.reject,
    onFrame({ time, sprite }) {
      visible = sprite
      if (!stats) return
      if (!sprite?.ready || sprite.clip !== stats.clip) throw Error('Wrong presentation')
      stats.presented++
      if (time - lastMask >= .35 - 1e-6) {
        lastMask = time
        const start = performance.now()
        readback.clearRect(0, 0, 160, 210)
        readback.drawImage(canvas, 0, 0, 160, 210)
        const pixels = readback.getImageData(0, 0, 160, 210)
        const sampled = performance.now()
        if (!silhouette(pixels.data, 160, 210, 8, 72).length) throw Error('Blank silhouette')
        stats.maskMs += performance.now() - sampled
        stats.readbackMs += sampled - start
        stats.masks++
      }
    },
  })
  const gl = canvas.getContext('webgl2')
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const device = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ''
  gpu = device.includes('SwiftShader') ? 'SwiftShader' : device.includes('Direct3D') ? 'ANGLE Direct3D' : 'other'
  const draw = gl.drawElements
  gl.drawElements = function (...args) {
    if (stats) stats.draws++
    return draw.apply(gl, args)
  }
  const results = []
  const cases = full ? [['read', 'conversation']] : [['read', 'idle'], ['read', 'speaking'], ['voiced', 'speaking']]
  // Real browser callbacks and WebGL. Use identical logical 60 Hz samples
  // across runs so different display refresh rates do not change the input.
  window.requestAnimationFrame = callback => nativeFrame(() => {
    try {
      const phase = tick % 210
      const [clip, activity] = cases[Math.floor(tick / 210)]
      if (phase === 0) {
        avatar.triggerBehavior(clip, { managed: true })
        avatar.setActivity(full ? 'idle' : activity)
        if (full) avatar.setLookTarget({ x: .65, y: .4 }, { ambient: true })
      }
      if (phase === 30) {
        lastMask = -1
        lastCell = visible.index
        stats = { coalesce, clip, activity, draws: 0, cells: 0, presented: 0, masks: 0,
          callbackMs: 0, readbackMs: 0, maskMs: 0 }
        if (full) stats.face = { gazeY: [], mouths: new Set(), eyes: new Set() }
      }
      // A new playout amplitude at every tick, including short silences.
      if (full && phase === 45) avatar.setActivity('speaking')
      if (full && phase === 160) {
        avatar.setActivity('idle')
        avatar.setPose({ speech: 0 })
      }
      if (activity === 'speaking' || (full && phase >= 45 && phase < 160)) {
        avatar.setPose({ speech: phase % 36 < 8 ? 0 : .85 * Math.abs(Math.sin(phase / 9)) })
      }
      const start = performance.now()
      callback(tick * 1000 / 60)
      if (stats) {
        stats.callbackMs += performance.now() - start
        if (!visible.ready || visible.clip !== clip) throw Error('Lost pose')
        if (visible.index !== lastCell) stats.cells++
        lastCell = visible.index
        if (full) {
          stats.face.mouths.add(visible.viseme)
          stats.face.eyes.add(visible.eyeKey)
          if ([30, 75, 209].includes(phase)) {
            const target = phase === 75 ? -.44 : .88
            if (!(Math.abs(visible.gazeY - target) < 1e-5)) throw Error('Wrong gaze at ' + phase)
            stats.face.gazeY.push(round(visible.gazeY))
          }
        }
        const sample = [visible.clip, visible.index, visible.viseme, visible.eyeKey, visible.gazeY].join('/')
        if (expected[tick] != null && expected[tick] !== sample) throw Error('Changed visible frame at ' + tick)
        expected[tick] = sample
      }
      if (phase === 209) {
        if (full) {
          const { mouths, eyes } = stats.face
          if (mouths.size < 2 || !mouths.has('closed') || !eyes.has('surprised') || !eyes.has('closed')) {
            throw Error('Lost a face response')
          }
          stats.face.mouths = [...mouths]
          stats.face.eyes = [...eyes]
        }
        stats.engineMs = round(stats.callbackMs - stats.readbackMs - stats.maskMs)
        for (const key of ['callbackMs', 'readbackMs', 'maskMs']) stats[key] = round(stats[key])
        results.push(stats)
        stats = null
      }
      if (++tick === 210 * cases.length) {
        avatar.pause()
        completed.resolve(results)
      }
    } catch (error) { completed.reject(error) }
  })
  try {
    avatar.resume()
    return await completed.promise
  } finally {
    avatar.dispose()
    gl.drawElements = draw
    window.requestAnimationFrame = nativeFrame
  }
}

async function readingFace() {
  const { readingAttentionPlugin } = await import('../../plugins/reading-attention/index.mjs')
  if (location.hash) {
    const pack = await fetch('/pack', { headers: { 'x-local-key': location.hash.slice(1) } })
    if (!pack.ok) throw Error('No staged Q03 pack')
    return { ...await pack.json(), plugin: readingAttentionPlugin }
  }
  const face = structuredClone(manifest)
  face.clips.read = { ...cell, faceOverlay: 'full', faceView: 'front' }
  face.atlases.face.height = 128
  // Append visible neutral, surprised, closed eye, iris and brow patches.
  const layers = document.createElement('canvas')
  layers.width = 256
  layers.height = 128
  const c = layers.getContext('2d')
  c.drawImage(atlas, 0, 0)
  function part(i, color, y, h) {
    c.fillStyle = color
    c.fillRect(i * 40 + 6, 32 + y, 28, h)
    return [i * 40, 32, 40, 96]
  }
  const ink = '#33425b'
  const eye = part(0, ink, 12, 2)
  Object.assign(face.face.front, {
    eyes: { neutral: eye, open: eye, surprised: part(1, ink, 9, 3), closed: part(2, ink, 19, 3) },
    iris: part(3, '#1554ba', 14, 10),
    brows: { neutral: part(4, ink, 6, 2), surprised: part(5, ink, 3, 2) },
  })
  return { manifest: face, image: layers.toDataURL(), plugin: readingAttentionPlugin }
}

// Probe the desktop player after timing, including a cold atlas that
// arrives at the last cell. Native action replies are synthetic.
async function handoff() {
  const { createLifePlayer } = await import('../../apps/desktop-v2/src/life.ts')
  const { default: { steps } } = await import('../../packages/contracts/bedtime.json', { with: { type: 'json' } })
  const finish = Promise.withResolvers()
  const acks = [], shown = []
  let tick = 0, index = 0, replayed = 0, paused = false, player
  const action = { ...cell, fps: 10, loop: false, frames: frames.slice(0, 4) }
  const test = { ...manifest,
    atlases: { ...manifest.atlases, late: { ...manifest.atlases.body, file: 'late.png' } },
    clips: { ...manifest.clips, read_out: action,
      put_book: { ...action, frames: action.frames.map(f => ({ ...f, atlas: 'late' })) } } }
  const avatar = await mountAvatar(canvas, {
    autoplay: false, pointer: false, coalesceSpriteClips: ['read'],
    character: { defaultForm: 'q', forms: { q: { spritePack: { manifest: 'manifest.json' } } } },
    plugins: [behaviorPlugin, spritePetPlugin],
    resolveResource: (_, file) => ({ 'body.png': body, 'late.png': body, 'face.png': mouth }[file] ?? file),
    fetch: async () => ({ ok: true, json: async () => test }),
    onError: finish.reject,
    onFrame(frame) {
      if (!player) return
      if (paused && frame.dt !== 0) throw Error('Hidden time counted')
      if (frame.sprite.ready && frame.sprite.clip === 'put_book') shown.push(frame.sprite.index)
      player.frame(frame)
    },
  })
  player = createLifePlayer(async (source, value, revision, _, canPutBook) => {
    if (source === 'invite') index++
    else if (source !== 'snapshot') {
      acks.push([source, value, revision, canPutBook])
      index++
    }
    return { revision: index + 1, step: index ? steps[index].id : 'stable',
      posture: steps[index].posture, pending: index ? 'nap' : null }
  }, (state, clip, replay) => {
    if (replay) replayed++
    avatar.triggerBehavior(clip, { managed: true, fallback: state.posture, replay })
  }, () => {}, undefined, () => avatar.spriteClipInfo('put_book'))
  let slept = false
  window.requestAnimationFrame = callback => nativeFrame(() => {
    try {
      if (tick === 10) void player.invite()
      // Jump past the four-cell clip before the first decoded presentation.
      if (index === 2 && !shown.length && !slept) {
        tick += 12
        slept = true
      }
      callback(tick++ * 50)
      if (paused) paused = false
      else if (shown.length === 2) {
        player.visible(false)
        avatar.pause()
        tick += 200
        paused = true
        player.visible(true)
        avatar.resume()
      }
      if (index >= 3) finish.resolve()
      if (tick > 350) throw Error('No handoff')
    } catch (error) { finish.reject(error) }
  })
  try {
    avatar.resume()
    player.visible(true)
    await finish.promise
    const expected = [['complete', 'close_book', 2, true], ['complete', 'put_book', 3, true]]
    if (JSON.stringify(acks) !== JSON.stringify(expected) || replayed !== 1 ||
      shown[0] !== 3 || shown[1] !== 0 || shown.at(-1) !== 3 || !shown.includes(1) || !shown.includes(2) ||
      shown.length < 15) throw Error('Lost handoff frames ' + JSON.stringify({ acks, replayed, shown }))
    return { acks, replayed, shown }
  } finally {
    player.dispose()
    avatar.dispose()
    window.requestAnimationFrame = nativeFrame
  }
}

export async function measure(checkHandoff) {
  const results = []
  for (const enabled of [false, true, true, false]) results.push(...await run(enabled))
  if (checkHandoff) {
    expected.length = 0
    const face = await readingFace()
    for (const enabled of [false, true, true, false]) results.push(...await run(enabled, face))
  }
  const playback = checkHandoff ? await handoff() : undefined
  const fullScene = checkHandoff ? (location.hash ? 'q03' : 'synthetic') : undefined
  await fetch('/report', { method: 'POST', body: JSON.stringify({ gpu, results, fullScene, playback }) })
}
