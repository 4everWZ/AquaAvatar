// Ported from desktop-v2 at 20f3123: geometry.ts and petGesture.ts.
// Only the reference canvas dimensions change for the WebGL host.
export const corners = ['ne', 'nw', 'sw', 'se']

export const base = { width: 640, height: 520 }
export const clampScale = (percent) => Math.max(40, Math.min(220, percent))

// Use the original screen coordinates throughout a drag. The native window
// itself moves during a resize, so client coordinates would feed back into it.
export function handleScale(percent, dx, dy, corner, size = base) {
  const side = corner.endsWith('e') ? 1 : -1
  const vertical = corner.startsWith('n') ? -1 : 1
  const x = size.width / 2
  const y = size.height
  return clampScale(percent + 100 * (dx * side * x + dy * vertical * y) / (x * x + y * y))
}

export function relativePoint(x, y, rect) {
  if (rect.width <= 0 || rect.height <= 0) return null
  return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height }
}

export function gesture() {
  let start
  let dragging = false
  return {
    begin(x, y, id) { start = {x, y, id}; dragging = false },
    move(x, y, id) {
      if (!start || start.id !== id || dragging || Math.hypot(x - start.x, y - start.y) <= 8) return false
      dragging = true
      return true
    },
    cancel() { start = undefined; dragging = false },
    finish(id) {
      if (start?.id !== id) return false
      const click = !dragging
      start = undefined
      return click
    },
  }
}

// Screen positions stay stable across native moves and changes of scale.
// Zone-aware drag: body/tail (>=0.45) drags after >16px, head (<0.45) strokes
// on short swipes and drags after >40px when unlocked.
export function petGesture(pointer) {
  let start
  let last
  let moving = false
  let edit = false
  let held = false
  let locked = false
  let relY = 0.25
  let travel = 0
  let minTravel = 0
  let emitted = -Infinity
  const displacement = (a, b) => Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY)
  const matches = (e) => !!start && start.pointerId === e.pointerId

  function clear() {
    pointer.cancel()
    start = last = undefined
    moving = false
    held = false
  }

  return {
    begin(e, editing, width, options = {}) {
      start = last = e
      edit = editing
      moving = false
      held = false
      locked = Boolean(options.locked)
      relY = Number.isFinite(options.relY) ? (options.relY) : 0.25
      travel = 0
      minTravel = Math.max(12, width * .065)
      emitted = -Infinity
      pointer.begin(e.screenX, e.screenY, e.pointerId)
    },
    move(e) {
      if (!matches(e) || !start || !last) return
      const first = pointer.move(e.screenX, e.screenY, e.pointerId)
      moving ||= first
      const delta = { x: e.screenX - start.screenX, y: e.screenY - start.screenY }
      if (edit) return moving ? { action: first ? 'hold' : 'move', delta } : undefined

      if (held) return { action: 'move', delta }
      const distFromStart = displacement(e, start)
      const holdThreshold = relY >= 0.45 ? 16 : 40
      if (!locked && distFromStart > holdThreshold) {
        held = true
        return { action: 'hold', delta }
      }
      if (relY >= 0.45) {
        last = e
        return
      }
      if (e.timeStamp - last.timeStamp > 300) travel = 0
      travel += displacement(e, last)
      last = e
      if (!moving || travel < minTravel || e.timeStamp - emitted < 75) return
      travel = 0
      emitted = e.timeStamp
      return { action: 'stroke', delta }
    },
    finish(e) {
      if (!matches(e)) return
      pointer.move(e.screenX, e.screenY, e.pointerId)
      const tap = pointer.finish(e.pointerId)
      const drop = (edit && moving) || held
      clear()
      if (drop) return 'drop'
      if (tap && !edit) return 'tap'
    },
    matches, cancel: clear,
  }
}
