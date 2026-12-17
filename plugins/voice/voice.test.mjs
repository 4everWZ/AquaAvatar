import assert from 'node:assert/strict';
import test from 'node:test';
import { ENGINEERED, NATIVE, VoiceRegistry, createPlayout, duplexEvidence, negotiatedDuplex } from './index.mjs';
import { createSpeechInput, classifyOverlap } from './engineered.mjs';
import { createVoiceCall } from './call.mjs';

function session(implementation_level) {
  return {
    capabilities: { implementation_level, supports_input_append: true,
      supports_barge_in: true, supports_audio_truncate: true },
    input_audio_format: 'pcm16', output_audio_format: 'pcm16', playback_commit_policy: 'ack_only',
    audio: { input: { format: { rate: 16000 } }, output: { format: { rate: 24000 } } },
  };
}
const provider = (implementation, probe) => ({
  id: implementation, implementation, domain: 'voice', apiVersion: 1, probe,
});

test('native capability wins irrespective of registration order, without opening a sibling session', async () => {
  let fallback = 0;
  const registry = new VoiceRegistry()
    .register(provider(ENGINEERED, () => { fallback++; return session(ENGINEERED); }))
    .register(provider(NATIVE, () => session(NATIVE)));
  assert.equal((await registry.select()).implementation, NATIVE);
  assert.equal(fallback, 0);
  assert.equal((await registry.select({ preferred: ENGINEERED })).implementation, ENGINEERED);
  assert.equal(fallback, 1);
  assert.throws(() => registry.register(provider(NATIVE, () => null)));
  assert.throws(() => registry.register(provider('text', () => ({}))));
});

test('a failed probe, misleading label, missing rate or v2 text response cannot enable native audio', async () => {
  for (const probe of [() => { throw new Error('private'); }, () => session(ENGINEERED),
    () => ({ ready: 2, ctx_size: 32768 }), () => ({ ...session(NATIVE), audio: {} })]) {
    const route = await new VoiceRegistry()
      .register(provider(NATIVE, probe))
      .register(provider(ENGINEERED, () => session(ENGINEERED))).select();
    assert.equal(route.implementation, ENGINEERED);
    assert.deepEqual(route.unavailable, [NATIVE]);
  }
  const evidence = duplexEvidence({ ...session(NATIVE), ref_audio: 'must never be retained' });
  assert.equal(negotiatedDuplex(evidence), NATIVE);
  assert.equal('ref_audio' in evidence, false);
  assert.equal(negotiatedDuplex({ ...evidence, playback_commit_policy: 'auto' }), null);
  assert.equal((await new VoiceRegistry().select()).plugin, null);
});

test('revocation during a probe terminates selection', async () => {
  const abort = new AbortController();
  const registry = new VoiceRegistry().register(provider(NATIVE, () => {
    abort.abort();
    return session(NATIVE);
  }));
  await assert.rejects(registry.select({ signal: abort.signal }), { name: 'AbortError' });
});

const pcm = samples => new Int16Array(samples).fill(6500);
const ids = i => ({ response_id: 'r' + i, item_id: 'i' + i });
function playback() {
  const events = [];
  const player = createPlayout({
    acknowledge: event => events.push(event),
    commit: event => events.push(event.text),
    stop: () => events.push('reset'),
  });
  return { events, player };
}

test('queued words stay private until their actual phrase boundary, even across repeated interruption', () => {
  const { player, events } = playback();
  for (let i = 0; i < 3; i++) {
    const turn = player.begin(ids(i));
    turn.append(pcm(2400), '一句已播');
    turn.append(pcm(2400), '一句未完');
    assert.equal(turn.frame().viseme, 'closed');
    turn.present(2399);
    assert.ok(turn.frame().speech > 0);
    assert.equal(events.length, 1);
    turn.interrupt(3000);
    assert.deepEqual(turn.frame(), { speech: 0, viseme: 'closed' });
    assert.equal(turn.interrupt(4000), false);
    assert.deepEqual(events.splice(0), [
      { type: 'playback.ack', ...ids(i), played_ms: 99, committed_ms: 99 },
      { type: 'playback.ack', ...ids(i), played_ms: 125, committed_ms: 125 }, '一句已播', 'reset',
    ]);
    assert.equal(turn.append(pcm(500), '迟到'), false);
    assert.equal(turn.finish(4800), false);
    assert.throws(() => player.begin(ids(i)));
  }
  const final = player.begin(ids(3));
  final.append(pcm(480), '周五');
  assert.throws(() => final.finish(479));
  final.finish(480);
  assert.deepEqual(events, [{ type: 'playback.ack', ...ids(3), played_ms: 20, committed_ms: 20 }, '周五']);
});

test('sample window crosses packets, gaps are quiet and an invalid stop still releases output', () => {
  const { player, events } = playback();
  const turn = player.begin(ids(1));
  turn.append(pcm(240));
  turn.append(new Int16Array(480));
  turn.present(240);
  const full = turn.frame().speech;
  turn.present(480);
  assert.ok(turn.frame().speech > 0 && turn.frame().speech < full);
  assert.throws(() => turn.present(479));
  turn.present(720);
  assert.equal(turn.frame().viseme, 'closed');
  assert.throws(() => turn.interrupt(721));
  assert.equal(events.at(-1), 'reset');
  assert.ok(player.begin(ids(2)));
});

test('the recognizer receives actual input while output continues, and a correction is never an acknowledgment', async () => {
  const replies = ['嗯嗯。', '嗯，等一下，改到周五'];
  const input = createSpeechInput({ recognize: audio => {
    assert.deepEqual(audio, pcm(640));
    return replies.shift();
  } });
  let interrupted = 0;
  const context = { active: () => 'previous', interrupt: () => { interrupted++; } };
  for (const action of ['backchannel', 'interrupt']) {
    input.append(pcm(320));
    input.append(pcm(320));
    assert.equal((await input.end(context)).action, action);
    assert.equal(interrupted, action === 'interrupt' ? 1 : 0);
  }
  assert.equal(classifyOverlap('嗯嗯，别说了'), 'interrupt');
  assert.equal(classifyOverlap(' '), 'ignore');
});

test('late recognition after hangup or a response change cannot stop a new reply', async () => {
  for (const revoke of [true, false]) {
    let active = 'old';
    const input = createSpeechInput({ recognize: async () => '等一下' });
    input.append(pcm(320));
    const done = input.end({ active: () => active, interrupt: assert.fail });
    if (revoke) input.clear();
    else active = 'new';
    assert.deepEqual(await done, { action: 'ignore' });
  }
});

test('a late backchannel from a completed turn does not become a new request', async () => {
  const recognition = Promise.withResolvers();
  const input = createSpeechInput({ recognize: () => recognition.promise });
  let active = 'speaking';
  input.append(pcm(320));
  const pending = input.end({ active: () => active, interrupt: assert.fail });
  active = undefined;
  recognition.resolve('嗯。');
  assert.deepEqual(await pending, { action: 'ignore' });
  // With no overlapping reply, the very same words can answer a question.
  input.append(pcm(320));
  assert.deepEqual(await input.end({ active: () => active, interrupt: assert.fail }),
    { action: 'turn', text: '嗯。' });
});

function delayedOutput() {
  const speaking = Promise.withResolvers(), reset = Promise.withResolvers();
  const requests = [], played = [], signals = [];
  const call = createVoiceCall({
    reply(messages, { onDelta }) { requests.push(messages); onDelta('收到。'); },
    output: {
      synthesize: () => pcm(2400),
      play(samples, signal) {
        signals.push(signal);
        speaking.resolve();
        return signals.length === 1 ? reset.promise : samples.length;
      },
    },
    onPhrase(text) { played.push(text); },
    acknowledge() {}, onFrame() {}, onClose() {},
  });
  return { call, speaking: speaking.promise, reset: reset.resolve, requests, played, signals };
}

test('a queued recognition cancelled during device reset cannot leak into a later request', async () => {
  for (const manual of [true, false]) {
    const { call, speaking, reset, requests, played } = delayedOutput();
    const first = call.receive('第一轮');
    await speaking;
    const queued = call.receive('取消的内容');
    const replacement = manual ? call.interrupt() : call.receive('改到周五');
    await call.receive('嗯嗯。');
    assert.equal(requests.length, 1);
    reset(1200);
    await Promise.all([first, queued, replacement]);
    if (manual) await call.receive('改到周五');
    assert.deepEqual(requests, [
      [{ role: 'user', text: '第一轮' }],
      [{ role: 'user', text: '第一轮\n改到周五' }],
    ]);
    assert.deepEqual(played, ['收到。']);
    call.hangup();
  }
});

test('overlap belongs to speech onset and natural completion still accepts a late correction', async () => {
  for (const words of ['嗯。', '嗯，改到周五']) {
    const { call, speaking, reset, requests, signals } = delayedOutput();
    const first = call.receive('第一轮');
    await speaking;
    const recognized = call.beginRecognition();
    assert.equal(signals[0].aborted, false, 'speech onset alone must not cut audio');
    reset(2400);
    await first;
    await recognized(words);
    await recognized('重复结果');
    assert.equal(requests.length, words === '嗯。' ? 1 : 2);
    if (requests.length === 2) assert.equal(requests[1].at(-1).text, words);
    await call.receive('嗯。');
    assert.equal(requests.at(-1).at(-1).text, '嗯。', 'a fresh answer is not an overlap');
    call.hangup();
  }
});

test('rejection, newer speech, manual interruption and hangup invalidate stale recognition', async () => {
  for (const action of ['reject', 'replace', 'interrupt', 'hangup']) {
    const { call, speaking, reset, requests, signals } = delayedOutput();
    const first = call.receive('第一轮');
    await speaking;
    const recognized = call.beginRecognition();
    if (action === 'reject') await recognized();
    else if (action === 'replace') call.beginRecognition();
    else call[action]();
    const stale = recognized('不该转送');
    assert.equal(signals[0].aborted, action === 'interrupt' || action === 'hangup');
    reset(2400);
    await Promise.all([first, stale]);
    assert.equal(requests.length, 1);
    call.hangup();
  }
});
