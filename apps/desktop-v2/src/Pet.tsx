import { useEffect, useRef, useState } from 'react'
import { action, initialForm, inHost, region } from './bridge'
import { bindCharacter, characterName, performActivity } from './character'
import { Editor } from './Editor'
import { silhouette } from './geometry'
import { attachControls } from './interaction'
import type { Activity } from './petGesture'

type Motion = Awaited<ReturnType<typeof bindCharacter>>
type Commands = ReturnType<typeof attachControls> & { changeForm(): Promise<void> }
const ACTIVITIES = new Set<Activity>(['idle', 'thinking', 'speaking', 'listening', 'working', 'success'])

export function Pet() {
  const container = useRef<HTMLElement>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const commands = useRef<Commands | null>(null)
  const [error, setError] = useState(false)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [scale, setScale] = useState(100)
  const [changing, setChanging] = useState(false)

  useEffect(() => {
    const canvas = ref.current!
    const mask = document.createElement('canvas')
    mask.width = 160
    mask.height = 210
    const ctx = mask.getContext('2d', {willReadFrequently:true})!
    const marker = document.documentElement.dataset
    const controller = new AbortController()
    const { signal } = controller
    let pet: Motion | undefined
    let visible = true
    let ready = false
    let syncing = false
    let failed = false
    let maskAt = -Infinity
    let lastMask = ''
    let switching = false
    let movingUntil = 0
    let activity: Activity = 'idle'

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
      pet?.pause()
      updateState()
      setError(true)
      await region(1, 1, [[0,0,1,1]])
      await action('ready')
    }

    async function hitRegion() {
      const now = performance.now()
      // Reserve motion room for the hair, fin and head. During a fast turn
      // refresh more frequently, without a GPU readback on every frame.
      if (signal.aborted || failed || syncing || now-maskAt < (now < movingUntil ? 135 : 350)) return
      syncing = true
      maskAt = now
      try {
        const {width,height} = mask
        ctx.clearRect(0,0,width,height)
        ctx.drawImage(canvas,0,0,width,height)
        const rects = silhouette(ctx.getImageData(0,0,width,height).data, width,height,8)
        if (!rects.length) throw new Error('empty character')
        const key = JSON.stringify(rects)
        if (lastMask !== key) {
          await region(width,height,rects)
          lastMask = key
        }
        if (pet && !ready && !signal.aborted) {
          updateState()
          await action('ready')
          ready = true
        }
      } catch (e) { await fail(e) }
      finally { syncing = false }
    }

    function syncVisibility() {
      if (!pet || failed) return
      if (visible && !document.hidden) {
        pet.resume()
        performActivity(pet, activity)
      }
      else {
        pet.setLookTarget(null)
        pet.pause()
      }
      updateState()
    }

    async function changeForm() {
      if (switching || !pet || failed) return
      switching = true
      pet.contact('cancel')
      setChanging(true)
      maskAt = -Infinity
      try {
        await pet.setForm(pet.form === 'q' ? 'mature' : 'q')
        maskAt = -Infinity
        updateState()
      } catch (e) { await fail(e) }
      finally {
        switching = false
        if (!signal.aborted) setChanging(false)
      }
    }
    const controls = attachControls(container.current!,canvas,{
      edit(value) {
        setEditing(value)
        maskAt = -Infinity
      },
      scale: setScale,
      form: () => void changeForm(),
      contact(gesture, point) {
        if (!pet || failed || switching) return
        movingUntil = performance.now() + 900
        pet.contact(gesture, point)
      },
      visibility(value) {
        visible = value
        syncVisibility()
      },
      look(point) {
        if (!pet || failed) return
        movingUntil = performance.now() + 360
        pet.setLookTarget(point)
      },
    },signal)
    commands.current = {...controls,changeForm}
    window.addEventListener('aqua:activity', e => {
      const value = (e as CustomEvent<unknown>).detail
      if (typeof value !== 'string' || !ACTIVITIES.has(value as Activity)) return
      activity = value as Activity
      if (pet?.playing && !failed) performActivity(pet, activity)
    }, {signal})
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
    }, {signal})
    document.addEventListener('visibilitychange',syncVisibility,{signal})

    void bindCharacter(canvas,initialForm,{
      onFrame() { if (pet && inHost) void hitRegion() },
      onInteraction:controls.touched,
      onError:fail,
    }).then(async mounted => {
      if (signal.aborted) { mounted.dispose(); return }
      pet = mounted
      syncVisibility()
      // A hidden WebView may not schedule animation frames until shown.
      if (inHost) {
        pet.seek(0)
        if (!syncing && !ready) await hitRegion()
      }
    }).catch(fail)
    return () => {
      controller.abort()
      pet?.dispose()
      commands.current = null
    }
  }, [])

  return <section ref={container} className={editing ? 'pet editing' : 'pet'} aria-label={characterName}>
    {error ? <section className="problem" role="alert">
      <strong>暂时无法显示 {characterName}</strong>
      <span>请检查本地角色图层和 WebGL 2 支持。</span>
      <button onClick={() => location.reload()}>重新加载</button>
    </section> : <>
      <canvas ref={ref} role="button" tabIndex={0} aria-keyshortcuts="Enter Space F2"
        aria-label={editing ? `拖动 ${characterName} 移动位置，拖动四角缩放，按 Esc 完成` : `${characterName}，按住划过头部抚摸，单击互动并聊天，右键或 F2 编辑`} />
      {editing && <Editor scale={scale} form={form} changing={changing}
        onScale={value => commands.current?.scale(value)}
        onForm={() => void commands.current?.changeForm()}
        onFinish={() => commands.current?.finish()} />}
    </>}
  </section>
}
