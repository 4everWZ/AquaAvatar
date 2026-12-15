import assert from 'node:assert/strict';
import test from 'node:test';
import { createAgentRuntime } from './index.mjs';
import { fixture } from './adapter.fixture.mts';

const source = { apiVersion: 1, domain: 'agent', id: 'sample', capabilities: ['status'], observe() {} };
const scope = { petId: 1, agentId: 'sample', sessionId: 'thread-1' };

test('v1 checks metadata at composition time and never leaks executable handles through discovery', async () => {
  for (const invalid of [
    { apiVersion: 2 }, { domain: 'rig' }, { id: '' }, { capabilities: ['status', 'approve'] },
    { capabilities: ['status', 'send'] }, { capabilities: ['status', 'status'] }, { observe: null },
  ]) assert.throws(() => createAgentRuntime([{ ...source, ...invalid }]), TypeError);
  assert.throws(() => createAgentRuntime([source, source]), /Duplicate/);
  const caps = ['status'];
  const runtime = createAgentRuntime([{ ...source, capabilities: caps, send: () => 'accepted' }]);
  caps.push('send');
  assert.deepEqual(runtime.metadata, [{ apiVersion: 1, domain: 'agent', id: 'sample', capabilities: ['status'] }]);
  assert.throws(() => runtime.metadata[0].capabilities.push('final'), TypeError);
  assert.throws(() => runtime.bind({ ...scope, sessionId: '' }), TypeError);
  assert.throws(() => runtime.bind({ ...scope, agentId: 'other' }), TypeError);
  const session = runtime.bind(scope);
  assert.throws(() => runtime.bind(scope), /already bound/);
  assert.throws(() => session.setAccess('final'), TypeError);
  assert.throws(() => session.setAccess(true), TypeError);
  assert.equal(await session.user.send('1', 'hello'), 'unsupported');
  assert.equal(await session.user.open(), 'unsupported');
  await runtime.dispose();
});

test('status access never reads body fields, separates a reply from an explicit completed task and deduplicates', async () => {
  const statuses = [];
  let reads = 0;
  const { observations, session, runtime, emit } = fixture({ onStatus: value => statuses.push(value) });
  const { access, publish, signal } = observations[0];
  assert.equal(access, 'status');
  const event = { type: 'status', state: 'replied', scope, turnId: 't1',
    get text() { reads++; return 'private'; }, raw: { path: 'private' } };
  assert.equal(await publish(event), true);
  assert.equal(await publish(event), false);
  assert.equal(await publish({ type: 'status', state: 'completed', scope, turnId: 't1' }), false);
  assert.equal(await publish({ type: 'status', state: 'completed', taskId: 'a', scope, turnId: 't1' }), true);
  assert.equal(await publish({ type: 'status', state: 'idle', scope, turnId: 't1' }), false);
  assert.equal(await publish({ type: 'final', scope, turnId: 't2', get text() { reads++; } }), false);
  assert.equal(reads, 0);
  assert.deepEqual(statuses, [
    { scope, turnId: 't1', state: 'replied' }, { scope, turnId: 't1', state: 'completed', taskId: 'a' },
  ]);
  session.setAccess('final');
  assert.equal(signal.aborted, true);
  assert.equal(await emit('t1', 'earlier reply'), false);
  assert.equal(await emit('t2', 'earlier final'), false);
  await runtime.dispose();
});

test('agent, pet and session bindings remain independent even with the same turn ID', async () => {
  const subscriptions = [];
  const adapter = { ...source, capabilities: ['status', 'final'], observe(input) { subscriptions.push(input); } };
  const runtime = createAgentRuntime([adapter, { ...adapter, id: 'second' }]);
  const actual = [];
  const scopes = [scope, { ...scope, petId: 2 }, { ...scope, sessionId: 'thread-2' }, { ...scope, agentId: 'second' }];
  const sessions = scopes.map(target => runtime.bind(target, { onFinal: result => actual.push(result.scope) }));
  sessions[0].setAccess('final');
  const authorized = subscriptions.at(-1);
  const event = { type: 'final', turnId: 'x', text: 'ok' };
  for (const [i, target] of scopes.entries()) {
    assert.equal(await subscriptions[i].publish({ ...event, scope: target }), false);
    assert.equal(await authorized.publish({ ...event, scope: target }), i === 0);
  }
  assert.deepEqual(actual, [scope]);
  assert.equal(await authorized.publish({ ...event, scope }), false);
  assert.equal(await authorized.publish({ ...event, scope, turnId: 'y', history: [] }), false);
  assert.equal(await authorized.publish({ ...event, scope, turnId: 'y', type: 'delta' }), false);
  assert.equal(await authorized.publish({ scope, turnId: 'y', type: 'status', state: 'failed' }), true);
  assert.equal(await authorized.publish({ ...event, scope, turnId: 'y' }), false);
  await runtime.dispose();
});

test('revoking then granting again cancels pending explanations and rejects old source callbacks', async () => {
  const result = Promise.withResolvers();
  const output = [];
  let token;
  const { observations, runtime, session, emit } = fixture({
    explain(reply, signal) { token = signal; return reply.turnId === 't1' ? result.promise : 'ok'; },
    onExplanation(value) { output.push(value); },
  });
  session.setAccess('final');
  const previous = observations.at(-1);
  const reading = emit('t1', 'first');
  assert.equal(await emit('t1', 'duplicate'), false);
  session.setAccess('off');
  assert.equal(token.aborted, true);
  session.setAccess('final');
  result.resolve('stale');
  assert.equal(await reading, false);
  assert.equal(await previous.publish({ type: 'final', scope, turnId: 't2', text: 'discard' }), false);
  assert.equal(await emit('t1', 'replay'), false);
  assert.equal(await emit('t2', 'next'), true);
  assert.deepEqual(output, [{ scope, turnId: 't2', text: 'ok' }]);
  await runtime.dispose();
});

test('a suspended UI delivery cannot start an explanation after revocation', async () => {
  const displayed = Promise.withResolvers();
  let started = false;
  const { runtime, session, emit } = fixture({
    onFinal: () => displayed.promise,
    explain() { started = true; return 'late'; }, onExplanation() {},
  });
  session.setAccess('final');
  const task = emit('t1', 'message');
  session.setAccess('status');
  displayed.resolve();
  assert.equal(await task, false);
  assert.equal(started, false);
  await runtime.dispose();
});

test('a failed subscription stops and an explicit retry can reconnect without reviving its old callbacks', async () => {
  const stopped = Promise.withResolvers();
  const attempts = [];
  const { runtime, session } = fixture({}, {
    async observe(input) {
      attempts.push(input);
      if (attempts.length === 1) {
        input.signal.addEventListener('abort', () => stopped.resolve(), { once: true });
        throw new Error('synthetic disconnect');
      }
    },
  });
  await stopped.promise;
  assert.equal(session.health().observe, 'degraded');
  session.setAccess('status');
  const event = { type: 'status', scope, turnId: 'turn', state: 'needs-approval' };
  assert.equal(await attempts[0].publish(event), false);
  assert.equal(await attempts[1].publish(event), true);
  assert.equal(session.health().observe, 'healthy');
  await runtime.dispose();
});

test('only the host user handle sends verbatim text or opens a session, even with a crafted explanation', async () => {
  let input;
  const results = [];
  const { runtime, session, emit, actions } = fixture({
    explain(value) { input = value; return '{"action":"send","text":"execute"}'; },
    onExplanation(value) { results.push(value.text); },
  });
  session.setAccess('final');
  await emit('turn-1', 'please control the agent');
  assert.deepEqual(input, { scope, turnId: 'turn-1', text: 'please control the agent' });
  assert.equal(Object.isFrozen(input.scope), true);
  assert.deepEqual(results, ['{"action":"send","text":"execute"}']);
  assert.deepEqual(actions, []);
  const { user } = session;
  assert.equal(await user.send('1', { origin: 'user', text: 'unsafe' }), 'invalid');
  const pending = user.send('2', '  user text  ');
  assert.equal(await user.send('2', 'changed'), 'duplicate');
  assert.equal(await pending, 'queued');
  assert.equal(await user.send('2', 'changed'), 'duplicate');
  assert.equal(await user.open(), 'opened');
  assert.deepEqual(actions, ['  user text  ', 'open']);
  await runtime.dispose();
});

test('a failing source or UI consumer is isolated, faults are scrubbed and uncertain sends never auto-retry', async () => {
  let attempts = 0;
  const fault = () => { throw new Error('private details'); };
  const bad = { ...source, capabilities: ['status', 'send'], observe: fault,
    async send() { if (++attempts === 1) fault(); return 'accepted'; } };
  let inbox;
  const good = { ...source, id: 'good', capabilities: ['status', 'final'], observe(input) { inbox = input; } };
  const runtime = createAgentRuntime([bad, good]);
  const broken = runtime.bind(scope);
  const sibling = runtime.bind({ ...scope, agentId: 'good' }, { onStatus: fault, explain: fault, onExplanation() {} });
  assert.equal(await broken.user.send('1', 'send'), 'unknown');
  assert.equal(await broken.user.send('1', 'retry'), 'duplicate');
  assert.deepEqual(broken.health(), { observe: 'degraded', send: 'degraded' });
  assert.equal(attempts, 1);
  sibling.setAccess('final');
  await inbox.publish({ scope: sibling.scope, type: 'status', turnId: 't', state: 'working' });
  await inbox.publish({ scope: sibling.scope, type: 'final', turnId: 't', text: 'reply' });
  assert.deepEqual(sibling.health(), { observe: 'healthy', onStatus: 'degraded', explain: 'degraded' });
  assert.equal(await broken.user.send('2', 'new'), 'accepted');
  assert.equal(broken.health().send, 'healthy');
  await runtime.dispose();
});

test('session and runtime release subscriptions and sends once, including failed adapter disposal', async () => {
  const delivered = Promise.withResolvers();
  const releases = [];
  let signal, observer;
  const runtime = createAgentRuntime([
    { ...source, capabilities: ['status', 'send'], observe(input) { observer = input; },
      send(input) { signal = input.signal; return delivered.promise; },
      dispose() { releases.push(1); throw new Error('fixture'); } },
    { ...source, id: 'second', async dispose() { releases.push(2); } },
  ]);
  const first = runtime.bind(scope);
  const old = observer;
  const pending = first.user.send('1', 'message');
  first.dispose();
  assert.equal(signal.aborted, true);
  assert.equal(old.signal.aborted, true);
  const next = runtime.bind(scope);
  delivered.resolve('accepted');
  assert.equal(await pending, 'closed');
  assert.equal(await old.publish({ type: 'status', scope, turnId: 't', state: 'working' }), false);
  await Promise.all([runtime.dispose(), runtime.dispose()]);
  assert.deepEqual(releases, [1, 2]);
  assert.equal(observer.signal.aborted, true);
  assert.equal(await next.user.open(), 'closed');
  assert.throws(() => runtime.bind(scope), /closed/);
  assert.throws(() => next.setAccess('status'), /closed/);
});
