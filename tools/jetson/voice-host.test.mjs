import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { runVoiceHost } from './voice-host.mjs';

const start = { type: 'start', approved: true, context: '<runtime_directive>看书</runtime_directive>' };
const closed = { type: 'frame', speech: 0, viseme: 'closed' };
const ended = { type: 'state', state: 'ended' };

// Exercise both sides of the JSONL transport. Never launch a device, even in
// tests of the live branch and late approval / lock / disconnect races.
function harness({ fixture = false, waitForPermission = false, offline = false } = {}) {
  const input = new PassThrough(), output = new PassThrough(), recognition = new PassThrough();
  const lines = createInterface({ input: output })[Symbol.asyncIterator]();
  const observed = [], requests = [], operations = [];
  const prepared = Promise.withResolvers();
  const io = {
    async jetson() {
      operations.push('configure');
      return async (messages, { onDelta }) => {
        if (offline) throw new Error('sensitive server error');
        if (!messages) return 2;
        requests.push(messages);
        onDelta(requests.length === 1 ? '第一句。没有播完。排队中。' : '第二轮。');
      };
    },
    speechWorker() {
      return {
        onExit() {},
        cancel() { operations.push('worker-stop'); },
        async request(op, fields) {
          operations.push(op);
          if (op === 'init') return { ready: true };
          if (op === 'tts' && fields.fixture) return { pcm: 'fake' };
          if (op === 'recognize' && fields.pcm === 'fake') return { text: '你在做什么' };
          if (op === 'ready') return { ready: true };
          throw new Error('Unexpected operation');
        },
      };
    },
    speaker() {
      let phrase = 0;
      return {
        synthesize() { return new Int16Array(2400).fill(8000); },
        async play(pcm, signal, present) {
          operations.push('play');
          if (++phrase !== 2) return pcm.length;
          present(1200);
          await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
          present(2400); // A late callback must not advance the mouth or history.
          operations.push('reset');
          return 1200;
        },
      };
    },
    runSpeechScript() {
      operations.push('listener');
      prepared.resolve();
      if (!waitForPermission) recognition.write('prepared\n');
      return {
        lines: createInterface({ input: recognition })[Symbol.asyncIterator](),
        child: {
          stdin: { write(token) { operations.push(token); recognition.write('listening\n'); } },
          kill() { operations.push('listener-stop'); recognition.end(); },
        },
      };
    },
  };
  runVoiceHost({ input, output, io, fixture });
  async function until(match) {
    for (;;) {
      const { value } = await lines.next();
      const event = JSON.parse(value);
      observed.push(event);
      if (match(event)) return event;
      assert.notDeepEqual(event, ended, 'ended unexpectedly');
    }
  }
  return {
    observed, requests, operations, input, recognition, prepared: prepared.promise,
    send(message) { input.write(JSON.stringify(message) + '\r\n'); },
    hear(text, onset = true) { recognition.write((onset ? 'onset\n' : '') + 'speech:' + Buffer.from(text).toString('base64') + '\n'); },
    until, state: expected => until(event => event.state === expected),
  };
}

test('invalid or missing approval closes without initializing any device', async () => {
  for (const line of ['invalid', 'null', '{}', '{"type":"interrupt"}', '{"type":"start"}',
    '{"type":"start","approved":"true","context":""}', '{"type":"start","approved":true,"context":{}}']) {
    const h = harness();
    h.input.write(line + '\n');
    h.send(start);
    await h.state('ended');
    assert.deepEqual(h.operations, []);
    assert.equal(h.observed.at(-2).type, 'error');
  }
});

test('probe failure does not open a device or leak backend details', async () => {
  const h = harness({ offline: true });
  h.send(start);
  await h.state('ended');
  assert.deepEqual(h.operations, ['configure']);
  assert.deepEqual(h.observed, [{ type: 'state', state: 'connecting' }, closed, { type: 'error', code: 'jetson' }, ended]);
});

test('early EOF revokes pending microphone permission and does not reopen', async () => {
  const h = harness({ waitForPermission: true });
  h.send(start);
  await h.prepared;
  h.input.end();
  await h.state('ended');
  assert.deepEqual(h.operations, ['configure', 'ready', 'listener', 'listener-stop', 'worker-stop']);
});

test('host interrupt waits for reset, closes the mouth and accepts another turn with fresh life state', async () => {
  const h = harness();
  h.send(start);
  await h.state('listening');
  assert.equal(h.operations.at(-1), 'consented-one-call\n');
  h.hear('你在做什么');
  await h.until(e => e.speech > 0);
  h.send({ type: 'interrupt' });
  await h.until(e => e.type === 'interrupted');
  assert.equal(h.operations.at(-1), 'reset');
  assert.deepEqual(h.observed.at(-2), closed);
  assert.equal(h.observed.filter(e => e.speech > 0).length, 1);
  const context = '<runtime_directive>走路</runtime_directive>';
  h.send({ type: 'context', context });
  h.hear('现在呢');
  await h.state('listening');
  await h.state('thinking');
  await h.state('listening');
  assert.deepEqual(h.requests, [
    [{ role: 'user', text: start.context + '\n\n你在做什么' }],
    [{ role: 'user', text: '你在做什么' }, { role: 'assistant', text: '第一句。' },
      { role: 'user', text: context + '\n\n现在呢' }],
  ]);
  assert.equal(h.operations.filter(op => op === 'play').length, 3);
  h.send({ type: 'stop' });
  await h.state('ended');
  assert.doesNotMatch(JSON.stringify(h.observed), /看书|走路|第一句|现在呢/);
  assert.deepEqual(h.operations.slice(-2), ['listener-stop', 'worker-stop']);
});

test('a recognition begun before manual interruption cannot create a late model turn', async () => {
  const h = harness();
  h.send(start);
  await h.state('listening');
  h.hear('你在读什么');
  await h.until(e => e.speech > 0);
  h.recognition.write('onset\n');
  await new Promise(resolve => setImmediate(resolve));
  h.send({ type: 'interrupt' });
  await h.state('listening');
  h.hear('上一轮迟到的文字', false);
  h.hear('重复结果', false);
  h.recognition.write('onset\nrejected\n');
  h.hear('被拒绝的结果', false);
  h.hear('换个话题');
  await h.state('thinking');
  await h.state('listening');
  assert.equal(h.requests.length, 2);
  assert.doesNotMatch(JSON.stringify(h.requests), /迟到|重复结果|被拒绝/);
  assert.match(h.requests.at(-1).at(-1).text, /换个话题/);
  h.send({ type: 'stop' });
  await h.state('ended');
});

test('listener lock signal, host EOF and duplicate approval release both devices during playback', async () => {
  for (const ending of ['lock', 'eof', 'duplicate']) {
    const h = harness();
    h.send(start);
    await h.state('listening');
    h.hear('你在做什么');
    await h.until(e => e.speech > 0);
    if (ending === 'lock') h.recognition.write('ended\n');
    else if (ending === 'eof') h.input.end();
    else h.send(start);
    await h.state('ended');
    assert.equal(h.observed.filter(e => e.type === 'error').length, ending === 'duplicate' ? 1 : 0);
    assert.deepEqual(h.observed.filter(e => e.type === 'frame').at(-1), closed);
    assert.equal(h.operations.filter(op => op === 'listener-stop').length, 1);
    assert.equal(h.operations.filter(op => op === 'worker-stop').length, 1);
  }
});

test('fixture runs synthetic ASR, normal reply and playback without a listener or a mode switch', async () => {
  const h = harness({ fixture: true });
  h.send({ ...start, fixture: false });
  await h.until(e => e.speech > 0);
  h.send({ type: 'interrupt' });
  await h.until(e => e.type === 'interrupted');
  await h.state('listening');
  h.send({ type: 'stop' });
  await h.state('ended');
  assert.deepEqual(h.operations, ['configure', 'init', 'tts', 'recognize', 'play', 'play', 'reset', 'worker-stop']);
  assert.deepEqual(h.requests, [[{ role: 'user', text: start.context + '\n\n你在做什么' }]]);
  assert.deepEqual(h.observed.filter(e => e.type === 'state').map(e => e.state),
    ['connecting', 'listening', 'thinking', 'speaking', 'listening', 'ended']);
});
