import type { Activity } from './petGesture'

// The voice channel owns only the face. Passive listening leaves the
// character reading. Playback samples, never token arrival, animate speech.
export function voicePerformance(activity: (value: Activity) => void,
  mouth: (level: number | null) => void) {
  let phase = 'ended'
  return {
    get phase() { return phase },
    text(value: Activity) { if (phase === 'ended') activity(value) },
    receive(event: { state?: string, speech?: number, interrupted?: boolean }) {
      if (!event) return
      if (event.state === 'connecting') {
        phase = 'connecting'
        mouth(0)
        activity('idle')
      } else if (phase === 'ended') return
      else if (event.state === 'error' || event.state === 'ended') {
        phase = 'ended'
        activity('idle')
        mouth(null)
      } else if (event.interrupted || event.state === 'listening') {
        phase = 'listening'
        mouth(0)
        activity('idle')
      } else if (event.state === 'thinking' || event.state === 'speaking') {
        phase = event.state
        mouth(0)
        activity(event.state)
      } else if (phase === 'speaking' && typeof event.speech === 'number' &&
        event.speech >= 0 && event.speech <= 1) mouth(event.speech)
    },
  }
}
