import {
  app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage,
  powerMonitor, protocol, safeStorage, screen, session, shell, Tray,
} from 'electron';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ORIGIN, CONTENT_POLICY, PANEL_URL, PET_URL, locateBundleRequest } from './src/bundle.mjs';
import { newPet, makeBounds, readState, saveState, scaleValue, MAX_PETS, RECOVERY_SHORTCUT, SIZE } from './src/state.mjs';
import { makeSpeechQueue } from './src/speech.mjs';
import { makeStudioWindows } from './src/studio.mjs';
import { studioBase } from './src/studio-url.mjs';
import { createCompanion } from './src/companion.cjs';
import { wireDesktopPerception } from './src/desktop-perception.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const portable = !process.defaultApp;
const project = portable ? here : resolve(here, '../..');
const profileDir = process.env.AQUA_DESKTOP_VERIFY_DIR;
const benchmarkMode = profileDir && process.env.AQUA_DESKTOP_VERIFY_PERF;
const resourceTiers = benchmarkMode === 'resources' ? [1, 2, 4] : benchmarkMode === 'resources-one' ? [1] : null;
const reuseBoundForms = portable || Boolean(resourceTiers);
const resources = {
  renderer: join(here, 'renderer'), project,
  art: join(project, portable ? 'rig-assets' : '.local/p1/v1'),
  portraits: join(project, portable ? 'portraits' : '.local/desktop-portraits'),
};
const ACTIVE_NAMES = new Set(['idle', 'thinking', 'speaking', 'working', 'listening', 'success']);
const pets = new Map();
const status = new Map();
const sharingRevisions = new Map();
const winOptions = {
  preload: join(here, 'preload.cjs'), backgroundThrottling: !profileDir, contextIsolation: true,
  sandbox: true, nodeIntegration: false, webviewTag: false, devTools: false,
};
let state, stateFile, panel, tray, warning, shortcut, companion, studio, perception, speechDeadline;
let passThrough = false;
let locked = false;
let screenLocked = false;
let lockRevision = 0;
let quitting = false;
let stateDirty = false;
let moveWrite;

app.setName('Aqua Avatar');
app.enableSandbox();
if (profileDir) app.setPath('userData', resolve(profileDir));
protocol.registerSchemesAsPrivileged([{ scheme: 'aqua', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

const speech = makeSpeechQueue({
  start(job) {
    send(pets.get(job.id), { type: 'speech', ...job });
    clearTimeout(speechDeadline);
    speechDeadline = setTimeout(() => stopSpeech(job), 35000);
  },
  stop: stopSpeech,
  onChange: broadcast,
});

function stopSpeech(job) {
  clearTimeout(speechDeadline);
  send(pets.get(job.id), { type: 'stop-speech', token: job.token });
  if (!quitting) speechDeadline = setTimeout(() => speech.finish(job.id, job.token), 600);
}

function send(win, data) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop:update', data);
}

function snapshot() {
  return {
    ...state, passThrough, shortcut: shortcut ? 'Ctrl+Alt+Shift+A' : '', warning,
    pets: state.pets.map((pet) => ({
      ...pet, status: status.get(pet.id) ?? 'loading', speaking: speech.current() === pet.id,
    })),
  };
}

function petSnapshot(pet) {
  return { ...pet, passThrough, rendering: pet.visible && !locked, speaking: speech.current() === pet.id,
    reuseBoundForms, verify: Boolean(profileDir) };
}

function broadcast() {
  if (quitting || !state) return;
  send(panel, { type: 'state', data: snapshot() });
  for (const pet of state.pets) send(pets.get(pet.id), { type: 'state', data: petSnapshot(pet) });
}

function persist() {
  clearTimeout(moveWrite);
  moveWrite = undefined;
  if (!stateDirty) return;
  try {
    saveState(stateFile, state);
    stateDirty = false;
    warning = '';
  } catch {
    warning = '无法写入设置。当前窗口仍可继续使用。';
  }
}

function commit({ save = true } = {}) {
  if (save) {
    stateDirty = true;
    persist();
  }
  refreshTray();
  broadcast();
}

function lockWindowNavigation(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-frame-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

async function serve(request) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  try {
    const target = locateBundleRequest(request.url, resources);
    if (!target) return new Response(null, { status: 404 });
    return new Response(await readFile(target.file), { headers: {
      'Content-Type': target.mime,
      'Content-Security-Policy': CONTENT_POLICY,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function trayIcon() {
  const size = 32;
  const bitmap = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - 15.5, y - 15.5);
      const offset = (y * size + x) * 4;
      const tail = y > 8 && y < 23 && Math.abs(x - 15.5) < (y > 17 ? 24 - y : 10 - (y - 12) ** 2 / 8);
      bitmap[offset] = tail ? 255 : 128;
      bitmap[offset + 1] = tail ? 246 : 69;
      bitmap[offset + 2] = tail ? 220 : 35;
      bitmap[offset + 3] = Math.round(255 * Math.max(0, Math.min(1, 15.6 - distance)));
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width: size, height: size });
}

function showPanel() {
  if (panel && !panel.isDestroyed()) {
    if (!profileDir) { panel.show(); panel.focus(); }
    return panel;
  }
  panel = new BrowserWindow({
    title: 'Aqua Avatar · 桌宠管理', width: 1000, height: 730, minWidth: 620, minHeight: 510,
    autoHideMenuBar: true, show: false, backgroundColor: '#10212a', icon: trayIcon(),
    webPreferences: winOptions,
  });
  lockWindowNavigation(panel);
  panel.once('closed', () => { panel = undefined; });
  panel.once('ready-to-show', () => { if (!profileDir && !quitting) panel?.show(); });
  void panel.loadURL(PANEL_URL).catch(() => {});
  return panel;
}

function boundsFor(pet) {
  const area = pet.position ? screen.getDisplayMatching({ ...pet.position, ...SIZE }).workArea : screen.getPrimaryDisplay().workArea;
  const index = state.pets.findIndex(({ id }) => id === pet.id);
  return makeBounds(pet, area, Math.max(0, index) * 66);
}

function syncPet(pet, { adjustBounds = false } = {}) {
  const win = pets.get(pet.id);
  if (!win || win.isDestroyed()) return;
  if (adjustBounds) win.setBounds(boundsFor(pet));
  const loaded = win.webContents.getURL() === PET_URL;
  const readyToShow = loaded && status.has(pet.id) && status.get(pet.id) !== 'loading';
  if (benchmarkMode) {
    if (resourceTiers && (!pet.visible || locked)) win.hide();
    else if ((resourceTiers ? readyToShow : loaded) && !win.isVisible()) win.showInactive();
    send(win, { type: 'state', data: petSnapshot(pet) });
    return;
  }
  win.setAlwaysOnTop(state.overlay);
  win.setIgnoreMouseEvents(passThrough || Boolean(profileDir));
  if (locked || !pet.visible) win.hide();
  else if (readyToShow && !win.isVisible()) win.showInactive();
  send(win, { type: 'state', data: petSnapshot(pet) });
}

function makePetWindow(pet) {
  const bounds = boundsFor(pet);
  const win = new BrowserWindow({
    ...bounds, frame: false, thickFrame: false, transparent: true,
    backgroundColor: '#00000000', hasShadow: false, skipTaskbar: true, resizable: false,
    fullscreenable: false, minimizable: false, maximizable: false, show: false,
    opacity: profileDir ? 0 : 1, focusable: !profileDir,
    webPreferences: benchmarkMode
      ? { ...winOptions, offscreen: { deviceScaleFactor: screen.getDisplayMatching(bounds).scaleFactor } }
      : winOptions,
  });
  if (benchmarkMode) {
    win.setIgnoreMouseEvents(true);
    win.webContents.setFrameRate(60);
    win.webContents.startPainting();
  }
  pets.set(pet.id, win);
  lockWindowNavigation(win);
  if (profileDir) {
    win.webContents.on('console-message', (event) => {
      if (event.level === 'error' || event.level === 'warning') console.error(event.message);
    });
  }
  win.on('close', (event) => {
    if (quitting || !state.pets.includes(pet)) return;
    event.preventDefault();
    changePet(pet, 'visible', false);
  });
  win.once('closed', () => { if (pets.get(pet.id) === win) pets.delete(pet.id); });
  win.on('move', () => {
    if (quitting || !state.pets.includes(pet)) return;
    const [x, y] = win.getPosition();
    pet.position = { x, y };
    stateDirty = true;
    clearTimeout(moveWrite);
    moveWrite = setTimeout(() => { persist(); broadcast(); }, 300);
  });
  win.webContents.on('context-menu', () => popupPetMenu(pet, win));
  win.webContents.on('render-process-gone', () => {
    if (quitting || !state.pets.includes(pet)) return;
    status.set(pet.id, 'error');
    speech.clear(pet.id);
    win.hide();
    broadcast();
  });
  win.once('ready-to-show', () => syncPet(pet));
  if (benchmarkMode) win.webContents.once('did-finish-load', () => syncPet(pet));
  void win.loadURL(PET_URL).catch(() => { status.set(pet.id, 'error'); broadcast(); });
  return win;
}

function changePet(pet, key, value) {
  if (key === 'form' && pet.form !== value) status.set(pet.id, 'loading');
  pet[key] = value;
  if ((key === 'visible' && !value) || (key === 'muted' && value)) speech.clear(pet.id);
  syncPet(pet, { adjustBounds: key === 'scale' });
  commit();
}

function addPet() {
  if (state.pets.length >= MAX_PETS || state.nextId >= Number.MAX_SAFE_INTEGER) return;
  const pet = newPet(state.nextId++, state.pets.some(({ form }) => form === 'q') ? 'mature' : 'q');
  state.pets.push(pet);
  makePetWindow(pet);
  commit();
  return pet.id;
}

async function removePet(pet, confirmedForBenchmark = false) {
  const result = confirmedForBenchmark ? { response: 1 } : await dialog.showMessageBox(panel ?? pets.get(pet.id), {
    type: 'question', title: '移除桌宠', message: `移除 Aqua #${pet.id}？`, detail: '此实例的独立设置与陪伴记录会被清除。',
    buttons: ['取消', '移除'], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (result.response !== 1 || !state.pets.includes(pet)) return false;
  invalidateSharing(pet.id);
  const forgotten = await companion.dispatch(pet.id, 'forget');
  if (forgotten?.ok === false) throw new Error(forgotten.message);
  speech.clear(pet.id);
  studio.close(pet.id);
  status.delete(pet.id);
  sharingRevisions.delete(pet.id);
  state.pets = state.pets.filter(({ id }) => id !== pet.id);
  pets.get(pet.id)?.close();
  commit();
  return true;
}

function restoreAll() {
  passThrough = false;
  for (const pet of state.pets) {
    pet.visible = true;
    syncPet(pet, { adjustBounds: true });
  }
  commit();
}

function setPassThrough(value) {
  passThrough = value;
  for (const pet of state.pets) syncPet(pet);
  commit({ save: false });
}

function setOverlay(value) {
  state.overlay = value;
  for (const pet of state.pets) syncPet(pet);
  commit();
}

function react(pet, name) {
  send(pets.get(pet.id), { type: 'react', name });
}

function say(pet, text) {
  if (!pet.visible || pet.muted || !state.speech || locked || status.get(pet.id) !== 'ready') return false;
  return speech.add(pet.id, text);
}

function popupPetMenu(pet, win) {
  Menu.buildFromTemplate([
    { label: pet.form === 'q' ? '切换到成熟版' : '切换到 Q 版', click: () => changePet(pet, 'form', pet.form === 'q' ? 'mature' : 'q') },
    { label: '摸摸', click: () => react(pet, 'pet') },
    { label: '大小', submenu: [60, 80, 100, 120, 140, 160].map((scale) => ({
      label: `${scale}%`, type: 'radio', checked: pet.scale === scale, click: () => changePet(pet, 'scale', scale),
    })) },
    { label: '隐藏这只桌宠', click: () => changePet(pet, 'visible', false) },
    { type: 'separator' },
    { label: '打开桌宠管理', click: showPanel },
  ]).popup({ window: win });
}

function refreshTray() {
  if (!tray) return;
  tray.setToolTip(`Aqua Avatar · ${state.pets.filter(({ visible }) => visible).length} 只桌宠${passThrough ? ' · 鼠标穿透' : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开桌宠管理', click: showPanel },
    { label: '添加桌宠', enabled: state.pets.length < MAX_PETS, click: addPet },
    { label: '恢复显示和鼠标互动', click: restoreAll },
    { label: '全部隐藏', enabled: state.pets.some(({ visible }) => visible), click: () => {
      speech.clear();
      for (const pet of state.pets) { pet.visible = false; syncPet(pet); }
      commit();
    } },
    { type: 'separator' },
    { label: '桌宠置顶', type: 'checkbox', checked: state.overlay, click: ({ checked }) => setOverlay(checked) },
    { label: '鼠标穿透', type: 'checkbox', checked: passThrough, click: ({ checked }) => setPassThrough(checked) },
    { type: 'separator' },
    { label: '退出 Aqua Avatar', click: () => app.quit() },
  ]));
}

function currentCaller(event) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return;
  if (event.senderFrame.url === PANEL_URL && event.sender === panel?.webContents) return { isPanel: true };
  if (event.senderFrame.url !== PET_URL) return;
  const pet = state.pets.find(({ id }) => pets.get(id)?.webContents === event.sender);
  if (pet) return { pet };
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function acceptCompanion(payload) {
  switch (payload?.action) {
    case 'get':
    case 'open-studio':
    case 'cancel':
    case 'clear-history':
      return [payload.action, {}];
    case 'chat': {
      const text = cleanText(payload.text, 2000);
      if (text) return ['chat', { text }];
      return;
    }
    case 'configure':
      if (!['local', 'openai', 'studio'].includes(payload.mode)) return;
      return ['configure', {
        mode: payload.mode, endpoint: cleanText(payload.endpoint, 1000), model: cleanText(payload.model, 180),
        studioUrl: cleanText(payload.studioUrl, 1000), apiKey: cleanText(payload.apiKey, 3000), removeKey: payload.removeKey === true,
        role: ['companion', 'focus', 'memo'].includes(payload.role) ? payload.role : 'companion',
        roleName: cleanText(payload.roleName, 40), persona: cleanText(payload.persona, 600),
      }];
    case 'permissions':
      return ['permissions', Object.fromEntries(['sensing', 'sending', 'memory'].map((key) => [key, payload[key] === true]))];
  }
}

function invalidateSharing(id) {
  sharingRevisions.set(id, (sharingRevisions.get(id) ?? 0) + 1);
  perception.forget(id);
  studio.abortShares(id);
}

function studioGrant(value) {
  return value?.mode === 'studio' && typeof value.studioUrl === 'string' &&
    ['sensing', 'sending', 'memory'].every((key) => value.permissions?.[key] === true);
}

async function shareDesktop(pet, payload) {
  if (Object.keys(payload).some((key) => key !== 'action' && key !== 'id')) {
    return { ok: false, message: '只能分享当前实例的桌面状态。' };
  }
  const shareRevision = sharingRevisions.get(pet.id);
  const sessionRevision = lockRevision;
  const active = () => !quitting && !locked && state.pets.includes(pet) &&
    sharingRevisions.get(pet.id) === shareRevision && lockRevision === sessionRevision;
  if (!active()) return { ok: false, message: '当前实例不可采样。' };
  const current = await companion.dispatch(pet.id, 'get');
  if (!active() || !studioGrant(current)) return { ok: false, message: '桌面感知、发送和工坊记录授权均需启用。' };

  const allowed = async () => {
    if (!active()) return false;
    const latest = await companion.dispatch(pet.id, 'get');
    return active() && studioGrant(latest) && latest.studioUrl === current.studioUrl;
  };
  return studio.share(pet.id, {
    value: current.studioUrl, allowed,
    sample: (stillOpen) => perception.sample(pet.id, async () => stillOpen() && await allowed() && stillOpen()),
  });
}

async function companionAction(pet, payload) {
  if (payload?.action === 'open-studio-browser') {
    const current = await companion.dispatch(pet.id, 'get');
    if (current?.mode !== 'studio') return { ok: false, message: '请先保存工坊地址。' };
    await shell.openExternal(studioBase(current.studioUrl).href);
    return { ok: true };
  }
  if (payload?.action === 'share-desktop') return shareDesktop(pet, payload);
  const accepted = acceptCompanion(payload);
  if (!accepted) return { ok: false, message: '陪伴设置有误。' };
  if (accepted[0] === 'clear-history') {
    const result = await dialog.showMessageBox(panel, {
      type: 'question', title: '清除陪伴记录', message: '清除本实例当前来源的对话和记忆？',
      buttons: ['取消', '清除'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (result.response !== 1) return { ok: true, cancelled: true };
  }
  if (accepted[0] === 'configure' || accepted[0] === 'permissions') invalidateSharing(pet.id);
  const reply = await companion.dispatch(pet.id, ...accepted);
  if (reply?.ok === false) return { ok: false, message: cleanText(reply.message, 240) };
  if (accepted[0] === 'configure') studio.close(pet.id);
  if (accepted[0] === 'get') {
    return {
      mode: ['local', 'openai', 'studio'].includes(reply?.mode) ? reply.mode : 'local',
      endpoint: cleanText(reply?.endpoint, 1000), model: cleanText(reply?.model, 180), studioUrl: cleanText(reply?.studioUrl, 1000),
      available: reply?.available !== false, hasKey: reply?.hasKey === true,
      perceptionHealth: perception.health(pet.id),
      memoryWarning: reply?.memoryWarning === true,
      role: ['companion', 'focus', 'memo'].includes(reply?.role) ? reply.role : 'companion',
      roleName: cleanText(reply?.roleName, 40), persona: cleanText(reply?.persona, 600),
      permissions: Object.fromEntries(['sensing', 'sending', 'memory'].map((key) => [key, reply?.permissions?.[key] === true])),
      messages: Array.isArray(reply?.messages) ? reply.messages.slice(-100).filter((item) => ['user', 'assistant'].includes(item?.role))
        .map(({ role, text }) => ({ role, text: cleanText(text, 4000) })) : [],
    };
  }
  return { ok: true };
}

function companionEmit(id, event) {
  const pet = state.pets.find((item) => item.id === id);
  if (!pet || quitting) return;
  if (event?.type === 'activity' && ACTIVE_NAMES.has(event.name)) {
    send(pets.get(id), { type: 'activity', name: event.name });
    send(panel, { type: 'companion-activity', id, name: event.name });
  }
  if (event?.type === 'message' && ['user', 'assistant'].includes(event.role)) {
    send(panel, { type: 'companion-message', id, role: event.role, text: cleanText(event.text, 4000) });
  }
  if (event?.type === 'memory-unavailable') send(panel, { type: 'memory-unavailable', id });
  if (event?.type === 'speak') {
    const text = cleanText(event.text, 1200);
    if (text) say(pet, text);
  }
}

async function routeCommand(event, action, payload) {
  const caller = currentCaller(event);
  if (!caller) return { ok: false };
  if (caller.pet) {
    const pet = caller.pet;
    switch (action) {
      case 'get': return petSnapshot(pet);
      case 'menu': popupPetMenu(pet, pets.get(pet.id)); break;
      case 'panel': showPanel(); break;
      case 'react': react(pet, 'pet'); break;
      case 'speech-finished':
        if (Number.isSafeInteger(payload?.token) && speech.current() === pet.id) {
          if (speech.finish(pet.id, payload.token) && speech.current() === null) clearTimeout(speechDeadline);
        }
        break;
      case 'ready':
      case 'load-failed':
        if (payload?.form === pet.form) {
          status.set(pet.id, action === 'ready' ? 'ready' : 'error');
          syncPet(pet);
          broadcast();
        }
        break;
      default: return { ok: false };
    }
    return { ok: true };
  }
  switch (action) {
    case 'get': return snapshot();
    case 'add': return { ok: true, id: addPet() };
    case 'restore': restoreAll(); return { ok: true };
    case 'quit': app.quit(); return { ok: true };
    case 'overlay': setOverlay(payload === true); return { ok: true };
    case 'pass-through': setPassThrough(payload === true); return { ok: true };
    case 'speech':
      state.speech = payload === true;
      if (!state.speech) speech.clear();
      commit();
      return { ok: true };
  }
  const pet = state.pets.find(({ id }) => id === payload?.id);
  if (!pet) return { ok: false, message: '该桌宠已移除。' };
  switch (action) {
    case 'form':
      if (!['q', 'mature'].includes(payload.value)) return { ok: false };
      changePet(pet, 'form', payload.value);
      break;
    case 'scale':
      if (!Number.isFinite(payload.value)) return { ok: false };
      changePet(pet, 'scale', scaleValue(payload.value));
      break;
    case 'visible': changePet(pet, 'visible', payload.value === true); break;
    case 'muted': changePet(pet, 'muted', payload.value === true); break;
    case 'react': react(pet, 'pet'); break;
    case 'say': return { ok: say(pet, '你好呀，我是 Aqua。'), message: '桌宠需要显示且启用语音。' };
    case 'remove': return { ok: true, removed: await removePet(pet) };
    case 'retry':
      status.set(pet.id, 'loading');
      broadcast();
      await pets.get(pet.id)?.loadURL(PET_URL);
      syncPet(pet);
      break;
    case 'companion': return companionAction(pet, payload);
    default: return { ok: false };
  }
  return { ok: true };
}

function suspend() {
  locked = true;
  lockRevision++;
  speech.clear();
  persist();
  for (const pet of state.pets) {
    studio.abortShares(pet.id);
    syncPet(pet);
  }
}

function resume() {
  locked = false;
  passThrough = false;
  for (const pet of state.pets) syncPet(pet, { adjustBounds: true });
  commit({ save: false });
}

async function init() {
  stateFile = join(app.getPath('userData'), 'desktop-v1.json');
  ({ state, warning } = readState(stateFile));
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, finish) => finish(false));
  session.defaultSession.webRequest.onBeforeRequest((request, finish) => {
    finish({ cancel: !request.url.startsWith(`${APP_ORIGIN}/`) && !request.url.startsWith('blob:') && !request.url.startsWith('data:') });
  });
  session.defaultSession.on('will-download', (event) => event.preventDefault());
  let verificationIntercept;
  protocol.handle('aqua', profileDir ? (request) => verificationIntercept?.(request) ?? serve(request) : serve);
  studio = makeStudioWindows();
  perception = wireDesktopPerception({ readIdleState: (threshold) => powerMonitor.getSystemIdleState(threshold) });
  companion = createCompanion({
    storeDir: join(app.getPath('userData'), 'companion'), safeStorage, emit: companionEmit,
    openStudio: (id, url) => studio.open(id, url),
  });
  ipcMain.handle('desktop:command', async (...args) => {
    try { return await routeCommand(...args); }
    catch (error) {
      console.error(`Desktop action failed (${cleanText(args[1], 32)})`, error?.code ?? error?.name);
      return { ok: false, message: '操作未完成。请检查当前设置后重试。' };
    }
  });
  if (!profileDir) {
    tray = new Tray(trayIcon());
    tray.on('click', showPanel);
    tray.on('double-click', restoreAll);
    shortcut = globalShortcut.register(RECOVERY_SHORTCUT, () => { restoreAll(); showPanel(); });
  }
  for (const pet of state.pets) makePetWindow(pet);
  refreshTray();
  if (profileDir || state.pets.length === 0 || warning) showPanel();
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => { for (const pet of state.pets) syncPet(pet, { adjustBounds: true }); });
  }
  powerMonitor.on('lock-screen', () => { screenLocked = true; suspend(); });
  powerMonitor.on('unlock-screen', () => { screenLocked = false; resume(); });
  powerMonitor.on('suspend', suspend);
  powerMonitor.on('resume', () => { if (!screenLocked) resume(); });
  if (profileDir) {
    if (resourceTiers) {
      const { benchmarkResources } = await import('./tests/native-resources.mjs');
      await benchmarkResources({ panel, pets, snapshot, profileDir, app, screen, tiers: resourceTiers, reuseBoundForms,
        remove: (id) => removePet(state.pets.find((pet) => pet.id === id), true) });
      return;
    }
    if (benchmarkMode) {
      const { benchmark } = await import('./tests/native-benchmark.mjs');
      await benchmark({ panel, pets, snapshot, profileDir, app, screen, mode: benchmarkMode });
      return;
    }
    const { verify } = await import('./tests/native-smoke.mjs');
    await verify({ panel, pets, snapshot, profileDir, app, screen, suspend, resume, portable,
      interceptRequests(handler) { verificationIntercept = handler; } });
  }
}

app.on('window-all-closed', () => {});
app.on('activate', showPanel);
app.on('before-quit', () => {
  quitting = true;
  if (stateFile) persist();
  speech.clear();
  companion?.dispose();
  studio?.dispose();
  globalShortcut.unregisterAll();
  tray?.destroy();
});

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => { if (state) { restoreAll(); showPanel(); } });
  app.whenReady().then(init).catch((error) => { console.error(error); app.exit(1); });
} else app.quit();
