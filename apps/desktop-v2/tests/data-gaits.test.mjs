import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createDesktopMotion } from '../src/desktopMotion.ts'
import { aspect, bindSpriteWalk, desktopGaits } from '../src/gaits.mjs'
import { validateSpriteManifest } from '../../../packages/engine/sprite-manifest.mjs'
import { validateDesktopPack } from '../../../packages/contracts/desktop-pack.mjs'
import { installedPack } from '../src/installed-pack.mjs'

function tailless() {
  const frames = Array.from({ length: 16 }, (_, i) => ({
    atlas: i % 2 ? 'second' : 'first', rect: [i * 16, 0, 16, 32], offset: [-8, -32],
  }))
  const clip = { fps: 16, mirrorable: true, faceOverlay: 'none', pivot: [.5, 1],
    loop: true, facing: 'side', frames }
  const samples = frames.map((_, i) => ({ travel: i / 128, floor: .95 }))
  return {
    apiVersion: 1, format: 'aqua-sprite-pack', profile: 'full', form: 'q', defaultClip: 'idle',
    designWidth: 256, designHeight: 384, bounds: [0, 0, 256, 384], padding: 0,
    hitZones: { head: [0, 0, 1, .5], body: [0, .5, 1, 1] },
    clips: { idle: clip, walk: { ...clip, gait: { direction: 1, kind: 'float', distance: 1/8, samples } } },
    atlases: {
      first: { file: 'fins-a.png', mime: 'image/png', width: 256, height: 32 },
      second: { file: 'fins-b.webp', mime: 'image/webp', width: 256, height: 32 },
    },
  }
}

function installable() {
  const data = tailless()
  data.character = { id: 'newcomer', displayName: '新朋友' }
  for (const name of ['eat', 'sit', 'read', 'read_out', 'nap', 'sit_in', 'nap_in']) {
    data.clips[name] = data.clips.idle
  }
  return data
}

test('installation and walking use the same verified pages and no fallback or remote sources', async () => {
  const data = installable()
  const files = []
  const { options, walk, dispose } = await installedPack(data.character, (file, type) => {
    files.push(file)
    return new Blob([file === 'manifest.json' ? JSON.stringify(data) : file], { type })
  }, async (url, atlas) => assert.equal(await (await fetch(url)).text(), atlas.file))
  assert.deepEqual(files, ['manifest.json', 'fins-a.png', 'fins-b.webp'])
  assert.deepEqual(Object.keys(options.character.forms), ['q'])
  const manifest = await options.fetch(options.resolveResource('q', 'manifest.json'))
  assert.deepEqual(await manifest.json(), data)
  assert.equal(options.resolveResource('mature', 'fins-a.png'), undefined)
  await assert.rejects(options.fetch('https://example.invalid/'))
  assert.throws(() => options.selectPlugins({ spriteManifest: null }))
  const steps = walk.plan(false)
  assert.equal(steps[1].art, options.resolveResource('q', 'fins-b.webp'))
  dispose()
  await assert.rejects(fetch(steps[1].art))
})

test('previewable lite packs cannot take over a desktop or an existing identity', async () => {
  const data = installable()
  const lite = { ...data, profile: 'lite', clips: { idle: data.clips.idle } }
  assert.equal(validateDesktopPack(lite), lite)
  assert.throws(() => validateDesktopPack(lite, data.character))
  for (const id of ['aqua', 'dafeiyu', 'default', 'con', 'com9', '../my', 'a/b', ' a', 'A']) {
    assert.throws(() => validateDesktopPack({ ...data, character: { ...data.character, id } }))
  }
  for (const change of [
    m => { m.character.id = 'wrong' },
    m => { m.character.displayName = 'Forged' },
    m => { delete m.clips.sit_in },
    m => { delete m.clips.walk.gait },
    m => { m.atlases.first.file = 'aux.png' },
  ]) {
    const bad = installable()
    change(bad)
    const reads = []
    await assert.rejects(installedPack(data.character, file => {
      reads.push(file)
      return new Blob([JSON.stringify(bad)])
    }, async () => {}))
    assert.deepEqual(reads, ['manifest.json'])
  }
})

test('16 frames in two renamed pages, on a different canvas and without tail geometry', async t => {
  const pack = tailless()
  const loads = [], drawn = [], steps = []
  const walk = bindSpriteWalk('q', pack, { baseline: .8 }, 'https://example.test/q/')
  assert.equal(walk.plan(false, true).length, 17)
  assert.equal(walk.plan(true).length, 49)
  globalThis.Image = class {
    naturalWidth = 256
    naturalHeight = 32
    async decode() { loads.push(this.src) }
  }
  t.after(() => { delete globalThis.Image })
  const ctx = {
    save() {}, restore() {}, clearRect() {}, scale(x) { assert.ok(x > 0) },
    drawImage(image, x, y, w, h, dx, dy) {
      drawn.push([image.src.split('/').pop(), x])
      assert.equal(dx, aspect / 2 - 8 * aspect / 256)
      assert.equal(dy, .8 - 32 * .95 * aspect / 256)
    },
  }
  const motion = createDesktopMotion({ height: 630, width: 480, getContext: () => ctx },
    async (op, _, d) => { steps.push([op, d]); return 1 },
    [{ form: 'alternate', stable: new Map(), overlay: false, resolved: walk }])
  t.after(() => motion.dispose())
  assert.equal(motion.canStroll('alternate'), true)
  motion.sync({ step: 'stroll', revision: 1 }, 'alternate')
  for (let i = 0; i < 64; i++) {
    await setImmediate()
    if (motion.frame(.1, false, false, false).done) break
  }
  assert.equal(loads.length, 2)
  assert.deepEqual(drawn, Array.from({ length: 33 }, (_, i) =>
    [i % 2 ? 'fins-b.webp' : 'fins-a.png', (i % 16) * 16]))
  assert.deepEqual(steps[0], ['begin', aspect / 4])
  assert.deepEqual(steps.at(-1), ['end', 0])
})

test('reject malformed replacement data before the first frame or native move', () => {
  for (const mutate of [
    m => { m.clips.walk.gait.samples.pop() },
    m => { m.clips.walk.gait.samples[4].floor = 2 },
    m => { m.clips.walk.gait.samples[5].travel = -1 },
    m => { m.clips.walk.gait.kind = 'ground' },
    m => { m.clips.walk.gait.direction = 0 },
    m => { m.atlases.second.file = '../escape.png' },
    m => { m.hitZones.tail = null },
  ]) {
    const pack = tailless()
    mutate(pack)
    assert.throws(() => validateSpriteManifest(pack, 'q'))
  }
})

test('a failed sprite page cannot move the window or disable a sibling portrait', async t => {
  const pack = tailless()
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => pack }))
  globalThis.Image = class {
    naturalWidth = 256
    naturalHeight = 32
    async decode() { if (this.src.endsWith('b.webp')) throw Error('unavailable') }
  }
  t.after(() => { delete globalThis.Image })
  const motion = createDesktopMotion({ getContext: () => ({ clearRect() {} }) },
    async () => assert.fail('stride on broken art'), desktopGaits(name => 'https://example.test/' + name))
  t.after(() => motion.dispose())
  motion.sync({ step: 'walk', revision: 1 }, 'q')
  await setImmediate()
  const frame = motion.frame(.05, false, false, false)
  assert.ok(frame.blocked && !frame.ready)
  assert.ok(!motion.canStroll('q') && motion.canStroll('mature'))
})
