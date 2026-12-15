export type Form = 'q' | 'mature'
type Action = 'ready' | 'bubble' | 'dismiss' | 'drag' | 'scale' | 'edit' | 'quit'
type IPC = { core: { invoke: (command: string, args: Record<string,unknown>) => Promise<unknown> } }
declare global {
  interface Window { __TAURI__?: IPC }
}

const native = window.__TAURI__?.core
const params = new URLSearchParams(location.search)
export const instance = params.get('bubble') || params.get('pet') || '1'
export const isBubble = params.has('bubble')
export const initialForm: Form = params.get('form') === 'mature' ? 'mature' : 'q'
export const inHost = !!native

export async function action(action: Action, value = 0) {
  if (native) await native.invoke('pet_action', {action, value})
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
  if (native) await native.invoke('pet_region', {width, height, rects})
}
