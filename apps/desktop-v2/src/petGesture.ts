import type { gesture, Point } from './geometry'

type Sample = Pick<PointerEvent, 'pointerId' | 'screenX' | 'screenY' | 'timeStamp'>
export type Contact = 'tap' | 'stroke' | 'hold' | 'drop' | 'cancel'
export type Activity = 'idle' | 'thinking' | 'speaking' | 'listening' | 'working' | 'success'

type BeginOptions = { relY?: number; locked?: boolean }

// Screen positions stay stable across native moves and changes of scale.
// Zone-aware drag: body/tail (>=0.45) drags after >16px, head (<0.45) strokes
// on short swipes and drags after >40px when unlocked.
export function petGesture(pointer: ReturnType<typeof gesture>) {
  let start: Sample | undefined
  let last: Sample | undefined
  let moving = false
  let edit = false
  let held = false
  let locked = false
  let relY = 0.25
  let travel = 0
  let minTravel = 0
  let emitted = -Infinity
  const displacement = (a: Sample, b: Sample) => Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY)
  const matches = (e: Sample) => !!start && start.pointerId === e.pointerId

  function clear() {
    pointer.cancel()
    start = last = undefined
    moving = false
    held = false
  }

  return {
    begin(e: Sample, editing: boolean, width: number, options: BeginOptions = {}) {
      start = last = e
      edit = editing
      moving = false
      held = false
      locked = Boolean(options.locked)
      relY = Number.isFinite(options.relY) ? (options.relY as number) : 0.25
      travel = 0
      minTravel = Math.max(12, width * .065)
      emitted = -Infinity
      pointer.begin(e.screenX, e.screenY, e.pointerId)
    },
    move(e: Sample): { action: 'hold' | 'move' | 'stroke', delta: Point } | undefined {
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
    finish(e: Sample) {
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
