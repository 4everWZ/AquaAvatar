import { useEffect, useRef, useState } from 'react'
import { action, installedIdentity, initialExpanded, initialHostState, initialTab, instance, openPanel, type BubbleTab, type HostState } from './bridge'
import { MemoryTab, SettingsTab } from './BubbleTabs'
import { characterName } from './character'
import { useVoice, VoicePanel } from './VoicePanel'
import { canSend, chatTransport, initialChat, openChat, type ChatSnapshot } from './chat'
import './bubble.css'
import './pet-talk.css'

const transport = chatTransport(window.__TAURI__?.core)
const drafts = new Map<string, string>()
const status = {
  local: '本地试写', unknown: '正在连接', connecting: '正在连接 Jetson', ready: 'Jetson 在线', offline: '连接中断',
}
const suggestions = [
  ['抱抱', '🫂', 'M10 16 3 9a4 4 0 0 1 7-5 4 4 0 0 1 7 5Z'],
  ['聊聊今天', '你想听听我今天的故事吗？', 'M4 4h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 8h8m-8 3h4'],
  ['讲个故事', '给我讲个海底的小故事吧。', 'M10 6Q7 3 2 4v12q5-1 8 2 3-3 8-2V4q-5-1-8 2Zm0 0v12'],
]

function Whale() {
  return <svg width="28" height="28" viewBox="0 0 40 40" aria-hidden="true">
    <path fill="currentColor" d="M3 24C3 11 19 8 25 20C28 24 31 24 32 21C28 20 27 17 27 15C30 15 32 16 33 18C34 15 36 14 39 14C39 18 37 20 35 21C34 31 27 35 17 35C8 35 3 31 3 24Z"/>
    <path fill="#c4f3ff" d="M5 28Q17 34 29 29C23 35 9 35 5 28Z"/>
    <circle cx="11" cy="22" r="1.8" fill="white"/>
    <path d="M14 10Q13 6 9 7M16 10Q17 4 22 5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5"/>
  </svg>
}

function Icon({ path }: { path: string }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>
}

export function Bubble() {
  const [chat, setChat] = useState(initialChat)
  const [draft, setDraft] = useState(() => drafts.get(instance) ?? '')
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [following, setFollowing] = useState(true)
  const [expanded, setExpanded] = useState(initialExpanded)
  const [tab, setTab] = useState<BubbleTab>(initialTab)
  const [hostState, setHostState] = useState(initialHostState)
  const voice = useVoice()
  const session = useRef<ReturnType<typeof openChat> | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const { connection, messages, busy, error } = chat
  const local = connection === 'local'
  const offline = connection === 'offline'
  const waiting = busy && messages.at(-1)?.role !== 'assistant'
  const sendable = canSend(chat) && !pending && !confirming && !!draft.trim()

  function updateDraft(text: string) {
    void window.__TAURI__?.core.invoke('chat_draft', { text }).catch(() => {})
    if (text) drafts.set(instance, text)
    else drafts.delete(instance)
    setDraft(text)
  }

  useEffect(() => {
    const reader = openChat(transport, setChat)
    session.current = reader
    const refresh = () => { void reader.refresh() }
    const onView = (e: Event) => {
      const detail = (e as CustomEvent<{ expanded?: boolean; tab?: BubbleTab }>).detail
      if (!detail || typeof detail !== 'object') return
      if (typeof detail.expanded === 'boolean') setExpanded(detail.expanded)
      if (detail.tab === 'chat' || detail.tab === 'memory' || detail.tab === 'settings') setTab(detail.tab)
    }
    const onHost = (e: Event) => {
      const detail = (e as CustomEvent<Partial<HostState>>).detail
      if (detail && typeof detail === 'object') setHostState(prev => ({ ...prev, ...detail }))
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('aqua:bubble-view', onView)
    window.addEventListener('aqua:host-state', onHost)
    const restore = window.__TAURI__?.core.invoke('chat_draft', { text: null }).catch(() => null)
    void Promise.all([reader.start(), restore]).then(async ([, saved]) => {
      if (session.current !== reader) return
      if (typeof saved === 'string' && !drafts.has(instance)) {
        drafts.set(instance, saved)
        setDraft(saved)
      }
      await action('ready')
      input.current?.focus()
    })
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('aqua:bubble-view', onView)
      window.removeEventListener('aqua:host-state', onHost)
      reader.dispose()
      session.current = null
    }
  }, [])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || composing.current) return
      if (confirming) {
        setConfirming(false)
        input.current?.focus()
      } else void action('dismiss')
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [confirming])

  useEffect(() => {
    const el = history.current
    if (el && following) el.scrollTop = el.scrollHeight
  }, [chat, following, confirming, expanded, tab, voice.phase])

  useEffect(() => {
    if (!voice.phase && (tab === 'chat' || !expanded)) input.current?.focus({ preventScroll: true })
  }, [expanded, tab, voice.phase])

  async function perform(command: 'send' | 'stop' | 'clear' | 'probe' | 'compact') {
    const reader = session.current
    if (!reader || pending || (command === 'send' && (!sendable || composing.current))) return
    setPending(true)
    const accepted = await reader.run(command, command === 'send' ? draft : '')
    if (reader !== session.current) return
    setPending(false)
    setConfirming(false)
    if (accepted && (command === 'send' || command === 'clear')) {
      setFollowing(true)
      if (command === 'clear' || drafts.get(instance) === draft) updateDraft('')
    }
    input.current?.focus()
  }

  function insert(text: string) {
    const el = input.current
    if (!el || composing.current) return
    const { selectionStart: start, selectionEnd: end } = el
    const next = draft.slice(0, start) + text + draft.slice(end)
    if (next.length > el.maxLength) return
    updateDraft(next)
    el.focus()
    requestAnimationFrame(() => el.setSelectionRange(start + text.length, start + text.length))
  }

  function handleExternalSnapshot(next: ChatSnapshot) {
    setChat(next)
    session.current?.publishExternal(next)
  }

  const occupancy = chat.occupancy_pct ?? 0
  if (voice.phase) return <VoicePanel voice={voice} name={characterName} />
  const callButton = hostState.hasVoice && <button className="icon-button" type="button" data-action="call"
        aria-label="语音通话" title="语音通话" disabled={busy || pending || confirming} onClick={voice.open}>
        <Icon path="M4 2h3l1 5-2 1q1 4 6 6l1-2 5 1v3q0 2-2 2C9 18 2 11 2 4q0-2 2-2Z"/>
      </button>
  const composer = <form onSubmit={e => { e.preventDefault(); void perform('send') }}>
        <textarea aria-label={local ? `${characterName} 本地试写` : `发给 ${characterName} 的消息`} rows={expanded ? 2 : 1} ref={input} maxLength={4000}
          value={draft} onChange={e => updateDraft(e.target.value)}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.shiftKey || composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            e.preventDefault()
            if (!e.repeat) void perform('send')
          }}
          placeholder={!expanded ? local ? '写下想说的话…' : `和 ${characterName} 说话…` : local ? '在这里试写…' : `和 ${characterName} 说点什么…`} />
        {!expanded && callButton}
        <footer>
          {expanded && <span>{draft.length > 3600 ? `${draft.length} / 4000` : local ? '仅本地 · Shift + Enter 换行' : 'Shift + Enter 换行'}</span>}
          {busy ? <button className="stop-chat" type="button" data-action="stop" aria-label="停止生成" disabled={pending} onClick={() => void perform('stop')}>
            <i aria-hidden="true"/>{expanded ? '停止生成' : null}
          </button> : <button className="submit" type="submit" data-action="send" aria-label={local ? '加入本地消息' : '发送消息'} disabled={!sendable}>
            <Icon path="M10 16V4M4 10L10 4L16 10"/>
          </button>}
        </footer>
      </form>

  if (!expanded) {
    const last = messages.at(-1)
    const localNote = !waiting && last?.role === 'user'
    const hint = local ? '可以在这里试写，暂时不会收到回复。'
      : connection === 'ready' ? '想聊点什么？' : '正在连接…'
    return <article className="pet-talk" data-connection={connection} data-busy={busy} data-mode="compact"
      aria-label={`与 ${characterName}（桌宠 ${instance}）聊天`}>
      <section className="speech">
        <svg className="tip" viewBox="0 0 18 26" aria-hidden="true">
          <path d="M0 1 Q4 11 16 16 Q12 21 0 23" />
        </svg>
        <header>
          <span className="identity" title={`桌宠 ${instance} · ${status[connection]}`}>
            {!installedIdentity && <Whale/>}<strong>{characterName}</strong>
          </span>
          {local && <small>本地</small>}
          <button className="icon-button" type="button" data-action="expand" aria-label="展开聊天记录和设置"
            title="聊天记录和设置" onClick={() => void openPanel(true, 'chat')}>
            <Icon path="M3 4h14v10H9l-4 3v-3H3zM6 8h8M6 11h5"/>
          </button>
          <button className="icon-button" type="button" aria-label="关闭对话" aria-keyshortcuts="Escape"
            title="关闭对话（Esc）" onClick={() => void action('dismiss')}><Icon path="M5 5l10 10M5 15L15 5"/></button>
        </header>
        {offline || error ? <div className="talk-error" role="alert">
          <span>{error || '暂时连不上，草稿还在。'}</span>
          {offline && <button type="button" data-action="probe" disabled={pending} onClick={() => void perform('probe')}>重连</button>}
        </div> : <div className="speech-line" ref={history} tabIndex={0} role="log" aria-label="最近一句"
          aria-busy={busy} onScroll={({ currentTarget: el }) => setFollowing(el.scrollHeight - el.clientHeight - el.scrollTop < 12)}>
          {waiting ? <span role="status">想一想…</span> : last
            ? <span data-role={last.role}>{localNote && <span className="speaker">我　</span>}{last.text}</span>
            : <span className="greeting">{hint}</span>}
        </div>}
      </section>
      {composer}
    </article>
  }
  return <article className="bubble chat is-expanded"
    data-connection={connection} data-busy={busy} data-mode="expanded"
    aria-label={`与 ${characterName}（桌宠 ${instance}）聊天`}>
    <header>
      <div className="badge"><Whale /></div>
      <div className="identity">
        <strong>{characterName}</strong>
        <small role="status">桌宠 {instance} · {busy ? '正在回复' : status[connection]}</small>
      </div>
      {callButton}
      <button className="icon-button" type="button" data-action="collapse" aria-label="收起为快捷气泡"
        title="收起为快捷气泡" onClick={() => void openPanel(false, 'chat')}>
        <Icon path="M4 14h6v6M16 6h-6V0M10 10l6-6M4 16l6-6"/>
      </button>
      <button className="icon-button" type="button" data-action="clear" aria-label="清空对话" title="清空对话"
        disabled={!messages.length || pending || busy} onClick={() => setConfirming(true)}>
        <Icon path="M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12M8.5 8.5v5m3-5v5"/>
      </button>
      <button className="icon-button pencil" type="button" data-action="edit" aria-label="编辑桌宠位置和大小"
        title="编辑桌宠位置和大小" onClick={() => void action('edit', 1)}>
        <Icon path="M3 16.8 4 12 13.7 2.3a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2L8 16l-5 .8ZM12 4l4 4M11 17h6"/>
      </button>
      <button className="icon-button" type="button" aria-label="关闭对话" aria-keyshortcuts="Escape"
        title="关闭对话（Esc）" onClick={() => void action('dismiss')}>
        <Icon path="M5 5L15 15M5 15L15 5"/>
      </button>
    </header>

    <div className="bubble-bar">
      <div className="bubble-tabs" role="tablist" aria-label="面板标签">
        {([['chat', '对话'], ['memory', '记忆'], ['settings', '状态']] as const).map(([id, label]) =>
          <button key={id} type="button" role="tab" data-tab={id} aria-selected={tab === id}
            onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div className="context-pill" title={`上下文占用 ${occupancy}%（Epoch ${chat.epoch ?? 0}，缓存命中 ${chat.cached_tokens ?? 0}）`}>
        <span>{occupancy}%</span>
        {connection === 'ready' && <button type="button" data-action="compact" disabled={pending || busy || !messages.length}
          onClick={() => void perform('compact')}>压缩</button>}
      </div>
    </div>

    {chat.compaction_warning && <div className="tab-error" role="status">{chat.compaction_warning}</div>}

    {confirming && <div className="clear-chat" role="group" aria-label="确认清空对话">
      <span>清空对话和草稿？</span>
      <button type="button" autoFocus onClick={() => { setConfirming(false); input.current?.focus() }}>取消</button>
      <button type="button" data-action="confirm-clear" disabled={pending} onClick={() => void perform('clear')}>清空</button>
    </div>}

    {tab === 'chat' && <>
      <div className="chat-history">
        <div id="messages" ref={history} role="log" aria-label="本次对话" aria-busy={busy} tabIndex={0}
          onScroll={({ currentTarget: el }) => setFollowing(el.scrollHeight - el.clientHeight - el.scrollTop < 24)}>
          {!messages.length && !busy && <div className="chat-welcome">
            <svg viewBox="0 0 118 52" width="118" height="52" fill="none" aria-hidden="true">
              <circle cx="60" cy="23" r="20" fill="#ffe3a7"/>
              <path d="M7 37Q24 24 43 33T82 33Q98 26 111 34Q101 46 65 47T7 37" fill="#b0ebef"/>
              <path d="M1 34Q15 29 38 38T81 38Q100 28 117 37Q94 51 58 51T1 34" fill="#83c5fa"/>
              <path d="M27 13q5-2 9 3 2-6 7-6M81 21q4-1 6 2 1-4 5-4" stroke="#4678b9" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            <strong>{local ? '写下此刻的心情' : offline ? `暂时连不上 ${characterName}` : '今天想聊点什么？'}</strong>
            <span>{local ? `仅在本地试写，${characterName} 不会回复` : offline ? '可以先写草稿，重连后再发送' : `和 ${characterName} 分享一件小事吧`}</span>
          </div>}
          {messages.map(({ role, text }, i) => <div className={role === 'user' ? 'mine' : 'note'}
            role="article" aria-label={role === 'user' ? '我' : characterName} data-role={role} key={i}>{text}
            {busy && role === 'assistant' && i === messages.length - 1 && <i className="typing" aria-hidden="true"/>}
          </div>)}
          {waiting && <div className="note" aria-label="等待回复"><i className="typing"/></div>}
        </div>
        {!following && <button type="button" className="latest" aria-label="回到最新消息" onClick={() => setFollowing(true)}>
          <Icon path="M10 3v13m-6-6 6 6 6-6"/>
        </button>}
      </div>
      {(offline || error) && <div className="chat-error" role="alert">
        <span>{error || 'Jetson 暂时离线'}</span>
        {offline && <button type="button" data-action="probe" disabled={pending} onClick={() => void perform('probe')}>重新连接</button>}
      </div>}
      <div className="quick-chat" aria-label="插入到输入框" role="group">
        {suggestions.map(([label, text, path]) => <button type="button" key={label} title={`插入${text}`}
          disabled={draft.length + text.length > 4000} onClick={() => insert(text)}><Icon path={path}/>{label}</button>)}
      </div>
      {composer}
    </>}

    {tab === 'memory' && <MemoryTab chat={chat} onSnapshot={handleExternalSnapshot} />}
    {expanded && tab === 'settings' && <SettingsTab chat={chat} hostState={hostState} />}
  </article>
}
