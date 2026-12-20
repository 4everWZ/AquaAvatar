import assert from 'node:assert/strict';
import test from 'node:test';
import { PluginHub, PluginRegistry, validatePluginMeta } from './plugin_hub.mjs';

function makePlugin(id, domain, extra = {}) {
  return {
    meta: {
      id,
      domain,
      name: `Plugin ${id}`,
      version: '1.0.0',
      capabilities: ['test'],
      ...extra.meta,
    },
    ...extra.methods,
  };
}

test('validatePluginMeta enforces canonical ID and domain', () => {
  const meta = validatePluginMeta({ id: 'tg_owner', domain: 'im_channel', name: 'Telegram Owner' });
  assert.equal(Object.isFrozen(meta), true);
  assert.equal(meta.origin, 'builtin');
  assert.equal(meta.default_enabled, true);
  assert.throws(() => validatePluginMeta({ id: 'Bad-ID!', domain: 'im_channel', name: 'Bad' }), TypeError);
  assert.throws(() => validatePluginMeta({ id: 'ok_id', domain: 'unknown_domain', name: 'Bad' }), TypeError);
});

test('PluginRegistry bumps grant generation on disable, config change, replace, and unregister', () => {
  const mem = new Map();
  const store = { get: k => mem.get(k), set: (k, v) => mem.set(k, v) };
  const reg = new PluginRegistry('im_channel', { store, trackGrants: true });

  reg.register(makePlugin('qq_onebot', 'im_channel'));
  assert.equal(reg.generation('qq_onebot'), 0);

  reg.setEnabled('qq_onebot', false);
  assert.equal(reg.generation('qq_onebot'), 1);
  assert.equal(reg.isEnabled('qq_onebot'), false);

  reg.setEnabled('qq_onebot', true);
  assert.equal(reg.generation('qq_onebot'), 1);

  reg.setConfig('qq_onebot', { allow: ['123'] });
  assert.equal(reg.generation('qq_onebot'), 2);
  // Setting identical config does not bump generation.
  reg.setConfig('qq_onebot', { allow: ['123'] });
  assert.equal(reg.generation('qq_onebot'), 2);

  reg.register(makePlugin('qq_onebot', 'im_channel', { meta: { version: '2.0.0' } }), { replace: true });
  assert.equal(reg.generation('qq_onebot'), 3);

  assert.equal(reg.unregister('qq_onebot'), true);
  assert.equal(reg.generation('qq_onebot'), 4);
});

test('runIsolated and arunIsolated degrade failing/timed-out plugins without affecting siblings', async () => {
  const reg = new PluginRegistry('care');
  reg.register(makePlugin('healthy_care', 'care'));
  reg.register(makePlugin('flaky_care', 'care'));
  reg.register(makePlugin('slow_care', 'care'));

  const ok = reg.runIsolated('healthy_care', () => 42);
  assert.deepEqual(ok, { ok: true, result: 42, error: null });

  const fail = reg.runIsolated('flaky_care', () => {
    throw new Error('boom');
  });
  assert.equal(fail.ok, false);
  assert.match(fail.error, /boom/);

  const timeout = await reg.arunIsolated(
    'slow_care',
    () => new Promise(resolve => setTimeout(resolve, 200)),
    [],
    { timeoutMs: 25 },
  );
  assert.equal(timeout.ok, false);
  assert.match(timeout.error, /TimeoutError/);

  const healthById = new Map(reg.listHealth().map(h => [h.plugin_id, h]));
  assert.equal(healthById.get('healthy_care').status, 'ready');
  assert.equal(healthById.get('flaky_care').status, 'degraded');
  assert.equal(healthById.get('slow_care').status, 'degraded');
  assert.equal(healthById.get('slow_care').reason, 'timeout');

  // Recovery on successful call.
  const recovered = reg.runIsolated('flaky_care', () => 'ok');
  assert.equal(recovered.ok, true);
  assert.equal(reg.listHealth().find(h => h.plugin_id === 'flaky_care').status, 'ready');
});

test('PluginHub aggregates multiple registries and adapters across domains', () => {
  const imReg = new PluginRegistry('im_channel', { trackGrants: true });
  imReg.register(makePlugin('telegram_bot', 'im_channel'));

  const adapter = {
    domain: 'voice',
    listMeta: () => [validatePluginMeta({ id: 'jetson_duplex', domain: 'voice', name: 'Jetson Duplex' })],
    listHealth: () => [{ plugin_id: 'jetson_duplex', domain: 'voice', enabled: true, status: 'ready', reason: '', last_error: null, checked_at: 0 }],
    setEnabled: (_id, flag) => flag,
    setConfig: (_id, cfg) => cfg,
  };

  const hub = new PluginHub();
  hub.registerRegistry('im_channel', imReg);
  hub.registerAdapter('voice', adapter);

  assert.deepEqual(hub.domains(), ['im_channel', 'voice']);
  assert.equal(hub.listAllMeta().length, 2);
  assert.equal(hub.listAllMeta('im_channel').length, 1);
  assert.equal(hub.listAllHealth().length, 2);

  hub.setEnabled('im_channel', 'telegram_bot', false);
  assert.equal(imReg.isEnabled('telegram_bot'), false);
  assert.equal(imReg.generation('telegram_bot'), 1);
  assert.throws(() => hub.setEnabled('care', 'missing', false), /Unregistered plugin domain/);
});
