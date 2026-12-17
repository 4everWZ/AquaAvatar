import type { LifeSnapshot, RequestLife } from './life'

export type Form = 'q' | 'mature'
export type BubbleTab = 'chat' | 'memory' | 'settings'
export type AutonomyMode = 'quiet' | 'lively'
export type HostState = {
  locked: boolean
  autonomyMode: AutonomyMode
  editing: boolean
  gaze: boolean
  fullRoom: boolean
}
export const initialHostState: HostState = {
  locked: false, autonomyMode: 'quiet', editing: false, gaze: true, fullRoom: false,
}
type Action = 'ready' | 'bubble' | 'dismiss' | 'drag' | 'scale' | 'edit' | 'quit'
type PrefKey = 'locked' | 'autonomy' | 'gaze' | 'fullRoom' | 'action' | 'visibility' | 'form' | 'form-ready'
type IPC = { core: { invoke: (command: string, args: Record<string, unknown> | Uint8Array) => Promise<unknown> } }
declare global {
  interface Window { __TAURI__?: IPC }
}

const native = window.__TAURI__?.core
const params = new URLSearchParams(location.search)
export const instance = params.get('bubble') || params.get('pet') || '1'
export const isBubble = params.has('bubble')
export const initialForm: Form = params.get('form') === 'mature' ? 'mature' : 'q'
export const initialExpanded = params.get('mode') === 'expanded'
const rawTab = params.get('tab')
export const initialTab: BubbleTab = rawTab === 'memory' || rawTab === 'settings' ? rawTab : 'chat'
export const inHost = !!native

export async function setRoom(packet: Uint8Array) {
  if (native) await native.invoke('pet_room', packet)
}

export const requestLife: RequestLife = async (source, value, revision) => {
  if (!native) throw new Error('生活状态需要桌面宿主')
  return await native.invoke('pet_life', { source, value, revision }) as LifeSnapshot
}

export async function action(action: Action, value = 0) {
  if (native) await native.invoke('pet_action', { action, value })
  else if (action === 'bubble' || action === 'dismiss') {
    window.dispatchEvent(new CustomEvent('preview-bubble', { detail: action === 'bubble' }))
  } else if (action === 'edit') {
    if (value) window.dispatchEvent(new CustomEvent('preview-bubble', { detail: false }))
    window.dispatchEvent(new CustomEvent('aqua:edit', { detail: value === 1 }))
  } else if (action === 'scale') {
    window.dispatchEvent(new CustomEvent('aqua:scale', { detail: value }))
  }
}

export async function region(width: number, height: number, rects: number[][]) {
  if (native) await native.invoke('pet_region', { width, height, rects })
}

export async function openPanel(expanded: boolean, tab: BubbleTab = 'chat') {
  if (native) {
    await native.invoke('pet_open_panel', { expanded, tab })
  } else {
    window.dispatchEvent(new CustomEvent('preview-bubble', { detail: true }))
    window.dispatchEvent(new CustomEvent('aqua:bubble-view', { detail: { expanded, tab } }))
  }
}

export async function setPref(key: PrefKey, value: string) {
  if (native) {
    await native.invoke('pet_set_pref', { key, value })
  } else if (key === 'fullRoom') {
    window.dispatchEvent(new CustomEvent('aqua:host-state', { detail: { fullRoom: value === 'true' } }))
  } else if (key === 'autonomy') {
    window.dispatchEvent(new CustomEvent('aqua:autonomy', { detail: value }))
  } else if (key === 'action') {
    window.dispatchEvent(new CustomEvent('aqua:trigger-behavior', { detail: { name: value } }))
  } else if (key === 'form') {
    window.dispatchEvent(new CustomEvent('aqua:set-form', { detail: value }))
  }
}

export async function interact(touchType: string) {
  if (native) await native.invoke('pet_interact', { touchType })
}

export async function memoryAction(action: 'add' | 'delete' | 'clear', text = '', id?: number) {
  if (!native) return null
  return await native.invoke('memory_action', { action, text, id: id ?? null })
}
