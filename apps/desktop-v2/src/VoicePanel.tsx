import { useEffect, useState } from 'react'
import { voiceAction } from './bridge'
import './voice.css'

const labels = {
  ask: '临时语音通话', connecting: '正在连接…', listening: '正在听',
  thinking: '正在想…', speaking: '正在说话', error: '通话未能继续',
}
type Phase = keyof typeof labels

export function useVoice() {
  const [phase, set] = useState<Phase | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    const receive = (event: Event) => {
      const { state, interrupted } = (event as CustomEvent).detail
      if (interrupted) setNote('已打断，继续说吧')
      if (state === 'ended') set(null)
      if (Object.hasOwn(labels, state)) {
        set(state)
        if (state !== 'listening') setNote('')
      }
    }
    window.addEventListener('aqua:voice', receive)
    return () => window.removeEventListener('aqua:voice', receive)
  }, [])
  async function run(action: 'start' | 'stop' | 'interrupt') {
    if (action === 'start') set('connecting')
    try {
      await voiceAction(action)
      if (action === 'stop') set(null)
    } catch (error) {
      if (action === 'start') {
        setNote(typeof error === 'string' ? error : '')
        set('error')
      } else {
        // Losing the control channel must not leave a hidden live microphone.
        await voiceAction('stop').catch(() => window.close())
        set('error')
      }
    }
  }
  return { phase, note, run, open() { setNote(''); set('ask') }, back() { set(null) } }
}

export function VoicePanel({ voice, name }: { voice: ReturnType<typeof useVoice>, name: string }) {
  const { phase, note, run, back } = voice
  if (!phase) return null
  const active = phase !== 'ask' && phase !== 'error'
  return <article className="bubble call" data-voice={phase} aria-label={name + ' 语音通话'}>
    <div className="call-line">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M9 22h6"/>
      </svg>
      <strong>{name}</strong><span role="status">{labels[phase]}</span>
    </div>
    <p>{phase === 'ask' ? '仅本次使用麦克风。本机听写，文字和当前活动发给 Jetson。不存录音，不写聊天记录。'
      : phase === 'error' ? note || '请检查 Jetson 连接和 Windows 中文语音。'
      : note || '识别到插话后会停下，也可点「打断」。建议戴耳机，按 Esc 挂断。'}</p>
    <div className="call-buttons">
      {active ? <>
        <button type="button" data-action="interrupt" disabled={phase === 'connecting'}
          onClick={() => void run('interrupt')}>打断</button>
        <button type="button" data-action="hangup" onClick={() => void run('stop')}>挂断</button>
      </> : <>
        <button type="button" onClick={back}>返回聊天</button>
        {phase === 'ask' && <button type="button" data-action="consent" onClick={() => void run('start')}>接通</button>}
      </>}
    </div>
  </article>
}
