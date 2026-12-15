import { bindSession, scopeOf } from './session.mjs';

export const API_VERSION = 1;
const CAPABILITIES = new Set(['status', 'final', 'send', 'open']);

function adapter(plugin) {
  const { id, domain, apiVersion, capabilities } = plugin;
  if (domain !== 'agent' || apiVersion !== API_VERSION || typeof id !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)) {
    throw new TypeError('Expected an agent adapter with a stable ID and API v1.');
  }
  if (!Array.isArray(capabilities) || !capabilities.includes('status') ||
      new Set(capabilities).size !== capabilities.length ||
      [...capabilities].some(key => !CAPABILITIES.has(key))) {
    throw new TypeError('Invalid agent capabilities.');
  }
  const meta = Object.freeze({ id, domain, apiVersion, capabilities: Object.freeze([...capabilities]) });
  const methods = { meta };
  const required = ['observe', ...capabilities.filter(key => key === 'send' || key === 'open')];
  if (plugin.dispose !== undefined) required.push('dispose');
  for (const key of required) {
    if (typeof plugin[key] !== 'function') throw new TypeError('Missing adapter method: ' + key);
    methods[key] = plugin[key].bind(plugin);
  }
  return methods;
}

/** The composition root owns this handle. Never give it to a model or a renderer. */
export function createAgentRuntime(plugins) {
  const agents = new Map();
  const sessions = new Map();
  let closing;
  for (const plugin of plugins) {
    const entry = adapter(plugin);
    if (agents.has(entry.meta.id)) throw new TypeError('Duplicate agent ID.');
    agents.set(entry.meta.id, entry);
  }

  function bind(input, handlers = {}) {
    if (closing) throw new Error('Agent runtime is closed.');
    const scope = scopeOf(input);
    const agent = agents.get(scope.agentId);
    if (!agent) throw new TypeError('Unknown agent.');
    const key = JSON.stringify(scope);
    if (sessions.has(key)) throw new Error('Session already bound.');
    const session = bindSession(agent, scope, handlers, () => sessions.delete(key));
    sessions.set(key, session);
    session.setAccess('status');
    return session;
  }

  function dispose() {
    if (!closing) {
      const adapters = [...agents.values()];
      closing = Promise.resolve().then(async () => {
        await Promise.allSettled(adapters.map(async plugin => plugin.dispose?.()));
      });
      for (const session of sessions.values()) session.dispose();
      agents.clear();
    }
    return closing;
  }

  const metadata = Object.freeze([...agents.values()].map(plugin => plugin.meta));
  return Object.freeze({ metadata, bind, dispose });
}
