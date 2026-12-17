import { createInterface } from 'node:readline';
import { createVoiceSession } from './voice-session.mjs';

// Child of the desktop host. Only small, typed events go back to the UI.
// No audio, transcripts, shell errors, configuration or paths cross stdout.
export function runVoiceHost({ configPath, fixture, input, output, io }) {
  const lines = createInterface({ input, crlfDelay: Infinity });
  let writable = true;
  const session = createVoiceSession({
    configPath, fixture, io,
    emit(event) {
      if (writable) output.write(JSON.stringify(event) + '\n');
      if (event.type === 'state' && event.state === 'ended') {
        lines.close();
        input.unref?.();
      }
    },
  });
  function disconnected() {
    writable = false;
    session.stop();
  }
  output.on('error', disconnected);
  output.on('close', disconnected);
  input.on('error', session.stop);
  lines.on('close', session.stop);
  lines.on('error', session.stop);
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { /* invalid command closes the call */ }
    session.command(message);
  });
  return session;
}

if (import.meta.main) {
  const [configPath, mode, ...extra] = process.argv.slice(2);
  if (!configPath || (mode !== undefined && mode !== '--fixture') || extra.length ||
      process.platform !== 'win32' || process.stdin.isTTY || process.stdout.isTTY) {
    process.exitCode = 1;
  } else {
    const host = runVoiceHost({
      configPath, fixture: mode === '--fixture', input: process.stdin, output: process.stdout,
    });
    process.once('SIGINT', host.stop);
    process.once('SIGTERM', host.stop);
  }
}
