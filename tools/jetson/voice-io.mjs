import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const system = join(process.env.SystemRoot ?? '', 'System32');

function processLines(exe, args) {
  const child = spawn(exe, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  child.on('error', () => reader.close());
  child.stdin.on('error', () => reader.close());
  return { child, lines: reader[Symbol.asyncIterator]() };
}

export function runSpeechScript(script) {
  const exe = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return processLines(exe, [
    '-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL(script, import.meta.url)),
  ]);
}

export function speechWorker() {
  const { child, lines } = runSpeechScript('./windows-speech.ps1');
  return {
    async request(op, fields = {}) {
      child.stdin.write(JSON.stringify({ op, ...fields }) + '\n');
      const { value, done } = await lines.next();
      if (done) throw new Error('Windows speech unavailable');
      return JSON.parse(value);
    },
    close() { child.stdin.end(); },
    cancel() { child.kill(); },
    onExit(callback) { child.once('exit', callback); },
  };
}

export function speaker(worker) {
  return {
    async synthesize(text) {
      const { pcm } = await worker.request('tts', { text });
      const buffer = Buffer.from(pcm, 'base64');
      return new Int16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2);
    },
    async play(pcm, signal, present) {
      const bytes = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      await worker.request('play', { pcm: bytes.toString('base64') });
      const deadline = performance.now() + pcm.length / 24 + 2000;
      let last;
      try {
        while (!signal.aborted) {
          if (performance.now() > deadline) throw new Error('Output clock stalled');
          const { samples } = await worker.request('position');
          present(samples);
          if (samples === pcm.length) break;
          await delay(15, undefined, { signal }).catch(error => {
            if (!signal.aborted) throw error;
          });
        }
      } finally {
        last = await worker.request('stop');
      }
      return last.samples;
    },
  };
}

export async function jetson(configPath) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (Object.keys(config).length !== 1 || typeof config.host !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(config.host)) throw new Error('Invalid SSH alias');
  const load = file => readFile(new URL('../jetson-chat/' + file, import.meta.url), 'utf8');
  const relay = (await load('stream.py')).replaceAll('\r\n','\n');
  const code = 'PACKAGED_PERSONA = ' + JSON.stringify((await load('persona.txt')).trim()) + '\n' + relay;
  const command = "docker exec -i aqua-companion python3 -u -c '" + code.replaceAll("'", "'\\''") + "'";
  return async function request(messages, { signal, onDelta } = {}) {
    signal?.throwIfAborted();
    const { child, lines } = processLines(join(system, 'OpenSSH', 'ssh.exe'), [
      '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=6',
      '-oClearAllForwardings=yes', '-oForwardAgent=no', '-oForwardX11=no',
      '-oServerAliveInterval=5', '-oServerAliveCountMax=2', config.host,
      command,
    ]);
    const cancel = () => child.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    child.stdin.end(JSON.stringify(messages ? { version: 2, op: 'chat', messages, max_tokens: 128 }
      : { version: 2, op: 'probe' }) + '\n');
    let answer = '';
    try {
      for await (const line of lines) {
        const event = JSON.parse(line);
        signal?.throwIfAborted();
        if (!messages && event.ready === 2 && !('delta' in event)) return event.ready;
        if (messages && typeof event.delta === 'string' && Object.keys(event).length === 1) {
          answer += event.delta;
          onDelta?.(event.delta);
        } else if (messages && event.done === true && !('delta' in event) && answer.trim()) {
          return answer.trim();
        } else break;
      }
      throw new Error('Jetson protocol rejected the check');
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (child.exitCode === null) child.kill();
    }
  };
}
