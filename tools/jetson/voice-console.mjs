import { createInterface } from 'node:readline/promises';
import { createVoiceCall } from '../../plugins/voice/call.mjs';
import { jetson, runSpeechScript, speaker, speechWorker } from './voice-io.mjs';

// Never accept consent from argv, redirected input, a saved setting or a previous call.
export function mayListen(input, output, answer) {
  return input.isTTY === true && output.isTTY === true && answer === '接通';
}

async function localCheck() {
  const listener = runSpeechScript('./windows-listener.ps1');
  const worker = speechWorker();
  try {
    listener.child.stdin.end('declined\n');
    if ((await listener.lines.next()).value !== 'prepared' || !(await listener.lines.next()).done) {
      throw new Error('Dictation initialization failed');
    }
    await worker.request('init', { dictation: true });
    const { pcm } = await worker.request('tts', { text: '明天我们一起去图书馆看书。', fixture: true });
    const { text } = await worker.request('recognize', { pcm });
    if (!text?.trim()) throw new Error('Synthetic dictation failed');
    console.log('中文听写已加载并识别合成语音。未打开麦克风、连接设备或播放声音。');
  } finally {
    worker.close();
  }
}

async function connect(configPath) {
  const input = process.stdin, output = process.stdout;
  if (!input.isTTY || !output.isTTY) throw new Error('An interactive terminal is required');
  const terminal = createInterface({ input, output, historySize: 0 });
  const lifetime = new AbortController();
  let listener, worker, call;
  function close(reason) {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    listener?.child.kill();
    worker?.cancel();
    call?.hangup();
    terminal.close();
    if (reason) {
      process.exitCode = 1;
      console.error('设备或连接异常，通话已终止。');
    } else console.log('已结束。');
  }
  terminal.on('SIGINT', () => close());
  terminal.on('close', () => close());
  process.once('SIGTERM', () => close());
  try {
    const reply = await jetson(configPath);
    console.log('Aqua 临时通话，使用 Windows 中文听写和系统音色。建议佩戴耳机，避免扬声器回声。');
    console.log('接通后本机会持续使用默认麦克风，仅将识别的文字和本次已播对话发送给已配置的 Jetson。');
    console.log('不保存录音，不读取或更新桌宠的记忆。按回车结束并停用麦克风。');
    const answer = await terminal.question('输入“接通”确认本次通话，其他输入取消。\n', { signal: lifetime.signal });
    if (!mayListen(input, output, answer)) return;
    terminal.on('line', value => {
      if (value === '打断') call?.interrupt();
      else close();
    });
    await reply(undefined, { signal: lifetime.signal });
    lifetime.signal.throwIfAborted();
    listener = runSpeechScript('./windows-listener.ps1');
    worker = speechWorker();
    worker.onExit(() => close(new Error('Speech device lost')));
    if ((await listener.lines.next()).value !== 'prepared') throw new Error('Listener unavailable');
    lifetime.signal.throwIfAborted();
    let phraseCount = 0, played = 0;
    call = createVoiceCall({
      reply, output: speaker(worker), onClose: close,
      acknowledge(event) { played = event.played_ms; },
      onFrame() {},
      onPhrase() {
        console.log('已播完第 ' + (++phraseCount) + ' 句，时长 ' + played + ' ms。');
      },
    });
    listener.child.stdin.write('consented-one-call\n');
    for await (const line of listener.lines) {
      if (lifetime.signal.aborted || line === 'ended') return;
      if (line === 'listening') {
        console.log('正在听。说话可以打断回答，也可输入“打断”并按回车。直接按回车挂断。');
      } else if (line.startsWith('speech:')) {
        const text = Buffer.from(line.slice(7), 'base64').toString('utf8');
        void call.receive(text).catch(close);
      } else throw new Error('Unexpected listener event');
    }
    if (!lifetime.signal.aborted) throw new Error('Listener unavailable');
  } catch (error) {
    close(error);
  } finally {
    close();
  }
}

if (import.meta.main) {
  try {
    if (process.platform !== 'win32') throw new Error('Windows required');
    if (process.argv.length === 3 && process.argv[2] === '--check') await localCheck();
    else if (process.argv.length === 4 && process.argv[2] === '--call') await connect(process.argv[3]);
    else {
      console.error('node tools/jetson/voice-console.mjs --check | --call <aqua-jetson.json>');
      process.exitCode = 1;
    }
  } catch {
    console.error('请使用 Windows 交互终端，确认本机已安装简体中文听写和语音合成组件。');
    process.exitCode = 1;
  }
}
