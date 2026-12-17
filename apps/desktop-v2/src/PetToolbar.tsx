import { openPanel, setPref, type AutonomyMode, type Form } from './bridge'
import { supportsPosture } from './gaits.mjs'
import type { Camera } from './reading'

const POSTURES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'eat', label: '吃点心' },
  { id: 'sit', label: '坐下' },
  { id: 'nap', label: '小憩' },
  { id: 'read', label: '看书' },
  { id: 'stroll', label: '散步' },
  { id: 'idle', label: '站立' },
]

export function PetToolbar({
  camera, selecting, form, hasReading, onCamera, onFurniture,
  open,
  submenu,
  locked,
  autonomyMode,
  toast,
  pending,
  onInvite,
  onPosture,
  onToggleSubmenu,
  onCloseAll,
  onPointerEnter,
  onPointerLeave,
  toolbarRef,
  submenuRef,
  bridgeRef,
  toastRef,
  bridgeStyle,
}: {
  camera: Camera
  form: Form
  hasReading: boolean
  selecting: boolean
  onCamera(): void
  onFurniture(): void
  open: boolean
  submenu: boolean
  locked: boolean
  autonomyMode: AutonomyMode
  toast: string | null
  pending: boolean
  onInvite?: () => void
  onPosture(name: string): void
  onToggleSubmenu(): void
  onCloseAll(): void
  onPointerEnter(): void
  onPointerLeave(): void
  toolbarRef: React.RefObject<HTMLDivElement | null>
  submenuRef: React.RefObject<HTMLDivElement | null>
  bridgeRef: React.RefObject<HTMLDivElement | null>
  toastRef: React.RefObject<HTMLDivElement | null>
  bridgeStyle: React.CSSProperties
}) {
  return <>
    {toast && <div ref={toastRef} className="pet-toast" role="status" aria-live="polite">{toast}</div>}
    {open && <>
      <div ref={bridgeRef} className="pet-hover-bridge" style={bridgeStyle}
        onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} aria-hidden="true" />
      <div className="pet-dock" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
        {submenu && <div ref={submenuRef} className="pet-submenu" role="menu" aria-label="快捷动作">
          {POSTURES.filter(p => supportsPosture(form, p.id, hasReading)).map(p => <button key={p.id} type="button" role="menuitem" data-posture={p.id}
            onClick={() => { onPosture(p.id); onCloseAll() }}>{p.label}</button>)}
          {onInvite && <button type="button" role="menuitem" data-action="invite"
            onClick={() => { onInvite(); onCloseAll() }}>{pending ? '取消邀请' : '邀她休息'}</button>}
        </div>}
        <div ref={toolbarRef} className="pet-toolbar" role="toolbar" aria-label="桌宠快捷栏">
          {(camera === 'close' || camera === 'wide') && <>
            <button type="button" data-action="camera" title={camera === 'wide' ? '切回近景' : '展开全景'}
              onClick={onCamera}>{camera === 'wide' ? '近景' : '全景'}</button>
            <button type="button" data-action="furniture" title="临时选择家具，按 Esc 取消"
              aria-pressed={selecting} onClick={onFurniture}>{selecting ? '取消' : '家具'}</button>
          </>}
          <button type="button" data-action="chat" title="快捷聊天" aria-label="快捷聊天"
            onClick={() => { void openPanel(false, 'chat'); onCloseAll() }}>聊</button>
          <button type="button" data-action="actions" title="切换动作" aria-label="切换动作"
            aria-expanded={submenu} onClick={onToggleSubmenu}>动</button>
          <button type="button" data-action="autonomy"
            title={autonomyMode === 'lively' ? '当前活泼模式，点按切回安静' : '当前安静模式，点按切换活泼'}
            aria-label={autonomyMode === 'lively' ? '活泼模式' : '安静模式'}
            onClick={() => void setPref('autonomy', autonomyMode === 'lively' ? 'quiet' : 'lively')}>
            {autonomyMode === 'lively' ? '活' : '静'}
          </button>
          <button type="button" data-action="lock"
            title={locked ? '已锁定位置，点按解锁' : '未锁定，点按锁定位置'}
            aria-label={locked ? '解锁位置' : '锁定位置'} aria-pressed={locked}
            onClick={() => void setPref('locked', String(!locked))}>
            {locked ? '锁' : '移'}
          </button>
          <button type="button" data-action="panel" title="完整面板" aria-label="打开完整面板"
            onClick={() => { void openPanel(true, 'chat'); onCloseAll() }}>详</button>
        </div>
      </div>
    </>}
  </>
}
