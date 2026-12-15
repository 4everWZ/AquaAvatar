export function makeSpeechQueue({ start, stop, onChange }) {
  let waiting = [];
  let active;
  let stopping = false;
  let nextToken = 0;

  function advance() {
    if (active || waiting.length === 0) return;
    active = waiting.shift();
    start(active);
  }

  return {
    add(id, text) {
      if (waiting.length >= 8) return false;
      waiting.push({ id, text, token: ++nextToken });
      advance();
      onChange();
      return true;
    },
    finish(id, token) {
      if (id !== active?.id || token !== active.token) return false;
      active = undefined;
      stopping = false;
      advance();
      onChange();
      return true;
    },
    clear(id) {
      waiting = id === undefined ? [] : waiting.filter((job) => job.id !== id);
      if (active && !stopping && (id === undefined || active.id === id)) {
        stopping = true;
        stop(active);
      }
      onChange();
    },
    current() { return active?.id ?? null; },
  };
}
