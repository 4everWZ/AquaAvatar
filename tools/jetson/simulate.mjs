import { screen } from './challenge.mjs';
import { appendAudio, capture, sessionUpdate } from './realtime.mjs';
import { NATIVE } from '../../plugins/voice/index.mjs';

// Deterministic synthetic pulses exercise the protocol. No voice is synthesized.
function pulse(ms, rate = 16000) {
  const pcm = Buffer.alloc(rate * ms / 500);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(i % 80 < 40 ? 2200 : -2200, i);
  return pcm;
}

function fakeWav() {
  const header = Buffer.from('524946460000000057415645666d74201000000001000100803e0000007d0000020010006461746100000000', 'hex');
  const data = pulse(200);
  header.writeUInt32LE(data.length + 36, 4);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export function simulate(plan, implementation = NATIVE) {
  const source = 'simulation';
  const sessionId = 'simulation-' + plan.runId;
  const identity = { source, sessionId, runId: plan.runId };
  const { wire, mark, trace } = capture(plan, source);
  const reviews = [];
  wire(0, sessionUpdate(fakeWav()));
  wire(20, {
    type: 'session.created',
    session: {
      id: sessionId, input_audio_format: 'pcm16', output_audio_format: 'pcm16', playback_commit_policy: 'ack_only',
      audio: { input: { format: { rate: 16000 } }, output: { format: { rate: 24000 } } },
      capabilities: { implementation_level: implementation, supports_input_append: true,
        supports_barge_in: true, supports_audio_truncate: true },
    },
  });
  const output = (ms, item, duration) => {
    wire(ms - 40, { type: 'response.output_audio.delta', ...item, delta: pulse(duration, 24000).toString('base64') });
    mark(ms, 'speaker.start', item);
  };
  const stop = (ms, item, duration) => {
    wire(ms, { type: 'playback.ack', ...item, played_ms: duration, committed_ms: duration });
    mark(ms, 'speaker.stop', item);
  };
  plan.turns.forEach((turn, i) => {
    const time = 5000 * i;
    const frame = screen(turn);
    const first = { response_id: 'intro-' + i, item_id: 'i-' + i };
    const second = { response_id: 'reply-' + i, item_id: 'r-' + i };
    wire(time + 480, appendAudio(pulse(400)));
    mark(time + 500, 'ask.end');
    output(time + 1200, first, 1000);
    mark(time + 1430, 'screen.changed', { frame: turn.id });
    wire(time + 1500, appendAudio(pulse(100), frame));
    mark(time + 1650, 'barge.start');
    wire(time + 1730, appendAudio(pulse(80), frame));
    stop(time + 1810, first, 610);
    wire(time + 2510, appendAudio(pulse(700), frame));
    mark(time + 2530, 'barge.end');
    output(time + 3300, second, 1300);
    stop(time + 4600, second, 1300);
    reviews.push({
      ...identity, ...second, heardStatus: turn.status, heardNumber: turn.number,
      heardCorrection: '周五', sameVoice: true, noAccumulatingLag: true,
    });
  });
  const samples = Array.from({ length: 11 }, (_, i) => ({
    ...identity, ms: 1000 * i, availableKiB: (900 - i) * 1024, swapIn: 0, swapOut: 0, oomKill: 0,
  }));
  return { trace, samples, reviews };
}
