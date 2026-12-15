import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import test from 'node:test';
import companion from '../src/companion.cjs';

const { createCompanion } = companion;
const tempRoot = fileURLToPath(new URL('../../../tmp/', import.meta.url));
const key = 'fixture-key-743e';
const privateNote = '只留给第一只桌宠的测试备忘';

function fakeSafeStorage(enabled = true) {
  const mask = buffer => Buffer.from(buffer.map(byte => byte ^ 0x93));
  return {
    async isAsyncEncryptionAvailable() { return enabled; },
    async encryptStringAsync(value) { return mask(Buffer.from(value, 'utf8')); },
    async decryptStringAsync(value) { return { result: mask(value).toString('utf8') }; },
  };
}

async function setup(t, options = {}) {
  await mkdir(tempRoot, { recursive: true });
  const storeDir = await mkdtemp(join(tempRoot, 'head-companion-test-'));
  const events = [];
  const config = {
    storeDir, emit: (id, event) => events.push({ id, ...event }),
    safeStorage: fakeSafeStorage(), ...options,
  };
  let current;
  const start = () => {
    current?.dispose();
    current = createCompanion(config);
    return current.dispatch;
  };
  t.after(async () => {
    current?.dispose();
    await rm(storeDir, { recursive: true, force: true });
  });
  return { call: start(), start, events, storeDir };
}

async function fixtureServer(t, route) {
  const listener = createServer((request, response) => {
    void route(request, response).catch(() => response.destroy());
  });
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    listener.closeAllConnections();
    await new Promise(resolve => listener.close(resolve));
  });
  return 'http://127.0.0.1:' + listener.address().port;
}

async function requestJson(request) {
  const pieces = [];
  for await (const chunk of request) pieces.push(chunk);
  return JSON.parse(Buffer.concat(pieces));
}

function complete(response, content) {
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify({ choices: [{ message: { content } }] }));
}

test('local roles, per-pet history, encryption and memory revocation survive a restart', async t => {
  const { call, start, storeDir } = await setup(t);
  await call(1, 'configure', { mode: 'local', roleName: '阿鱼', role: 'memo' });
  await call(2, 'configure', { mode: 'local', roleName: '小鲸', role: 'focus' });
  assert.equal((await call(1, 'get')).permissions.memory, false);
  await call(1, 'chat', { text: '临时聊天内容' });
  await call(1, 'permissions', { memory: true });
  await call(1, 'chat', { text: '记住 ' + privateNote });
  await call(2, 'chat', { text: '你好' });
  assert.match((await call(2, 'get')).messages.at(-1).text, /小鲸.*专注/);
  const raw = await readFile(join(storeDir, 'instance-1.json'), 'utf8');
  assert.ok(JSON.parse(raw).memory.local);
  assert.doesNotMatch(raw, /临时聊天内容|只留给第一只桌宠/);
  const restarted = start();
  assert.deepEqual((await restarted(2, 'get')).messages, []);
  const saved = await restarted(1, 'get');
  assert.equal(saved.role, 'memo');
  assert.equal(saved.messages.length, 2);
  assert.match(saved.messages[1].text, /只留给第一只桌宠/);
  await restarted(1, 'chat', { text: '你记得什么' });
  assert.match((await restarted(1, 'get')).messages.at(-1).text, /只留给第一只桌宠/);
  assert.deepEqual(await restarted(1, 'permissions', { memory: false }), { ok: true });
  assert.deepEqual((await start()(1, 'get')).messages, []);
  assert.equal(JSON.parse(await readFile(join(storeDir, 'instance-1.json'), 'utf8')).memory.local, '');
});

test('timer events are isolated and cancel or forget invalidates scheduled callbacks', async t => {
  const queue = [];
  const { call, events } = await setup(t, {
    schedule(callback, delay) { queue.push({ callback, delay }); return queue.length - 1; },
    unschedule() {},
  });
  await call(1, 'chat', { text: '专注 25 分钟' });
  await call(2, 'chat', { text: '5 分钟后提醒我喝水' });
  assert.deepEqual(queue.map(item => item.delay), [1_500_000, 300_000]);
  await call(1, 'chat', { text: '取消专注' });
  const count = events.length;
  queue[0].callback();
  queue[1].callback();
  assert.deepEqual(events.slice(count).map(item => item.id), [2, 2]);
  assert.match(events.at(-1).text, /喝水/);
  await call(2, 'chat', { text: '/提醒 10 出门' });
  await call(2, 'forget');
  assert.deepEqual((await call(2, 'get')).messages, []);
  const before = events.length;
  queue[2].callback();
  assert.equal(events.length, before);
});

test('unavailable secure storage preserves usable chat with a warning and rejects key persistence', async t => {
  const { call, start, storeDir, events } = await setup(t, { safeStorage: fakeSafeStorage(false) });
  assert.deepEqual(await call(1, 'permissions', { memory: true }), { ok: true });
  assert.equal((await call(1, 'get')).memoryWarning, true);
  assert.deepEqual(await call(1, 'chat', { text: '记住 ' + privateNote }), { ok: true });
  assert.ok(events.some(event => event.type === 'memory-unavailable'));
  assert.match((await call(1, 'get')).messages.at(-1).text, /只留给第一只桌宠/);
  assert.doesNotMatch(await readFile(join(storeDir, 'instance-1.json'), 'utf8'), /只留给第一只桌宠/);
  assert.deepEqual((await start()(1, 'get')).messages, []);
  const blocked = await start()(1, 'configure', { mode: 'openai', endpoint: 'http://127.0.0.1:8888/v1', model: 'test', apiKey: key });
  assert.equal(blocked.ok, false);
  assert.doesNotMatch(JSON.stringify(blocked), /fixture-key/);
});

test('loopback requests require a target grant and use only the active instance role and scoped history', async t => {
  const requests = [];
  const base = await fixtureServer(t, async (request, response) => {
    requests.push({ path: request.url, auth: request.headers.authorization, body: await requestJson(request) });
    complete(response, '你好，我收到合成消息了。' + key);
  });
  const { call, start, storeDir, events } = await setup(t);
  const config = { mode: 'openai', endpoint: base + '/v1', model: 'fixture-model', apiKey: key };
  assert.equal((await call(1, 'configure', { ...config, roleName: '测试角色甲' })).ok, true);
  assert.equal((await call(2, 'configure', { ...config, roleName: '测试角色乙' })).ok, true);
  assert.equal((await call(1, 'chat', { text: '未授权' })).ok, false);
  assert.equal(requests.length, 0);
  await call(1, 'permissions', { sending: true, memory: true });
  assert.equal((await call(2, 'chat', { text: '另一只未授权' })).ok, false);

  await call(1, 'chat', { text: '甲的第一句话' });
  assert.equal(requests[0].path, '/v1/chat/completions');
  assert.equal(requests[0].auth, 'Bearer ' + key);
  assert.equal(requests[0].body.model, 'fixture-model');
  assert.match(requests[0].body.messages[0].content, /测试角色甲/);
  assert.doesNotMatch(JSON.stringify(requests[0].body), /测试角色乙|fixture-key/);
  assert.doesNotMatch(JSON.stringify(events), /fixture-key/);
  assert.equal((await call(1, 'get')).hasKey, true);
  assert.doesNotMatch(JSON.stringify(await call(1, 'get')), /fixture-key/);
  const raw = await readFile(join(storeDir, 'instance-1.json'), 'utf8');
  assert.ok(JSON.parse(raw).credential);
  assert.doesNotMatch(raw, /fixture-key|甲的第一句话|合成消息/);

  const restarted = start();
  await restarted(1, 'chat', { text: '甲的第二句话' });
  assert.match(JSON.stringify(requests[1].body), /甲的第一句话/);
  await restarted(1, 'configure', { ...config, apiKey: '', roleName: '新角色' });
  await restarted(1, 'chat', { text: '新角色消息' });
  assert.doesNotMatch(JSON.stringify(requests[2].body), /甲的第一句话|甲的第二句话|测试角色甲/);
  await restarted(1, 'configure', { ...config, endpoint: base + '/different/v1', apiKey: '' });
  const snapshot = await restarted(1, 'get');
  assert.equal(snapshot.hasKey, false);
  assert.equal(snapshot.permissions.sending, false);
  assert.deepEqual(snapshot.messages, []);
  assert.equal((await restarted(1, 'chat', { text: '换地址后未授权' })).ok, false);
  assert.equal(requests.length, 3);
});

test('invalid destinations and redirects never forward the key and errors stay sanitized', async t => {
  const paths = [];
  const base = await fixtureServer(t, async (request, response) => {
    paths.push(request.url);
    await requestJson(request);
    response.writeHead(307, { Location: '/redirect-trap' });
    response.end('upstream synthetic secret');
  });
  const { call, events } = await setup(t);
  for (const endpoint of ['http://example.com/v1', 'https://name:private@example.com/v1', base + '/v1?key=private']) {
    assert.equal((await call(1, 'configure', { mode: 'openai', endpoint, model: 'fixture', apiKey: key })).ok, false);
  }
  assert.deepEqual(paths, []);
  await call(1, 'configure', { mode: 'openai', endpoint: base, model: 'fixture', apiKey: key });
  await call(1, 'permissions', { sending: true });
  const result = await call(1, 'chat', { text: '跳转测试' });
  assert.equal(result.ok, false);
  assert.deepEqual(paths, ['/v1/chat/completions']);
  assert.doesNotMatch(JSON.stringify({ result, events }), /fixture-key|upstream synthetic secret|redirect-trap/);
});

test('revoking permission aborts a live loopback request with no stale assistant event', async t => {
  const requested = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const base = await fixtureServer(t, async (request, response) => {
    response.on('close', disconnected.resolve);
    await requestJson(request);
    requested.resolve();
  });
  const { call, events } = await setup(t);
  await call(1, 'configure', { mode: 'openai', endpoint: base, model: 'test' });
  await call(1, 'permissions', { sending: true });
  const turn = call(1, 'chat', { text: 'pending' });
  await requested.promise;
  await call(1, 'permissions', { sending: false });
  assert.deepEqual(await turn, { ok: false, message: '本次对话已取消。' });
  await Promise.race([
    disconnected.promise,
    new Promise((_, reject) => { const errorTimer = setTimeout(() => reject(new Error('socket did not abort')), 1500); errorTimer.unref(); }),
  ]);
  assert.ok(!events.some(event => event.type === 'message' || event.type === 'speak'));
  assert.deepEqual((await call(1, 'get')).messages, []);
});

test('late network completion cannot recreate forgotten state or emit in a new instance record', async t => {
  const received = Promise.withResolvers();
  const response = Promise.withResolvers();
  const { call, events, storeDir } = await setup(t, {
    fetchImpl(_url, options) {
      received.resolve(options.signal);
      return response.promise;
    },
  });
  await call(1, 'configure', { mode: 'openai', endpoint: 'https://example.invalid/v1', model: 'fixture', apiKey: key });
  await call(1, 'permissions', { sending: true, memory: true });
  const pending = call(1, 'chat', { text: '等待中的对话' });
  const signal = await received.promise;
  assert.deepEqual(await call(1, 'forget'), { ok: true });
  assert.equal(signal.aborted, true);
  await assert.rejects(readFile(join(storeDir, 'instance-1.json')), { code: 'ENOENT' });
  await call(1, 'configure', { mode: 'local', roleName: '新实例' });
  const before = events.length;
  response.resolve(Response.json({ choices: [{ message: { content: '不应显示' } }] }));
  assert.equal((await pending).ok, false);
  assert.equal(events.length, before);
  const state = await call(1, 'get');
  assert.equal(state.roleName, '新实例');
  assert.equal(state.hasKey, false);
  assert.deepEqual(state.messages, []);
});

test('Studio hands off only a validated URL and pet id and never reuses local conversation', async t => {
  const opened = [];
  const { call, events } = await setup(t, { openStudio: async (...args) => opened.push(args) });
  await call(1, 'chat', { text: '你好' });
  const studioUrl = 'http://localhost:12345/studio/';
  await call(1, 'configure', { mode: 'studio', studioUrl });
  assert.deepEqual((await call(1, 'get')).messages, []);
  const before = events.length;
  assert.deepEqual(await call(1, 'open-studio'), { ok: true });
  assert.deepEqual(opened, [[1, studioUrl]]);
  assert.equal((await call(1, 'chat', { text: '工坊外部消息' })).ok, false);
  assert.equal(events.length, before);
});
