const STATES = new Set(['working', 'needs-input', 'needs-approval', 'replied', 'completed', 'failed', 'interrupted']);
const FINAL_KEYS = new Set(['type', 'scope', 'turnId', 'text']);
const id = value => typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value);
const text = value => typeof value === 'string' && value.trim() !== '';

export function scopeOf({ petId, agentId, sessionId }) {
  if (!((Number.isSafeInteger(petId) && petId > 0) || id(petId)) || !id(agentId) || !id(sessionId)) {
    throw new TypeError('Missing or invalid pet, agent or session ID.');
  }
  return Object.freeze({ petId, agentId, sessionId });
}

// Retain opaque identities only, never prompts, answers, or the source event.
function remember(recent, key, value = true) {
  if (recent.get(key) === value) return false;
  recent.delete(key);
  recent.set(key, value);
  if (recent.size > 256) recent.delete(recent.keys().next().value);
  return true;
}

export function bindSession(agent, scope, handlers, release) {
  const { onStatus, onFinal, explain, onExplanation } = handlers;
  const lifetime = new AbortController();
  const health = {};
  const statuses = new Map();
  const finals = new Map();
  const sends = new Map();
  const pending = new Set();
  let watch;

  async function runIsolated(key, signal, run) {
    if (signal.aborted) return;
    try {
      const result = await run();
      if (!signal.aborted) {
        health[key] = 'healthy';
        return result;
      }
    } catch {
      if (!signal.aborted) health[key] = 'degraded';
    }
  }

  async function publish(event, { signal, access }) {
    if (lifetime.signal.aborted || signal.aborted) return false;
    const target = event?.scope;
    if (target?.petId !== scope.petId || target.agentId !== scope.agentId ||
        target.sessionId !== scope.sessionId || !id(event.turnId)) return false;
    const { turnId } = event;
    if (event.type === 'status') {
      const { state } = event;
      if (!STATES.has(state)) return false;
      const taskId = state === 'completed' ? event.taskId : undefined;
      if (state === 'completed' && !id(taskId)) return false;
      if (!remember(statuses, JSON.stringify([turnId, taskId]), state)) return false;
      if (state === 'failed' || state === 'interrupted' ||
          (access === 'status' && (state === 'replied' || state === 'completed'))) remember(finals, turnId);
      const status = Object.freeze({ scope, turnId, state, ...(taskId && { taskId }) });
      if (onStatus) await runIsolated('onStatus', signal, () => onStatus(status, signal));
      return !signal.aborted;
    }

    // A final can race a grant change. Never read the body under status-only access.
    if (event.type !== 'final' || Object.keys(event).some(key => !FINAL_KEYS.has(key))) return false;
    if (access !== 'final') {
      remember(finals, turnId);
      return false;
    }
    if (finals.has(turnId)) return false;
    const body = event.text;
    if (!text(body) || signal.aborted) return false;
    remember(finals, turnId);
    const reply = Object.freeze({ scope, turnId, text: body });
    if (onFinal) await runIsolated('onFinal', signal, () => onFinal(reply, signal));
    if (explain && onExplanation) {
      const answer = await runIsolated('explain', signal, async () => {
        const value = await explain(reply, signal);
        if (!text(value)) throw new TypeError('Expected a plain text explanation.');
        return value;
      });
      if (answer !== undefined) {
        const result = Object.freeze({ scope, turnId, text: answer });
        await runIsolated('onExplanation', signal, () => onExplanation(result, signal));
      }
    }
    return !signal.aborted;
  }

  function setAccess(access) {
    if (lifetime.signal.aborted) throw new Error('Agent session is closed.');
    if (!['off', 'status', 'final'].includes(access) ||
        (access === 'final' && !agent.meta.capabilities.includes('final'))) {
      throw new TypeError('Unsupported observation access.');
    }
    if (watch?.access === access && !watch.signal.aborted) return;
    const previous = watch;
    const controller = new AbortController();
    const current = { access, signal: controller.signal, stop: () => controller.abort() };
    watch = current;
    previous?.stop();
    if (access === 'off') return;
    void runIsolated('observe', current.signal, async () => {
      await agent.observe(Object.freeze({
        scope, access, signal: current.signal,
        publish: event => publish(event, current),
      }));
      return true;
    }).then(active => { if (!active) current.stop(); });
  }

  async function send(requestId, message) {
    const { signal } = lifetime;
    if (signal.aborted) return 'closed';
    if (!agent.send) return 'unsupported';
    if (!id(requestId) || !text(message)) return 'invalid';
    if (pending.has(requestId) || !remember(sends, requestId)) return 'duplicate';
    pending.add(requestId);
    try {
      const result = await runIsolated('send', signal, async () => {
        const receipt = await agent.send(Object.freeze({ scope, requestId, text: message, signal }));
        if (!['queued', 'accepted', 'rejected', 'unknown'].includes(receipt)) {
          throw new TypeError('Missing delivery receipt.');
        }
        return receipt;
      });
      return signal.aborted ? 'closed' : result ?? 'unknown';
    } finally {
      pending.delete(requestId);
      if (!signal.aborted) remember(sends, requestId);
    }
  }

  async function open() {
    const { signal } = lifetime;
    if (signal.aborted) return 'closed';
    if (!agent.open) return 'unsupported';
    const result = await runIsolated('open', signal, () => agent.open(Object.freeze({ scope, signal })));
    return signal.aborted ? 'closed' : result === true ? 'opened' : 'unconfirmed';
  }

  function dispose() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    watch?.stop();
    statuses.clear();
    finals.clear();
    sends.clear();
    pending.clear();
    release();
  }

  const user = Object.freeze({ send, open });
  return Object.freeze({ scope, user, setAccess, health: () => ({ ...health }), dispose });
}
