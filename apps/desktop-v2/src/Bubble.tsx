import { useEffect, useRef, useState } from 'react'
import { action, instance } from './bridge'

function Whale() {
  return <svg width="34" height="34" viewBox="0 0 40 40" aria-hidden="true">
    <path fill="currentColor" d="M3 24C3 11 19 8 25 20C28 24 31 24 32 21C28 20 27 17 27 15C30 15 32 16 33 18C34 15 36 14 39 14C39 18 37 20 35 21C34 31 27 35 17 35C8 35 3 31 3 24Z"/>
    <path fill="#c4f3ff" d="M5 28Q17 34 29 29C23 35 9 35 5 28Z"/>
    <circle cx="11" cy="22" r="1.8" fill="white"/>
    <path d="M14 10Q13 6 9 7M16 10Q17 4 22 5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5"/>
  </svg>
}

export function Bubble() {
  const [messages, setMessages] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  useEffect(() => {
    void action('ready').then(() => input.current?.focus())
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.isComposing && !composing.current) void action('dismiss')
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [messages])
  const post = () => {
    if (!draft.trim() || composing.current) return
    setMessages(items => [...items.slice(-29), draft.trim()])
    setDraft('')
    input.current?.focus()
  }
  return <article className="bubble">
    <header>
      <div className="badge"><Whale /></div>
      <div className="identity"><strong>大肥鱼</strong><small>桌宠 {instance} · 本地预览</small></div>
      <button className="icon-button pencil" type="button" data-action="edit" aria-label="编辑桌宠位置和大小"
        title="编辑桌宠位置和大小" onClick={() => void action('edit',1)}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"
          stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
          <path d="M3 16.8 4 12 13.7 2.3a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2L8 16l-5 .8ZM12 4l4 4M11 17h6"/>
        </svg>
      </button>
      <button className="icon-button" type="button" aria-label="关闭对话" title="关闭对话（Esc）" onClick={() => void action('dismiss')}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M5 5L15 15M5 15L15 5"/></svg>
      </button>
    </header>
    <div id="messages" ref={history} role="log" aria-label="本次对话">
      <div className="note">我在这儿。想给我挪个位置，点右上角的小铅笔就好啦。</div>
      {!messages.length && <div className="tips">编辑时拖动四角缩放 · 按 Esc 收起</div>}
      {messages.map((message, index) => <div className="mine" key={index}>{message}</div>)}
    </div>
    <form onSubmit={e => { e.preventDefault(); post() }}>
      <textarea aria-label="本地消息" rows={2} ref={input} maxLength={1200}
        value={draft} onChange={e => setDraft(e.target.value)}
        onCompositionStart={() => { composing.current = true }}
        onCompositionEnd={() => { composing.current = false }}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.shiftKey || composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          e.preventDefault()
          post()
        }}
        placeholder="写点什么吧…" />
      <footer><span>仅本窗可见，关闭后清空</span>
        <button className="submit" type="submit" aria-label="加入本地消息" disabled={!draft.trim()}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 16V4M4 10L10 4L16 10"/></svg>
        </button>
      </footer>
    </form>
  </article>
}
