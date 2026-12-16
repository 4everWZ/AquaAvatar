import { action, inHost } from './bridge'
import { clampScale, gesture, previewFrame, relativePoint, type Point } from './geometry'
import { petGesture, type Contact } from './petGesture'

type Controls = {
  edit(editing: boolean): void
  scale(percent: number): void
  form(): void
  look(point: Point | null): void
  contact(gesture: Contact, point?: Point): void
  visibility(visible: boolean): void
}

export function attachControls(container: HTMLElement, canvas: HTMLCanvasElement, ui: Controls, signal: AbortSignal) {
  let editing = false
  let active = true
  let percent = 100
  let pending: number | null = null
  let frame = 0
  let foot: Point | undefined
  let origin: Point | undefined
  let held = false
  const marker = document.documentElement.dataset
  marker.editing = 'false'
  const pointer = petGesture(gesture())
  const send = (command: Parameters<typeof action>[0], value = 0) =>
    void action(command, value).catch(console.error)

  function preview(scale: number, anchor = foot) {
    const size = previewFrame({width: innerWidth, height: innerHeight}, scale, anchor)
    foot = size.foot
    Object.assign(container.style, {
      width: size.width + 'px', height: size.height + 'px',
      left: foot.x + 'px', top: foot.y + 'px',
    })
    return size.percent
  }

  function applyScale(value: number) {
    if (!Number.isFinite(value)) return
    percent = inHost ? value : preview(value)
    ui.scale(percent)
  }
  function flushScale() {
    frame = 0
    if (pending !== null && editing) send('scale', pending)
    pending = null
  }
  function queueScale(value: number) {
    if (!editing || !Number.isFinite(value)) return
    pending = clampScale(value)
    if (!frame) frame = requestAnimationFrame(flushScale)
  }
  function leave() {
    cancelAnimationFrame(frame)
    flushScale()
    send('edit', 0)
  }
  function drop() {
    if (!held) return
    held = false
    pointer.cancel()
    ui.contact('drop')
  }
  function cancel() {
    pointer.cancel()
    if (held) drop()
    else ui.contact('cancel')
  }
  function setEditor(value: boolean) {
    editing = value
    marker.editing = String(value)
    cancel()
    pending = null
    ui.look(null)
    ui.edit(value)
    canvas.focus({preventScroll:true})
  }

  function look(point: Point | null) {
    if (editing || !active || document.hidden) return
    if (point == null || (Number.isFinite(point.x) && Number.isFinite(point.y))) ui.look(point)
  }

  window.addEventListener('aqua:edit', e => setEditor((e as CustomEvent<boolean>).detail === true), {signal})
  window.addEventListener('aqua:scale', e => applyScale((e as CustomEvent<number>).detail), {signal})
  window.addEventListener('aqua:visibility', e => {
    active = (e as CustomEvent<boolean>).detail
    if (!active) { cancel(); ui.look(null) }
    ui.visibility(active)
  }, {signal})
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel() }, {signal})
  if (inHost) {
    window.addEventListener('aqua:look', e => look((e as CustomEvent<Point | null>).detail), {signal})
    window.addEventListener('aqua:drop', drop, {signal})
  } else {
    applyScale(percent)
    window.addEventListener('pointermove', e => {
      if (e.pointerType !== 'touch') look(relativePoint(e.clientX,e.clientY,canvas.getBoundingClientRect()))
    }, {signal})
    window.addEventListener('blur', () => { cancel(); look(null) }, {signal})
    window.addEventListener('resize', () => applyScale(percent), {signal})
    document.documentElement.addEventListener('pointerleave', () => look(null), {signal})
  }

  container.addEventListener('contextmenu', e => {
    e.preventDefault()
    if (!editing) send('edit', 1)
  }, {signal})
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || !active || document.hidden || held) return
    pointer.begin(e, editing, canvas.getBoundingClientRect().width)
    origin = foot
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId)
  }, {signal})
  function interact(e: PointerEvent, kind: 'tap' | 'stroke') {
    const p = relativePoint(e.clientX, e.clientY, canvas.getBoundingClientRect())
    if (p && active && !document.hidden) ui.contact(kind, p)
  }
  canvas.addEventListener('pointermove', e => {
    if (!e.isPrimary || !(e.buttons & 1)) return
    const move = pointer.move(e)
    if (!move) return
    if (move.action === 'stroke') return interact(e, 'stroke')
    if (move.action === 'hold') {
      held = true
      ui.contact('hold', move.delta)
      if (inHost) {
        // WebView2 loses capture when the native move loop takes over.
        // Its completion is signalled by aqua:drop, not the IPC promise.
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
        void action('drag').catch(error => { drop(); console.error(error) })
      }
    }
    if (!inHost && origin) {
      preview(percent, {x:origin.x + move.delta.x, y:origin.y + move.delta.y})
    }
  }, {signal})
  canvas.addEventListener('pointerup', e => {
    if (!e.isPrimary || e.button !== 0) return
    const result = pointer.finish(e)
    if (result === 'drop') drop()
    else if (result === 'tap') interact(e, 'tap')
  }, {signal})
  const interrupted = (e: PointerEvent) => {
    if (pointer.matches(e) && !(inHost && held)) cancel()
  }
  canvas.addEventListener('pointercancel', interrupted, {signal})
  canvas.addEventListener('lostpointercapture', interrupted, {signal})

  window.addEventListener('keydown', e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    if (editing && e.key === 'Escape') { e.preventDefault(); leave(); return }
    if (!(e.target instanceof Node && container.contains(e.target))) return
    if (editing) {
      if (e.key === '0') queueScale(100)
      else if (e.key === '+' || e.key === '=') queueScale((pending ?? percent) + 1)
      else if (e.key === '-' || e.key === '_') queueScale((pending ?? percent) - 1)
      else if (e.key.toLowerCase() === 'f') ui.form()
      else return
    } else if (e.key === 'F2' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) send('edit',1)
    else if (e.key === 'Enter' || e.key === ' ') send('bubble')
    else return
    e.preventDefault()
  }, {signal})
  signal.addEventListener('abort',() => cancelAnimationFrame(frame),{once:true})
  return {
    scale:queueScale, finish:leave,
    touched(hit: {type:string, gesture:Contact}) {
      if (editing || !active || document.hidden || signal.aborted) return
      marker.interaction = hit.type
      if (hit.gesture === 'tap') send('bubble')
    },
  }
}
