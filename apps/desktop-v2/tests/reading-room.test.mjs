import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { readingRoom } from '../src/reading.ts'
import { validateReadingManifest } from '../../../plugins/reading-portrait/index.mjs'

function globals(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    globalThis[name] = value
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before)
      else delete globalThis[name]
    })
  }
}

// Use the real layer loader and room controller. Only the canvas, file reads,
// animation scheduler and native IPC are synthetic.
function setup(t, { nook = true, decode, commit } = {}) {
  const manifest = {
    format: 'aqua-reading-portrait', apiVersion: 1, width: 64, height: 64, anchor: [32, 40],
    layers: [{ id: 'body', rect: [0, 0, 64, 64], file: 'body.png' }],
    scene: { width: 96, height: 64, origin: [16, 0] },
    ...(nook && { nook: 'nook.png' }),
  }
  const packets = [], loaded = [], changed = [], actor = [], marker = {}
  function canvas(log) {
    const ctx = {
      save() {}, restore() {}, translate() {}, scale() {},
      clearRect() { this.alpha = 0 },
      drawImage(image) {
        log?.push(image.file)
        this.alpha = image.file === 'nook.png' ? 120 : 255
      },
      getImageData(_x, _y, width, height) {
        const data = new Uint8ClampedArray(width * height * 4)
        data[3] = this.alpha
        return { data }
      },
    }
    ctx.canvas = { width: 1440, height: 810, getContext: type => type === '2d' ? ctx : null }
    return ctx.canvas
  }
  const controller = new AbortController()
  t.after(() => controller.abort())
  globals(t, {
    document: { baseURI: 'https://example.test/', documentElement: { dataset: marker }, createElement: () => canvas() },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    fetch: async () => ({ ok: true, json: async () => manifest }),
    Image: class {
      set src(url) {
        this.file = url.split('/').at(-1)
        loaded.push(this.file)
        this.url = url
        this.width = this.file === 'body.png' ? 64 : 96
        this.height = 64
        if (this.file.startsWith('book-')) this.width = this.height = 512
        queueMicrotask(() => this.onload?.())
      }
      get src() { return this.url }
      removeAttribute() { this.url = '' }
      decode() { return decode?.(this.file) }
    },
  })
  const room = readingRoom(canvas(actor), controller.signal, {
    async setRoom(packet) {
      assert.equal(packet.length, packet[0] === 0 ? 1 : packet[0] === 3 ? 1 + 480 * 630 * 4 : 1 + 960 * 540 * 4)
      packets.push([packet[0], packet[4] ?? 0])
      await commit?.(packet[0])
    },
    fault(error) { throw error },
    changed(mode) { changed.push(mode) },
    rendered() {},
  })
  return { room, packets, changed, loaded, actor, marker, manifest, controller }
}

test('a staged table stays behind the actor, accepts the book once, then leaves for the walk', async t => {
  const { room, marker, packets, loaded, changed } = setup(t)
  await room.sync(false, false, 'stand')
  await room.sync(false, false, 'stand')
  assert.equal(room.bookReady, true)
  assert.equal(marker.bookProp, 'stand')
  await room.sync(false, false, 'rest')
  assert.equal(room.bookReady, false)
  assert.equal(marker.bookProp, 'rest')
  await room.sync(false)
  assert.equal(marker.bookProp, 'none')
  assert.deepEqual(packets.map(p => p[0]), [3, 3, 0])
  assert.deepEqual(loaded, ['book-stand.png', 'book-rest.png'])
  assert.deepEqual(changed, [])
})

test('a cold prop cannot overwrite a later form while it decodes or commits', async t => {
  let finish
  const { room, packets, marker } = setup(t, { commit: kind => kind === 3 ? new Promise(resolve => { finish = resolve }) : null })
  const pending = room.sync(false, false, 'stand')
  await setImmediate()
  assert.equal(room.bookLoading, true)
  await room.sync(true)
  finish()
  await pending
  assert.equal(room.camera, 'compact')
  assert.equal(marker.bookProp, 'none')
  assert.deepEqual(packets.map(p => p[0]), [3, 1])
})

test('reading defaults to a transparent nook and only an explicit preference unlocks full views', async t => {
  const { room, packets, changed, loaded, actor, marker } = setup(t)
  await room.sync(true)
  assert.equal(marker.roomBackdrop, 'nook')
  assert.equal(marker.roomLayout, 'registered')
  await room.view('wide')
  assert.deepEqual(loaded, ['body.png', 'nook.png'])
  await room.sync(true, true)
  assert.equal(marker.roomBackdrop, 'room')
  await room.view('wide')
  await room.sync(true, true)
  assert.equal(room.camera, 'wide')
  await room.sync(true, false)
  await room.view('close')
  assert.equal(marker.roomBackdrop, 'nook')
  await room.sync(false)
  assert.equal(marker.roomBackdrop, undefined)
  assert.deepEqual(loaded, ['body.png', 'nook.png', 'room.png', 'nook.png'])
  assert.deepEqual(changed, ['compact', 'close', 'wide', 'compact', 'off'])
  assert.deepEqual(packets, [[1, 120], [1, 255], [2, 255], [1, 120], [0, 0]])
  assert.deepEqual(actor, Array(4).fill('body.png'), 'backdrop pixels never enter the hit-test canvas')
})

test('packs lacking a nook keep a transparent reader without implicitly displaying the room', async t => {
  const { room, loaded, packets, marker, manifest } = setup(t, { nook: false })
  assert.throws(() => validateReadingManifest({ ...manifest, nook: 'room.png' }), /nook/)
  await room.sync(true)
  assert.equal(marker.roomBackdrop, 'none')
  assert.deepEqual(loaded, ['body.png'])
  await room.sync(true, true)
  await room.sync(true, false)
  assert.deepEqual(packets, [[1, 0], [1, 255], [1, 0]])
})

test('disabling during decode discards the full room before it reaches native IPC', async t => {
  const pending = Promise.withResolvers()
  const { room, loaded, packets, changed } = setup(t, {
    decode: file => file === 'room.png' ? pending.promise : undefined,
  })
  await room.sync(true)
  const opening = room.sync(true, true)
  await setImmediate()
  assert.equal(loaded.at(-1), 'room.png')
  void room.sync(true, false)
  void room.view('wide')
  pending.resolve()
  await opening
  assert.deepEqual(changed, ['compact'])
  assert.deepEqual(packets, [[1, 120]])
})

test('reverting during an in-flight native commit restores the plate without publishing a stale camera', async t => {
  const pending = Promise.withResolvers()
  const { room, packets, changed } = setup(t, { commit: mode => mode === 2 ? pending.promise : undefined })
  await room.sync(true, true)
  const opening = room.view('wide')
  await setImmediate()
  assert.deepEqual(packets.at(-1), [2, 255])
  void room.view('close')
  pending.resolve()
  await opening
  assert.deepEqual(packets, [[1, 255], [2, 255], [1, 255]])
  assert.deepEqual(changed, ['close'])
})

test('leaving and re-entering while off is pending keeps the reader alive and repairs the native surface', async t => {
  let pending
  const { room, packets, loaded, changed } = setup(t, { commit: mode => mode === 0 ? pending?.promise : undefined })
  await room.sync(true)
  pending = Promise.withResolvers()
  const closing = room.sync(false)
  await setImmediate()
  assert.deepEqual(packets.at(-1), [0, 0])
  void room.sync(true)
  pending.resolve()
  await closing
  assert.deepEqual(loaded, ['body.png', 'nook.png'])
  assert.deepEqual(packets, [[1, 120], [0, 0], [1, 120]])
  assert.deepEqual(changed, ['compact'])
})

test('the reading preference starts off and is sent to the native owner of the current pet', async t => {
  const calls = []
  globals(t, {
    location: { search: '?bubble=2&tab=settings' },
    window: { __TAURI__: { core: { invoke: async (...args) => calls.push(args) } } },
  })
  const { initialHostState, setPref } = await import('../src/bridge.ts')
  assert.equal(initialHostState.fullRoom, false)
  await setPref('fullRoom', 'true')
  await setPref('fullRoom', 'false')
  assert.deepEqual(calls, [
    ['pet_set_pref', { key: 'fullRoom', value: 'true' }],
    ['pet_set_pref', { key: 'fullRoom', value: 'false' }],
  ])
})
