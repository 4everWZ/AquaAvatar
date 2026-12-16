import { useCallback, useEffect, useRef, useState } from 'react'
import { action, initialForm, inHost, region, requestLife, setPref, type HostState } from './bridge'
import { createLifePlayer, type LifeSnapshot } from './life'
import { bindCharacter, characterName, performActivity } from './character'
import { Editor } from './Editor'
import { silhouette } from './geometry'
import { attachControls } from './interaction'
import type { Activity, Contact } from './petGesture'
import { PetToolbar } from './PetToolbar'

type Motion = Awaited<ReturnType<typeof bindCharacter>>
type Commands = ReturnType<typeof attachControls> & { changeForm(): Promise<void> }
const ACTIVITIES = new Set<Activity>(['idle', 'thinking', 'speaking', 'listening', 'working', 'success'])
const TOAST_TEXT: Record<string, string> = { pet: '蹭蹭~', poke: '哎呀！', tail: '尾巴不能乱摸！' }

export function Pet() {
  const container = useRef<HTMLElement>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const submenuRef = useRef<HTMLDivElement>(null)
  const bridgeRef = useRef<HTMLDivElement>(null)
  const toastRef = useRef<HTMLDivElement>(null)
  const commands = useRef<Commands | null>(null)
  const lifeRef = useRef<ReturnType<typeof createLifePlayer> | null>(null)
  const [pending, setPending] = useState(false)
  const hitRegionRef = useRef<((force?: boolean, recapture?: boolean) => Promise<void>) | null>(null)
  const [error, setError] = useState(false)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [scale, setScale] = useState(100)
  const [changing, setChanging] = useState(false)
  const [toolbarOpen, setToolbarOpen] = useState(false)
  const [submenuOpen, setSubmenuOpen] = useState(false)
  const [hostState, setHostState] = useState<HostState>({ locked: false, autonomyMode: 'quiet', editing: false, gaze: true })
  const [toast, setToast] = useState<string | null>(null)
  const [silhouetteBottom, setSilhouetteBottom] = useState(86)
  const showTimer = useRef<number | undefined>(undefined)
  const hideTimer = useRef<number | undefined>(undefined)
  const toastTimer = useRef<number | undefined>(undefined)
  const hostStateRef = useRef(hostState)
  hostStateRef.current = hostState

  const notify = useCallback((message: string) => {
    clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(null), 2400)
  }, [])

  const clearHoverTimers = useCallback(() => {
    clearTimeout(showTimer.current)
    clearTimeout(hideTimer.current)
    showTimer.current = undefined
    hideTimer.current = undefined
  }, [])

  const closeToolbarNow = useCallback(() => {
    clearHoverTimers()
    setSubmenuOpen(false)
    setToolbarOpen(false)
  }, [clearHoverTimers])

  const scheduleShow = useCallback(() => {
    clearTimeout(hideTimer.current)
    hideTimer.current = undefined
    if (toolbarOpen || hostStateRef.current.editing || showTimer.current !== undefined) return
    showTimer.current = window.setTimeout(() => {
      showTimer.current = undefined
      setToolbarOpen(true)
    }, 250)
  }, [toolbarOpen])

  const scheduleHide = useCallback(() => {
    clearTimeout(showTimer.current)
    showTimer.current = undefined
    clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = undefined
      setSubmenuOpen(false)
      setToolbarOpen(false)
    }, 380)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.toolbar = toolbarOpen ? 'open' : 'closed'
    if (inHost) void hitRegionRef.current?.(true, false)
  }, [toolbarOpen, submenuOpen, toast])

  useEffect(() => {
    const canvas = ref.current!
    const mask = document.createElement('canvas')
    mask.width = 160
    mask.height = 210
    const ctx = mask.getContext('2d', { willReadFrequently: true })!
    const marker = document.documentElement.dataset
    const controller = new AbortController()
    const { signal } = controller
    let pet: Motion | undefined
    let visible = true
    let ready = false
    let syncing = false
    let dirty = false
    let failed = false
    let maskAt = -Infinity
    let lastMask = ''
    let lastBodyRects: number[][] = []
    let switching = false
    let formRetry: number | undefined
    let movingUntil = 0
    let activity: Activity = 'idle'

    const life = inHost ? createLifePlayer(requestLife, (state, clip) => {
      marker.posture = state.posture
      marker.step = state.step
      setPending(!!state.pending)
      pet?.triggerBehavior?.(clip, { managed: true, fallback: state.posture })
      maskAt = -Infinity
    }, notify) : null
    lifeRef.current = life

    async function confirmForm() {
      if (!inHost || signal.aborted || !pet || failed) return
      clearTimeout(formRetry)
      const current = pet.form
      try {
        await setPref('form-ready', current)
      } catch {
        if (signal.aborted || pet.form !== current) return
        notify('正在重新同步形态')
        formRetry = window.setTimeout(confirmForm, 3000)
      }
    }

    function updateState() {
      if (!pet || signal.aborted) return
      setForm(pet.form)
      marker.form = pet.form
      marker.playing = String(pet.playing)
    }

    async function fail(e: unknown) {
      if (signal.aborted || failed) return
      console.error(e)
      failed = true
      life?.dispose()
      pet?.pause()
      updateState()
      setError(true)
      await region(1, 1, [[0, 0, 1, 1]])
      await action('ready')
    }

    async function hitRegion(force = false, recapture = true) {
      const now = performance.now()
      if (signal.aborted || failed) return
      if (syncing) {
        if (force) dirty = true
        return
      }
      if (!force && now - maskAt < (now < movingUntil ? 135 : 350)) return
      syncing = true
      if (recapture) maskAt = now
      try {
        const { width, height } = mask
        if (recapture) {
          ctx.clearRect(0, 0, width, height)
          ctx.drawImage(canvas, 0, 0, width, height)
          const captured = silhouette(ctx.getImageData(0, 0, width, height).data, width, height, 8, 72)
          if (!captured.length) throw new Error('empty character')
          lastBodyRects = captured
          const maxBottom = Math.min(height, captured.reduce((m, r) => Math.max(m, r[3]), 0))
          setSilhouetteBottom(Math.round((maxBottom / height) * 100))
        } else if (!lastBodyRects.length) {
          return
        }
        const rects = [...lastBodyRects]

        const hostRect = container.current?.getBoundingClientRect()
        if (hostRect && hostRect.width > 0 && hostRect.height > 0) {
          for (const el of [toolbarRef.current, submenuRef.current, bridgeRef.current, toastRef.current]) {
            if (!el) continue
            const r = el.getBoundingClientRect()
            if (r.width <= 0 || r.height <= 0) continue
            const x0 = Math.max(0, Math.floor(((r.left - hostRect.left) / hostRect.width) * width))
            const y0 = Math.max(0, Math.floor(((r.top - hostRect.top) / hostRect.height) * height))
            const x1 = Math.min(width, Math.ceil(((r.right - hostRect.left) / hostRect.width) * width))
            const y1 = Math.min(height, Math.ceil(((r.bottom - hostRect.top) / hostRect.height) * height))
            if (x0 < x1 && y0 < y1) rects.push([x0, y0, x1, y1])
          }
        }

        const key = JSON.stringify(rects)
        if (lastMask !== key) {
          await region(width, height, rects)
          lastMask = key
        }
        if (pet && !ready && !signal.aborted) {
          updateState()
          await action('ready')
          ready = true
        }
      } catch (e) { await fail(e) }
      finally {
        syncing = false
        if (dirty && !signal.aborted && !failed) {
          dirty = false
          void hitRegion(true, false)
        }
      }
    }
    hitRegionRef.current = hitRegion

    function syncVisibility() {
      if (!pet || failed) return
      life?.visible(visible && !document.hidden)
      if (visible && !document.hidden) {
        pet.resume()
        performActivity(pet, activity)
      } else {
        pet.setLookTarget(null)
        pet.pause()
      }
      updateState()
    }

    async function switchForm(target?: 'q' | 'mature') {
      if (switching || !pet || failed) return
      const next = target ?? (pet.form === 'q' ? 'mature' : 'q')
      if (next === pet.form) return
      switching = true
      clearTimeout(formRetry)
      pet.contact('cancel')
      setChanging(true)
      maskAt = -Infinity
      try {
        if (!await pet.setForm(next)) return
        performActivity(pet, activity)
        await confirmForm()
        maskAt = -Infinity
        updateState()
      } catch {
        await confirmForm()
        notify('切换失败，保留当前形态')
      }
      finally {
        switching = false
        if (!signal.aborted) setChanging(false)
      }
    }

    const controls = attachControls(container.current!, canvas, {
      edit(value) {
        setEditing(value)
        if (value) closeToolbarNow()
        maskAt = -Infinity
      },
      scale: setScale,
      form: () => void switchForm(),
      contact(gesture, point) {
        if (!pet || failed || switching) return
        if (gesture === 'hold') closeToolbarNow()
        movingUntil = performance.now() + 900
        pet.contact(gesture, point)
      },
      visibility(value) {
        visible = value
        if (!value) closeToolbarNow()
        syncVisibility()
      },
      look(point) {
        if (!pet || failed) return
        movingUntil = performance.now() + 360
        pet.setLookTarget(point)
      },
      react(type: string, _gesture: Contact) {
        notify(TOAST_TEXT[type] ?? TOAST_TEXT.poke)
      },
      isLocked: () => hostStateRef.current.locked,
    }, signal)
    commands.current = { ...controls, changeForm: () => switchForm() }

    window.addEventListener('aqua:activity', e => {
      const value = (e as CustomEvent<unknown>).detail
      if (typeof value !== 'string' || !ACTIVITIES.has(value as Activity)) return
      activity = value as Activity
      if (pet?.playing && !failed) performActivity(pet, activity)
    }, { signal })
    window.addEventListener('aqua:expression', e => {
      if (!pet || failed) return
      const detail = (e as CustomEvent<unknown>).detail
      if (!detail || typeof detail !== 'object') return
      const expr = detail as { emotion?: string | null; viseme?: string | null; speech?: number | null }
      if ('emotion' in expr || 'viseme' in expr) {
        pet.setExpression?.({
          ...('emotion' in expr ? { emotion: expr.emotion ?? null } : {}),
          ...('viseme' in expr ? { viseme: expr.viseme ?? null } : {}),
        })
      }
      if ('speech' in expr && (expr.speech === null || Number.isFinite(expr.speech))) {
        pet.setPose({ speech: expr.speech ?? null })
      }
    }, { signal })
    window.addEventListener('aqua:host-state', e => {
      const detail = (e as CustomEvent<Partial<HostState>>).detail
      if (detail && typeof detail === 'object') {
        setHostState(prev => ({ ...prev, ...detail }))
      }
    }, { signal })
    window.addEventListener('aqua:autonomy', e => {
      const mode = (e as CustomEvent<unknown>).detail
      if (mode === 'quiet' || mode === 'lively') {
        setHostState(prev => ({ ...prev, autonomyMode: mode }))
        if (!life) pet?.setBehaviorMode?.(mode)
        else life.visible(visible && !document.hidden)
      }
    }, { signal })
    window.addEventListener('aqua:life', e => {
      if (pet && !failed) life?.accept((e as CustomEvent<LifeSnapshot>).detail)
    }, { signal })
    window.addEventListener('aqua:trigger-behavior', e => {
      const detail = (e as CustomEvent<{ name?: string; opts?: Record<string, unknown> }>).detail
      if (!life && detail?.name && pet && !failed) pet.triggerBehavior?.(detail.name, detail.opts)
    }, { signal })
    window.addEventListener('aqua:set-form', e => {
      const next = (e as CustomEvent<unknown>).detail
      if (next === 'q' || next === 'mature') void switchForm(next)
    }, { signal })
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeToolbarNow()
    }, { signal })
    document.addEventListener('visibilitychange', syncVisibility, { signal })

    void bindCharacter(canvas, initialForm, {
      behaviorMode: inHost ? 'reactive' : 'quiet',
      onFrame(frame) {
        if (!pet || !inHost) return
        if (!switching && !failed) life?.frame(frame)
        const clip = frame.sprite?.ready ? frame.sprite.clip : ''
        if (clip !== marker.clip) marker.clip = clip
        void hitRegion()
      },
      onInteraction: controls.touched,
      onError: fail,
    }).then(async mounted => {
      if (signal.aborted) { mounted.dispose(); return }
      pet = mounted
      await confirmForm()
      if (signal.aborted) return
      syncVisibility()
      if (inHost) {
        pet.seek(0)
        if (!syncing && !ready) await hitRegion(true, true)
      }
    }).catch(fail)
    return () => {
      life?.dispose()
      clearTimeout(formRetry)
      lifeRef.current = null
      hitRegionRef.current = null
      clearHoverTimers()
      clearTimeout(toastTimer.current)
      controller.abort()
      pet?.dispose()
      commands.current = null
    }
  }, [clearHoverTimers, closeToolbarNow, notify])

  const bridgeTop = Math.max(40, Math.min(88, silhouetteBottom - 4))
  return <section ref={container} className={editing ? 'pet editing' : 'pet'} aria-label={characterName}
    onPointerLeave={scheduleHide}>
    {error ? <section className="problem" role="alert">
      <strong>暂时无法显示 {characterName}</strong>
      <span>请检查本地角色图层和 WebGL 2 支持。</span>
      <button onClick={() => location.reload()}>重新加载</button>
    </section> : <>
      <canvas ref={ref} role="button" tabIndex={0} aria-keyshortcuts="Enter Space F2"
        onPointerEnter={scheduleShow} onPointerMove={scheduleShow}
        aria-label={editing ? `拖动 ${characterName} 移动位置，拖动四角缩放，按 Esc 完成` : `${characterName}，双击或按 Enter 聊天，划过头部抚摸，右键或 F2 编辑`} />
      {!editing && <PetToolbar
        open={toolbarOpen} submenu={submenuOpen} locked={hostState.locked}
        pending={pending} onInvite={inHost ? () => void lifeRef.current?.invite() : undefined}
        onPosture={name => void setPref('action', name).catch(() => notify('无法保存动作，已保留原进度'))}
        autonomyMode={hostState.autonomyMode} toast={toast}
        onToggleSubmenu={() => setSubmenuOpen(s => !s)} onCloseAll={closeToolbarNow}
        onPointerEnter={scheduleShow} onPointerLeave={scheduleHide}
        toolbarRef={toolbarRef} submenuRef={submenuRef} bridgeRef={bridgeRef} toastRef={toastRef}
        bridgeStyle={{ top: `${bridgeTop}%`, bottom: '6px' }} />}
      {editing && <Editor scale={scale} form={form} changing={changing}
        onScale={value => commands.current?.scale(value)}
        onForm={() => void commands.current?.changeForm()}
        onFinish={() => commands.current?.finish()} />}
    </>}
  </section>
}
