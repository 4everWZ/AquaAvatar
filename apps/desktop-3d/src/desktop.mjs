import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import { parseGlbBrowser, createBrowserGlRenderer } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { followLife } from './autonomous_motion.mjs';
import { connectStomach } from './stomach.mjs';
import { createNavigation, toWindow } from './navigation.mjs';

const $ = selector => document.querySelector(selector);
const invoke = window.__TAURI__.core.invoke;
const notice = text => { $('#notice').textContent = text; };
async function loadEngine() {
  try {
    const navigationWeights = await invoke('navigation_weights');
    return createMotionEngine({ navigationWeights });
  } catch {
    return createMotionEngine();
  }
}
const engine = await loadEngine();
let nav;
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
    const life = await invoke('avatar_form', { form: next });
    if (stroll != null && life.motion) {
      generation++;
      stroll = followLife(nav, life, stroll);
      schedulePoll();
    }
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
    if (!nav.moving() && (stroll != null || manual) && !finishing && !loading) {
      finishMovement().catch(() => notice('移动结果尚未确认。'));
    }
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

let generation = 0, animation, grant = 0;
let manual = false, finishing = false;
const sourceLabel = () => engine.metadata.navigation?.source === 'neural' ? '神经导航' : '基础导航 · 缺少可用权重';

function describeMotion(life, blocked) {
  const last = life.last_decision;
  const origin = last?.source === 'jetson' ? 'Jetson' : '本地';
  const label = blocked ? '免打扰' : $('#lock').checked ? '已锁定' : manual ? '手动移动'
    : life.motion ? (life.motion_source === 'jetson' ? 'Jetson' : '本地') + ' · ' + life.motion.prompt
    : last ? origin + ' · ' + ({ keep: '保持当前活动', stop: '停下', move: '当前无移动目标' }[last.action] ?? '休息')
    : '等待自主选择';
  $('#motionStatus').textContent = sourceLabel() + '　' + label;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (active() && !verifying) pollTimer = setTimeout(poll, 1000);
}

async function permit(allowed) {
  const token = ++generation;
  clearTimeout(pollTimer);
  const value = await invoke('desktop_control', {
    visible: verifying || !!active(),
    allowed: allowed && !$('#lock').checked,
    lively: $('#lively').checked,
    jetson: $('#jetson').checked && !$('#jetson').disabled,
  });
  if (token !== generation) return false;
  grant = value;
  return true;
}

async function applyLife(result) {
  const { life, blocked } = result;
  showShelf(result);
  describeMotion(life, blocked);
  if (manual || (!active() && !verifying)) return;
  if (life.motion && !blocked && !$('#lock').checked) {
    currentLife = null;
    stroll = followLife(nav, life, stroll);
  } else {
    if (stroll != null) {
      stroll = null;
      await nav.sync();
    }
    if (!nav.moving() && currentLife !== life.posture) {
      engine.setIntent({ prompt: life.posture, spatialTarget: [...engine.getState().frame.rootPosition] });
      currentLife = life.posture;
    }
  }
}

async function poll() {
  clearTimeout(pollTimer);
  const token = ++generation;
  try {
    const result = await invoke('desktop_life', { generation: grant });
    if (token !== generation) return;
    await applyLife(result);
    return result.life;
  } catch (error) {
    if (verifying) throw error;
    if (token === generation) notice('生活状态未同步。');
  } finally {
    if (token === generation) schedulePoll();
  }
}

async function finishMovement() {
  finishing = true;
  const revision = stroll;
  const outcome = nav.arrived() ? 'arrived' : 'blocked';
  const token = ++generation;
  try {
    if (revision != null) {
      const life = await invoke('motion_receipt', { revision, outcome });
      if (token === generation) describeMotion(life, false);
      return life;
    }
  } finally {
    finishing = false;
    if (token === generation) {
      stroll = null;
      manual = false;
      currentLife = null;
      if (outcome === 'blocked') await nav.sync();
      if (token === generation) {
        if (revision == null) await permit(true);
        schedulePoll();
      }
    }
  }
}

async function interrupt() {
  const old = stroll;
  stroll = null;
  manual = false;
  ++generation;
  clearTimeout(pollTimer);
  const measured = nav.sync();
  if (old != null) await invoke('motion_receipt', { revision: old, outcome: 'cancelled' }).catch(() => {});
  await permit(false);
  await measured;
}

async function visibility() {
  cancelAnimationFrame(animation);
  lastTime = null;
  await interrupt();
  if (active()) {
    if (!await permit(true)) return;
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(tick);
    await poll();
  }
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
  for (const option of ['jetson', 'lock', 'lively']) {
    const input = $('#' + option);
    input.onchange = () => {
      if (!verifying) localStorage.setItem('aqua.' + option, String(input.checked));
      visibility().catch(() => notice('桌面状态未同步。'));
    };
  }
  $('#undo').onclick = files.undo;
  $('#close').onclick = async () => {
    paused = true;
    try { await interrupt(); }
    finally { await invoke('desktop_close'); }
  };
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
    if (!active() || $('#lock').checked || !event.detail) return;
    const rect = $('#map').getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    await interrupt();
    if (!active()) return;
    manual = true;
    nav.move([Math.max(0, Math.min(1, x)), y > 0.9 ? 1 : Math.max(0, y)], { prompt: 'move' });
    currentLife = null;
    await poll();
  };
  $('#talk').onsubmit = async event => {
    event.preventDefault();
    const input = $('#talk input');
    if ($('#talk button').disabled || !input.value.trim()) return;
    const text = input.value;
    $('#talk button').disabled = true;
    let resume;
    try {
      if (!manual && active()) {
        await interrupt();
        resume = generation;
      }
      const chat = await invoke('chat_send', { petId: 1, text });
      showChat(chat);
      if (!chat.error && input.value === text) input.value = '';
    } catch {
      $('#talk button').disabled = false;
      notice('消息未送达。');
    } finally {
      if (resume === generation && active() && !manual) {
        try { if (await permit(true)) schedulePoll(); }
        catch { notice('桌面状态未同步。'); }
      }
    }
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
  nav = createNavigation(engine, target => invoke('window_location', { target, stroll }), notice, status.arrivalTolerance);
  $('#jetson').checked = verifying ? status.liveCheck
    : status.chat.connection !== 'local' && localStorage.getItem('aqua.jetson') !== 'false';
  $('#lively').checked = verifying || localStorage.getItem('aqua.lively') !== 'false';
  $('#lock').checked = !verifying && localStorage.getItem('aqua.lock') === 'true';
  await nav.sync();
  frame = engine.getState().frame;
  await switchForm('chibi');
  if (status.roam) {
    stage = 'live autonomous session';
    wire();
    showChat(status.chat);
    await permit(true);
    const start = performance.now();
    let nextPoll = start, last = start, waiting = false, failure, modelRevision;
    let previousPoint = await invoke('window_location', { target: null });
    const observed = { jetsonGoals: 0, completed: 0, frames: 0, forms: [], states: [], distances: [], peakSpeed: 0 };
    while (performance.now() - start < 125000 && observed.completed < 2) {
      if (failure) throw failure;
      const now = performance.now();
      if (!waiting && now >= nextPoll) {
        waiting = true;
        const previous = stroll;
        poll().then(life => {
          if (life?.motion_source === 'jetson' && stroll != null && previous !== stroll) {
            modelRevision = stroll;
            observed.jetsonGoals++;
          }
          if (life) {
            const state = [life.step, life.posture, life.last_decision?.source, life.last_decision?.action, life.reading?.phase].join('/');
            if (observed.states.at(-1)?.[1] !== state) observed.states.push([Math.round((performance.now() - start) / 1000), state]);
          }
          nextPoll = performance.now() + 1000;
        }).catch(error => { failure = error; }).finally(() => { waiting = false; });
      }
      if (stroll != null) {
        // The hidden WebView does not receive foreground animation callbacks.
        // Substep the same engine on actual elapsed time, without advancing the Life clock.
        let dt = Math.min((now - last) / 1000, 1);
        while (dt > 0.001) {
          frame = engine.step(Math.min(dt, 1 / 60));
          if (frame.navigation?.source !== 'neural') throw Error('neural policy unavailable');
          observed.peakSpeed = Math.max(observed.peakSpeed, Math.hypot(...frame.rootVelocity));
          dt -= 1 / 60;
        }
        render(renderer, $('canvas'));
        observed.frames++;
        await nav.follow(frame);
        if (!nav.moving() && !waiting) {
          const fromDevice = modelRevision === stroll;
          const receipt = await finishMovement();
          const record = receipt.recent_motion.at(-1);
          const point = await invoke('window_location', { target: null });
          if (record?.outcome !== 'arrived' || Math.hypot(point[0] - record.point[0], point[1] - record.point[1]) > .001)
            throw Error('unconfirmed position');
          if (fromDevice) {
            const distance = Math.hypot(point[0] - previousPoint[0], point[1] - previousPoint[1]);
            if (distance < .01) throw Error('no measured displacement');
            observed.distances.push(Number(distance.toFixed(3)));
            observed.completed++;
            observed.forms.push(form);
            if (observed.completed === 1) await switchForm('mature');
          }
          previousPoint = point;
        }
      }
      last = now;
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    await interrupt();
    await invoke('desktop_verify', { passed: observed.completed >= 2 && observed.jetsonGoals >= 2,
      stage: JSON.stringify({ ...observed, elapsed: Math.round((performance.now() - start) / 1000) }) });
  } else if (verifying) {
    const checks = [stage];
    stage = 'wire';
    wire();
    showChat(status.chat);
    $('#panel').click();
    if ($('#controls').hidden || $('#talk button').disabled === status.liveCheck) throw Error('offline controls');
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
    await permit(false);
    const params = { generation: grant };
    const { life } = await invoke('desktop_life', params);
    const book = { key: { id: 'verify', edition: '1' }, title: '验收读物', units: ['甲', '乙'] };
    await invoke('desktop_read', { revision: life.revision, action: { kind: 'gift_book', book } });
    const { catalog } = await invoke('desktop_life', params);
    showShelf({ catalog, life });
    if (!catalog.some(entry => entry.key.id === 'verify' && entry.bookmark.through === 0)
       || !$('#shelf').textContent.includes(book.title)) throw Error('shelf');
    await invoke('stomach_items');
    await permit(true);
    stage = 'autonomous decision';
    const start = await invoke('window_location', { target: null });
    const attempts = [];
    for (let i = 0; i < 6 && !nav.moving(); i++) {
      const offered = await poll();
      attempts.push((offered.last_decision?.source ?? 'none') + '/' + (offered.last_decision?.action ?? 'none'));
      if (status.liveCheck && offered.last_decision?.source !== 'jetson') throw Error('no verified model decision');
    }
    if (!nav.moving() || stroll == null) throw Error(attempts.join(', '));
    stage = 'autonomous movement ' + attempts.join(',');
    let neuralSteps = 0, peakSpeed = 0, switched = false;
    for (let i = 0; i < 900 && nav.moving(); i++) {
      frame = engine.step(1 / 60);
      if (frame.navigation?.source === 'neural') neuralSteps++;
      peakSpeed = Math.max(peakSpeed, Math.hypot(...frame.rootVelocity));
      if (i === 8 && nav.moving()) {
        const revision = stroll;
        const pose = engine.getState();
        await switchForm('mature');
        if (stroll == null || stroll <= revision || engine.getState().stepCount !== pose.stepCount
            || engine.getState().target.some((n, j) => n !== pose.target[j])) throw Error('motion lost across form change');
        switched = true;
        stage = 'autonomous movement ' + attempts.join(',') + ' chibi→mature';
      }
      if (i % 4 === 0) {
        render(renderer, $('canvas'));
        await nav.follow(frame);
      }
    }
    if (!switched || !nav.arrived() || (status.liveCheck && !neuralSteps)) throw Error('goal not reached with requested policy');
    const receipt = await finishMovement();
    const record = receipt.recent_motion.at(-1);
    const end = await invoke('window_location', { target: null });
    if (record?.outcome !== 'arrived' || Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.01
        || Math.hypot(end[0] - record.point[0], end[1] - record.point[1]) > 0.001) throw Error('receipt mismatch');
    checks.push(stage, 'neural steps ' + neuralSteps, 'peak m/s ' + peakSpeed.toFixed(3), 'arrived');
    await invoke('window_location', { target: home });
    await invoke('desktop_verify', { passed: true, stage: checks.join(', ') });
  } else {
    wire();
    showChat(status.chat);
    await permit(true);
    animation = requestAnimationFrame(tick);
    await poll();
  }
} catch (error) {
  notice('启动失败，请检查本机模型及 WebGL 2。');
  if (verifying) await invoke('desktop_verify', { passed: false, stage: stage + ' ' + String(error) });
}
