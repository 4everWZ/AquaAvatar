import { useEffect, useRef, useState } from 'react'
import { action, initialForm, inHost, region } from './bridge'
import { bindCharacter, bindToon, type Motion } from './character'
import { Editor } from './Editor'
import { silhouette } from './geometry'
import { attachControls } from './interaction'

type Commands = ReturnType<typeof attachControls> & { changeForm(): Promise<void>, changeRenderer(): Promise<void> }

export function Pet() {
  const container = useRef<HTMLElement>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const model = useRef<HTMLCanvasElement>(null)
  const commands = useRef<Commands | null>(null)
  const [error, setError] = useState(false)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [scale, setScale] = useState(100)
  const [changing, setChanging] = useState(false)
  const [toon, setToon] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const canvas = ref.current!
    const surface = model.current!
    let active = canvas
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

    function updateState() {
      if (!pet || signal.aborted) return
      setForm(pet.form)
      marker.form = pet.form
      marker.playing = String(pet.playing)
      marker.renderer = active === surface ? 'toon' : 'layers'
      setToon(active === surface)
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
        ctx.drawImage(active,0,0,width,height)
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
      if (visible && !document.hidden) pet.resume()
      else {
        pet.setLookTarget(null)
        pet.pause()
      }
      updateState()
    }

    async function switchTo(next: typeof canvas, form: typeof initialForm) {
      if (switching || !pet || failed) return
      switching = true
      setChanging(true)
      setNotice('')
      maskAt = -Infinity
      let incoming: Motion | undefined
      try {
        if (active === next && pet.setForm) {
          await pet.setForm(form)
        } else {
          incoming = next === surface ? await bindToon(surface, canvas, {
            ...events, onError: fallback,
            onFrame() { if (active === surface && inHost) void hitRegion() },
          }, signal) : await bindCharacter(canvas, form, events)
          if (signal.aborted) { incoming.dispose(); return }
          incoming.pause()
          incoming.seek(0)
          pet.dispose()
          pet = incoming
          active = next
          canvas.style.opacity = active === surface ? '0' : '1'
          surface.style.visibility = active === surface ? 'visible' : 'hidden'
          syncVisibility()
        }
        maskAt = -Infinity
        updateState()
      } catch (e) {
        if (incoming && incoming !== pet) incoming.dispose()
        if (signal.aborted) return
        if (next === surface) setNotice('3D 加载失败，已保留立绘')
        else await fail(e)
      }
      finally {
        switching = false
        if (!signal.aborted) setChanging(false)
      }
    }
    async function fallback() {
      if (signal.aborted || active !== surface) return
      await switchTo(canvas, 'mature')
      if (!signal.aborted) setNotice('3D 暂不可用，已恢复立绘')
    }
    const changeForm = () => switchTo(canvas, pet?.form === 'q' ? 'mature' : 'q')
    const changeRenderer = () => switchTo(active === canvas ? surface : canvas, 'mature')
    const controls = attachControls(container.current!,canvas,{
      edit(value) {
        setEditing(value)
        maskAt = -Infinity
      },
      scale: setScale,
      form: () => void changeForm(),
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
    commands.current = {...controls,changeForm,changeRenderer}
    document.addEventListener('visibilitychange',syncVisibility,{signal})

    const events = {
      onFrame() { if (pet && active === canvas && inHost) void hitRegion() },
      onInteraction:controls.touched,
      onError:fail,
    }
    void bindCharacter(canvas,initialForm,events).then(async mounted => {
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

  return <section ref={container} className={editing ? 'pet editing' : 'pet'} aria-label="大肥鱼">
    {error ? <section className="problem" role="alert">
      <strong>暂时无法显示大肥鱼</strong>
      <span>请检查本地角色图层和 WebGL 2 支持。</span>
      <button onClick={() => location.reload()}>重新加载</button>
    </section> : <>
      <canvas ref={ref} role="button" tabIndex={0} aria-keyshortcuts="Enter Space F2"
        aria-label={editing ? '拖动大肥鱼移动位置，拖动四角缩放，按 Esc 完成' : '大肥鱼，单击聊天，右键或 F2 编辑'} />
      <canvas ref={model} className="model" aria-hidden="true" />
      {editing && <Editor scale={scale} form={form} changing={changing} toon={toon} notice={notice}
        onRenderer={() => void commands.current?.changeRenderer()}
        onScale={value => commands.current?.scale(value)}
        onForm={() => void commands.current?.changeForm()}
        onFinish={() => commands.current?.finish()} />}
    </>}
  </section>
}
