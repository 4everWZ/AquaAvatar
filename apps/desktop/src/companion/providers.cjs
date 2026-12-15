const { compatibleTarget, studioAddress, text } = require('./config.cjs');
const { runIsolated } = require('./registry.cjs');

const MAX_RESPONSE = 96 * 1024;
const TEXTS = {
  companion: { instructions: '用自然、简短的中文陪用户聊几句。' },
  focus: { instructions: '陪用户做专注计划，优先给一个可以马上开始的步骤。' },
  memo: { instructions: '帮用户把想法和下一步整理成简短清楚的笔记。' },
};

async function boundedJson(response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('Invalid provider response');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let json = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE) throw new Error('Oversized provider response');
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function systemMessage({ roleName, role, persona }) {
  const rolePrompt = '你是桌宠「' + roleName + '」。' + TEXTS[role].instructions;
  return persona ? rolePrompt + '\n角色说明：' + persona : rolePrompt;
}

function redact(value, credential) {
  return credential ? value.replaceAll(credential, '[密钥已隐去]') : value;
}

function makeCompatibilityProvider(fetchImpl, timeoutMs) {
  return {
    id: 'openai', domain: 'companion-adapter', apiVersion: 1,
    action: 'chat', asksToSend: true, memory: 'openai',
    async execute({ config, chat, signal, secret, history }) {
      const endpoint = compatibleTarget(config.endpoint);
      const headers = { 'content-type': 'application/json', accept: 'application/json' };
      if (secret) headers.authorization = 'Bearer ' + secret;
      const clean = value => redact(value, secret);
      const messages = [{ role: 'system', content: clean(systemMessage(config)) }];
      for (const message of history.slice(-14)) messages.push({ role: message.role, content: clean(message.text) });
      messages.push({ role: 'user', content: clean(chat) });
      signal.throwIfAborted();
      const response = await fetchImpl(endpoint, {
        method: 'POST', headers, credentials: 'omit', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        body: JSON.stringify({ model: config.model, messages, stream: false }),
      });
      const payload = await boundedJson(response);
      const reply = text(clean(text(payload?.choices?.[0]?.message?.content, MAX_RESPONSE)), 4000);
      if (!reply) throw new Error('Empty provider response');
      return { reply };
    },
  };
}

const skill = (id, execute) => ({ id, domain: 'companion-skill', apiVersion: 1, execute });

function registerCompanionSkills(skills) {
  skills.register(skill('focus-timer', ({ chat }) => {
    const match = chat.match(/^(?:\/专注|\/focus|专注)\s*(\d+)(?:\s*(?:分钟|min))?\s*[。！!]?$/i);
    if (!match) return;
    const minutes = Number(match[1]);
    if (minutes < 1 || minutes > 180) return { reply: '专注时间可以设为 1 到 180 分钟。' };
    return { reply: '开始专注 ' + minutes + ' 分钟，我到时叫你。', timer: { kind: 'focus', minutes, label: '专注时间到啦。要不要伸个懒腰？' } };
  }));
  skills.register(skill('reminder', ({ chat }) => {
    const match = chat.match(/^(?:\/提醒|\/remind)\s+(\d+)\s+(.+)$/i) ??
      chat.match(/^(\d+)\s*分钟后提醒我\s*(.+)$/);
    if (!match) return;
    const minutes = Number(match[1]);
    const label = text(match[2], 120);
    if (minutes < 1 || minutes > 1440 || !label) return { reply: '请给我 1 到 1440 分钟的等待时间，以及要提醒的事。' };
    return { reply: minutes + ' 分钟后提醒你「' + label + '」。', timer: { kind: 'reminder', minutes, label: '时间到啦。记得「' + label + '」。' } };
  }));
  skills.register(skill('cancel-local-timers', ({ chat }) => {
    if (/^(取消提醒|取消专注|\/取消|\/cancel)[。！!]?$/i.test(chat)) {
      return { reply: '好的，当前提醒与专注计时已经取消。', cancelTimers: true };
    }
  }));
  skills.register(skill('opt-in-memory', ({ chat, notes, permissions }) => {
    const note = chat.match(/^(?:\/记住|\/remember|记住)[ ：:，,]*\s*(.+)$/i);
    if (note) {
      if (!permissions.memory) return { reply: '如果你希望我下次还记得，请先在授权里开启本实例的陪伴记录。' };
      const remembered = text(note[1], 250);
      return { reply: '我记住了「' + remembered + '」。', note: remembered };
    }
    if (/^(?:你记得什么|你记住了什么|\/记忆|\/memory)[？?]?$/i.test(chat)) {
      return { reply: permissions.memory && notes.length ? '我记得这些\n' + notes.map(item => '• ' + item).join('\n') : '我还没有保存你的笔记。' };
    }
  }));
  skills.register(skill('greetings', ({ chat, config }) => {
    if (/^(你好|嗨|早安|晚安|hello|hi)[！!。～~\s]*$/i.test(chat)) {
      const name = '我是' + config.roleName + '。';
      if (chat.startsWith('晚安')) return { reply: '晚安。今天辛苦了，好好休息。' };
      if (config.role === 'focus') return { reply: '你好，' + name + '想先专注几分钟？可以直接告诉我。' };
      if (config.role === 'memo') return { reply: '你好，' + name + '有什么要记下来的事？' };
      return { reply: '你好，' + name + '今天过得怎么样？' };
    }
    if (/摸摸|抱抱|谢谢|喜欢你|累了|好累/.test(chat)) {
      return { reply: /累/.test(chat) ? '辛苦啦。先歇一会儿，我陪你。' : '收到啦。我也陪着你。' };
    }
  }));
}

function registerCompanionAdapters(adapters, skills, { fetchImpl, timeoutMs, openStudio }) {
  adapters.register({
    id: 'local', domain: 'companion-adapter', apiVersion: 1, action: 'chat', memory: 'local',
    async execute(input) {
      for (const plugin of skills.values()) {
        const matched = await runIsolated(plugin, input, input.report);
        if (matched) return matched;
        if (input.signal.aborted) return undefined;
      }
      if (input.config.role === 'focus') return { reply: '想从哪件小事开始？说「专注 25 分钟」，我来帮你计时。' };
      if (input.config.role === 'memo') return { reply: '有件事想留到下次吗？打开记录后，可以发「记住」加上那件事。' };
      return { reply: '我在。想休息一下，还是想让我帮你计时或记件事？' };
    },
  });
  adapters.register(makeCompatibilityProvider(fetchImpl, timeoutMs));
  adapters.register({
    id: 'studio', domain: 'companion-adapter', apiVersion: 1, action: 'open',
    async execute({ config, id }) {
      await openStudio(id, studioAddress(config.studioUrl));
      return true;
    },
  });
}

module.exports = { redact, registerCompanionAdapters, registerCompanionSkills };
