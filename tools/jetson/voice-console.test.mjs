import assert from 'node:assert/strict';
import test from 'node:test';
import { mayListen } from './voice-console.mjs';
import { createVoiceCall } from '../../plugins/voice/call.mjs';

test('only an explicit single-call answer in the interactive terminal permits capture', () => {
  const tty = { isTTY: true };
  for (const answer of [undefined, '', '是', ' 接通', '取消']) assert.equal(mayListen(tty, tty, answer), false);
  assert.equal(mayListen({}, tty, '接通'), false);
  assert.equal(mayListen(tty, {}, '接通'), false);
  assert.equal(mayListen(tty, tty, '接通'), true);
});

function harness(reply, play, synthesize = () => new Int16Array(2400).fill(9000)) {
  const events = { played: [], requests: [], receipts: [], closes: 0, frames: [] };
  const call = createVoiceCall({
    reply: (messages, options) => {
      events.requests.push(messages);
      return reply(options, events.requests.length);
    },
    output: { play, synthesize },
    onPhrase(text) { events.played.push(text); },
    acknowledge(event) { events.receipts.push(event); },
    onFrame(frame) { events.frames.push(frame); },
    onClose() { events.closes++; },
  });
  return { events, call };
}

test('plays streaming sentences before generation ends, continues through a backchannel and cancels queued speech', async () => {
  const secondPlayback = Promise.withResolvers();
  let count = 0;
  const { events, call } = harness(async ({ onDelta, signal }, n) => {
    if (n === 1) {
      onDelta('已经');
      onDelta('播完。播到一半。排队中。');
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      onDelta('迟到的回复。');
    } else onDelta('周五');
  }, async (pcm, signal, present) => {
    if (++count === 2) {
      present(1200);
      secondPlayback.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return 1200;
    }
    return pcm.length;
  });
  const first = call.receive('给我讲一讲。');
  await secondPlayback.promise;
  assert.ok(events.frames.at(-1).speech > 0);
  await call.receive('嗯嗯');
  assert.equal(events.requests.length, 1);
  await Promise.all([first, call.receive('改到周五')]);
  assert.deepEqual(events.requests[1], [
    { role: 'user', text: '给我讲一讲。' }, { role: 'assistant', text: '已经播完。' },
    { role: 'user', text: '改到周五' },
  ]);
  assert.deepEqual(events.played, ['已经播完。', '周五']);
  assert.deepEqual(events.receipts.map(r => r.played_ms), [100, 50, 100]);
  assert.equal(events.frames.at(-1).viseme, 'closed');
  call.hangup();
  call.hangup();
  await call.receive('过期');
  assert.equal(events.closes, 1);
  assert.equal(events.requests.length, 2);
});

test('manual interruption before playback does not manufacture an assistant response', async () => {
  const started = Promise.withResolvers();
  const { events, call } = harness(async ({ onDelta, signal }, n) => {
    if (n !== 1) { onDelta('可以。'); return; }
    started.resolve();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  }, pcm => pcm.length);
  const first = call.receive('开始吧');
  await started.promise;
  call.interrupt();
  await first;
  await call.receive('再说一次');
  assert.deepEqual(events.requests[1], [{ role: 'user', text: '开始吧\n再说一次' }]);
  assert.deepEqual(events.played, ['可以。']);
  call.hangup();
});

test('a long call evicts complete pairs at the desktop dialogue limit', async () => {
  const { events, call } = harness(({ onDelta }) => onDelta('好。'), pcm => pcm.length);
  for (let i = 1; i <= 102; i++) await call.receive('第' + i + '轮');
  const last = events.requests.at(-1);
  assert.equal(last.length, 199);
  assert.deepEqual(last[0], { role: 'user', text: '第3轮' });
  assert.deepEqual(last[1], { role: 'assistant', text: '好。' });
  assert.deepEqual(last.at(-1), { role: 'user', text: '第102轮' });
  call.hangup();
});

test('hangup during synthesis revokes capture immediately and drops the pending output', async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { events, call } = harness(({ onDelta }) => onDelta('还没说。'), assert.fail, () => {
    started.resolve();
    return finish.promise;
  });
  const first = call.receive('你好');
  await started.promise;
  call.hangup();
  assert.equal(events.closes, 1);
  finish.resolve(new Int16Array(1200));
  await first;
  assert.deepEqual(events.played, []);
});

test('transport or speaker failure terminates the call without a silent retry', async () => {
  for (const serviceFails of [true, false]) {
    const { events, call } = harness(({ onDelta }) => {
      if (serviceFails) throw new Error('transport');
      onDelta('问题。');
    }, () => { throw new Error('speaker'); });
    await assert.rejects(call.receive('你好'));
    await call.receive('过期');
    assert.equal(events.requests.length, 1);
    assert.equal(events.closes, 1);
    assert.deepEqual(events.played, []);
  }
});

test('disconnect during synthesis releases capture before the synthesizer finishes', async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers(), disconnected = Promise.withResolvers();
  const { events, call } = harness(async ({ onDelta }) => {
    onDelta('还没播放。');
    await started.promise;
    disconnected.resolve();
    throw new Error('disconnected');
  }, assert.fail, () => {
    started.resolve();
    return finish.promise;
  });
  const pending = call.receive('你好');
  await disconnected.promise;
  await Promise.resolve();
  assert.equal(events.closes, 1);
  finish.resolve(new Int16Array(2400));
  await assert.rejects(pending, /disconnected/);
  assert.deepEqual(events.played, []);
});
