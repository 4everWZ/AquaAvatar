import type { Form } from './bridge'
import type { LifeSnapshot, MotionFrame } from './life'
import { aspect, qScale, walkPlan } from './gaits.mjs'
import bedtime from '../../../packages/contracts/bedtime.json' with { type: 'json' }

type Stride = (action: 'begin' | 'move' | 'end', revision: number, travel: number) => Promise<number>
type Key = { art: string, travel: number, ms: number, x?: number, y?: number, scale?: number,
  frame?: number, floor?: number }
type Sprite = { rect: [number, number, number, number], offset: [number, number] }
type Take = {
  form: Form, revision: number, clip: string, step: string, moving: boolean,
  strip: readonly Key[], index: number, elapsed: number, direction: number, ready: boolean,
  pending: boolean, blocked: boolean, done: boolean, live: boolean, last: string,
  images: Map<string, HTMLImageElement>
}

const readingMotion = {
  close_book: ['close'], stand: ['rise'], sit_bed: ['bed'], tuck_in: ['lift', 'tuck'],
  bedside: ['bed'], seated_on_bed: ['tuck'],
  nap: ['nap'], sit: ['sit', 'rest'], eat: ['eat', 'bite'],
}
type Still = keyof typeof readingMotion

function localFile(relative: string) {
  return new URL('./rig-assets/' + relative, document.baseURI).href
}
async function decode(name: string) {
  const image = new Image()
  image.src = localFile(name === 'q' ? 'q/sprite/walk.webp' : 'mature/motion/' + name + '.png')
  await image.decode()
  return image
}

// The original Q atlas is packed in area order. Only manifest order is gait order.
async function walkCells(): Promise<Sprite[]> {
  const response = await fetch(localFile('q/sprite/manifest.json'))
  if (!response.ok) throw Error('No Chibi sprite pack')
  const pack = await response.json()
  const cells = pack.clips?.walk?.frames
  if (pack.designWidth !== 512 || pack.designHeight !== 512 || cells?.length !== 12 ||
    pack.atlases?.walk?.file !== 'walk.webp' || cells.some((c: { atlas: string }) => c.atlas !== 'walk')) {
    throw Error('Unregistered Chibi gait')
  }
  return cells
}

// Only the current posture owns decoded images. The pet's existing ticker
// drives the overlays, so a hidden or paused window cannot accrue steps.
export function createDesktopMotion(canvas: HTMLCanvasElement, stride: Stride) {
  const ctx = canvas.getContext('2d')!
  let current: Take | undefined
  let holding = false
  let cells: Sprite[] | undefined
  let disposed = false
  const missing = new Set<Form>()
  const qData = walkCells().then(list => { cells = list }, () => { missing.add('q') })

  function paint(take: Take, key: Key) {
    const image = take.images.get(key.art)!
    const h = canvas.height
    ctx.save()
    ctx.clearRect(0, 0, canvas.width, h)
    ctx.scale(h, h)
    if (take.moving) {
      const q = take.form === 'q'
      // The Chibi cycle faces left, the drawn cycle faces right.
      if (take.direction === (q ? 1 : -1)) { ctx.translate(aspect, 0); ctx.scale(-1, 1) }
      if (q) {
        const { rect, offset } = cells![key.frame!]
        const [x, y, w, height] = rect
        ctx.drawImage(image, x, y, w, height, aspect / 2 + offset[0] * qScale,
          0.829 - key.floor! * qScale, w * qScale, height * qScale)
      } else {
        ctx.drawImage(image, key.x!, key.y!, image.naturalWidth * key.scale!, image.naturalHeight * key.scale!)
      }
    } else {
      const scale = Math.min(aspect * 0.99 / image.naturalWidth, 0.92 / image.naturalHeight)
      const w = image.naturalWidth * scale, height = image.naturalHeight * scale
      ctx.drawImage(image, (aspect - w) / 2, 0.945 - height, w, height)
    }
    ctx.restore()
    holding = false
    take.ready = true
    take.last = key.art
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
    let id = step === 'stable' || step === 'deferred' ? posture : step
    if (id === 'sit' && state.location === 'bedside') id = 'bedside'
    if (id === 'sit' && state.location === 'bed') id = 'seated_on_bed'
    if (!moving && (form !== 'mature' || !Object.hasOwn(readingMotion, id))) {
      reset()
      return false
    }
    // Hold the last drawing while the next one decodes. It never earns
    // elapsed time for the next step, even if both share a clip name.
    if (current?.form === form && current.ready && !current.blocked) {
      end(current)
      holding = true
    } else reset()
    const clip = moving ? 'walk' : bedtime.steps.find(s => s.id === step)?.clip ?? posture
    const take: Take = { form, revision, step: id, clip, moving, strip: [], index: 0, elapsed: 0,
      direction: 0, pending: true, blocked: false, done: false, ready: false, live: false,
      images: new Map(), last: '' }
    current = take
    const plan: readonly Key[] | null = moving ? walkPlan(form, false) : null
    if (moving && !plan) {
      missing.add(form)
      take.blocked = true
      return true
    }
    const names = plan ? new Set(plan.map(k => k.art)) : readingMotion[id as Still]
    const loads: Promise<unknown>[] = Array.from(names, async name => {
      const image = await decode(name)
      if (current === take) take.images.set(name, image)
    })
    if (moving && form === 'q') loads.push(qData.then(() => { if (!cells) throw Error('Missing gait') }))
    Promise.all(loads).catch(() => {
      if (moving) missing.add(form)
      take.blocked = true
    }).finally(() => { take.pending = false })
    return true
  }

  async function begin(take: Take, lively: boolean) {
    take.pending = true
    for (const short of [false, true]) {
      take.strip = walkPlan(take.form, lively, short)
      const distance = take.strip.at(-1)!.travel
      const dir = await stride('begin', take.revision, distance).catch(() => 0)
      take.live = !!dir
      if (current !== take || take.blocked) { end(take); return }
      if (!dir) continue
      take.direction = dir
      paint(take, take.strip[0])
      take.pending = false
      return
    }
    take.pending = false
    take.blocked = true
  }

  // Serialize moves. While the host is busy never display a later pose or
  // queue interpolated positions behind it. A reply for an old take is inert.
  async function move(take: Take, key: Key) {
    take.pending = true
    const dir = await stride('move', take.revision, key.travel).catch(() => 0)
    if (current !== take || take.blocked) return
    take.pending = false
    if (dir !== take.direction) { take.blocked = true; end(take); return }
    paint(take, key)
  }

  function tick(take: Take, dt: number, paused: boolean, locked: boolean, lively: boolean, speaking: boolean) {
    if (take.done || take.blocked || paused) return
    if (take.moving && locked) {
      take.blocked = true
      end(take)
      return
    }
    if (take.pending) return
    const delta = Math.min(100, Math.max(0, dt * 1000))
    if (!take.moving) {
      take.elapsed += delta
      const names = readingMotion[take.step as Still]
      const second = take.step === 'tuck_in' ? take.elapsed >= 400
        : take.step === 'eat' ? !speaking && take.elapsed % 4150 >= 2850
        : take.step === 'sit' && !speaking && take.elapsed % 5800 >= 5520
      const art = names[second ? 1 : 0]
      if (art !== take.last) paint(take, { art, travel: 0, ms: 0 })
      return
    }
    if (!take.live) { void begin(take, lively); return }
    take.elapsed += delta
    const key = take.strip[take.index]
    if (take.elapsed < key.ms) return
    take.elapsed -= key.ms
    const next = take.strip[++take.index]
    if (!next) {
      take.done = true
      end(take)
    } else if (key.travel === next.travel) paint(take, next)
    else void move(take, next)
  }

  return {
    sync, reset,
    get holding() { return holding && !current?.blocked },
    canStroll(form: Form) { return !disposed && !missing.has(form) && !!walkPlan(form, false) && (form !== 'q' || !!cells) },
    frame(dt: number, paused: boolean, locked: boolean, lively: boolean, speaking: boolean): MotionFrame {
      const t = current
      if (!t) return { active: false, ready: false, done: false, clip: '', blocked: false }
      tick(t, dt, paused, locked, lively, speaking)
      return { active: true, clip: t.clip, done: t.done, blocked: t.blocked,
        ready: t.ready || (t.blocked && t.moving && !missing.has(t.form)) }
    },
    dispose() { disposed = true; reset() },
  }
}
