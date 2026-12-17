// Opt-in, audible engineering check. No microphone, captured desktop or raw logs.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createPlayout, ENGINEERED } from '../../plugins/voice/index.mjs';
import { createSpeechInput } from '../../plugins/voice/engineered.mjs';

const ask = '请用两句话说明周三的读书安排';
const agree = '嗯嗯';
const stop = '等一下';
const correct = '改到周五';
const phrases = [ask, agree, stop, correct, '继续说', '你在读什么书'];
const system = join(process.env.SystemRoot ?? '', 'System32');
let phase = 'setup';

function processLines(exe, args) {
  const child = spawn(exe, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  child.on('error', () => reader.close());
  child.stdin.on('error', () => reader.close());
  return { child, lines: reader[Symbol.asyncIterator]() };
}

function speechWorker() {
  const exe = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { child, lines } = processLines(exe, [
    '-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL('./windows-speech.ps1', import.meta.url)),
  ]);
  return {
    async request(op, fields = {}) {
      child.stdin.write(JSON.stringify({ op, ...fields }) + '\n');
      const { value, done } = await lines.next();
      if (done) throw new Error('Windows speech unavailable');
      return JSON.parse(value);
    },
    close() { child.stdin.end(); },
  };
}

async function jetson(configPath) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (Object.keys(config).length !== 1 || typeof config.host !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(config.host)) throw new Error('Invalid SSH alias');
  return async function request(messages) {
    const { child, lines } = processLines(join(system, 'OpenSSH', 'ssh.exe'), [
      '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=6',
      '-oClearAllForwardings=yes', '-oForwardAgent=no', '-oForwardX11=no',
      '-oServerAliveInterval=5', '-oServerAliveCountMax=2', config.host,
      'docker exec -i aqua-companion python3 -u /opt/aqua/stream.py',
    ]);
    child.stdin.end(JSON.stringify(messages ? { version: 2, op: 'chat', messages, max_tokens: 128 }
      : { version: 2, op: 'probe' }) + '\n');
    let answer = '';
    try {
      for await (const line of lines) {
        const event = JSON.parse(line);
        if (!messages && event.ready === 2) return event.ready;
        if (typeof event.delta === 'string') answer += event.delta;
        if (event.done === true && answer.trim()) return answer.trim();
        if (event.error) break;
      }
      throw new Error('Jetson protocol rejected the check');
    } finally {
      if (child.exitCode === null) child.kill();
    }
  };
}

async function check(request, service) {
  phase = 'synthesis';
  const { ready } = await request('init', { phrases });
  if (!ready) throw new Error('No local speech');
  const inputs = new Map();
  for (const text of [ask, agree, stop, correct]) {
    const { pcm } = await request('tts', { text, fixture: true });
    inputs.set(text, pcm);
  }
  const input = createSpeechInput({
    async recognize(audio) {
      const { text } = await request('recognize', { pcm: Buffer.from(audio.buffer).toString('base64') });
      return text;
    },
  });
  let active, interruptedAt = 0;
  async function recognize(text, expected = 'turn') {
    const buffer = Buffer.from(inputs.get(text), 'base64');
    const pcm = new Int16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2);
    for (let i = 0; i < pcm.length; i += 320) input.append(pcm.subarray(i, i + 320));
    const heard = await input.end({
      active: () => active,
      async interrupt(turn) {
        const { samples } = await request('stop');
        interruptedAt = samples;
        turn.interrupt(samples);
        active = undefined;
      },
    });
    if (heard.text !== text || heard.action !== expected) throw new Error('Fixture not recognized');
    return heard.text;
  }
  phase = 'recognition';
  const question = await recognize(ask);
  if (!service) {
    for (const text of [agree, stop, correct]) await recognize(text);
    return { status: 'local_speech_only', syntheticPhrases: inputs.size };
  }

  phase = 'v2-probe';
  const protocol = await service();
  const receipts = [], history = [];
  let cancellations = 0, moving = 0;
  const playout = createPlayout({
    acknowledge: event => receipts.push(event),
    commit: event => history.push(event.text),
    stop: () => { cancellations++; },
  });
  async function start(parts, id) {
    const turn = playout.begin({ response_id: id, item_id: id + '-speech' });
    const buffers = [];
    for (const text of parts) {
      const { pcm } = await request('tts', { text });
      const buffer = Buffer.from(pcm, 'base64');
      turn.append(new Int16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2), text);
      buffers.push(buffer);
    }
    const audio = Buffer.concat(buffers);
    const total = audio.length / 2;
    await request('play', { pcm: audio.toString('base64') });
    active = turn;
    const deadline = performance.now() + total / 24 + 2000;
    const measure = async () => {
      if (performance.now() > deadline) throw new Error('Output clock stalled');
      const { samples } = await request('position');
      turn.present(samples);
      if (turn.frame().speech >= 0.08) moving++;
      return samples;
    };
    return { turn, measure, total, firstPhrase: buffers[0].length / 2 };
  }

  phase = 'first-reply';
  const messages = [{ role: 'user', text: question }];
  const first = await service(messages);
  phase = 'driver-start';
  const prefix = first.match(/^.+?[，。！？；：、,.:?!\n](?=[\s\S]{5})/u)?.[0];
  if (!prefix) throw new Error('Need two phrases to test partial history');
  const a = await start([prefix, first.slice(prefix.length)], 'a');
  while (await a.measure() < Math.min(a.total, a.firstPhrase + 2400)) await delay(15);
  phase = 'backchannel';
  const before = await a.measure();
  await recognize(agree, 'backchannel');
  await delay(80);
  const after = await a.measure();
  if (!(before < after && after < a.total)) throw new Error('Backchannel did not overlap output');
  phase = 'interruption';
  const began = performance.now();
  await recognize(stop, 'interrupt');
  const samples = interruptedAt;
  const resetMs = Math.round(performance.now() - began);
  if (samples <= after || samples >= a.total || history.length !== 1 || history[0] !== prefix ||
      !moving || a.turn.frame().speech ||
      a.turn.finish(a.total) || cancellations !== 1) throw new Error('Unconfirmed interruption');

  phase = 'correction';
  const correction = await recognize(correct);
  messages.push({ role: 'assistant', text: history[0] },
    { role: 'user', text: correction + '，请只回答更正后的星期。' });
  const reply = await service(messages);
  if (!/周五|星期五/.test(reply)) throw new Error('Correction not understood');
  phase = 'driver-finish';
  const b = await start([reply], 'b');
  while (await b.measure() < b.total) await delay(15);
  const end = await request('stop');
  b.turn.finish(end.samples);
  if (history.length !== 2 || history[0] !== prefix || history[1] !== reply || b.turn.frame().speech ||
      receipts.at(-1)?.response_id !== 'b') throw new Error('Incorrect played history');
  return {
    status: 'driver_check_only', implementation: ENGINEERED, protocol,
    syntheticPhrases: inputs.size, backchannelContinued: true, interruptionResetMs: resetMs,
    interruptedAtMs: Math.floor(samples / 24), discardedMs: Math.floor((a.total - samples) / 24),
    correctionHeardByModel: true, playedPhrases: history.length, acknowledgements: receipts.length,
    nonSilentFrames: moving, microphone: false, calibratedLoopback: false,
  };
}

if (process.platform !== 'win32' ||
    !(process.argv.length === 3 && process.argv[2] === '--local' ||
      process.argv.length === 4 && process.argv[2] === '--play')) {
  console.error('Windows: node tools/jetson/check-voice.mjs --local | --play <aqua-jetson.json>');
  process.exitCode = 1;
} else {
  const worker = speechWorker();
  try {
    console.log(JSON.stringify(await check(worker.request, process.argv[3] && await jetson(process.argv[3]))));
  } catch {
    console.error(JSON.stringify({ status: 'blocked', phase }));
    process.exitCode = 1;
  } finally {
    worker.close();
  }
}
