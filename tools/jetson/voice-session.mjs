import { createVoiceCall } from '../../plugins/voice/call.mjs';
import * as windows from './voice-io.mjs';

const closedMouth = { type: 'frame', speech: 0, viseme: 'closed' };

// One owner, one approval and one ephemeral history. CLI and desktop callers
// have distinct consent surfaces but share the same device and turn lifecycle.
export function createVoiceSession({ configPath, fixture = false, emit, onPhrase, io = windows }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let state, context = '', listener, worker, call, played = 0;

  function transition(next) {
    if (signal.aborted || state === next) return;
    state = next;
    emit({ type: 'state', state });
  }

  function stop(code) {
    if (signal.aborted) return;
    lifetime.abort();
    listener?.child.kill();
    worker?.cancel();
    call?.hangup();
    context = '';
    emit(closedMouth);
    if (code) emit({ type: 'error', code });
    emit({ type: 'state', state: 'ended' });
  }

  function receive(text, accept = call.receive) {
    if (!signal.aborted) void accept(text).catch(() => stop('turn'));
  }

  async function listen() {
    listener = io.runSpeechScript('./windows-listener.ps1');
    if ((await listener.lines.next()).value !== 'prepared') throw new Error('Listener unavailable');
    signal.throwIfAborted();
    listener.child.stdin.write('consented-one-call\n');
    let pending;
    for await (const line of listener.lines) {
      if (signal.aborted || line === 'ended') return stop();
      if (line === 'listening') transition('listening');
      else if (line === 'onset') pending = call.beginRecognition();
      else if (line === 'rejected') pending = undefined;
      else if (line.startsWith('speech:')) {
        if (pending) receive(Buffer.from(line.slice(7), 'base64').toString('utf8'), pending);
        pending = undefined;
      } else throw new Error('Unexpected listener event');
    }
    if (!signal.aborted) stop('listener');
  }

  async function start() {
    transition('connecting');
    let phase = 'jetson';
    try {
      const request = await io.jetson(configPath);
      await request(undefined, { signal });
      signal.throwIfAborted();
      phase = 'speech';
      worker = io.speechWorker();
      worker.onExit(() => stop('speech'));
      call = createVoiceCall({
        reply(messages, options) {
          // Only this request's copy gets the current runtime directive.
          // No prior pose or life state survives in the call's turn history.
          if (context) messages.at(-1).text = context + '\n\n' + messages.at(-1).text;
          return request(messages, options);
        },
        output: io.speaker(worker),
        onClose: reason => stop(reason ? 'turn' : undefined),
        acknowledge(event) { played = event.played_ms; },
        onPhrase() { onPhrase?.(played); },
        onState: transition,
        onFrame(frame) { if (!signal.aborted) emit({ type: 'frame', ...frame }); },
        onInterrupted() {
          emit(closedMouth);
          emit({ type: 'interrupted' });
        },
      });
      if (fixture) {
        // Mutually exclusive with the listener. A fixed synthetic cue goes
        // through local ASR, v2 streaming and the normal playback path.
        const cue = '你在做什么';
        await worker.request('init', { phrases: [cue, '早上好', '再见'] });
        signal.throwIfAborted();
        const { pcm } = await worker.request('tts', { text: cue, fixture: true });
        signal.throwIfAborted();
        const { text } = await worker.request('recognize', { pcm });
        signal.throwIfAborted();
        if (text !== cue) return stop('fixture');
        transition('listening');
        return receive(text);
      }
      if (!(await worker.request('ready')).ready) return stop('speech');
      signal.throwIfAborted();
      phase = 'listener';
      await listen();
    } catch {
      stop(phase);
    }
  }

  return {
    stop: () => stop(),
    command(message) {
      if (signal.aborted) return;
      const type = message?.type;
      if (type === 'stop') return stop();
      if (type === 'interrupt' && state) return call?.interrupt();
      if (type === 'start' && message.approved !== true) return stop('not_approved');
      if ((state ? 'context' : 'start') !== type ||
          typeof message.context !== 'string' || message.context.length > 8192) {
        return stop('invalid_command');
      }
      context = message.context;
      if (type === 'start') void start();
    },
  };
}
