import { loadReadingPortrait } from '../../../plugins/reading-portrait/index.mjs'
import { furniture, paintReader, readingNook, roomPacket } from './readingScene.mjs'
import type { Activity } from './petGesture'
import type { Point } from './geometry'

export type Camera = 'off' | 'compact' | 'close' | 'wide'
export type BookProp = 'stand' | 'rest' | null
type Portrait = Awaited<ReturnType<typeof loadReadingPortrait>>

// The sprite uses a square design space fitted to a 320×420 logical stage.
// Send a still only when it changes. Keep it outside the actor's hit region.
async function bookPlates() {
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 630
  const brush = canvas.getContext('2d', { willReadFrequently: true })!
  async function load(name: NonNullable<BookProp>) {
    const image = new Image()
    image.src = new URL('./rig-assets/q/props/book-' + name + '.png', document.baseURI).href
    await image.decode()
    if (image.width !== 512 || image.height !== 512) throw new Error('Invalid book prop')
    brush.clearRect(0, 0, canvas.width, canvas.height)
    brush.drawImage(image, 0, 75, 480, 480)
    const pixels = brush.getImageData(0, 0, canvas.width, canvas.height).data
    const packet = new Uint8Array(1 + pixels.length)
    packet[0] = 3
    packet.set(pixels, 1)
    return packet
  }
  // Confirm both plates can be decoded before offering a handoff.
  return { stand: await load('stand'), rest: await load('rest') }
}

// The native surface carries only the immutable set. The transparent actor
// surface stays in this WebView, including where the background shows through.
export function readingRoom(canvas: HTMLCanvasElement, signal: AbortSignal, events: {
  setRoom(packet: Uint8Array): Promise<void>
  changed(camera: Camera, targets: typeof furniture): void
  rendered(): void
  fault(error: unknown): void
  propFault?(): void
}) {
  const ctx = canvas.getContext('2d')!
  const base = new URL('./rig-assets/mature/reading/', document.baseURI)
  let backdrop: HTMLImageElement | null = null
  let portrait: Portrait | undefined
  let desired: Camera = 'off'
  let current: Camera = 'off'
  let nativeCamera: Camera = 'off'
  let prop: BookProp = null
  let nativeProp: BookProp = null
  let plates: Awaited<ReturnType<typeof bookPlates>> | undefined
  let updating = false
  let visible = true
  let frame = 0
  let seconds = 0
  let last = 0
  let activity: Activity = 'idle'
  let speech: number | undefined
  let viseme: string | undefined
  let notice = ''
  let paintedNotice = ''
  let look: Point | null = null
  const marker = document.documentElement.dataset
  marker.room = 'off'

  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    last = 0
  }

  function paint(camera: Camera) {
    if (!portrait || camera === 'off') return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const state = paintReader(ctx, portrait, camera, {
      seconds, speech, viseme, thinking: activity === 'thinking' || activity === 'listening',
      speaking: activity === 'speaking', gazeX: look ? look.x * 2 - 1 : 0, gazeY: look ? look.y * 2 - 1 : 0,
    })
    marker.eyes = state.eyes ?? 'reading'
    marker.mouth = state.mouth ?? 'closed'
    marker.reader = state.renderer
  }

  function tick(now: number) {
    if (signal.aborted || current === 'off' || !visible) return
    if (!last || now - last >= 1000 / (activity === 'speaking' ? 30 : 20) - 1) {
      if (last) seconds += Math.min(0.1, (now - last) / 1000)
      last = now
      try {
        paint(current)
        events.rendered()
      } catch (error) {
        events.fault(error)
        void select('off')
        return
      }
    }
    frame = requestAnimationFrame(tick)
  }

  function activate(next: Camera) {
    stop()
    current = next
    marker.room = current
    if (current === 'off') {
      portrait?.dispose()
      portrait = undefined
      backdrop?.removeAttribute('src')
      backdrop = null
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      delete marker.reader
      delete marker.mouth
      delete marker.eyes
      delete marker.roomLayout
      delete marker.roomBackdrop
    } else {
      marker.roomLayout = portrait?.scene ? 'registered' : 'legacy'
      marker.roomBackdrop = current === 'compact' ? (backdrop ? 'nook' : 'none') : 'room'
      if (visible) frame = requestAnimationFrame(tick)
    }
    events.changed(current, portrait?.scene ? readingNook : furniture)
  }

  // Decode only the requested plate. The default view never needs the room.
  async function plate(target: Camera) {
    if (target === 'off' || (target === 'compact' && !portrait?.hasNook)) return null
    const src = new URL(target === 'compact' ? 'nook.png' : 'room.png', base).href
    if (backdrop?.src === src) return backdrop
    const image = new Image()
    image.src = src
    await image.decode()
    return image
  }

  // Track the native surface separately: an in-flight commit may finish after
  // the user reverted to the original camera. Repair it before updating the UI.
  async function select(camera: Camera, book: BookProp = null) {
    desired = camera
    prop = book
    if (updating || signal.aborted) return
    updating = true
    try {
      while (!signal.aborted && (desired !== current || desired !== nativeCamera || prop !== nativeProp
          || (desired === 'off' ? portrait : paintedNotice !== notice))) {
        const target = desired
        const requested = prop
        const stale = () => signal.aborted || target !== desired || requested !== prop
        try {
          if (target !== 'off' && !portrait) {
            portrait = await loadReadingPortrait(base, { signal })
            if (signal.aborted) { portrait.dispose(); break }
            if (target !== desired) continue
          }
          const image = await plate(target)
          if (requested && !plates) plates = await bookPlates()
          if (stale()) continue
          const text = notice
          await events.setRoom(requested && plates ? plates[requested] : roomPacket(image, target, text, portrait))
          nativeCamera = target
          nativeProp = requested
          marker.bookProp = requested ?? 'none'
          paintedNotice = text
          if (stale()) continue
          if (target !== current || (target === 'off' && portrait)) {
            paint(target)
            if (image !== backdrop) backdrop?.removeAttribute('src')
            backdrop = image
            activate(target)
          }
        } catch (error) {
          if (stale()) continue
          desired = 'off'
          prop = null
          await events.setRoom(new Uint8Array([0])).catch(() => {})
          nativeCamera = 'off'
          nativeProp = null
          marker.bookProp = 'none'
          if (signal.aborted) break
          activate('off')
          if (requested) events.propFault?.()
          else events.fault(error)
        }
      }
    } finally {
      updating = false
    }
  }

  signal.addEventListener('abort', () => {
    stop()
    portrait?.dispose()
    backdrop?.removeAttribute('src')
    if (current !== 'off' || nativeProp || updating) void events.setRoom(new Uint8Array([0])).catch(() => {})
  }, { once: true })

  return {
    sync(reading: boolean, fullRoom = false, book: BookProp = null) {
      if (!reading) return select('off', book)
      if (!fullRoom) return select('compact')
      return select(desired === 'wide' ? 'wide' : 'close')
    },
    view(camera: 'close' | 'wide') {
      // A queued toolbar click cannot undo closing the room from Settings.
      if (desired === 'wide' || desired === 'close') return select(camera)
    },
    get camera() { return current },
    get bookLoading() { return prop === 'stand' && updating },
    get bookReady() { return nativeProp === 'stand' && prop === 'stand' },
    visible(value: boolean) {
      visible = value
      stop()
      if (current !== 'off' && value) frame = requestAnimationFrame(tick)
    },
    activity(value: Activity) { activity = value },
    speech(value?: number | null) { speech = value ?? undefined },
    viseme(value?: string | null) { viseme = value ?? undefined },
    notify(value: string | null) {
      notice = value ?? ''
      if (desired !== 'off') void select(desired)
    },
    look(value: Point | null) { look = value },
  }
}
