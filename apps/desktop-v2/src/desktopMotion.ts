import type { Form } from './bridge'
import type { LifeSnapshot, MotionFrame } from './life'
import { aspect, desktopGaits } from './gaits.mjs'

type Stride = (action: 'begin' | 'move' | 'end', revision: number, travel: number, canvas?: HTMLCanvasElement) => Promise<number>
type Key = { art: string, travel: number, ms: number, x?: number, y?: number, scale?: number,
  contacts?: Record<string, number[]>, rect?: number[], atlas?: { width: number, height: number } }
type Walk = { direction: number, plan(lively: boolean, short?: boolean): Key[] }
type Source = { form: string, overlay: boolean, stable: Map<string, string>,
  resolved?: Walk, load?: () => Promise<Walk> }
type Take = {
  form: Form, revision: number, clip: string, moving: boolean,
  strip: readonly Key[], index: number, elapsed: number, direction: number, paused: boolean, ready: boolean,
  pending: boolean, blocked: boolean, done: boolean, live: boolean,
  images: Map<string, HTMLImageElement>, walk?: Walk
}

function localFile(relative: string) {
  return new URL('./rig-assets/' + relative, document.baseURI).href
}
async function decode(name: string, atlas?: Key['atlas']) {
  const image = new Image()
  image.src = name
  await image.decode()
  if (atlas && (image.naturalWidth !== atlas.width || image.naturalHeight !== atlas.height)) {
    throw Error('Walk atlas size mismatch')
  }
  return image
}

// New support must be shown even if several swing poses expired in an IPC
// round trip. Flight and free-floating clips keep their original sequence.
function canSkipExpired(previous: Key, current: Key) {
  const feet = Object.keys(current.contacts ?? {})
  return feet.length > 0 && feet.every(foot => Object.hasOwn(previous.contacts ?? {}, foot))
}

// Only the current posture owns decoded images. The pet's existing ticker
// drives the overlays, so a hidden or paused window cannot accrue steps.
export function createDesktopMotion(canvas: HTMLCanvasElement, stride: Stride,
  sources: Source[] = desktopGaits(localFile), onPaint?: (native: boolean) => void, nativeFrames = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently: nativeFrames })!
  ctx.imageSmoothingQuality = 'high'
  let current: Take | undefined
  let holding = false
  let disposed = false
  const profiles = new Map(sources.map(source => [source.form, source]))
  const walks = new Map<string, Walk>()
  const loading = new Map<string, Promise<void>>()
  for (const { form, resolved, load } of sources) {
    if (resolved) walks.set(form, resolved)
    else if (load) loading.set(form, load().then(walk => {
      if (!disposed) walks.set(form, walk)
    }).catch(() => { walks.delete(form) }))
  }

  function draw(take: Take, key: Key) {
    const image = take.images.get(key.art)!
    const h = canvas.height
    ctx.save()
    ctx.clearRect(0, 0, canvas.width, h)
    ctx.scale(h, h)
    if (take.moving) {
      if (take.direction !== take.walk!.direction) { ctx.translate(aspect, 0); ctx.scale(-1, 1) }
      if (key.rect) {
        const [x, y, w, height] = key.rect
        ctx.drawImage(image, x, y, w, height, key.x!, key.y!, w * key.scale!, height * key.scale!)
      } else {
        ctx.drawImage(image, key.x!, key.y!, image.naturalWidth * key.scale!, image.naturalHeight * key.scale!)
      }
    } else {
      const scale = Math.min(aspect * 0.99 / image.naturalWidth, 0.92 / image.naturalHeight)
      const w = image.naturalWidth * scale, height = image.naturalHeight * scale
      ctx.drawImage(image, (aspect - w) / 2, 0.945 - height, w, height)
    }
    ctx.restore()
  }

  function present(take: Take) {
    holding = false
    take.ready = true
    onPaint?.(nativeFrames && take.moving)
  }

  function paint(take: Take, key: Key) {
    draw(take, key)
    present(take)
  }

  function end(take: Take) {
    if (!take.live) return
    take.live = false
    void stride('end', take.revision, 0).catch(() => {})
  }
  function reset() {
    if (current) end(current)
    current = undefined
    holding = false
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  function sync(state: LifeSnapshot, form: Form) {
    if (disposed) return false
    if (current?.revision === state.revision && current.form === form) return true
    const { step, posture, revision } = state
    const moving = step === 'stroll' || step === 'walk'
    const stable = step === 'stable' || step === 'deferred'
    const source = profiles.get(form)
    const plate = source?.stable.get(posture)
    if (!moving && (!source?.overlay || (stable && !plate))) {
      reset()
      return false
    }
    // Hold the last drawing while the next one decodes. It never earns
    // elapsed time for the next step, even if both share a clip name.
    if (current?.form === form && current.ready && !current.blocked) {
      end(current)
      holding = true
    } else reset()
    const clip = moving ? 'walk' : posture
    const take: Take = { form, revision, clip, moving, strip: [], index: 0, elapsed: 0,
      direction: 0, paused: false, pending: true, blocked: false, done: false, ready: false, live: false,
      images: new Map() }
    current = take
    if (!moving && !stable) {
      take.blocked = true
      return true
    }
    async function prepare() {
      if (!moving) {
        take.images.set(clip, await decode(plate!))
        return
      }
      if (loading.has(form)) await loading.get(form)
      if (current !== take) return
      const walk = walks.get(form)
      if (!walk) throw Error('Missing gait')
      take.walk = walk
      const files = new Map(walk.plan(false).map(key => [key.art, key.atlas]))
      await Promise.all(Array.from(files, async ([name, atlas]) => {
        const image = await decode(name, atlas)
        if (current === take) take.images.set(name, image)
      }))
    }
    prepare().catch(() => {
      if (current !== take) return
      if (moving) walks.delete(form)
      take.blocked = true
    }).finally(() => { take.pending = false })
    return true
  }

  async function begin(take: Take, lively: boolean) {
    take.pending = true
    for (const short of [false, true]) {
      take.strip = take.walk!.plan(lively, short)
      const distance = take.strip.at(-1)!.travel
      const dir = await stride('begin', take.revision, distance).catch(() => 0)
      take.live = !!dir
      if (current !== take || take.blocked) { end(take); return }
      if (!dir) continue
      take.direction = dir
      if (nativeFrames) return move(take, take.strip[0])
      paint(take, take.strip[0])
      take.pending = false
      return
    }
    take.pending = false
    take.blocked = true
  }

  // Never queue a move behind one in flight. An old revision cannot paint.
  async function move(take: Take, key: Key) {
    take.pending = true
    const issuedAt = take.elapsed
    if (nativeFrames) draw(take, key)
    const dir = await stride('move', take.revision, key.travel, nativeFrames ? canvas : undefined).catch(() => 0)
    if (current !== take || take.blocked) return
    take.pending = false
    if (dir !== take.direction) { take.blocked = true; end(take); return }
    if (nativeFrames) present(take)
    else paint(take, key)
    // A slow round trip may have spanned one or more refreshes. Submit a
    // due pose immediately, without waiting yet another refresh for dispatch.
    if (take.index + 1 === take.strip.length) take.elapsed = 0
    else if (take.elapsed > issuedAt && !take.paused && current === take) advance(take)
  }

  function advance(take: Take) {
    const strip = take.strip
    const previous = strip[take.index]
    if (take.elapsed + 1e-6 < previous.ms) return
    if (take.index + 1 === strip.length) {
      take.done = true
      end(take)
      return
    }
    // Pick the latest due cel from the same visible clock as the engine.
    // The actual measured placement travels with that cel, never on its own.
    do {
      take.elapsed = Math.max(0, take.elapsed - strip[take.index].ms)
      ++take.index
    } while (take.index + 1 < strip.length && take.elapsed + 1e-6 >= strip[take.index].ms &&
      canSkipExpired(strip[take.index - 1], strip[take.index]))
    const key = strip[take.index]
    if (nativeFrames || previous.travel !== key.travel) void move(take, key)
    else {
      if (take.index + 1 === strip.length) take.elapsed = 0
      paint(take, key)
    }
  }

  function tick(take: Take, dt: number, paused: boolean, locked: boolean, lively: boolean) {
    take.paused = paused
    if (take.done || take.blocked || paused) return
    if (take.moving && locked) {
      take.blocked = true
      end(take)
      return
    }
    // Decode, begin, paused and hidden time never count. Visible time during
    // an in-flight move does count, so transport latency cannot slow the gait.
    // The first native transfer may need to initialize a layered window.
    // Its latency belongs to loading, not to the first planted foot.
    if (take.live && take.ready) take.elapsed += Math.min(100, Math.max(0, dt * 1000))
    if (take.pending) return
    if (!take.moving) {
      if (!take.ready) paint(take, { art: take.clip, travel: 0, ms: 0 })
      return
    }
    if (!take.live) { void begin(take, lively); return }
    advance(take)
  }

  return {
    sync, reset,
    get holding() { return holding && !current?.blocked },
    get presentedClip() { return current?.ready && !current.blocked ? current.clip : undefined },
    get nativeVisible() { return !!(nativeFrames && current?.live && current.ready && !current.blocked) },
    canStroll(form: Form) { return !disposed && walks.has(form) },
    frame(dt: number, paused: boolean, locked: boolean, lively: boolean): MotionFrame {
      const t = current
      if (!t) return { active: false, ready: false, done: false, clip: '', blocked: false }
      tick(t, dt, paused, locked, lively)
      return { active: true, clip: t.clip, done: t.done, blocked: t.blocked,
        ready: t.ready || (t.blocked && t.moving && walks.has(t.form)) }
    },
    dispose() { disposed = true; reset() },
  }
}
