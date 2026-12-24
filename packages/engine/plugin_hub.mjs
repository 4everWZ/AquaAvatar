/**
 * Multi-domain Everything Plugin metadata, registry, isolated execution, and hub.
 * Aligned conceptually with Tuber_Studio's core plugin control plane without external imports.
 */

export const PLUGIN_HUB_VERSION = 1;

export const PLUGIN_DOMAINS = Object.freeze([
  'rig',
  'locomotion',
  'voice',
  'agent',
  'im_channel',
  'channel',
  'observation',
  'skill',
  'activity',
  'care',
  'motion_policy',
  'context_source',
  'memory_store',
  'history_storage',
  'backup_store',
  'resource',
  'live',
]);

export const PLUGIN_ORIGINS = Object.freeze(['builtin', 'local_dir', 'entry_point']);
export const PLUGIN_HEALTH_STATUSES = Object.freeze(['ready', 'degraded', 'disabled', 'error']);

const PLUGIN_ID_PATTERN = /^[a-z0-9_]{1,48}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepClone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function stableEquals(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => stableEquals(item, b[idx]));
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a).sort();
    const keysB = Object.keys(b).sort();
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key, idx) => key === keysB[idx] && stableEquals(a[key], b[key]));
  }
  return false;
}

function errorText(error) {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

function ensureStringList(value, field) {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item)) {
    throw new TypeError(`${field} must be an array of non-empty strings.`);
  }
  return Object.freeze([...value]);
}

export function validatePluginMeta(raw) {
  if (!isPlainObject(raw)) {
    throw new TypeError('PluginMeta must be an object.');
  }
  const { id, domain, name } = raw;
  if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) {
    throw new TypeError(`Invalid PluginMeta.id: ${String(id)}`);
  }
  if (!PLUGIN_DOMAINS.includes(domain)) {
    throw new TypeError(`Unsupported PluginMeta.domain: ${String(domain)}`);
  }
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 120) {
    throw new TypeError('PluginMeta.name must be a non-empty string (<= 120 chars).');
  }
  const version = raw.version ?? '1.0.0';
  if (typeof version !== 'string' || version.trim().length === 0 || version.length > 40) {
    throw new TypeError('PluginMeta.version must be a non-empty string (<= 40 chars).');
  }
  const description = raw.description ?? '';
  if (typeof description !== 'string' || description.length > 600) {
    throw new TypeError('PluginMeta.description must be a string (<= 600 chars).');
  }
  const default_enabled = raw.default_enabled === undefined ? true : Boolean(raw.default_enabled);
  const origin = raw.origin ?? 'builtin';
  if (!PLUGIN_ORIGINS.includes(origin)) {
    throw new TypeError(`Unsupported PluginMeta.origin: ${String(origin)}`);
  }
  const config_schema = raw.config_schema === undefined ? {} : raw.config_schema;
  if (!isPlainObject(config_schema)) {
    throw new TypeError('PluginMeta.config_schema must be an object.');
  }
  return Object.freeze({
    id,
    domain,
    name: name.trim(),
    version: version.trim(),
    description,
    default_enabled,
    requires: ensureStringList(raw.requires, 'PluginMeta.requires'),
    capabilities: ensureStringList(raw.capabilities, 'PluginMeta.capabilities'),
    config_schema: Object.freeze(deepClone(config_schema)),
    origin,
  });
}

function makeHealth(entry) {
  const status = entry.status;
  if (!PLUGIN_HEALTH_STATUSES.includes(status)) {
    throw new TypeError(`Invalid PluginHealth status: ${String(status)}`);
  }
  return Object.freeze({
    plugin_id: entry.plugin_id,
    domain: entry.domain,
    enabled: Boolean(entry.enabled),
    status,
    reason: typeof entry.reason === 'string' ? entry.reason : '',
    last_error: entry.last_error ?? null,
    checked_at: typeof entry.checked_at === 'number' && Number.isFinite(entry.checked_at)
      ? entry.checked_at
      : Date.now() / 1000,
  });
}

function resolvePluginMeta(plugin) {
  if (!plugin || typeof plugin !== 'object') {
    throw new TypeError('Plugin must be an object exposing .meta or .manifest.');
  }
  if (plugin.meta !== undefined) return validatePluginMeta(plugin.meta);
  if (plugin.manifest !== undefined) {
    const raw = typeof plugin.manifest?.toPluginMeta === 'function'
      ? plugin.manifest.toPluginMeta()
      : plugin.manifest;
    return validatePluginMeta(raw);
  }
  throw new TypeError('Plugin object must expose .meta or .manifest.');
}

function runWithTimeout(task, timeoutMs) {
  if (timeoutMs === null || timeoutMs === undefined || timeoutMs <= 0) {
    return task();
  }
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`exceeded ${timeoutMs}ms`);
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
    timer.unref?.();
  });
  return Promise.race([Promise.resolve().then(task), timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
}

export class PluginRegistry {
  #store;
  #storeKey;
  #trackGrants;
  #plugins = new Map();
  #metas = new Map();
  #health = new Map();
  #isolatedHealthIds = new Set();
  #liveGrants = new Map();
  #memoryState = { enabled_overrides: {}, plugin_configs: {}, generations: {} };

  constructor(domain, { store = null, trackGrants = false } = {}) {
    if (!PLUGIN_DOMAINS.includes(domain)) {
      throw new TypeError(`Unsupported plugin domain: ${String(domain)}`);
    }
    this.domain = domain;
    this.#store = store;
    this.#storeKey = `plugin_registry_state:${domain}`;
    this.#trackGrants = domain === 'im_channel' || Boolean(trackGrants);
  }

  #loadState() {
    const raw = this.#store ? this.#store.get(this.#storeKey) : this.#memoryState;
    if (!isPlainObject(raw)) {
      return { enabled_overrides: {}, plugin_configs: {}, generations: {} };
    }
    const enabled_overrides = {};
    if (isPlainObject(raw.enabled_overrides)) {
      for (const [key, val] of Object.entries(raw.enabled_overrides)) {
        enabled_overrides[key] = Boolean(val);
      }
    }
    const plugin_configs = {};
    if (isPlainObject(raw.plugin_configs)) {
      for (const [key, val] of Object.entries(raw.plugin_configs)) {
        if (isPlainObject(val)) plugin_configs[key] = deepClone(val);
      }
    }
    const generations = {};
    if (isPlainObject(raw.generations)) {
      for (const [key, val] of Object.entries(raw.generations)) {
        if (Number.isSafeInteger(val) && val >= 0) generations[key] = val;
      }
    }
    return { enabled_overrides, plugin_configs, generations };
  }

  #saveState(state) {
    const normalized = {
      enabled_overrides: { ...state.enabled_overrides },
      plugin_configs: deepClone(state.plugin_configs),
      ...(Object.keys(state.generations).length > 0 ? { generations: { ...state.generations } } : {}),
    };
    if (this.#store) {
      this.#store.set(this.#storeKey, normalized);
    } else {
      this.#memoryState = {
        enabled_overrides: normalized.enabled_overrides,
        plugin_configs: normalized.plugin_configs,
        generations: normalized.generations ?? {},
      };
    }
  }

  #invalidateGrants(pluginId, state = null) {
    if (!this.#trackGrants) return;
    const lease=this.#liveGrants.get(pluginId);
    if(lease){this.#liveGrants.delete(pluginId);lease.controller.abort();}
    const current = state ?? this.#loadState();
    current.generations[pluginId] = (current.generations[pluginId] ?? 0) + 1;
    if (!state) this.#saveState(current);
  }

  /** Monotonic grant generation; increments on disable, replace, config change, or unregister. */
  generation(pluginId) {
    return this.#loadState().generations[pluginId] ?? 0;
  }

  /** Presenters can retain one read-only signal across many frames; the same
   * permission-generation transitions revoke it without per-frame registry work. */
  liveGrant(pluginId) {
    if(!this.#trackGrants||!this.isEnabled(pluginId))return null;
    if(!this.#liveGrants.has(pluginId)){
      const controller=new AbortController();
      this.#liveGrants.set(pluginId,{controller,token:Object.freeze({generation:this.generation(pluginId),signal:controller.signal})});
    }
    return this.#liveGrants.get(pluginId).token;
  }

  revokeLiveGrants() {
    for(const id of [...this.#liveGrants.keys()])this.#invalidateGrants(id);
  }

  register(plugin, { replace = false, origin = null } = {}) {
    let meta = resolvePluginMeta(plugin);
    if (origin !== null && meta.origin === 'builtin' && origin !== 'builtin') {
      meta = validatePluginMeta({ ...meta, origin });
    }
    if (meta.domain !== this.domain) {
      throw new TypeError(`Plugin "${meta.id}" domain "${meta.domain}" does not match registry "${this.domain}".`);
    }
    const existed = this.#plugins.has(meta.id);
    if (existed && !replace) {
      throw new Error(`Duplicate plugin: ${meta.id}`);
    }
    if (existed) this.#invalidateGrants(meta.id);
    this.#plugins.set(meta.id, plugin);
    this.#metas.set(meta.id, meta);
    this.#isolatedHealthIds.delete(meta.id);
    const enabled = this.isEnabled(meta.id);
    this.#health.set(meta.id, makeHealth({
      plugin_id: meta.id,
      domain: this.domain,
      enabled,
      status: enabled ? 'ready' : 'disabled',
      reason: enabled ? '' : 'disabled',
    }));
    return meta;
  }

  unregister(pluginId) {
    const removed = this.#plugins.delete(pluginId);
    this.#metas.delete(pluginId);
    this.#health.delete(pluginId);
    this.#isolatedHealthIds.delete(pluginId);
    if (removed) this.#invalidateGrants(pluginId);
    return removed;
  }

  get(pluginId) {
    return this.#plugins.get(pluginId) ?? null;
  }

  getMeta(pluginId) {
    return this.#metas.get(pluginId) ?? null;
  }

  listMeta() {
    return [...this.#metas.values()];
  }

  isEnabled(pluginId) {
    const meta = this.#metas.get(pluginId);
    if (!meta) return false;
    const overrides = this.#loadState().enabled_overrides;
    if (Object.hasOwn(overrides, pluginId)) return Boolean(overrides[pluginId]);
    return Boolean(meta.default_enabled);
  }

  setEnabled(pluginId, enabled) {
    if (!this.#plugins.has(pluginId)) {
      throw new Error(`Unknown plugin: ${pluginId}`);
    }
    const state = this.#loadState();
    const flag = Boolean(enabled);
    if (!flag) this.#invalidateGrants(pluginId, state);
    state.enabled_overrides[pluginId] = flag;
    this.#saveState(state);
    this.#isolatedHealthIds.delete(pluginId);
    const prev = this.#health.get(pluginId);
    if (!flag) {
      this.#health.set(pluginId, makeHealth({
        plugin_id: pluginId,
        domain: this.domain,
        enabled: false,
        status: 'disabled',
        reason: 'disabled',
        last_error: prev?.last_error ?? null,
      }));
    } else if (!prev || prev.status === 'disabled') {
      this.#health.set(pluginId, makeHealth({
        plugin_id: pluginId,
        domain: this.domain,
        enabled: true,
        status: 'ready',
      }));
    } else {
      this.#health.set(pluginId, makeHealth({ ...prev, enabled: true, checked_at: Date.now() / 1000 }));
    }
    return flag;
  }

  getConfig(pluginId) {
    return deepClone(this.#loadState().plugin_configs[pluginId] ?? {});
  }

  setConfig(pluginId, config) {
    if (!this.#plugins.has(pluginId)) {
      throw new Error(`Unknown plugin: ${pluginId}`);
    }
    if (!isPlainObject(config)) {
      throw new TypeError('Plugin config must be an object.');
    }
    const state = this.#loadState();
    const saved = deepClone(config);
    if (!stableEquals(state.plugin_configs[pluginId] ?? {}, saved)) {
      this.#invalidateGrants(pluginId, state);
    }
    state.plugin_configs[pluginId] = saved;
    this.#saveState(state);
    return deepClone(saved);
  }

  enabledPlugins() {
    const active = [];
    for (const [id, plugin] of this.#plugins) {
      if (this.isEnabled(id)) active.push(plugin);
    }
    return active;
  }

  recordHealth(pluginId, status, { reason = '', last_error = null, enabled = null, checked_at = null } = {}) {
    const entry = makeHealth({
      plugin_id: pluginId,
      domain: this.domain,
      enabled: enabled === null ? this.isEnabled(pluginId) : enabled,
      status,
      reason,
      last_error,
      checked_at: checked_at ?? Date.now() / 1000,
    });
    this.#health.set(pluginId, entry);
    if (status === 'degraded' || status === 'error') {
      this.#isolatedHealthIds.add(pluginId);
    } else {
      this.#isolatedHealthIds.delete(pluginId);
    }
    return entry;
  }

  #inspectHealth(pluginId, plugin) {
    const enabled = this.isEnabled(pluginId);
    const recorded = this.#health.get(pluginId);
    if (this.#isolatedHealthIds.has(pluginId) && recorded) {
      return makeHealth({ ...recorded, enabled });
    }
    if (!enabled) {
      return makeHealth({
        plugin_id: pluginId,
        domain: this.domain,
        enabled: false,
        status: 'disabled',
        reason: 'disabled',
        last_error: recorded?.last_error ?? null,
      });
    }
    if (typeof plugin.health === 'function') {
      try {
        const reported = plugin.health();
        return makeHealth({
          ...reported,
          plugin_id: pluginId,
          domain: this.domain,
          enabled,
        });
      } catch (error) {
        return makeHealth({
          plugin_id: pluginId,
          domain: this.domain,
          enabled,
          status: 'error',
          reason: 'health_check_failed',
          last_error: errorText(error),
        });
      }
    }
    if (recorded) return makeHealth({ ...recorded, enabled });
    return makeHealth({ plugin_id: pluginId, domain: this.domain, enabled, status: 'ready' });
  }

  listHealth() {
    const results = [];
    const seen = new Set();
    for (const [id, plugin] of this.#plugins) {
      seen.add(id);
      results.push(this.#inspectHealth(id, plugin));
    }
    for (const [id, entry] of this.#health) {
      if (!seen.has(id)) results.push(entry);
    }
    return results;
  }

  #markSuccess(pluginId) {
    if (!this.#plugins.has(pluginId)) return;
    const enabled = this.isEnabled(pluginId);
    this.recordHealth(pluginId, enabled ? 'ready' : 'disabled', {
      reason: enabled ? '' : 'disabled',
      last_error: null,
      enabled,
    });
  }

  runIsolated(pluginId, fn, args = [], { markSuccess = true } = {}) {
    try {
      const result = fn(...args);
      if (markSuccess) this.#markSuccess(pluginId);
      return Object.freeze({ ok: true, result, error: null });
    } catch (error) {
      const detail = errorText(error);
      const reason = error instanceof Error ? error.name : 'Error';
      this.recordHealth(pluginId, 'degraded', { reason, last_error: detail });
      return Object.freeze({ ok: false, result: null, error: detail });
    }
  }

  async arunIsolated(pluginId, fn, args = [], { timeoutMs = 30000, markSuccess = true } = {}) {
    try {
      const result = await runWithTimeout(() => fn(...args), timeoutMs);
      if (markSuccess) this.#markSuccess(pluginId);
      return Object.freeze({ ok: true, result, error: null });
    } catch (error) {
      const detail = errorText(error);
      const isTimeout = error instanceof Error && error.name === 'TimeoutError';
      const reason = isTimeout ? 'timeout' : (error instanceof Error ? error.name : 'Error');
      this.recordHealth(pluginId, 'degraded', { reason, last_error: detail });
      return Object.freeze({ ok: false, result: null, error: detail });
    }
  }
}

export class PluginHub {
  #registries = new Map();

  #bind(domain,registry) {
    const previous=this.#registries.get(domain);
    if(previous instanceof PluginRegistry&&previous!==registry)previous.revokeLiveGrants();
    this.#registries.set(domain,registry);
  }

  registerRegistry(domain, registry) {
    if (!(registry instanceof PluginRegistry) || registry.domain !== domain) {
      throw new TypeError(`Registry domain "${registry?.domain}" does not match "${domain}".`);
    }
    this.#bind(domain, registry);
    return this;
  }

  registerAdapter(domain, adapter) {
    if (!PLUGIN_DOMAINS.includes(domain)) {
      throw new TypeError(`Unsupported plugin domain: ${String(domain)}`);
    }
    if (adapter?.domain !== undefined && adapter.domain !== domain) {
      throw new TypeError(`Adapter domain "${adapter.domain}" does not match "${domain}".`);
    }
    for (const method of ['listMeta', 'listHealth', 'setEnabled', 'setConfig']) {
      if (typeof adapter?.[method] !== 'function') {
        throw new TypeError(`PluginRegistryAdapter missing required method: ${method}.`);
      }
    }
    this.#bind(domain, adapter);
    return this;
  }

  domains() {
    return [...this.#registries.keys()];
  }

  getRegistry(domain) {
    return this.#registries.get(domain) ?? null;
  }

  #require(domain) {
    const entry = this.#registries.get(domain);
    if (!entry) throw new Error(`Unregistered plugin domain: ${domain}`);
    return entry;
  }

  listAllMeta(domain = null) {
    if (domain !== null) {
      const entry = this.#registries.get(domain);
      return entry ? [...entry.listMeta()] : [];
    }
    const items = [];
    for (const entry of this.#registries.values()) items.push(...entry.listMeta());
    return items;
  }

  listAllHealth(domain = null) {
    if (domain !== null) {
      const entry = this.#registries.get(domain);
      return entry ? [...entry.listHealth()] : [];
    }
    const items = [];
    for (const entry of this.#registries.values()) items.push(...entry.listHealth());
    return items;
  }

  setEnabled(domain, pluginId, enabled) {
    return this.#require(domain).setEnabled(pluginId, enabled);
  }

  setConfig(domain, pluginId, config) {
    return this.#require(domain).setConfig(pluginId, config);
  }
}
