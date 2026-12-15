import { runIsolated } from './companion/registry.cjs';

const STATES = new Set(['active', 'idle']);

export function createPerception(plugins, source) {
  const plugin = plugins.get(source);
  if (!plugin) throw new TypeError('Desktop perception source is not registered');
  const health = new Map();

  return {
    health: (id) => health.get(id) ?? 'untried',
    forget: (id) => health.delete(id),
    async sample(id, eligible) {
      if (!Number.isSafeInteger(id) || id < 1 || typeof eligible !== 'function' || await eligible() !== true) {
        return { ok: false, reason: 'denied' };
      }
      let status;
      const state = await runIsolated(plugin, undefined, (_id, result) => { status = result; });
      if (await eligible() !== true) return { ok: false, reason: 'denied' };
      if (status !== 'healthy' || !STATES.has(state)) {
        health.set(id, 'degraded');
        return { ok: false, reason: 'unavailable' };
      }
      health.set(id, 'healthy');
      return { ok: true, state };
    },
  };
}
