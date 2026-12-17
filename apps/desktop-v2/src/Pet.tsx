import { useCallback, useEffect, useRef, useState } from 'react'
import { action, initialForm, initialHostState, inHost, region, requestLife, setPref, setRoom, stride, type HostState } from './bridge'
import { createLifePlayer, type LifeSnapshot } from './life'
import { createDesktopMotion } from './desktopMotion'
import { supportsPosture } from './gaits.mjs'
import { bindCharacter, characterName, installedGaits, performActivity } from './character'
import { Editor } from './Editor'
import { silhouette } from './geometry'
import { attachControls } from './interaction'
import type { Activity, Contact } from './petGesture'
import { PetToolbar } from './PetToolbar'
import { readingRoom, type Camera } from './reading'
import { furniture } from './readingScene.mjs'
import { voicePerformance } from './voicePerformance'

type Motion = Awaited<ReturnType<typeof bindCharacter>>
type Commands = ReturnType<typeof attachControls> & { changeForm(): Promise<void> }
const ACTIVITIES = new Set<Activity>(['idle', 'thinking', 'speaking', 'listening', 'working', 'success'])
const TOAST_TEXT: Record<string, string> = { pet: '蹭蹭~', poke: '哎呀！', tail: '尾巴不能乱摸！' }

export function Pet() {
  const container = useRef<HTMLElement>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const motionRef = useRef<HTMLCanvasElement>(null)
  const [overlayReady, setOverlayReady] = useState(false)
  const portraitRef = useRef<HTMLCanvasElement>(null)
  const roomRef = useRef<ReturnType<typeof readingRoom> | null>(null)
  const targetRef = useRef<HTMLDivElement>(null)
  const [camera, setCamera] = useState<Camera>('off')
  const [roomTargets, setRoomTargets] = useState(furniture)
  const [selecting, setSelecting] = useState(false)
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
  const [hostState, setHostState] = useState(initialHostState)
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
    document.documentElement.dataset.selecting = String(selecting)
    if (inHost) void hitRegionRef.current?.(true, false)
  }, [toolbarOpen, submenuOpen, toast, selecting, camera, editing, hostState.fullRoom])

  useEffect(() => { roomRef.current?.notify(toast) }, [toast])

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
    let recapturePending = false
    let failed = false
    let maskAt = -Infinity
    let lastMask = ''
    let lastBodyRects: number[][] = []
    let switching = false
    let formRetry: number | undefined
    let movingUntil = 0
    let activity: Activity = 'idle'
    let state: LifeSnapshot | undefined
    let requestedClip = 'idle'
    let dragging = false
    let inEditor = false
    let motionActive = false
    let showingMotion = false
    let interrupted: number | undefined
    let warned: number | undefined
    const overlay = motionRef.current!
    const motion = createDesktopMotion(overlay, stride, installedGaits, native => {
      if (native) showMotion(true, 'walk')
      // Stride acknowledgements arrive between animation frames. Capture
      // the completed pose now, coalescing outstanding native updates.
      if (showingMotion && !switching && room.camera === 'off' && performance.now() - maskAt >= 28) {
        void hitRegion(true, true)
      }
    }, inHost)
    marker.stride = 'idle'
    marker.direction = '0'
    marker.motion = 'off'
    const reader = portraitRef.current!
    const room = readingRoom(reader, signal, {
      setRoom,
      changed(mode, targets) {
        if (!pet || signal.aborted || failed) return
        setCamera(mode)
        setRoomTargets(targets)
        if (mode !== 'wide') setSelecting(false)
        if (mode !== 'off') {
          pet.pause()
          marker.clip = 'read'
        } else if (visible && !document.hidden) {
          pet.resume()
          performActivity(pet, activity)
        }
        maskAt = -Infinity
        updateState()
        if (mode !== 'off') void hitRegion(true)
      },
      rendered() { void hitRegion() },
      fault() { notify('阅读立绘未就绪，已恢复基础形态') },
      propFault() { notify('小桌未就绪，暂停放书') },
    })
    roomRef.current = room

    function syncRoom() {
      if (!inHost || !pet || failed || switching) return
      const reading = hostStateRef.current.hasReading && pet.form === 'mature' && !motionActive && state?.posture === 'read'
        && (state.step === 'stable' || state.step === 'deferred')
      const { fullRoom } = hostStateRef.current
      if (!reading || !fullRoom) setSelecting(false)
      const withProps = !installedGaits && pet.form === 'q' && !motionActive && pet.spriteClipInfo?.('put_book')
      const prop = !withProps || !state ? null
        : state.posture === 'read' ? 'stand'
          : state.location === 'sofa' && state.book === 'sofa' ? 'rest' : null
      void room.sync(reading, fullRoom, prop)
    }

    function showMotion(ready: boolean, clip = 'off') {
      // The canvas still drives hit tests. Expose it only for non-native
      // plates and the last held cel after the host has released a walk.
      const opacity = motion.nativeVisible ? '0' : '1'
      if (overlay.style.opacity !== opacity) overlay.style.opacity = opacity
      if (marker.motion !== clip) marker.motion = clip
      if (ready === showingMotion) return
      showingMotion = ready
      setOverlayReady(ready)
      maskAt = -Infinity
    }

    function interruptWalk() {
      if (!state || (state.step !== 'stroll' && state.step !== 'walk')) return
      motion.reset()
      motionActive = false
      showMotion(false)
      if (state.step === 'stroll' && interrupted !== state.revision) {
        interrupted = state.revision
        life?.interrupt(state.revision)
      }
    }

    function syncPose(replay = false) {
      if (!pet || !state || signal.aborted || failed || switching) return
      const walking = state.step === 'stroll' || state.step === 'walk'
      if (walking && (dragging || inEditor || !visible || document.hidden)) interruptWalk()
      else if (state.revision !== interrupted) motionActive = motion.sync(state, pet.form)
      const presented = motion.presentedClip
      showMotion(motionActive && (!!presented || motion.holding), motionActive ? presented ?? 'loading' : 'off')
      // The base engine provides our frame clock and fallback. It must never
      // animate a second walk behind a newly loading or interrupted stride.
      const idle = walking || motionActive || !supportsPosture(pet.form, state.posture, hostStateRef.current.hasReading)
      const base = idle ? 'idle' : requestedClip
      const fallback = idle ? 'idle' : state.posture
      pet.triggerBehavior?.(base, { managed: true, fallback, replay })
      maskAt = -Infinity
      syncRoom()
    }

    const life = inHost ? createLifePlayer(requestLife, (next, clip, replay) => {
      state = next
      requestedClip = clip
      marker.posture = next.posture
      marker.step = next.step
      marker.book = next.book
      setPending(!!next.pending)
      syncPose(replay)
    }, notify, () => !!pet && !failed && !switching && visible && !document.hidden
      && !inEditor && !dragging && !hostStateRef.current.locked && activity === 'idle'
      && motion.canStroll(pet.form), () => installedGaits || room.bookReady ? pet?.spriteClipInfo?.('put_book') : undefined) : null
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
      marker.playing = String(room.camera === 'off' ? pet.playing : visible && !document.hidden)
    }

    async function fail(e: unknown) {
      if (signal.aborted || failed) return
      console.error(e)
      failed = true
      void room.sync(false)
      motion.reset()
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
        if (force) {
          dirty = true
          recapturePending ||= recapture
        }
        return
      }
      const reading = room.camera !== 'off'
      if (!force && (showingMotion || now - maskAt < (reading ? 100 : now < movingUntil ? 135 : 350))) return
      syncing = true
      if (recapture) maskAt = now
      try {
        const width = reading ? 480 : 160
        const height = reading ? 270 : 210
        if (mask.width !== width) {
          mask.width = width
          mask.height = height
          recapture = true
        }
        if (recapture) {
          ctx.clearRect(0, 0, width, height)
          ctx.drawImage(reading ? reader : showingMotion ? overlay : canvas, 0, 0, width, height)
          const captured = silhouette(ctx.getImageData(0, 0, width, height).data, width, height, reading || showingMotion ? 0 : 8, 72)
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
          const targets = targetRef.current?.querySelectorAll('button') ?? []
          for (const el of [toolbarRef.current, submenuRef.current, reading ? null : bridgeRef.current,
            reading ? null : toastRef.current, ...targets]) {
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

        const key = JSON.stringify([width, height, rects])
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
          const retry = recapturePending
          recapturePending = false
          void hitRegion(true, retry)
        }
      }
    }
    hitRegionRef.current = hitRegion

    function syncVisibility() {
      if (!pet || failed) return
      life?.visible(visible && !document.hidden)
      room.visible(visible && !document.hidden)
      if (!visible || document.hidden) setSelecting(false)
      if (visible && !document.hidden) {
        if (state?.step === 'walk' && !motionActive) syncPose()
        if (room.camera === 'off') {
          pet.resume()
          performActivity(pet, activity)
        }
      } else {
        interruptWalk()
        pet.setLookTarget(null)
        pet.pause()
      }
      updateState()
    }

    async function switchForm(target?: 'q' | 'mature') {
      if (installedGaits || switching || !pet || failed) return
      const next = target ?? (pet.form === 'q' ? 'mature' : 'q')
      if (next === pet.form) return
      switching = true
      if (state?.step === 'stroll' || state?.step === 'walk') interruptWalk()
      else {
        motion.reset()
        motionActive = false
        showMotion(false)
      }
      setSelecting(false)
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
        if (!signal.aborted) {
          setChanging(false)
          syncPose()
        }
      }
    }

    const controls = attachControls(container.current!, canvas, {
      edit(value) {
        inEditor = value
        setEditing(value)
        if (value) { closeToolbarNow(); setSelecting(false); interruptWalk() }
        else if (state?.step === 'walk') syncPose()
        maskAt = -Infinity
      },
      scale: setScale,
      form: () => void switchForm(),
      contact(gesture, point) {
        if (!pet || failed) return
        if (switching) {
          if (gesture === 'drop' || gesture === 'cancel') dragging = false
          return
        }
        if (gesture === 'hold') {
          dragging = true
          closeToolbarNow()
          interruptWalk()
        } else if (gesture === 'drop' || gesture === 'cancel') {
          const resume = dragging && state?.step === 'walk'
          dragging = false
          if (resume) syncPose()
        }
        movingUntil = performance.now() + 900
        if (room.camera !== 'off' || motionActive) {
          if (gesture === 'tap' || gesture === 'stroke') {
            if (state?.step === 'stroll') interruptWalk()
            controls.touched({ type: 'pet', gesture })
          }
          return
        }
        pet.contact(gesture, point)
      },
      visibility(value) {
        visible = value
        if (!value) closeToolbarNow()
        syncVisibility()
      },
      look(point) {
        if (!pet || failed) return
        room.look(point)
        movingUntil = performance.now() + 360
        pet.setLookTarget(point, { ambient: true })
      },
      react(type: string, _gesture: Contact) {
        notify(TOAST_TEXT[type] ?? TOAST_TEXT.poke)
      },
      isLocked: () => hostStateRef.current.locked,
    }, signal)
    commands.current = { ...controls, changeForm: () => switchForm() }

    const voice = voicePerformance(
      value => {
        activity = value
        if (state?.step === 'stroll' && value !== 'idle') interruptWalk()
        room.activity(value)
        if (pet?.playing && !failed) performActivity(pet, value)
      },
      speech => {
        if (!pet || failed) return
        room.speech(speech)
        pet.setPose({ speech })
        marker.speech = String(speech ?? 0)
      },
    )
    window.addEventListener('aqua:voice', e => {
      voice.receive((e as CustomEvent).detail)
      marker.voice = voice.phase
    }, { signal })
    window.addEventListener('aqua:activity', e => {
      const value = (e as CustomEvent<unknown>).detail
      if (typeof value !== 'string' || !ACTIVITIES.has(value as Activity)) return
      voice.text(value as Activity)
    }, { signal })
    window.addEventListener('aqua:expression', e => {
      if (!pet || failed) return
      const detail = (e as CustomEvent<unknown>).detail
      if (!detail || typeof detail !== 'object') return
      const expr = detail as { emotion?: string | null; viseme?: string | null; speech?: number | null }
      if ('viseme' in expr) room.viseme(expr.viseme)
      if ('emotion' in expr || 'viseme' in expr) {
        pet.setExpression?.({
          ...('emotion' in expr ? { emotion: expr.emotion ?? null } : {}),
          ...('viseme' in expr ? { viseme: expr.viseme ?? null } : {}),
        })
      }
      if ('speech' in expr && (expr.speech === null || Number.isFinite(expr.speech))) {
        room.speech(expr.speech)
        pet.setPose({ speech: expr.speech ?? null })
      }
    }, { signal })
    window.addEventListener('aqua:host-state', e => {
      const detail = (e as CustomEvent<Partial<HostState>>).detail
      if (detail && typeof detail === 'object') {
        const previous = hostStateRef.current
        hostStateRef.current = { ...previous, ...detail }
        setHostState(prev => ({ ...prev, ...detail }))
        if (detail.locked && state?.step === 'stroll') interruptWalk()
        if (previous.fullRoom !== hostStateRef.current.fullRoom ||
            previous.hasReading !== hostStateRef.current.hasReading) syncRoom()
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
      if (e.key === 'Escape') { closeToolbarNow(); setSelecting(false) }
    }, { signal })
    document.addEventListener('visibilitychange', syncVisibility, { signal })

    void bindCharacter(canvas, initialForm, {
      behaviorMode: inHost ? 'reactive' : 'quiet',
      onFrame(frame) {
        if (!pet || !inHost || failed || switching || signal.aborted || room.camera !== 'off') return
        const paused = !visible || document.hidden || inEditor || dragging
        let clip = frame.sprite?.ready ? frame.sprite.clip : ''
        const mouth = frame.sprite?.viseme ?? ''
        const eye = frame.sprite?.eyeKey ?? ''
        const gaze = String(frame.sprite?.gazeY ?? '')
        if (marker.viseme !== mouth) marker.viseme = mouth
        if (marker.eye !== eye) marker.eye = eye
        if (marker.gazeY !== gaze) marker.gazeY = gaze
        const previousSurface = showingMotion
        if (motionActive && state) {
          const prefs = hostStateRef.current
          const result = motion.frame(frame.dt, paused, prefs.locked, prefs.autonomyMode === 'lively')
          const ready = result.active && result.ready && !result.blocked
          showMotion(ready || motion.holding, ready ? result.clip : result.blocked ? 'unavailable' : 'loading')
          if (!paused && result.blocked && warned !== state.revision && (!result.ready || state.step === 'stroll')) {
            warned = state.revision
            notify(result.ready ? '这里不方便散步，先停一下' : '当前动作素材未就绪')
          }
          if (ready) clip = result.clip
          if (!paused) life?.motion(state.revision, frame.dt, result)
        } else if (!paused && !(state?.step === 'put_book' && room.bookLoading)) life?.frame(frame)
        if (clip !== marker.clip) marker.clip = clip
        void hitRegion(previousSurface !== showingMotion)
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
      roomRef.current = null
      motion.dispose()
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
        style={{ opacity: camera === 'off' && !overlayReady ? 1 : 0 }}
        onPointerEnter={scheduleShow} onPointerMove={scheduleShow}
        aria-label={editing ? `拖动 ${characterName} 移动位置，拖动四角缩放，按 Esc 完成` : `${characterName}，双击或按 Enter 聊天，划过头部抚摸，右键或 F2 编辑`} />
      <canvas ref={motionRef} data-motion="" aria-hidden="true" width={480} height={630}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: camera === 'off' && overlayReady ? 'block' : 'none' }} />
      <canvas ref={portraitRef} data-reading="" aria-hidden="true" width={1440} height={810}
        onPointerMove={scheduleShow} style={{ display: camera === 'off' ? 'none' : 'block' }} />
      {!editing && hostState.fullRoom && selecting && camera === 'wide' && <div ref={targetRef} className="room-targets">
        {roomTargets.map(({ id, label, rect: [x, y, w, h] }) => <button type="button" key={id} data-invite={id}
          style={{ left: x / 16 + '%', top: y / 9 + '%', width: w / 16 + '%', height: h / 9 + '%' }}
          onClick={() => {
            setSelecting(false)
            closeToolbarNow()
            void lifeRef.current?.furniture(id === 'read' ? 'read' : 'nap')
          }}>{label}</button>)}
      </div>}
      {!editing && <PetToolbar
        open={toolbarOpen} submenu={submenuOpen} locked={hostState.locked}
        form={form} hasReading={hostState.hasReading}
        camera={hostState.fullRoom ? camera : 'off'} selecting={selecting}
        onCamera={() => {
          setSelecting(false)
          void roomRef.current?.view(camera === 'wide' ? 'close' : 'wide')
        }}
        onFurniture={() => {
          if (!selecting) void roomRef.current?.view('wide')
          setSelecting(value => !value)
          closeToolbarNow()
        }}
        pending={pending} onInvite={inHost ? () => void lifeRef.current?.invite() : undefined}
        onPosture={name => void setPref('action', name).catch(() => notify(name === 'stroll'
          ? hostState.locked ? '请先解锁位置再散步' : '暂时无法散步'
          : '无法保存动作，已保留原进度'))}
        autonomyMode={hostState.autonomyMode} toast={camera === 'off' ? toast : null}
        onToggleSubmenu={() => setSubmenuOpen(s => !s)} onCloseAll={closeToolbarNow}
        onPointerEnter={scheduleShow} onPointerLeave={scheduleHide}
        toolbarRef={toolbarRef} submenuRef={submenuRef} bridgeRef={bridgeRef} toastRef={toastRef}
        bridgeStyle={{ top: `${bridgeTop}%`, bottom: '6px' }} />}
      {editing && <Editor scale={scale} form={form} changing={changing}
        onScale={value => commands.current?.scale(value)}
        onForm={installedGaits ? undefined : () => void commands.current?.changeForm()}
        onFinish={() => commands.current?.finish()} />}
    </>}
  </section>
}
