import {PluginRegistry} from './plugin_hub.mjs';

const domain = 'motion_policy', capability = 'contact:free_hand';

// Acquire at a confirmed local contact, not at draw rate. The motor receives
// an opaque generation and a bounded decision, never a callable host/input API.
// A new model independently discards its old contact history in the presenter.
export function installContactMotionPolicy(hub, strategies, initial) {
  let registry = hub.getRegistry(domain);
  if (!registry) {
    registry = new PluginRegistry(domain, {trackGrants: true});
    hub.registerRegistry(domain, registry);
  }
  for (const strategy of strategies) registry.register(strategy);
  let selected = null, revision = 0, cached = null;
  function select(id) {
    if (!registry.getMeta(id)?.capabilities.includes(capability)) return false;
    if (id !== selected) { selected = id; revision++; cached = null; }
    return true;
  }
  function acquire() {
    if (!selected || hub.getRegistry(domain) !== registry || !registry.getMeta(selected)?.capabilities.includes(capability)) return null;
    const grant = registry.liveGrant(selected);
    if (!grant) return null;
    if (cached?.grant === grant) return cached;
    const stamp = revision, id = selected, adapter = registry.get(id);
    const valid = () => stamp === revision && !grant.signal.aborted;
    const config = registry.getConfig(id);
    cached = Object.freeze({ id, grant, valid, decide(contact) {
      if (!valid()) return null;
      const result = registry.runIsolated(id, () => {
        const action = adapter.choose(contact, config);
        if (action !== null && action !== 'near_face') throw TypeError('Unsupported free-hand contact response.');
        return action;
      });
      return valid() && result.ok ? result.result : null;
    }});
    return cached;
  }
  select(initial);
  return Object.freeze({acquire, select});
}
