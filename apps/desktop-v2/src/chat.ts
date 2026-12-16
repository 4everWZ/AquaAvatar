export type ChatAction = 'state' | 'probe' | 'send' | 'stop' | 'clear'
export type ChatSnapshot = {
  revision: number
  connection: 'local' | 'unknown' | 'connecting' | 'ready' | 'offline'
  busy: boolean
  messages: { role: 'user' | 'assistant', text: string }[]
  error: string | null
}

export const initialChat: ChatSnapshot = {
  revision: -1, connection: 'unknown', busy: false, messages: [], error: null,
}

export function canSend({ connection, busy }: ChatSnapshot) {
  return !busy && (connection === 'ready' || connection === 'local')
}

export function chatTransport(core?: NonNullable<Window['__TAURI__']>['core']) {
  // A browser preview has one pet per document. Keep its scratch pad in memory.
  let preview: ChatSnapshot = { ...initialChat, connection:'local', revision:0 }
  return async (action: ChatAction, text: string): Promise<ChatSnapshot> => {
    if (core) return await core.invoke('chat_action', { action, text }) as ChatSnapshot
    if (action === 'send' || action === 'clear') {
      preview = {
        ...preview, revision:preview.revision + 1,
        messages:action === 'clear' ? [] : [...preview.messages.slice(-29), {role:'user', text}],
      }
    }
    return preview
  }
}

// Each mount owns a reader. Closing a bubble stops reading, not the pet's turn.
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
      // A poll may complete after a stop or clear has already been acknowledged.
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
      // Rust can reject a turn before accepting any text (another pet owns Jetson).
      // Preserve the draft and show that rejection without marking the link down.
      if (action === 'send' && typeof error === 'string' && error) {
        publish({...current, error})
        return false
      }
      interrupted = true
      current = {
        ...current, busy:false, connection:'offline',
        error:action === 'send' ? '发送结果未知，请重连后查看对话。' : '与桌宠的连接已中断。',
      }
      publish(current)
      return false
    }
  }

  async function run(action: Exclude<ChatAction,'state'>, text = '') {
    if (disposed || pending) return false
    if (action === 'send' && (!canSend(current) || !text.trim())) return false
    if (action === 'stop' && !current.busy) return false
    pending = true
    try {
      // After a lost IPC acknowledgement recover the host state before probing.
      if (action === 'probe' && interrupted) {
        await read('state')
        if (disposed || interrupted || current.busy || !['offline','unknown'].includes(current.connection)) return false
      }
      return await read(action, action === 'send' ? text.trim() : '')
    } finally {
      pending = false
    }
  }

  return {
    async refresh() {
      // Other bubbles share the device's last observed availability. Pick
      // up changes on focus without a permanent idle polling loop.
      if (!disposed && !pending && !current.busy && !['connecting', 'unknown'].includes(current.connection)) {
        await read('state')
      }
    },
    async start() {
      await read('state')
      if (!disposed && current.connection === 'unknown' && !current.busy) await run('probe')
    },
    run,
    dispose() {
      disposed = true
      clearTimeout(timer)
    },
  }
}
