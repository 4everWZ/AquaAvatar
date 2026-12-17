import { screen } from './challenge.mjs';
import { duplexEvidence, negotiatedDuplex } from '../../plugins/voice/index.mjs';

export function requireEvidence(test, reason) {
  if (!test) throw new Error(reason);
}

// These helpers build messages for an already authorized transport. No sockets,
// bearer tokens, files, or microphones are opened by the probe.
export function sessionUpdate(referenceWav) {
  requireEvidence(Buffer.isBuffer(referenceWav) && referenceWav.length > 44 &&
    referenceWav.toString('ascii', 0, 4) === 'RIFF' &&
    referenceWav.toString('ascii', 8, 12) === 'WAVE', '缺少参考 WAV');
  let voiced = false;
  for (let p = 12; p + 8 <= referenceWav.length;) {
    const size = referenceWav.readUInt32LE(p + 4);
    const next = p + 8 + size;
    requireEvidence(next <= referenceWav.length, '参考 WAV 数据截断');
    if (referenceWav.toString('ascii', p, p + 4) === 'data') {
      voiced = referenceWav.subarray(p + 8, next).some(b => b !== 0);
    }
    p = next + (size & 1);
  }
  requireEvidence(voiced, '参考音频为空');
  return {
    type: 'session.update',
    session: {
      modalities: ['audio', 'text'], input_audio_format: 'pcm16', output_audio_format: 'pcm16',
      playback_commit_policy: 'ack_only', extra_body: { auto_response: true },
      ref_audio: referenceWav.toString('base64'),
    },
  };
}

export function appendAudio(pcm, frame) {
  requireEvidence(Buffer.isBuffer(pcm) && pcm.length && pcm.length % 2 === 0, '需要单声道 PCM16');
  return {
    type: 'input_audio_buffer.append', format: 'pcm16', sample_rate_hz: 16000,
    audio: pcm.toString('base64'), ...(frame && { video_frames: [frame.toString('base64')] }),
  };
}

function inspectPcm(encoded) {
  const b = Buffer.from(encoded, 'base64');
  requireEvidence(b.length > 0 && b.length % 2 === 0, 'PCM16 为空或长度错误');
  let peak = 0;
  for (let i = 0; i < b.length; i += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(i)));
  return { samples: b.length / 2, peak };
}

// Observe actual sends, receives and playout on a single monotonic clock.
// Keep just measurements. Raw PCM, transcripts and voice references stay out.
export function capture(plan, source) {
  const frames = new Map(plan.turns.map(turn => [screen(turn).toString('base64'), turn.id]));
  const trace = [];
  let sessionId;
  function record(ms, fields) {
    requireEvidence(sessionId, '必须先协商会话');
    trace.push({ runId: plan.runId, sessionId, source, ms, ...fields });
  }
  let configured = false;
  return {
    trace,
    wire(ms, event) {
      const { type, response_id, item_id } = event;
      if (sessionId && event.session_id !== undefined) {
        requireEvidence(event.session_id === sessionId, '实时事件来自其他会话');
      }
      if (type === 'session.update') {
        requireEvidence(!sessionId && !configured, '会话中途更新配置');
        const wav = Buffer.from(event.session.ref_audio, 'base64');
        sessionUpdate(wav);
        configured = event.session.playback_commit_policy === 'ack_only';
      } else if (type === 'session.created') {
        requireEvidence(!sessionId && configured, '没有参考音色、实播回执或重复握手');
        const session = duplexEvidence(event.session);
        const implementation = negotiatedDuplex(session);
        requireEvidence(implementation, '服务未确认双工、回执策略或 PCM 规格');
        requireEvidence(!event.session_id || !event.session.id || event.session_id === event.session.id, '握手会话不一致');
        sessionId = event.session.id ?? event.session_id;
        record(ms, { type, referenceAttached: true, ackOnly: true, implementation, session });
      } else if (type === 'error') {
        throw new Error('实时会话返回错误');
      } else if (type === 'input_audio_buffer.append') {
        requireEvidence(event.sample_rate_hz === 16000 && event.format === 'pcm16', '输入必须是 16kHz PCM16');
        const image = event.video_frames?.at(-1);
        const frame = image ? frames.get(image.replace(/^data:image\/png;base64,/, '')) : undefined;
        requireEvidence(!event.video_frames || (frame && event.video_frames.length === 1), '只准使用本轮模拟画面');
        record(ms, { type, frame, ...inspectPcm(event.audio) });
      } else if (type === 'response.audio.delta' || type === 'response.output_audio.delta') {
        requireEvidence(event.sample_rate_hz === undefined || event.sample_rate_hz === 24000, '输出必须是 24kHz PCM16');
        record(ms, { type, response_id, item_id, ...inspectPcm(event.delta) });
      } else if (type === 'playback.ack') {
        record(ms, { type, response_id, item_id, played_ms: event.played_ms, committed_ms: event.committed_ms });
      }
    },
    mark(ms, type, { response_id, item_id, frame } = {}) {
      requireEvidence(['ask.end', 'barge.start', 'barge.end', 'speaker.start', 'speaker.stop', 'screen.changed']
        .includes(type), '只允许实测时间标记');
      record(ms, { type, response_id, item_id, frame });
    },
  };
}
