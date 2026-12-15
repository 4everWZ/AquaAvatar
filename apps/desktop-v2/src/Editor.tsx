import { useRef } from 'react'
import type { PointerEvent as Pointer } from 'react'
import type { Form } from './bridge'
import { corners, handleScale, type Corner } from './geometry'

type Controls = {
  scale: number
  form: Form
  changing: boolean
  toon: boolean
  notice: string
  onRenderer(): void
  onScale(percent: number): void
  onForm(): void
  onFinish(): void
}
const positions = { ne: '右上', nw: '左上', sw: '左下', se: '右下' }

export function Editor({scale, form, changing, toon, notice, onRenderer, onScale, onForm, onFinish}: Controls) {
  const grip = useRef<{ id: number, x: number, y: number, initial: number, corner: Corner } | null>(null)
  function begin(e: Pointer<HTMLButtonElement>, corner: Corner) {
    if (e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId)
    grip.current = {id: e.pointerId, x: e.screenX, y: e.screenY, initial: scale, corner}
  }
  function move(e: Pointer<HTMLButtonElement>) {
    const origin = grip.current
    if (!origin || origin.id !== e.pointerId) return
    onScale(handleScale(origin.initial, e.screenX - origin.x, e.screenY - origin.y, origin.corner))
  }
  function end(e: Pointer<HTMLButtonElement>) {
    if (grip.current?.id === e.pointerId) grip.current = null
  }
  const switchTo = form === 'q' ? '常规版' : 'Q 版'
  return <div className="editor" role="group" aria-label="编辑桌宠大小和位置">
    <div className="outline" />
    {corners.map(corner => <button key={corner} type="button"
      className={`grip ${corner}`} data-action="scale" title="拖动缩放，按 + 或 − 微调"
      aria-label={`${positions[corner]}角缩放手柄`} tabIndex={-1}
      onPointerDown={e => begin(e, corner)} onPointerMove={move}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 3h9v9M13 3 4 12"/>
      </svg>
    </button>)}
    {form === 'mature' && <div className="edit-tools mode">
      <button type="button" data-action="renderer" disabled={changing}
        title={toon ? '切回 2.5D 立绘' : '试用三渲二全身模型'} onClick={onRenderer}>
        {changing ? '加载中' : toon ? '切回 2.5D' : '试用 3D'}
      </button>
    </div>}
    {notice && <div className="mode-notice" role="status">{notice}</div>}
    <div className="edit-tools">
      <button type="button" data-action="form" aria-label={`切换到${switchTo}`}
        title={`切换到${switchTo}（F）`} disabled={changing} onClick={onForm}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M2 6h15l-4-4M18 14H3l4 4"/>
        </svg>
        <span>{switchTo}</span>
      </button>
      <button type="button" className="percent" title="恢复原始大小（0）"
        aria-label={`当前大小 ${Math.round(scale)}%，恢复原始大小`}
        onClick={() => onScale(100)}>{Math.round(scale)}%</button>
      <button type="button" className="done" aria-label="完成编辑" data-action="done"
        title="完成编辑（Esc）" onClick={onFinish}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="m4 10 4 4 8-9"/>
        </svg>
        <span>完成</span>
      </button>
    </div>
  </div>
}
