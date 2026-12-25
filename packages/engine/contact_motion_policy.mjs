import {PluginRegistry} from './plugin_hub.mjs';

const domain = 'motion_policy', responses = Object.freeze({'contact:free_hand':'near_face','contact:groom':'lean_in','social:acknowledge_visit':'courtesy'});

// Acquire at a confirmed local contact or social visit, not at draw rate. The motor receives
// an opaque generation and a bounded decision, never a callable host/input API.
// A new model independently discards its old contact history in the presenter.
export function installContactMotionPolicy(hub, strategies, initial) {
  let registry = hub.getRegistry(domain);
  if (!registry) {
    registry = new PluginRegistry(domain, {trackGrants: true});
    hub.registerRegistry(domain, registry);
  }
  for (const strategy of strategies) registry.register(strategy);
  let selected = null, revision = 0;const cached=new Map();
  function select(id) {
    if (!registry.getMeta(id)?.capabilities.some(c=>Object.hasOwn(responses,c))) return false;
    if (id !== selected) { selected = id; revision++; cached.clear(); }
    return true;
  }
  function acquire(capability='contact:free_hand') {
    if (!Object.hasOwn(responses,capability)||!selected || hub.getRegistry(domain) !== registry || !registry.getMeta(selected)?.capabilities.includes(capability)) return null;
    const grant = registry.liveGrant(selected);
    if (!grant) return null;
    const previous=cached.get(capability);if (previous?.grant === grant) return previous;
    const stamp = revision, id = selected, adapter = registry.get(id);
    const valid = () => stamp === revision && !grant.signal.aborted && hub.getRegistry(domain)===registry && registry.getMeta(id)?.capabilities.includes(capability)===true;
    const config = registry.getConfig(id);
    const permit=Object.freeze({ id, grant, valid, decide(contact) {
      if (!valid()) return null;
      const result = registry.runIsolated(id, () => {
        const action = adapter.choose(contact, config);
        if (action !== null && action !== responses[capability]) throw TypeError('Unsupported regional contact response.');
        return action;
      });
      return valid() && result.ok ? result.result : null;
    }});
    cached.set(capability,permit);return permit;
  }
  select(initial);
  return Object.freeze({acquire, select});
}
