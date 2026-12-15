import { action, inHost } from './bridge'
import { clampScale, gesture, previewFrame, relativePoint, type Point } from './geometry'

type Controls = {
  edit(editing: boolean): void
  scale(percent: number): void
  form(): void
  look(point: Point | null): void
  visibility(visible: boolean): void
}

export function attachControls(container: HTMLElement, canvas: HTMLCanvasElement, ui: Controls, signal: AbortSignal) {
  let editing = false
  let active = true
  let percent = 100
  let pending: number | null = null
  let frame = 0
  let foot: Point | undefined
  let drag: { id: number, x: number, y: number, origin: Point } | undefined
  let clicked = false
  const marker = document.documentElement.dataset
  marker.editing = 'false'
  const pointer = gesture()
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
  function setEditor(value: boolean) {
    editing = value
    marker.editing = String(value)
    clicked = false
    pointer.cancel()
    drag = undefined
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
    if (!active) ui.look(null)
    ui.visibility(active)
  }, {signal})
  if (inHost) {
    window.addEventListener('aqua:look', e => look((e as CustomEvent<Point | null>).detail), {signal})
  } else {
    applyScale(percent)
    window.addEventListener('pointermove', e => {
      if (e.pointerType !== 'touch') look(relativePoint(e.clientX,e.clientY,canvas.getBoundingClientRect()))
    }, {signal})
    window.addEventListener('blur', () => look(null), {signal})
    window.addEventListener('resize', () => applyScale(percent), {signal})
    document.documentElement.addEventListener('pointerleave', () => look(null), {signal})
  }

  container.addEventListener('contextmenu', e => {
    e.preventDefault()
    if (!editing) send('edit', 1)
  }, {signal})
  canvas.addEventListener('pointerdown', e => {
    if (editing) e.stopImmediatePropagation()
    if (e.button !== 0 || !e.isPrimary) return
    clicked = false
    pointer.begin(e.screenX, e.screenY, e.pointerId)
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId)
    if (editing && foot) drag = { id:e.pointerId, x:e.screenX, y:e.screenY, origin:foot }
  }, {signal})
  canvas.addEventListener('pointermove', e => {
    if (!(e.buttons & 1)) return
    const started = pointer.move(e.screenX,e.screenY,e.pointerId)
    if (!editing) return
    if (inHost && started) {
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      send('drag')
    } else if (drag && drag.id === e.pointerId) {
      preview(percent, {x:drag.origin.x + e.screenX - drag.x, y:drag.origin.y + e.screenY - drag.y})
    }
  }, {signal})
  canvas.addEventListener('pointerup', e => {
    if (editing) e.stopImmediatePropagation()
    if (!e.isPrimary || e.button !== 0) return
    drag = undefined
    clicked = pointer.finish(e.pointerId) && !editing
  }, {signal})
  canvas.addEventListener('pointercancel', () => {
    drag = undefined
    clicked = false
    pointer.cancel()
  }, {signal})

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
    touched() {
      if (clicked && !editing && !signal.aborted) send('bubble')
      clicked = false
    },
  }
}
