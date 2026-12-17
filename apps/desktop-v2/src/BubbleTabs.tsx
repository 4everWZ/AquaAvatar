import { useState } from 'react'
import { action, installedIdentity, memoryAction, setPref, type HostState } from './bridge'
import { defaultWorldState, type ChatSnapshot } from './chat'

const MOOD_LABEL: Record<string, string> = {
  calm: '平静',
  cheerful: '开心',
  sleepy: '困倦',
  pouty: '小傲娇',
  focused: '专注',
}

const SCENE_LABEL: Record<string, string> = {
  chat: '闲聊',
  late_night: '深夜',
  quiet_work: '专注',
  rest: '休息',
}

const POSTURE_LABEL: Record<string, string> = {
  idle: '站立', sit: '坐着', read: '看书', eat: '吃点心', nap: '睡觉', walk: '走动',
  close_book: '合书', put_book: '放书', stand: '起身', stroll: '散步', sit_bed: '坐到床边', tuck_in: '盖被子',
}

export function MemoryTab({
  chat,
  onSnapshot,
}: {
  chat: ChatSnapshot
  onSnapshot(next: ChatSnapshot): void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const memories = chat.memories ?? []

  async function run(op: 'add' | 'delete' | 'clear', val = '', id?: number) {
    if (busy) return
    setBusy(true)
    setErr(null)
    try {
      const next = await memoryAction(op, val, id) as ChatSnapshot | null
      if (next) {
        onSnapshot(next)
        if (op === 'add') setText('')
      }
    } catch (e) {
      setErr(typeof e === 'string' ? e : '操作记忆失败。')
    } finally {
      setBusy(false)
    }
  }

  return <div className="tab-pane memory-pane" role="tabpanel" aria-label="长期记忆与摘要">
    <form className="memory-form" onSubmit={e => { e.preventDefault(); if (text.trim()) void run('add', text) }}>
      <input type="text" maxLength={256} value={text} onChange={e => setText(e.target.value)}
        placeholder="添加长期记忆（如称呼、偏好，最多 30 条）" aria-label="新增长期记忆" />
      <button type="submit" disabled={busy || !text.trim() || memories.length >= 30}>添加</button>
    </form>
    {err && <div className="tab-error" role="alert">{err}</div>}
    <div className="memory-meta">
      <span>长期记忆 {memories.length} / 30</span>
      {memories.length > 0 && <button type="button" data-action="clear-memories" disabled={busy}
        onClick={() => void run('clear')}>清空记忆</button>}
    </div>
    <ul className="memory-list">
      {memories.length === 0 ? <li className="memory-empty">暂无已确认的长期记忆</li>
        : memories.map(m => <li key={m.id}>
          <span>{m.text}</span>
          <button type="button" aria-label={`删除记忆 ${m.text}`} disabled={busy}
            onClick={() => void run('delete', '', m.id)}>删除</button>
        </li>)}
    </ul>
    <section className="summary-card" aria-label="前情摘要与归档">
      <div className="summary-head">
        <strong>前情摘要（Epoch {chat.epoch ?? 0}）</strong>
        <small>压缩 {chat.compaction_count ?? 0} 次 · 归档 {chat.archived_count ?? 0} 轮</small>
      </div>
      <p>{chat.summary?.trim() ? chat.summary : '当前尚无压缩摘要。'}</p>
    </section>
  </div>
}

export function SettingsTab({
  chat,
  hostState,
}: {
  chat: ChatSnapshot
  hostState: HostState
}) {
  const ws = chat.world_state ?? defaultWorldState
  const [roomError, setRoomError] = useState(false)
  const [savingRoom, setSavingRoom] = useState(false)
  async function toggleRoom() {
    setRoomError(false)
    setSavingRoom(true)
    try { await setPref('fullRoom', String(!hostState.fullRoom)) }
    catch { setRoomError(true) }
    finally { setSavingRoom(false) }
  }

  return <div className="tab-pane settings-pane" role="tabpanel" aria-label="状态与设置">
    <div className="setting-group">
      <div className="setting-row">
        <span>自主行为节奏</span>
        <div className="segmented">
          <button type="button" data-pref="autonomy-quiet"
            aria-pressed={hostState.autonomyMode === 'quiet'}
            onClick={() => void setPref('autonomy', 'quiet')}>安静</button>
          <button type="button" data-pref="autonomy-lively"
            aria-pressed={hostState.autonomyMode === 'lively'}
            onClick={() => void setPref('autonomy', 'lively')}>活泼</button>
        </div>
      </div>
      <div className="setting-row">
        <span>桌面位置锁定</span>
        <button type="button" className="toggle-btn" data-pref="locked" aria-pressed={hostState.locked}
          onClick={() => void setPref('locked', String(!hostState.locked))}>
          {hostState.locked ? '已锁定' : '可拖动'}
        </button>
      </div>
      <div className="setting-row">
        <span>鼠标视线跟随</span>
        <button type="button" className="toggle-btn" data-pref="gaze" aria-pressed={hostState.gaze}
          onClick={() => void setPref('gaze', String(!hostState.gaze))}>
          {hostState.gaze ? '已开启' : '已关闭'}
        </button>
      </div>
      {!installedIdentity && <div className="setting-row">
        <span>角色形态</span>
        <div className="segmented">
          <button type="button" data-pref="form-q" aria-pressed={ws.form === 'q'}
            onClick={() => void setPref('form', 'q')}>Q 版</button>
          <button type="button" data-pref="form-mature" aria-pressed={ws.form === 'mature'}
            onClick={() => void setPref('form', 'mature')}>常规版</button>
        </div>
      </div>}
      {hostState.hasReading && <div className="setting-row">
        <span>常规版阅读时显示完整房间</span>
        <button type="button" className="toggle-btn" data-pref="fullRoom" aria-pressed={hostState.fullRoom}
          aria-label="常规版阅读时显示完整房间" disabled={savingRoom} onClick={toggleRoom}>
          {hostState.fullRoom ? '已开启' : '已关闭'}
        </button>
      </div>}
      {roomError && hostState.hasReading && <small role="alert">未能保存房间设置，请重试。</small>}
      <div className="setting-row">
        <span>大小与位置编辑</span>
        <button type="button" className="toggle-btn" data-action="edit"
          onClick={() => void action('edit', 1)}>进入编辑模式</button>
      </div>
    </div>
    <section className="world-card" aria-label="当前世界状态">
      <strong>当前状态（只读）</strong>
      <dl>
        <div><dt>时段</dt><dd>{ws.weekday} · {ws.period}</dd></div>
        <div><dt>姿态</dt><dd>{ws.life?.step === 'walk' ? '走向床边'
          : POSTURE_LABEL[ws.life?.step ?? ''] ?? POSTURE_LABEL[ws.posture] ?? ws.posture}</dd></div>
        {ws.life && <>
          <div><dt>精力</dt><dd>{ws.life.energy} / 100</dd></div>
          <div><dt>位置</dt><dd>{({ sofa: '沙发', room: '房间', bedside: '床边', bed: '床上' } as Record<string, string>)[ws.life.location]}</dd></div>
          <div><dt>书本</dt><dd>{{ hand: '手里', sofa: '沙发边', unknown: '位置未确认' }[ws.life.book]}</dd></div>
          <div><dt>生活记录</dt><dd>{ws.life.recent_events.slice(-3).join(' · ') || '暂无'}</dd></div>
          {ws.life.save_error && <div><dt>存档</dt><dd role="alert">暂未保存</dd></div>}
        </>}
        <div><dt>心情</dt><dd>{MOOD_LABEL[ws.mood] ?? ws.mood}</dd></div>
        <div><dt>场景</dt><dd>{SCENE_LABEL[ws.scene] ?? ws.scene}</dd></div>
        <div><dt>Epoch</dt><dd>{ws.epoch}</dd></div>
        <div><dt>近期互动</dt><dd>{ws.interactions.length ? ws.interactions.join(' / ') : '无'}</dd></div>
      </dl>
    </section>
  </div>
}
