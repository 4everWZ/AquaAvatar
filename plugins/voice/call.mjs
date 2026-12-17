import { classifyOverlap } from './engineered.mjs';
import { createPlayout } from './index.mjs';

// This short-lived call has no persistence, persona or direct access to a mic.
// The authorized host owns input, speech synthesis and its playback device.
export function createVoiceCall({ reply, output, acknowledge, onPhrase, onFrame, onClose }) {
  const messages = [];
  let closed = false, active, serial = Promise.resolve(), nextId = 0;
  const playout = createPlayout({
    acknowledge,
    commit({ text }) {
      if (closed) return;
      if (messages.at(-1)?.role === 'assistant') messages.at(-1).text += text;
      else messages.push({ role: 'assistant', text });
      onPhrase(text);
    },
    stop() { onFrame({ speech: 0, viseme: 'closed' }); },
  });

  function hangup(reason) {
    if (closed) return;
    closed = true;
    active?.abort();
    messages.length = 0;
    onClose(reason);
  }

  async function deliver(text, signal) {
    if (signal.aborted || !text.trim()) return;
    const pcm = await output.synthesize(text);
    if (signal.aborted) return;
    const id = String(++nextId);
    const turn = playout.begin({ response_id: 'response-' + id, item_id: 'phrase-' + id });
    turn.append(pcm, text);
    const samples = await output.play(pcm, signal, position => {
      if (closed) return;
      turn.present(position);
      onFrame(turn.frame());
    });
    if (closed) return;
    if (signal.aborted) turn.interrupt(samples);
    else turn.finish(samples);
    onFrame(turn.frame());
  }

  async function run(text, controller) {
    if (closed) return;
    // If the user speaks again before a single phrase has played, the v2
    // request still has just one user turn and no fabricated assistant reply.
    if (messages.at(-1)?.role === 'user') messages.at(-1).text += '\n' + text;
    else messages.push({ role: 'user', text });
    const { signal } = controller;
    if (signal.aborted) return;
    let buffered = '', playback = Promise.resolve(), fault;
    const enqueue = phrase => {
      playback = playback.then(() => deliver(phrase, signal)).catch(error => {
        if (closed) return;
        fault = error;
        hangup(error);
      });
    };
    try {
      await reply(messages.map(message => ({ ...message })), {
        signal,
        onDelta(delta) {
          if (signal.aborted) return;
          buffered += delta;
          let end;
          while ((end = buffered.search(/[。！？!?；;\n]/u)) >= 0) {
            enqueue(buffered.slice(0, end + 1));
            buffered = buffered.slice(end + 1);
          }
        },
      });
      if (!signal.aborted && buffered.trim()) enqueue(buffered);
    } catch (error) {
      if (!signal.aborted) {
        fault = error;
        hangup(error);
      }
    }
    await playback;
    if (active === controller) active = undefined;
    if (fault) throw fault;
  }

  return {
    receive(text) {
      if (closed || typeof text !== 'string' || !text.trim()) return Promise.resolve();
      if (active && classifyOverlap(text) !== 'interrupt') return Promise.resolve();
      active?.abort();
      const controller = new AbortController();
      active = controller;
      const task = serial.then(() => run(text.trim(), controller));
      serial = task.catch(hangup);
      return task;
    },
    interrupt() { active?.abort(); },
    hangup,
  };
}
