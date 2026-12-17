import bedtime from '../../../packages/contracts/bedtime.json' with { type: 'json' }

export type LifeSnapshot = {
  revision: number
  posture: string
  location: string
  energy: number
  step: string
  pending: 'nap' | null
  outcome: 'idle' | 'accepted' | 'deferred' | 'declined' | 'completed' | 'cancelled'
  book: 'hand' | 'sofa'
  changed_at: number
  next_at: number
  recent_events: string[]
  save_error: boolean
}

export type SpriteFrame = { dt: number, sprite: { clip: string, ready: boolean } | null }
export type MotionFrame = { active: boolean, ready: boolean, clip: string, done: boolean, blocked: boolean }
export type LifeCommand = 'snapshot' | 'complete' | 'invite' | 'cancel'
export type RequestLife = (source: LifeCommand, value: string, revision: number, canStroll?: boolean) => Promise<LifeSnapshot>

// Only time actually spent displaying the requested clip counts. Loading a new
// atlas, a contact animation or a hidden webview must not fast-forward a step.
export function createLifePlayer(
  request: RequestLife,
  display: (state: LifeSnapshot, clip: string) => void,
  notify: (message: string) => void,
  canStroll: () => boolean = () => false,
) {
  let state: LifeSnapshot | undefined
  let transition: typeof bedtime.steps[number] | undefined
  let played = 0
  let waiting = 0
  let inFlight: LifeCommand | undefined
  let inFlightRevision = 0
  let queued: { command: 'cancel' | 'invite', revision: number, target: 'nap' | 'read' } | undefined
  let queuedMotion: { command: 'cancel' | 'complete', revision: number } | undefined
  let refresh = false
  let disposed = false
  let running = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule(delay?: number) {
    clearTimeout(timer)
    if (!running || disposed) return
    const due = state?.next_at ? state.next_at * 1000 - Date.now() : 60_000
    timer = setTimeout(() => void send('snapshot'), delay ?? Math.max(500, Math.min(60_000, due)))
  }

  function accept(next: LifeSnapshot) {
    if (disposed || (state && next.revision < state.revision)) return
    if (queued && next.revision > queued.revision + 1) queued = undefined
    if (next.save_error && !state?.save_error) notify('生活进度暂未保存')
    const changed = next.revision !== state?.revision
    state = next
    if (changed) {
      queuedMotion = undefined
      transition = bedtime.steps.find(s => s.id === next.step)
      played = waiting = 0
      display(next, transition?.clip ?? next.posture)
    }
    schedule()
  }

  async function send(source: LifeCommand, value = '') {
    if (disposed || (!state && source !== 'snapshot')) return
    if (inFlight) {
      if (source === 'snapshot') refresh = true
      return
    }
    const revision = state?.revision ?? 0
    inFlight = source
    inFlightRevision = revision
    let synced = false
    try {
      const next = await request(source, value, revision, source === 'snapshot' && canStroll())
      if (disposed || (state && next.revision < state.revision)) return
      accept(next)
      synced = true
      if (source === 'invite') {
        notify(next.outcome === 'deferred' ? '等我一会儿哦' :
          next.outcome === 'declined' ? (value === 'read' ? '想先休息一下' : '现在还不想睡') :
            value === 'read' ? '那我接着读啦' : '好呀，准备休息')
      } else if (source === 'cancel' && !value) notify('已取消邀请')
    } catch {
      if (disposed) return
      // Re-read authoritative state after a stale acknowledgement or lost reply.
      if (source !== 'snapshot') notify('进度有变化，正在重新同步')
      played = 0
      schedule(source === 'snapshot' ? 5000 : 0)
    } finally {
      inFlight = undefined
      if (synced && queued && state && !disposed) {
        const { command, revision: requested, target } = queued
        queued = undefined
        // A single acknowledgement can move the same invitation to its next
        // step. A menu override or a later invitation invalidates this click.
        if (command === 'cancel' && state.pending && state.revision <= requested + 1) {
          void send('cancel')
        } else if (command === 'invite' && state.revision === requested) {
          void send('invite', target)
        } else notify('活动已经变化，请重新确认')
      }
      if (!inFlight && queuedMotion && !disposed) {
        const { command, revision } = queuedMotion
        queuedMotion = undefined
        finishMotion(revision, command)
      }
      if (!inFlight && running && refresh && !disposed) {
        refresh = false
        schedule(0)
      }
    }
  }

  function finishMotion(revision: number, command: 'cancel' | 'complete') {
    if (disposed || !state || state.revision !== revision || (!transition && state.step !== 'stroll')) return
    if (command === 'complete' && !running) return
    if (inFlight && (inFlight === 'snapshot' || inFlight === 'invite' || inFlightRevision !== revision)) {
      if (queuedMotion?.command !== 'cancel') queuedMotion = { command, revision }
    } else if (!inFlight) void send(command, state.step)
  }

  function frame({ dt, sprite }: SpriteFrame) {
    // Walking is acknowledged only by the native travel result. A matching
    // sprite or the old nominal duration alone says nothing about displacement.
    if (!running || disposed || !transition || transition.id === 'walk' || inFlight) return
    const ms = Math.min(100, Math.max(0, dt * 1000))
    if (sprite?.ready && sprite.clip === transition.clip) {
      played += ms
      if (played >= transition.durationMs) void send('complete', transition.id)
    } else if (waiting < 2500) {
      waiting += ms
      if (waiting >= 2500) notify('动作未就绪，可切回完整形态或取消')
    }
  }

  function invite(target: 'nap' | 'read', toggle = false) {
    if (disposed) return
    if (!state) return notify('正在同步生活进度，请稍后再试')
    if (state.pending && !toggle) return notify('已有休息安排，可在动作菜单取消')
    const command = state.pending ? 'cancel' : 'invite'
    if (inFlight === 'snapshot' || inFlight === 'complete') {
      queued = { command, revision: state.revision, target }
      return
    }
    if (inFlight) return notify('正在处理邀请')
    return send(command, command === 'cancel' ? '' : target)
  }

  return {
    accept,
    visible(value: boolean) {
      running = value
      if (running) void send('snapshot')
      else clearTimeout(timer)
    },
    invite: () => invite('nap', true),
    furniture: (target: 'read' | 'nap') => invite(target),
    frame,
    interrupt(revision: number) {
      if (state?.step === 'stroll') finishMotion(revision, 'cancel')
    },
    motion(revision: number, dt: number, result: MotionFrame) {
      if (!running || disposed || !result.active || state?.revision !== revision) return
      if (result.blocked) {
        // A locked pet can settle at the bedside in place. A failed stroll
        // or missing transition art returns to the last safe activity.
        finishMotion(revision, state.step === 'walk' && result.ready ? 'complete' : 'cancel')
      } else if (state.step === 'stroll' || state.step === 'walk') {
        if (result.ready && result.done) finishMotion(revision, 'complete')
      } else {
        frame({ dt, sprite: result })
      }
    },
    dispose() {
      disposed = true
      clearTimeout(timer)
    },
  }
}
