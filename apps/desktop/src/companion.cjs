const { registerCompanionAdapters, registerCompanionSkills } = require('./companion/providers.cjs');
const { registry } = require('./companion/registry.cjs');
const { createService } = require('./companion/service.cjs');
const { makeStore, makeVault } = require('./companion/store.cjs');

function createCompanion({
  storeDir, safeStorage, emit = () => {}, openStudio,
  fetchImpl = globalThis.fetch, timeoutMs = 18_000,
  schedule = setTimeout, unschedule = clearTimeout,
}) {
  const adapters = registry('companion-adapter');
  const skills = registry('companion-skill');
  registerCompanionSkills(skills);
  registerCompanionAdapters(adapters, skills, { fetchImpl, timeoutMs, openStudio });
  return createService({ adapters, store: makeStore(storeDir), vault: makeVault(safeStorage), emit, schedule, unschedule });
}

module.exports = { createCompanion };
