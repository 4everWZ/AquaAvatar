import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import { parseGlbBrowser, createBrowserGlRenderer } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { connectStomach } from './stomach.mjs';
import { createNavigation, toWindow } from './navigation.mjs';

const $ = selector => document.querySelector(selector);
const invoke = window.__TAURI__.core.invoke;
const notice = text => { $('#notice').textContent = text; };
const engine = createMotionEngine();
const nav = createNavigation(engine, target => invoke('window_location', { target, stroll: stroll ?? null }), notice);
let renderer, form, verifying, loading = false, paused = false, dragging = false;
let frame = engine.getState().frame;
let shelfVersion, currentLife, stroll = null, pollTimer, lastTime;
let stage = 'startup';
const active = () => renderer && !paused && !dragging && !document.hidden;

function render(view, canvas) {
  const scale = Math.min(devicePixelRatio, 2);
  const width = Math.round(innerWidth * scale), height = Math.round(innerHeight * scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  view.render(frame);
}

async function switchForm(next) {
  if (loading) return;
  loading = $('#form').disabled = true;
  let view;
  try {
    stage = 'read ' + next;
    const asset = parseGlbBrowser(await invoke('avatar_asset', { form: next }));
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Aqua');
    stage = 'render ' + next;
    view = createBrowserGlRenderer(canvas);
    view.setAsset(asset);
    await view.whenTexturesReady();
    render(view, canvas);
    const gl = canvas.getContext('webgl2');
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL');
    if (verifying) {
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let covered = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) covered++;
      if (covered < 100 || covered === pixels.length / 4) throw Error('empty canvas');
      stage += ' ' + covered;
    }
    await invoke('avatar_form', { form: next });
    const old = renderer;
    renderer = view;
    view = null;
    $('canvas').replaceWith(canvas);
    old?.dispose();
    form = next;
    $('#form').textContent = form === 'chibi' ? '切到 Mature' : '切到 Chibi';
    notice('');
  } finally {
    view?.dispose();
    loading = $('#form').disabled = false;
  }
}

function tick(time) {
  if (active()) {
    frame = engine.step(Math.min(0.05, (time - (lastTime ?? time - 16)) / 1000));
    render(renderer, $('canvas'));
    nav.follow(frame);
    if (!$('#controls').hidden) {
      const [x, y] = toWindow(frame.rootPosition);
      $('#map i').style.left = x * 100 + '%';
      $('#map i').style.top = y * 100 + '%';
    }
    lastTime = time;
  } else lastTime = null;
  if (!paused && !document.hidden) animation = requestAnimationFrame(tick);
}

function showChat(chat) {
  const last = chat.messages.at(-1);
  const offline = chat.connection === 'local';
  $('#jetson').disabled = offline;
  $('#talk input').placeholder = offline ? '未配置 Jetson，离线生活中' : '和 Aqua 聊聊';
  $('#reply').textContent = chat.error || (last?.role === 'assistant' ? last.text : chat.busy ? '…' : '');
  $('#talk button').disabled = offline || chat.busy;
  if (chat.busy) setTimeout(() => invoke('desktop_status').then(s => showChat(s.chat))
    .catch(() => notice('未取得对话状态。')), 350);
}

function showShelf({ catalog, life }) {
  shelfVersion = life.revision;
  $('#shelf').replaceChildren(...catalog.map(book => {
    const line = document.createElement('div');
    line.textContent = '《' + book.title + '》 ' + book.bookmark.through + ' / ' + book.unit_count;
    return line;
  }));
  const reading = life.reading;
  $('#activity').textContent = reading && reading.phase !== 'shelved'
    ? reading.book.title + ' · ' + ({ awaiting_book: '待取书', awaiting_seat: '待落座', reading: '阅读中', paused: '已暂停' }[reading.phase] ?? '')
    : life.posture;
}

let generation = 0, animation;
async function poll() {
  clearTimeout(pollTimer);
  const token = ++generation;
  try {
    const result = await invoke('desktop_life', { visible: !!active(), allowStroll: stroll != null || !nav.moving() });
    if (token !== generation) return;
    const { life } = result;
    showShelf(result);
    if (!active()) return;
    if (life.step === 'stroll') {
      if (stroll !== life.revision) {
        currentLife = null;
        stroll = life.revision;
        const [x] = toWindow(frame.rootPosition);
        const goal = await invoke('stroll_goal', { revision: stroll, x, useJetson: $('#jetson').checked });
        if (token !== generation || !active()) return;
        if (goal) nav.move(goal.point, { prompt: goal.prompt });
        else await invoke('stroll_end', { revision: stroll, completed: false });
      } else if (!nav.moving()) {
        await invoke('stroll_end', { revision: stroll, completed: nav.arrived() });
        stroll = null;
      }
    } else {
      if (stroll !== null) await nav.sync();
      stroll = null;
      if (token !== generation) return;
      if (!nav.moving() && currentLife !== life.posture) {
        engine.setIntent({ prompt: life.posture, spatialTarget: [...engine.getState().frame.rootPosition] });
        currentLife = life.posture;
      }
    }
  } catch { notice('生活状态未同步。'); }
  finally {
    if (token === generation && active()) pollTimer = setTimeout(poll, 1000);
  }
}

async function interrupt() {
  ++generation;
  clearTimeout(pollTimer);
  const old = stroll;
  stroll = null;
  await nav.sync();
  if (old != null) await invoke('stroll_end', { revision: old, completed: false }).catch(() => {});
}

async function visibility() {
  cancelAnimationFrame(animation);
  lastTime = null;
  await interrupt();
  if (active()) {
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(tick);
  }
  await poll();
}

function wire() {
  const files = connectStomach(window.__TAURI__, items => {
    $('#count').textContent = items.length;
    $('#items').replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.textContent = '退回 · ' + item.name;
      button.onclick = () => files.release(item.id);
      return button;
    }));
  }, notice);
  files.refresh();
  $('#jetson').onchange = () => { if (!$('#jetson').checked) visibility(); };
  $('#undo').onclick = files.undo;
  window.addEventListener('pagehide', () => files.dispose(), { once: true });
  $('#panel').onclick = () => {
    $('#controls').hidden = !$('#controls').hidden;
    $('#panel').setAttribute('aria-expanded', String(!$('#controls').hidden));
  };
  $('#form').onclick = () => switchForm(form === 'chibi' ? 'mature' : 'chibi')
    .catch(() => notice('切换失败，已保留当前形态。'));
  $('#pause').disabled = false;
  $('#pause').onclick = () => {
    paused = !paused;
    $('#pause').textContent = paused ? '继续' : '暂停';
    visibility().catch(() => notice('位置未同步。'));
  };
  document.addEventListener('visibilitychange', () => visibility().catch(() => notice('位置未同步。')));
  $('#grip').onpointerdown = async event => {
    if (event.button !== 0 || dragging) return;
    dragging = true;
    try {
      await interrupt();
      await window.__TAURI__.window.getCurrentWindow().startDragging();
    } finally {
      dragging = false;
      await visibility();
    }
  };
  $('#map').onclick = async event => {
    if (!active() || !event.detail) return;
    const rect = $('#map').getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    await interrupt();
    if (!active()) return;
    nav.move([Math.max(0, Math.min(1, x)), y > 0.9 ? 1 : Math.max(0, y)], { prompt: 'move' });
    currentLife = null;
    await poll();
  };
  $('#talk').onsubmit = async event => {
    event.preventDefault();
    const input = $('#talk input');
    try {
      const chat = await invoke('chat_send', { petId: 1, text: input.value });
      showChat(chat);
      if (!chat.error) input.value = '';
    } catch { notice('消息未送达。'); }
  };
  $('#gift').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData($('#gift'));
    const book = { key: { id: crypto.randomUUID(), edition: '1' }, title: data.get('title').trim(),
      units: data.get('text').split(/\r?\n/).map(line => line.trim()).filter(Boolean) };
    try {
      await invoke('desktop_read', { revision: shelfVersion, action: { kind: 'gift_book', book } });
      notice('已加入本机书架。');
      $('#gift').reset();
      await poll();
    } catch { notice('赠书未确认，请检查内容和书架。'); }
  };
}

try {
  const status = await invoke('desktop_status');
  verifying = status.verifying;
  await nav.sync();
  frame = engine.getState().frame;
  await switchForm('chibi');
  if (verifying) {
    const checks = [stage];
    stage = 'wire';
    wire();
    showChat(status.chat);
    $('#panel').click();
    if ($('#controls').hidden || !$('#talk button').disabled) throw Error('offline controls');
    $('#panel').click();
    const home = await invoke('window_location', { target: null });
    const away = await invoke('window_location', { target: [home[0] < 0.5 ? 0.7 : 0.3, 0.5] });
    if (Math.abs(away[0] - home[0]) < 0.1) throw Error('no displacement');
    await nav.sync();
    stage = 'follow movement';
    nav.move([home[0], 1], { prompt: 'walk' });
    for (let i = 0; i < 600 && nav.moving(); i++) {
      frame = engine.step(1 / 60);
      if (i % 12 === 0) await nav.follow(frame);
    }
    if (!nav.arrived()) throw Error('unconfirmed movement');
    const landed = await invoke('window_location', { target: null });
    if (Math.abs(landed[1] - 1) > 0.01 || Math.abs(landed[0] - home[0]) > 0.01) throw Error('missed ground');
    await invoke('window_location', { target: home });
    await nav.sync();
    frame = engine.getState().frame;
    await switchForm('mature');
    checks.push(stage);
    await switchForm('chibi');
    checks.push(stage);
    stage = 'shelf';
    const params = { visible: true, allowStroll: true };
    const { life } = await invoke('desktop_life', params);
    const book = { key: { id: 'verify', edition: '1' }, title: '验收读物', units: ['甲', '乙'] };
    await invoke('desktop_read', { revision: life.revision, action: { kind: 'gift_book', book } });
    const { catalog } = await invoke('desktop_life', params);
    showShelf({ catalog, life });
    if (!catalog.some(entry => entry.key.id === 'verify' && entry.bookmark.through === 0)
       || !$('#shelf').textContent.includes(book.title)) throw Error('shelf');
    await invoke('stomach_items');
    await invoke('desktop_verify', { passed: true, stage: checks.join(', ') });
  } else {
    wire();
    showChat(status.chat);
    animation = requestAnimationFrame(tick);
    await poll();
  }
} catch (error) {
  notice('启动失败，请检查本机模型及 WebGL 2。');
  if (verifying) await invoke('desktop_verify', { passed: false, stage: stage + ' ' + String(error) });
}
