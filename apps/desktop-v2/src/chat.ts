export type ChatAction = 'state' | 'probe' | 'send' | 'stop' | 'clear' | 'compact'

export type MemoryEntry = {
  id: number
  text: string
  created_at: number
}

export type WorldStateSnapshot = {
  form: 'q' | 'mature'
  posture: string
  autonomy_mode: 'quiet' | 'lively'
  period: string
  weekday: string
  mood: string
  interactions: string[]
  relationship: string
  capabilities: { vision: boolean; audio: boolean; desktop_control: boolean }
  epoch: number
}

export type ChatSnapshot = {
  revision: number
  connection: 'local' | 'unknown' | 'connecting' | 'ready' | 'offline'
  busy: boolean
  messages: { role: 'user' | 'assistant', text: string }[]
  error: string | null
  epoch?: number
  summary?: string
  ctx_size?: number
  occupancy_pct?: number
  cached_tokens?: number
  prompt_tokens?: number
  compaction_count?: number
  compaction_warning?: string | null
  memories?: MemoryEntry[]
  world_state?: WorldStateSnapshot
  archived_count?: number
}

export const defaultWorldState: WorldStateSnapshot = {
  form: 'q',
  posture: 'idle',
  autonomy_mode: 'quiet',
  period: '白天',
  weekday: '今天',
  mood: 'calm',
  interactions: [],
  relationship: 'familiar',
  capabilities: { vision: false, audio: false, desktop_control: false },
  epoch: 0,
}

export const initialChat: ChatSnapshot = {
  revision: -1,
  connection: 'unknown',
  busy: false,
  messages: [],
  error: null,
  epoch: 0,
  summary: '',
  ctx_size: 4096,
  occupancy_pct: 0,
  cached_tokens: 0,
  prompt_tokens: 0,
  compaction_count: 0,
  compaction_warning: null,
  memories: [],
  world_state: defaultWorldState,
  archived_count: 0,
}

export function canSend({ connection, busy }: ChatSnapshot) {
  return !busy && (connection === 'ready' || connection === 'local')
}

export function chatTransport(core?: NonNullable<Window['__TAURI__']>['core']) {
  let preview: ChatSnapshot = { ...initialChat, connection: 'local', revision: 0 }
  return async (action: ChatAction, text: string): Promise<ChatSnapshot> => {
    if (core) return await core.invoke('chat_action', { action, text }) as ChatSnapshot
    if (action === 'send' || action === 'clear') {
      preview = {
        ...preview,
        revision: preview.revision + 1,
        epoch: action === 'clear' ? (preview.epoch ?? 0) + 1 : preview.epoch,
        messages: action === 'clear' ? [] : [...preview.messages.slice(-99), { role: 'user', text }],
      }
    }
    return preview
  }
}

export function openChat(request: ReturnType<typeof chatTransport>, publish: (snapshot: ChatSnapshot) => void) {
  let current = initialChat
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let pending = false
  let interrupted = false
  let sequence = 0

  async function read(action: ChatAction, text = ''): Promise<boolean> {
    clearTimeout(timer)
    const ticket = ++sequence
    try {
      const next = await request(action, text)
      if (disposed || ticket !== sequence) return false
      if (next.revision >= current.revision && (next.revision !== current.revision || interrupted)) {
        interrupted = false
        current = next
        publish(current)
      }
      if (current.busy || current.connection === 'connecting') {
        timer = setTimeout(() => void read('state'), 120)
      }
      return next.revision === current.revision && !next.error
    } catch (error) {
      if (disposed || ticket !== sequence) return false
      if (action === 'send' && typeof error === 'string' && error) {
        publish({ ...current, error })
        return false
      }
      interrupted = true
      current = {
        ...current, busy: false, connection: 'offline',
        error: action === 'send' ? '发送结果未知，请重连后查看对话。' : '与桌宠的连接已中断。',
      }
      publish(current)
      return false
    }
  }

  async function run(action: Exclude<ChatAction, 'state'>, text = '') {
    if (disposed || pending) return false
    if (action === 'send' && (!canSend(current) || !text.trim())) return false
    if (action === 'stop' && !current.busy) return false
    pending = true
    try {
      if (action === 'probe' && interrupted) {
        await read('state')
        if (disposed || interrupted || current.busy || !['offline', 'unknown'].includes(current.connection)) return false
      }
      return await read(action, action === 'send' ? text.trim() : '')
    } finally {
      pending = false
    }
  }

  return {
    async refresh() {
      if (!disposed && !pending && !current.busy && !['connecting', 'unknown'].includes(current.connection)) {
        await read('state')
      }
    },
    async start() {
      await read('state')
      if (!disposed && current.connection === 'unknown' && !current.busy) await run('probe')
    },
    publishExternal(next: ChatSnapshot) {
      if (!disposed && next.revision >= current.revision) {
        current = next
        publish(current)
      }
    },
    run,
    dispose() {
      disposed = true
      clearTimeout(timer)
    },
  }
}
