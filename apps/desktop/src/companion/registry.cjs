function registry(domain) {
  const plugins = new Map();
  return {
    register(plugin) {
      if (plugin?.domain !== domain || plugin.apiVersion !== 1 || !plugin.id ||
          typeof plugin.execute !== 'function' || plugins.has(plugin.id)) {
        throw new TypeError('Invalid ' + domain + ' plugin');
      }
      plugins.set(plugin.id, plugin);
    },
    get(id) { return plugins.get(id); },
    values() { return plugins.values(); },
  };
}

async function runIsolated(plugin, input, report) {
  try {
    const result = await plugin.execute(input);
    report(plugin.id, 'healthy');
    return result;
  } catch {
    report(plugin.id, 'degraded');
    return undefined;
  }
}

module.exports = { registry, runIsolated };
