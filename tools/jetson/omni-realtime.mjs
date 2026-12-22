// LFM3-Omni answers after a committed user turn. Stop client-side playout
// immediately; a cancelled response can still deliver network-buffered PCM.
// Own no mic, speakers, persistent history, host permission, or socket.
export function omniOutputGate({ audio, text = () => {}, clear }) {
  if (typeof audio !== 'function' || typeof clear !== 'function') throw new TypeError('playout callbacks required');
  let active = null, revoked = false;
  return {
    begin(id) {
      if (!id || typeof id !== 'string' || active !== null) throw new Error('unexpected response');
      active = id; revoked = false;
    },
    interrupt() {
      if (!active || revoked) return false;
      revoked = true;
      clear(active); // host flushes device buffers; server completion is not a playback receipt.
      return true;
    },
    delta(event) {
      if (!active || revoked || event.response_id !== active) return false;
      if (event.type === 'response.output_audio.delta') {
        if (typeof event.delta !== 'string' || event.delta.length > 1024 * 1024) return false;
        const pcm = Buffer.from(event.delta, 'base64');
        if (!pcm.length || pcm.length % 2) return false;
        audio(pcm, active);
        return true;
      }
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
        text(event.delta, active);
        return true;
      }
      return false;
    },
    end(id) {
      if (!active || id !== active) return false;
      active = null; revoked = false; return true;
    },
  };
}
