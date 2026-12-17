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
  hasReading: boolean
  hasVoice: boolean
}
export const initialHostState: HostState = {
  locked: false, autonomyMode: 'quiet', editing: false, gaze: true, fullRoom: false, hasReading: false, hasVoice: false,
}
type Action = 'ready' | 'bubble' | 'dismiss' | 'drag' | 'scale' | 'edit' | 'quit'
type PrefKey = 'locked' | 'autonomy' | 'gaze' | 'fullRoom' | 'action' | 'visibility' | 'form' | 'form-ready'
type IPC = { core: { invoke: (command: string, args: Record<string, unknown> | Uint8Array) => Promise<unknown> } }
declare global {
  interface Window {
    __TAURI__?: IPC
    __AQUA_CHARACTER__?: { id: string, displayName: string }
  }
}

const native = window.__TAURI__?.core
const params = new URLSearchParams(location.search)
export const instance = params.get('bubble') || params.get('pet') || '1'
export const isBubble = params.has('bubble')
export const installedIdentity = window.__AQUA_CHARACTER__
export async function readPackFile(file: string, type: string) {
  const data = await native?.invoke('pet_pack', { file })
  if (!(data instanceof ArrayBuffer)) throw Error('角色资源不可用')
  return new Blob([data], { type })
}
export const initialForm: Form = params.get('form') === 'mature' ? 'mature' : 'q'
export const initialExpanded = params.get('mode') === 'expanded'
const rawTab = params.get('tab')
export const initialTab: BubbleTab = rawTab === 'memory' || rawTab === 'settings' ? rawTab : 'chat'
export const inHost = !!native

export async function voiceAction(action: 'start' | 'interrupt' | 'stop') {
  if (!native) throw Error('需要桌宠宿主')
  await native.invoke('voice_action', { action, approved: action === 'start' })
}

export async function setRoom(packet: Uint8Array) {
  if (native) await native.invoke('pet_room', packet)
}

export const requestLife: RequestLife = async (source, value, revision, canStroll = false, canPutBook = false) => {
  if (!native) throw new Error('生活状态需要桌面宿主')
  return await native.invoke('pet_life', { source, value, revision, canStroll, canPutBook }) as LifeSnapshot
}

// Send just the visible span of each row. A 480×630 stage contains mostly
// transparent padding. The receiver starts on a blank surface every time,
// so even a hairline moving into an empty row cannot leave a stale pixel.
function strideFrame(canvas: HTMLCanvasElement, revision: number, travel: number) {
  const { width, height } = canvas
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
  const rowBytes = width * 4
  const spans = new DataView(new ArrayBuffer(4 * height))
  let size = 16 + spans.byteLength
  for (let y = 0; y < height; y++) {
    const base = y * rowBytes + 3
    let left = 0, right = width
    while (left < width && !pixels[base + left * 4]) ++left
    while (right > left && !pixels[base + (right - 1) * 4]) --right
    spans.setUint16(4 * y, left, true)
    spans.setUint16(4 * y + 2, right - left, true)
    size += 4 * (right - left)
  }
  const packet = new Uint8Array(size)
  const header = new DataView(packet.buffer)
  header.setBigUint64(0, BigInt(revision), true)
  header.setFloat64(8, travel, true)
  packet.set(new Uint8Array(spans.buffer), 16)
  let offset = 16 + spans.byteLength
  for (let y = 0; y < height; y++) {
    const start = y * rowBytes + 4 * spans.getUint16(4 * y, true)
    const count = 4 * spans.getUint16(4 * y + 2, true)
    if (count) packet.set(pixels.subarray(start, start + count), offset)
    offset += count
  }
  return packet
}

let strideSequence = 0
export async function stride(action: 'begin' | 'move' | 'end', revision: number, travel: number, canvas?: HTMLCanvasElement): Promise<number> {
  if (!native) return 0
  const sequence = ++strideSequence
  const marker = document.documentElement.dataset
  let direction = 0
  try {
    let result
    if (canvas && action === 'move') {
      // A single native presentation owns both position and unmasked alpha.
      result = await native.invoke('pet_stride_frame', strideFrame(canvas, revision, travel))
    } else result = await native.invoke('pet_stride', { action, revision, travel })
    if (result === 1 || result === -1) direction = result
    return direction
  } finally {
    // A late reply from a previous step cannot restart the movement indicator.
    if (sequence === strideSequence) {
      const moving = action !== 'end' && direction !== 0
      marker.stride = moving ? 'moving' : 'idle'
      marker.direction = moving ? String(direction) : '0'
    }
  }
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
