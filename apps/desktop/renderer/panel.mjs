const api = window.aquaDesktop;
const $ = (id) => document.getElementById(id);
const list = $('pet-list');
let state;
let selected;
let tab = 'appearance';
let companion;
let companionRequest = 0;
const drafts = new Map();
const activity = new Map();
const pendingChats = new Set();
const memoryWarning = '系统安全存储不可用。本轮对话仅在当前会话保留。';
const portraits = new Map();

function paintPortrait(tile, form) {
  const path = portraits.get(form);
  if (tile.dataset.composite === path && tile.dataset.form === form) return;
  tile.dataset.form = form;
  tile.classList.toggle('mature', form === 'mature');
  if (!path) {
    delete tile.dataset.composite;
    tile.textContent = form === 'q' ? 'Q' : '成';
    return;
  }
  const image = document.createElement('img');
  image.alt = '';
  image.addEventListener('error', () => {
    if (tile.dataset.composite !== path) return;
    if (portraits.delete(form)) URL.revokeObjectURL(path);
    paintPortrait(tile, form);
  }, { once: true });
  image.src = path;
  tile.dataset.composite = path;
  tile.replaceChildren(image);
}

async function loadPortrait(form) {
  try {
    const response = await fetch(`/portraits/${form}.png`);
    if (!response.ok) return;
    portraits.set(form, URL.createObjectURL(await response.blob()));
    paintPortrait(document.querySelector(`[data-portrait="${form}"]`), form);
    if (state) paint();
  } catch { /* A fresh source checkout can render portrait lettering until local portraits are built. */ }
}

function showNotice(text = '', tone = 'warning') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
  $('notice').dataset.tone = tone;
}

async function request(action, payload) {
  const activeTarget = () => !payload?.id || payload.id === selected;
  try {
    const result = await api.request(action, payload);
    if (activeTarget()) {
      if (result?.ok === false) showNotice(result.message || '无法完成这个操作。');
      else showNotice(state?.warning);
    }
    return result;
  } catch {
    if (activeTarget()) showNotice('无法联系桌宠窗口。请重试。');
    return { ok: false };
  }
}

function makeListEntry(id) {
  const button = document.createElement('button');
  button.className = 'pet-item';
  button.dataset.id = id;
  const sign = document.createElement('span');
  sign.className = 'sign';
  sign.setAttribute('aria-hidden', 'true');
  const detail = document.createElement('span');
  const title = document.createElement('strong');
  title.textContent = `Aqua #${id}`;
  detail.append(title, document.createElement('small'));
  button.append(sign, detail);
  button.addEventListener('click', () => selectPet(id));
  return button;
}

function paintList() {
  const ids = new Set(state.pets.map(({ id }) => String(id)));
  for (const child of list.children) if (!ids.has(child.dataset.id)) child.remove();
  for (const pet of state.pets) {
    const button = list.querySelector(`[data-id="${pet.id}"]`) ?? list.appendChild(makeListEntry(pet.id));
    button.setAttribute('aria-current', pet.id === selected ? 'true' : 'false');
    paintPortrait(button.querySelector('.sign'), pet.form);
    button.querySelector('small').textContent = `${pet.form === 'q' ? 'Q 版' : '成熟版'} · ${pet.visible ? '显示中' : '已隐藏'}`;
  }
}

function paint() {
  const pet = state.pets.find(({ id }) => id === selected);
  $('count').textContent = `${state.pets.length} / 4`;
  $('add').disabled = state.pets.length >= 4;
  $('empty').hidden = Boolean(pet);
  $('detail').hidden = !pet;
  for (const key of ['overlay', 'pass-through', 'speech']) $(key).checked = state[key === 'pass-through' ? 'passThrough' : key];
  $('recovery').textContent = state.shortcut ? `${state.shortcut} 或托盘可恢复鼠标互动。` : '可从托盘恢复鼠标互动。';
  paintList();
  if (!pet) return;
  $('pet-title').textContent = `Aqua #${pet.id}`;
  paintPortrait($('pet-sign'), pet.form);
  const label = !pet.visible ? '已隐藏' : pet.status === 'loading' ? '正在加载立绘' : pet.status === 'error' ? '立绘加载失败' : pet.speaking ? '正在说话' : '显示中';
  $('pet-state').textContent = `${pet.form === 'q' ? 'Q 版' : '成熟版'} · ${label}`;
  $('visibility').textContent = pet.visible ? '隐藏' : '显示';
  $('visibility').dataset.next = String(!pet.visible);
  for (const radio of document.querySelectorAll('[name="form"]')) radio.checked = radio.value === pet.form;
  if (document.activeElement !== $('scale')) {
    $('scale').value = pet.scale;
    $('scale-value').value = `${pet.scale}%`;
  }
  $('muted').checked = pet.muted;
  $('react').disabled = !pet.visible || pet.status !== 'ready';
  $('say').disabled = $('react').disabled || !state.speech || pet.muted;
  $('retry').hidden = pet.status !== 'error';
}

function selectPet(id) {
  if (selected === id) return;
  selected = id;
  companion = undefined;
  $('perception-health').hidden = true;
  showNotice(state.warning);
  $('message').value = drafts.get(id) ?? '';
  $('messages').replaceChildren();
  updateActivity();
  paint();
  if (tab === 'companion') void loadCompanion();
}

function setTab(next) {
  tab = next;
  for (const name of ['appearance', 'companion']) {
    $(name).hidden = name !== tab;
    $(`tab-${name}`).setAttribute('aria-pressed', String(name === tab));
  }
  if (tab === 'companion') void loadCompanion();
}

function applySnapshot(value) {
  if (!Array.isArray(value?.pets)) return;
  state = value;
  if (!state.pets.some(({ id }) => id === selected)) {
    selectPet(state.pets[0]?.id);
  }
  paint();
  if (state.warning) showNotice(state.warning);
}

const forPet = (action, value) => request(action, { id: selected, value });
const forCompanion = (action, payload = {}) => request('companion', { id: selected, action, ...payload });

async function addPet() {
  const result = await request('add');
  if (result?.id) {
    applySnapshot(await api.request('get'));
    selectPet(result.id);
  }
}

function appendMessage(role, text) {
  if (!text) return;
  const node = document.createElement('p');
  node.className = role === 'user' ? 'message user' : 'message';
  const who = document.createElement('strong');
  who.textContent = role === 'user' ? '你' : companion?.roleName || 'Aqua';
  node.append(who, document.createTextNode(text));
  $('messages').append(node);
  if ($('messages').children.length > 100) $('messages').firstElementChild.remove();
  $('messages').scrollTop = $('messages').scrollHeight;
}

function updateActivity() {
  const labels = { thinking: '正在想', working: '正在处理', listening: '在听', speaking: '正在说话' };
  const needsGrant = companion?.mode === 'openai' && !companion.permissions.sending;
  $('activity').textContent = labels[activity.get(selected)] ?? '';
  $('chat').querySelector('button').disabled = !companion?.available || needsGrant || pendingChats.has(selected);
  $('remote-chat-hint').hidden = !needsGrant;
  $('cancel-chat').hidden = !pendingChats.has(selected);
}

function paintMode() {
  const mode = $('mode').value;
  const savedMode = companion?.mode;
  $('openai-settings').hidden = mode !== 'openai';
  $('studio-settings').hidden = mode !== 'studio';
  $('persona-settings').hidden = mode === 'studio';
  $('open-studio').hidden = mode !== 'studio' || savedMode !== 'studio';
  $('open-studio-browser').hidden = $('open-studio').hidden;
  $('chat-group').hidden = savedMode === 'studio';
  $('local-chat-hint').hidden = savedMode !== 'local';
  $('memory-label').textContent = savedMode === 'studio' ? '允许工坊保存本次感知' : '保留本实例的陪伴记录';
  $('memory-hint').hidden = savedMode === 'studio';
  $('perception-health').hidden = savedMode !== 'studio' || companion?.perceptionHealth !== 'degraded';
  $('share-desktop').hidden = savedMode !== 'studio';
  $('share-desktop').disabled = !['sensing', 'sending', 'memory'].every((key) => companion?.permissions?.[key]);
}

async function loadCompanion() {
  if (selected === undefined) return;
  const marker = ++companionRequest;
  $('connection').inert = true;
  const value = await forCompanion('get');
  if (marker !== companionRequest) return;
  $('connection').inert = false;
  if (!value || value.ok === false) return;
  companion = value;
  $('mode').value = companion.mode;
  $('endpoint').value = companion.endpoint;
  $('model').value = companion.model;
  $('studio-url').value = companion.studioUrl;
  $('role').value = companion.role;
  $('role-name').value = companion.roleName;
  $('persona').value = companion.persona;
  $('api-key').value = '';
  $('api-key').placeholder = companion.hasKey ? '已保存，可输入新密钥替换' : '按服务要求填写';
  $('remove-key').checked = false;
  $('remove-key').disabled = !companion.hasKey;
  for (const key of ['sensing', 'sending', 'memory']) $(`grant-${key}`).checked = companion.permissions[key];
  $('messages').replaceChildren();
  for (const { role, text } of companion.messages) appendMessage(role, text);
  if (companion.available === false) showNotice('陪伴服务尚未加载。');
  if (companion.memoryWarning) showNotice(memoryWarning);
  paintMode();
  updateActivity();
}

api.subscribe((event) => {
  if (event.type === 'state') applySnapshot(event.data);
  if (event.type === 'companion-activity') { activity.set(event.id, event.name); if (event.id === selected) updateActivity(); }
  if (event.type === 'companion-message' && event.id === selected && tab === 'companion') appendMessage(event.role, event.text);
  if (event.type === 'memory-unavailable' && event.id === selected) showNotice(memoryWarning);
});

for (const id of ['add', 'empty-add']) $(id).addEventListener('click', addPet);
for (const id of ['restore', 'quit']) $(id).addEventListener('click', () => void request(id));
for (const id of ['overlay', 'pass-through', 'speech']) $(id).addEventListener('change', () => void request(id, $(id).checked));
for (const id of ['react', 'say', 'remove', 'retry']) $(id).addEventListener('click', () => void forPet(id));
for (const id of ['appearance', 'companion']) $(`tab-${id}`).addEventListener('click', () => setTab(id));
for (const radio of document.querySelectorAll('[name="form"]')) radio.addEventListener('change', () => void forPet('form', radio.value));
$('visibility').addEventListener('click', () => void forPet('visible', $('visibility').dataset.next === 'true'));
$('muted').addEventListener('change', () => void forPet('muted', $('muted').checked));
$('scale').addEventListener('input', () => { $('scale-value').value = `${$('scale').value}%`; });
$('scale').addEventListener('change', () => void forPet('scale', $('scale').valueAsNumber));
$('mode').addEventListener('change', paintMode);
$('open-studio').addEventListener('click', () => void forCompanion('open-studio'));
$('open-studio-browser').addEventListener('click', () => void forCompanion('open-studio-browser'));
$('cancel-chat').addEventListener('click', () => void forCompanion('cancel'));
$('clear-history').addEventListener('click', async () => {
  const id = selected;
  const result = await forCompanion('clear-history');
  if (result?.ok && !result.cancelled && id === selected) await loadCompanion();
});
$('share-desktop').addEventListener('click', async () => {
  const id = selected;
  const result = await forCompanion('share-desktop');
  if (id === selected && result?.ok && !result.cancelled) showNotice('工坊已收到本次状态。', 'success');
});

$('connection').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = selected;
  $('save-link').disabled = true;
  const reply = await forCompanion('configure', {
    mode: $('mode').value, endpoint: $('endpoint').value, model: $('model').value,
    studioUrl: $('studio-url').value, apiKey: $('api-key').value, removeKey: $('remove-key').checked,
    role: $('role').value, roleName: $('role-name').value, persona: $('persona').value,
  });
  $('api-key').value = '';
  $('save-link').disabled = false;
  if (reply?.ok && id === selected) {
    await loadCompanion();
    if (!companion?.memoryWarning) showNotice('陪伴来源已保存。', 'success');
  }
});

for (const key of ['sensing', 'sending', 'memory']) {
  $(`grant-${key}`).addEventListener('change', async () => {
    const id = selected;
    await forCompanion('permissions', Object.fromEntries(['sensing', 'sending', 'memory'].map((name) => [name, $(`grant-${name}`).checked])));
    if (id === selected) await loadCompanion();
  });
}

$('message').addEventListener('input', () => drafts.set(selected, $('message').value));
$('chat').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = selected;
  const text = $('message').value.trim();
  if (!text || !companion?.available || $('chat').querySelector('button').disabled) return;
  pendingChats.add(id);
  updateActivity();
  const reply = await forCompanion('chat', { text });
  pendingChats.delete(id);
  if (reply?.ok && drafts.get(id)?.trim() === text) { drafts.delete(id); if (id === selected) $('message').value = ''; }
  if (id === selected) updateActivity();
});

applySnapshot(await api.request('get'));
for (const form of ['q', 'mature']) void loadPortrait(form);
