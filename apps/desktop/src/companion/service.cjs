const {
  MAX_MESSAGES, PERMISSIONS, CompanionError, normalizeMessages, normalizeNotes, normalizePermission, settings, text,
} = require('./config.cjs');
const { redact } = require('./providers.cjs');
const { runIsolated } = require('./registry.cjs');

const success = () => ({ ok: true });
const problem = message => ({ ok: false, message });
const cancelled = () => problem('本次对话已取消。');
const validId = id => Number.isSafeInteger(id) && id > 0;
const tail = messages => messages.slice(-MAX_MESSAGES);

function createService({ adapters, store, vault, emit, schedule, unschedule }) {
  const records = new Map();
  let closed = false;

  function isPresent(record) {
    return !closed && records.get(record.id) === record;
  }

  function notify(record, event) {
    if (!isPresent(record)) return;
    try { emit(record.id, event); } catch { /* A closed window cannot interrupt a service action. */ }
  }

  function rememberHealth(record, plugin, state) {
    if (isPresent(record)) record.health.set(plugin, state);
  }

  function recordFor(id) {
    let record = records.get(id);
    if (!record) {
      const config = store.load(id);
      record = {
        id, config, revision: 0, pending: null, saving: null, timers: new Set(), health: new Map(),
        messages: { local: [], openai: [] }, memory: {},
      };
      records.set(id, record);
    }
    return record;
  }

  function persist(record, next) {
    store.save(record.id, next);
    record.config = next;
  }

  async function get(record) {
    const { config } = record;
    const adapter = adapters.get(config.mode);
    const memory = await loadMemory(record, adapter?.memory, config);
    if (!isPresent(record)) return problem('桌宠实例已关闭。');
    if (record.config !== config) return get(record);
    return {
      available: true, mode: config.mode, endpoint: config.endpoint, model: config.model, studioUrl: config.studioUrl,
      roleName: config.roleName, persona: config.persona, role: config.role,
      hasKey: Boolean(config.credential),
      memoryWarning: memory?.warning === true,
      permissions: { ...config.grants[config.mode] },
      messages: (record.messages[adapter?.memory] ?? []).map(item => ({ ...item })),
      health: Object.fromEntries(record.health),
    };
  }

  const noMemory = () => ({ history: [], notes: [], warning: false });
  const memoryScope = (config, key) => JSON.stringify(key === 'local'
    ? [key, config.role, config.roleName, config.persona]
    : [key, config.role, config.roleName, config.persona, config.endpoint, config.model]);

  async function loadMemory(record, key, config) {
    if (!key || !config.grants[key].memory) return noMemory();
    const existing = record.memory[key];
    if (existing?.cipher === config.memory[key]) return existing;
    const memory = { ...noMemory(), cipher: config.memory[key], warning: false };
    try {
      if (!await vault.available()) throw new Error('Secure storage unavailable');
      if (memory.cipher) {
        const data = JSON.parse(await vault.unseal(memory.cipher));
        if (data.id !== record.id || data.scope !== memoryScope(config, key)) throw new Error('Invalid binding');
        memory.history = normalizeMessages(data.history);
        if (key === 'local') memory.notes = normalizeNotes(data.notes);
      }
    } catch {
      memory.warning = true;
    }
    if (isPresent(record) && record.config === config && !record.memory[key]) {
      if (!memory.warning) record.messages[key] = tail([...memory.history, ...record.messages[key]]);
      record.memory[key] = memory;
    }
    return memory;
  }

  function resetMemory(record, key) {
    delete record.memory[key];
    record.messages[key] = [];
  }

  function stopChat(record) {
    const current = record.pending;
    if (!current) return;
    record.pending = null;
    current.abort();
    notify(record, { type: 'activity', name: 'idle' });
  }

  function stopTimers(record, kind) {
    for (const timer of record.timers) {
      if (kind && timer.kind !== kind) continue;
      record.timers.delete(timer);
      unschedule(timer.handle);
    }
  }

  function completeTimer(record, timer) {
    if (!isPresent(record) || !record.timers.delete(timer)) return;
    const adapter = adapters.get(record.config.mode);
    if (adapter?.memory !== 'local') return;
    const message = { role: 'assistant', text: timer.label };
    record.messages.local = tail([...record.messages.local, message]);
    notify(record, { type: 'message', ...message });
    notify(record, { type: 'speak', text: timer.label });
  }

  function startTimer(record, { kind, minutes, label }) {
    if (kind === 'focus') stopTimers(record, kind);
    const timer = { kind, label };
    record.timers.add(timer);
    try {
      timer.handle = schedule(() => completeTimer(record, timer), minutes * 60_000);
      timer.handle?.unref?.();
    } catch (error) {
      record.timers.delete(timer);
      throw error;
    }
  }

  async function configure(record, payload) {
    const before = record.config;
    const { next, apiKey } = settings(before, payload);
    const token = ++record.revision;
    stopChat(record);
    record.saving = token;
    try {
      if (apiKey) next.credential = await vault.seal(JSON.stringify({ id: record.id, endpoint: next.endpoint, apiKey }));
      if (!isPresent(record) || token !== record.revision) return problem('设置已变更，请重新保存。');
      persist(record, next);
      if (next.endpoint !== before.endpoint || next.model !== before.model) resetMemory(record, 'openai');
      if (next.roleName !== before.roleName || next.persona !== before.persona || next.role !== before.role) {
        resetMemory(record, 'local');
        resetMemory(record, 'openai');
      }
      if (next.mode !== before.mode) stopTimers(record);
      return success();
    } finally {
      if (record.saving === token) record.saving = null;
    }
  }

  function changePermissions(record, payload) {
    const { config } = record;
    const { mode } = config;
    const current = config.grants[mode];
    const updated = normalizePermission({ ...current, ...payload }, mode);
    const changed = PERMISSIONS.filter(key => current[key] !== updated[key]);
    if (!changed.length) return success();

    record.revision++;
    record.saving = null;
    stopChat(record);
    const next = { ...config, grants: { ...config.grants, [mode]: updated } };
    const adapter = adapters.get(mode);
    const key = adapter?.memory;
    if (key && current.memory && !updated.memory) {
      next.memory = { ...config.memory, [key]: '' };
    }
    // Keep withdrawn permissions inactive in this process even if the disk
    // fails. New grants only take effect after their settings were written.
    const withdrawn = changed.filter(name => !updated[name]);
    if (withdrawn.length) {
      const reduced = { ...current };
      for (const name of withdrawn) reduced[name] = false;
      record.config = { ...next, grants: { ...config.grants, [mode]: reduced } };
      if (key && withdrawn.includes('memory')) resetMemory(record, key);
    }
    persist(record, next);
    if (key && changed.includes('memory')) delete record.memory[key];
    return success();
  }

  function clearHistory(record) {
    const { config } = record;
    const key = adapters.get(config.mode)?.memory;
    if (!key) return problem('工坊的对话与记忆由工坊窗口管理。');
    record.revision++;
    record.saving = null;
    stopChat(record);
    persist(record, { ...config, memory: { ...config.memory, [key]: '' } });
    resetMemory(record, key);
    return success();
  }

  function forget(id) {
    const record = records.get(id);
    if (record) {
      records.delete(id);
      stopChat(record);
      stopTimers(record);
    }
    store.forget(id);
    return success();
  }

  async function open(record) {
    const config = record.config;
    const plugin = adapters.get(config.mode);
    if (record.saving !== null || plugin?.action !== 'open') return problem('请先保存有效的工坊地址。');
    const revision = record.revision;
    const opened = await runIsolated(plugin, { id: record.id, config }, (id, state) => rememberHealth(record, id, state));
    return opened && isPresent(record) && revision === record.revision
      ? success() : problem('无法打开当前实例的工坊窗口。');
  }

  async function saveMemory(record, key, config, memory, turn, note, active) {
    const next = {
      history: tail([...memory.history, ...turn]),
      notes: note ? normalizeNotes([...new Set([...memory.notes, note])]) : memory.notes,
    };
    try {
      if (memory.warning) throw new Error('Secure storage unavailable');
      const cipher = await vault.seal(JSON.stringify({ id: record.id, scope: memoryScope(config, key), ...next }));
      if (!active()) return;
      persist(record, { ...config, memory: { ...config.memory, [key]: cipher } });
      record.memory[key] = { ...next, cipher, warning: false };
    } catch {
      if (!active()) return;
      record.memory[key] = { ...next, cipher: config.memory[key], warning: true };
      notify(record, { type: 'memory-unavailable' });
    }
  }

  async function readCredential(record, config) {
    if (!config.credential) return '';
    try {
      const { id, endpoint, apiKey } = JSON.parse(await vault.unseal(config.credential));
      if (id !== record.id || endpoint !== config.endpoint || !apiKey || /[^\x21-\x7E]/.test(apiKey)) throw new Error('Invalid binding');
      return apiKey;
    } catch {
      throw new CompanionError('无法读取该实例的服务密钥，请重新配置。');
    }
  }

  async function chat(record, payload) {
    const request = text(payload.text, 2000);
    if (!request) return problem('请输入要说的话。');
    const { config } = record;
    const plugin = adapters.get(config.mode);
    if (plugin?.action !== 'chat') return problem('请在工坊窗口中对话。');
    const permissions = config.grants[config.mode];
    if (plugin.asksToSend && !permissions.sending) return problem('请先允许向已选服务发送内容。');
    if (record.pending || record.saving !== null) return problem('正在处理当前实例的设置或对话。');

    const pending = new AbortController();
    record.pending = pending;
    const active = () => isPresent(record) && record.pending === pending && !pending.signal.aborted;
    const report = (id, state) => { if (active()) rememberHealth(record, id, state); };
    notify(record, { type: 'activity', name: 'thinking' });
    try {
      const secret = plugin.asksToSend ? await readCredential(record, config) : '';
      if (!active()) return cancelled();
      const message = { role: 'user', text: redact(request, secret) };
      const key = plugin.memory;
      const memory = await loadMemory(record, key, config);
      if (!active()) return cancelled();
      const result = await runIsolated(plugin, {
        chat: message.text, config, permissions, secret, signal: pending.signal, report, notes: memory.notes,
        history: memory.warning ? [] : memory.history,
      }, report);
      if (!active()) return cancelled();
      if (!result?.reply) return problem(plugin.asksToSend ? '陪伴服务暂时不可用，请检查设置或稍后重试。' : '本地陪伴暂时无法回答。');
      if (result.timer && record.timers.size >= 8) {
        const replacesFocus = result.timer.kind === 'focus' && [...record.timers].some(timer => timer.kind === 'focus');
        if (!replacesFocus) return problem('最多可以同时设置 8 个计时。');
      }
      const answer = { role: 'assistant', text: result.reply };
      const turn = [message, answer];
      if (permissions.memory) {
        await saveMemory(record, key, config, memory, turn, result.note, active);
        if (!active()) return cancelled();
      }
      if (result.cancelTimers) stopTimers(record);
      if (result.timer) startTimer(record, result.timer);
      record.messages[key] = tail([...record.messages[key], ...turn]);
      for (const item of turn) notify(record, { type: 'message', ...item });
      record.pending = null;
      notify(record, { type: 'activity', name: 'idle' });
      notify(record, { type: 'speak', text: answer.text });
      return success();
    } finally {
      if (record.pending === pending) {
        record.pending = null;
        if (!pending.signal.aborted) notify(record, { type: 'activity', name: 'idle' });
      }
    }
  }

  async function dispatch(id, action, payload = {}) {
    if (closed) return problem('陪伴服务已关闭。');
    if (!validId(id)) return problem('桌宠实例无效。');
    if (!payload || typeof payload !== 'object') return problem('陪伴设置无效。');
    try {
      if (action === 'forget') return forget(id);
      const record = recordFor(id);
      switch (action) {
        case 'get': return await get(record);
        case 'configure': return await configure(record, payload);
        case 'permissions': return changePermissions(record, payload);
        case 'clear-history': return clearHistory(record);
        case 'cancel': stopChat(record); return success();
        case 'chat': return await chat(record, payload);
        case 'open-studio': return await open(record);
        default: return problem('不支持的陪伴操作。');
      }
    } catch (error) {
      return problem(error instanceof CompanionError ? error.message : '暂时无法完成陪伴操作。');
    }
  }

  function dispose() {
    if (closed) return;
    closed = true;
    for (const record of records.values()) {
      stopChat(record);
      stopTimers(record);
    }
    records.clear();
  }

  return { dispatch, dispose };
}

module.exports = { createService };
