// An engineering adapter can accept PCM while its previous response plays.
// The host owns capture permissions, endpointing, recognition and output reset.
// The classifier is a conservative fixture baseline, not a semantic model.
export function classifyOverlap(text) {
  const words = text.replace(/[\s，。！？、,.!?]/gu, '');
  if (!words) return 'ignore';
  return /^(?:嗯{1,3}|哦哦|我在听|你继续)$/u.test(words) ? 'backchannel' : 'interrupt';
}

export function createSpeechInput({ recognize, classify = classifyOverlap }) {
  let pending = [], length = 0, revision = 0;
  function clear() {
    pending = [];
    length = 0;
    revision++;
  }
  return {
    append(pcm) {
      if (!(pcm instanceof Int16Array) || !pcm.length) throw new TypeError('Expected 16 kHz mono PCM16');
      pending.push(pcm.slice());
      length += pcm.length;
    },
    async end({ active, interrupt }) {
      if (!length) return { action: 'ignore' };
      const audio = new Int16Array(length);
      let offset = 0;
      for (const chunk of pending) {
        audio.set(chunk, offset);
        offset += chunk.length;
      }
      clear();
      const started = revision;
      const response = active();
      const text = await recognize(audio);
      if (revision !== started || active() !== response || typeof text !== 'string' || !text.trim()) {
        return { action: 'ignore' };
      }
      const action = response ? classify(text) : 'turn';
      if (action === 'interrupt') await interrupt(response);
      return { action, text };
    },
    clear,
  };
}
