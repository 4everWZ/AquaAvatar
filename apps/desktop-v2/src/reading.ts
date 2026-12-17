import { loadReadingPortrait } from '../../../plugins/reading-portrait/index.mjs'
import { furniture, paintReader, readingNook, roomPacket } from './readingScene.mjs'
import { setRoom } from './bridge'
import type { Activity } from './petGesture'
import type { Point } from './geometry'

export type Camera = 'off' | 'close' | 'wide'
type Portrait = Awaited<ReturnType<typeof loadReadingPortrait>>

// The native surface carries only the immutable set. The transparent actor
// surface stays in this WebView, including where the background shows through.
export function readingRoom(canvas: HTMLCanvasElement, signal: AbortSignal, events: {
  changed(camera: Camera, targets: typeof furniture): void
  rendered(): void
  fault(): void
}) {
  const ctx = canvas.getContext('2d')!
  const base = new URL('./rig-assets/mature/reading/', document.baseURI)
  const backdrop = new Image()
  let portrait: Portrait | undefined
  let desired: Camera = 'off'
  let current: Camera = 'off'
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
      } catch {
        events.fault()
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
      backdrop.removeAttribute('src')
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      delete marker.reader
      delete marker.mouth
      delete marker.eyes
      delete marker.roomLayout
    } else {
      marker.roomLayout = portrait?.scene ? 'registered' : 'legacy'
      if (visible) frame = requestAnimationFrame(tick)
    }
    events.changed(current, portrait?.scene ? readingNook : furniture)
  }

  // Serialize native commits. Changing forms during decoding or while the IPC
  // is pending must not resurrect a room that the owner has already left.
  async function select(camera: Camera) {
    desired = camera
    if (updating || signal.aborted) return
    updating = true
    try {
      while (!signal.aborted && (desired !== current || (desired === 'off' ? portrait : paintedNotice !== notice))) {
        if (desired !== 'off' && !portrait) {
          backdrop.src = new URL('room.png', base).href
          await backdrop.decode()
          if (signal.aborted) break
          portrait = await loadReadingPortrait(base, { signal })
          if (signal.aborted) { portrait.dispose(); break }
        }
        const target = desired
        const text = notice
        const refresh = target !== 'off' && target === current
        if (!refresh) {
          stop()
          paint(target)
        }
        await setRoom(roomPacket(backdrop, target, text, portrait))
        paintedNotice = text
        if (!signal.aborted && !refresh) activate(target)
      }
    } catch {
      if (!signal.aborted) {
        desired = 'off'
        await setRoom(new Uint8Array([0])).catch(() => {})
        activate('off')
        events.fault()
      }
    } finally {
      updating = false
    }
  }

  signal.addEventListener('abort', () => {
    stop()
    portrait?.dispose()
    backdrop.removeAttribute('src')
    if (current !== 'off' || updating) void setRoom(new Uint8Array([0])).catch(() => {})
  }, { once: true })

  return {
    select,
    get camera() { return current },
    get requested() { return desired },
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
