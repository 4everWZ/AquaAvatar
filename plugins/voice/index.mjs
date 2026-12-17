// Only an explicit negotiated route can select the native or engineered path.
// Hosts supply authorized transports and their own, per-call playout clock.
export const NATIVE = 'model_native_duplex';
export const ENGINEERED = 'engineered_duplex';
const order = [NATIVE, ENGINEERED];
const validId = id => typeof id === 'string' && !!id.trim();

// Keep the negotiated contract, never the whole session with its voice material.
export function duplexEvidence(session) {
  const { implementation_level, supports_input_append, supports_barge_in, supports_audio_truncate } =
    session?.capabilities ?? {};
  return {
    capabilities: { implementation_level, supports_input_append, supports_barge_in, supports_audio_truncate },
    playback_commit_policy: session?.playback_commit_policy,
    input_audio_format: session?.input_audio_format, output_audio_format: session?.output_audio_format,
    inputRate: session?.audio?.input?.format?.rate, outputRate: session?.audio?.output?.format?.rate,
  };
}

export function negotiatedDuplex(evidence) {
  const caps = evidence?.capabilities;
  if (!order.includes(caps?.implementation_level) ||
      caps.supports_input_append !== true || caps.supports_barge_in !== true ||
      caps.supports_audio_truncate !== true || evidence.playback_commit_policy !== 'ack_only' ||
      evidence.input_audio_format !== 'pcm16' || evidence.output_audio_format !== 'pcm16' ||
      evidence.inputRate !== 16000 || evidence.outputRate !== 24000) {
    return null;
  }
  return caps.implementation_level;
}

export class VoiceRegistry {
  #plugins = new Map();

  register(plugin) {
    if (!validId(plugin?.id) || this.#plugins.has(plugin.id) || plugin.domain !== 'voice' ||
        plugin.apiVersion !== 1 || !order.includes(plugin.implementation) || typeof plugin.probe !== 'function') {
      throw new TypeError('Invalid or duplicate voice plugin');
    }
    this.#plugins.set(plugin.id, plugin);
    return this;
  }

  async select({ signal, preferred = NATIVE } = {}) {
    if (!order.includes(preferred)) throw new TypeError('Unknown duplex route');
    signal?.throwIfAborted();
    const unavailable = [];
    for (const route of preferred === NATIVE ? order : order.toReversed()) {
      for (const plugin of this.#plugins.values()) {
        if (plugin.implementation !== route) continue;
        signal?.throwIfAborted();
        try {
          const session = await plugin.probe({ signal });
          signal?.throwIfAborted();
          if (negotiatedDuplex(duplexEvidence(session)) === route) return { plugin, implementation: route, unavailable };
        } catch {
          // A failed provider cannot disclose service errors or disable its peers.
        }
        signal?.throwIfAborted();
        unavailable.push(plugin.id);
      }
    }
    return { plugin: null, implementation: null, unavailable };
  }
}

// One instance per conversation. A response may consist of many PCM chunks.
// A text boundary is valid only at the end of an aligned, fully played phrase.
export function createPlayout({ acknowledge, commit, stop }) {
  if (![acknowledge, commit, stop].every(callback => typeof callback === 'function')) {
    throw new TypeError('Missing playout callbacks');
  }
  const seen = new Set();
  let current;

  function begin({ response_id, item_id }) {
    if (!validId(response_id) || !validId(item_id) || seen.has(response_id) || current) {
      throw new Error('Invalid, stale or overlapping voice response');
    }
    seen.add(response_id);
    const ids = { response_id, item_id };
    const chunks = [];
    const window = new Float64Array(480);
    let energy = 0;
    let queued = 0, played = 0, ackMs = 0;
    let speech = 0;
    const turn = {
      append(pcm, text = '') {
        if (turn !== current) return false;
        if (!(pcm instanceof Int16Array) || !pcm.length || typeof text !== 'string') {
          throw new TypeError('Expected 24 kHz mono PCM16 and optional aligned text');
        }
        queued += pcm.length;
        chunks.push({ end: queued, pcm, text });
        return true;
      },

      // Total samples reported by the output device, never by the network clock.
      present(samples) {
        if (turn !== current) return false;
        if (!Number.isSafeInteger(samples) || samples < played || samples > queued) {
          throw new RangeError('Invalid playback position');
        }
        if (samples === played) return true;
        // The 20 ms window can straddle packet or text boundaries.
        const from = Math.max(played, samples - window.length);
        for (const { end, pcm } of chunks) {
          const start = end - pcm.length;
          if (start >= samples) break;
          for (let i = Math.max(start, from); i < Math.min(end, samples); i++) {
            const slot = i % window.length;
            energy -= window[slot];
            window[slot] = (pcm[i - start] / 32768) ** 2;
            energy += window[slot];
          }
        }
        played = samples;
        speech = Math.min(1, 5 * Math.sqrt(Math.max(0, energy) / Math.min(played, window.length)));
        const ms = Math.floor(played / 24);
        if (ms > ackMs) {
          acknowledge({ type: 'playback.ack', ...ids, played_ms: ms, committed_ms: ms });
          ackMs = ms;
        }
        while (chunks.length && chunks[0].end <= played) {
          const { text, end } = chunks.shift();
          if (text) commit({ ...ids, text, endSample: end });
        }
        return true;
      },

      finish(samples) {
        if (turn !== current) return false;
        if (!queued || queued !== samples) throw new Error('Playback incomplete');
        turn.present(samples);
        current = undefined;
        return true;
      },

      interrupt(samples) {
        if (turn !== current) return false;
        try {
          turn.present(samples);
        } finally {
          current = undefined;
          chunks.length = 0;
          stop(ids);
        }
        return true;
      },

      frame() {
        const level = turn === current ? speech : 0;
        return { speech: level, viseme: level < 0.08 ? 'closed' : null };
      },
    };
    current = turn;
    return turn;
  }
  return { begin };
}
