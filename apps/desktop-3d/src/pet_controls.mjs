// desktop-v2 PetToolbar / Editor / interaction.ts, using the live 3D canvas.
// The canvas is replaced on a form change, so input belongs to the document.
import { base, gesture, petGesture, corners, handleScale, clampScale, relativePoint } from './pet_gesture.mjs';

const $ = selector => document.querySelector(selector);

export function installControls(ui) {
  const { invoke } = window.__TAURI__.core;
  const toolbar = $('.pet-dock'), editor = $('.editor'), more = $('#controls');
  const contact = petGesture(gesture());
  let pressCanvas = null, pressPart = null, tapCanvas = null, tapCount = 0;
  function resetTaps() { tapCanvas = null; tapCount = 0; }
  function resetInput() {
    contact.cancel();
    pressCanvas = pressPart = null;
    pressed = false;
    resetTaps();
  }
  // The toolbar bridge and a recent hover sample can route a transparent
  // pixel to this WebView. Check current coverage before accepting contact.
  function inkAt(e) {
    if (e.target !== $('canvas')) return null;
    const p = relativePoint(e.clientX, e.clientY, e.target.getBoundingClientRect());
    if (!p || !(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1)) return null;
    try { const part=ui.ink(p.x,p.y);return part?{...p,part}:null; }
    catch (error) { ui.error(error); return null; }
  }
  let openTimer, closeTimer, pressed = false, zoom = innerWidth * 100 / base.width, grip, nextZoom, resizing = false;
  $('.percent').textContent = Math.round(zoom) + '%';
  const editing = () => !editor.hidden;
  function submenu(open) {
    $('#actions').hidden = !open;
    $('[data-action=actions]').setAttribute('aria-expanded', String(open));
  }
  function close() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    openTimer = closeTimer = null;
    toolbar.hidden = true;
    submenu(false);
  }
  function hover(inside) {
    if (editing() || !more.hidden || pressed) return;
    if (inside) {
      clearTimeout(closeTimer);
      closeTimer = null;
      if (!openTimer && toolbar.hidden) openTimer = setTimeout(() => {
        toolbar.hidden = false;
        openTimer = null;
      }, 250);
    } else {
      clearTimeout(openTimer);
      openTimer = null;
      if (!closeTimer && !toolbar.hidden) closeTimer = setTimeout(close, 380);
    }
  }
  function sync() {
    const { lock, lively, paused } = ui.prefs();
    for (const [action, checked, on, off, hint] of [
      ['lock', lock, '锁', '移', lock ? '解锁位置' : '锁定位置'],
      ['lively', lively, '活', '静', lively ? '当前活泼，切换到安静' : '当前安静，切换到活泼'],
    ]) {
      const button = $('[data-action=' + action + ']');
      button.textContent = checked ? on : off;
      button.title = hint;
      button.setAttribute('aria-label', hint);
      button.setAttribute('aria-pressed', String(checked));
    }
    for (const button of toolbar.querySelectorAll('[data-posture]')) {
      button.disabled = paused || (button.dataset.posture === 'stroll' && lock);
    }
    window.__TAURI__.event.emit('aqua:prefs', ui.prefs()).catch(ui.error);
  }
  async function scale(value) {
    nextZoom = clampScale(value);
    if (resizing) return;
    resizing = true;
    try {
      while (nextZoom !== undefined) {
        const percent = nextZoom;
        nextZoom = undefined;
        zoom = await invoke('desktop_scale', { percent });
        $('.percent').textContent = Math.round(zoom) + '%';
        if (!ui.verifying) localStorage.setItem('aqua.scale', String(zoom));
      }
      await ui.bubble('follow');
    } finally { resizing = false; }
  }
  function edit(value) {
    close();
    more.hidden = true;
    editor.hidden = !value;
    grip = null;
    resetInput();
    ui.edit(value).catch(ui.error);
  }
  async function command(action) {
    if (action === 'prefs') return sync();
    if (action === 'actions') return submenu($('#actions').hidden);
    if (action === 'toys') {close();return ui.toys();}
    if (action === 'fluke-bubble') {close();return ui.flukeBubble();}
    if (action === 'edit') return edit(true);
    if (action === 'hide' || action === 'show') {
      if (action === 'hide') {
        close();
        more.hidden = true;
        editor.hidden = true;
        resetInput();
      }
      return ui.visible(action === 'show');
    }
    if (!['lively', 'lock'].includes(action)) close();
    if (action === 'extras') {
      if (editing()) edit(false);
      more.hidden = false;
    } else if (action === 'form' || action === 'pause') {
      $('#' + action).click();
    } else if (['lively','jetson','lock'].includes(action)) {
      $('#' + action).click();
    } else if (['chat','details','settings'].includes(action)) {
      more.hidden = true;
      await ui.bubble(action);
    }
  }
  toolbar.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.posture) {
      close();
      ui.posture(button.dataset.posture).catch(ui.error);
    } else command(button.dataset.action).catch(ui.error);
  };
  toolbar.onpointerenter = () => hover(true);
  toolbar.onpointerleave = () => hover(false);
  $('#panel').onclick = () => { more.hidden = true; };
  $('.done').onclick = () => edit(false);
  $('.percent').onclick = () => scale(100).catch(ui.error);
  for (const corner of corners) {
    const button = document.createElement('button');
    button.className = 'grip ' + corner;
    button.title = '拖动缩放';
    button.setAttribute('aria-label', ({ne:'右上', nw:'左上', sw:'左下', se:'右下'})[corner] + '角缩放');
    button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h9v9M13 3 4 12"/></svg>';
    button.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (event.isTrusted) button.setPointerCapture(event.pointerId);
      grip = { x: event.screenX, y: event.screenY, zoom, id: event.pointerId };
    };
    button.onpointermove = event => {
      if (grip?.id === event.pointerId) scale(handleScale(grip.zoom, event.screenX - grip.x,
        event.screenY - grip.y, corner)).catch(ui.error);
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = () => { grip = null; };
    editor.append(button);
  }
  document.addEventListener('contextmenu', event => {
    if (!event.target.matches('canvas')) return;
    event.preventDefault();
    if (editing() || inkAt(event)) edit(true);
  });
  document.addEventListener('dblclick', event => {
    // Only the platform decides its double-click timing and distance. A
    // drag or blank press cannot be either tap, even if dblclick fires.
    const open = !editing() && !pressed && tapCount === 2 && event.target === tapCanvas && inkAt(event);
    resetTaps();
    if (open) command('chat').catch(ui.error);
  });
  const hit = point => ui.touch(point.part==='head'?'pet':point.part==='tail'?'tail':'poke',point).catch(ui.error);
  document.addEventListener('pointerdown', e => {
    if (!e.isPrimary) return;
    if (!e.target.matches('canvas') || e.button !== 0) { resetTaps(); return; }
    if (!more.hidden) { more.hidden = true; resetInput(); return; }
    const point=editing()?null:inkAt(e);
    if (!editing() && !point) { resetInput(); return; }
    if (e.target !== tapCanvas) resetTaps();
    pressed = true;
    pressCanvas = e.target;pressPart=point?.part;
    close();
    contact.begin(e, editing(), innerWidth, { part:pressPart, locked: ui.prefs().lock });
    if (e.isTrusted) e.target.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', e => {
    if (!pressed || !(e.buttons & 1)) return;
    if (contact.matches(e) && (pressCanvas !== $('canvas') || e.target !== pressCanvas)) { resetInput(); return; }
    const move = contact.move(e);
    if (move?.action === 'stroke') {
      resetTaps();
      const point = pressCanvas === e.target && inkAt(e);
      if (point?.part==='head') hit(point);
    }
    if (move?.action === 'hold') {
      resetTaps();
      pressCanvas = pressPart = null;
      contact.cancel();
      if (e.target.hasPointerCapture(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
      ui.drag().catch(ui.error).finally(() => { pressed = false; });
    }
  });
  document.addEventListener('pointerup', e => {
    if (!contact.matches(e)) return;
    pressed = false;
    const point = contact.finish(e) === 'tap' && pressCanvas === e.target && inkAt(e);
    const same=point&&point.part===pressPart;pressCanvas = pressPart = null;
    if (!same) { resetTaps(); return; }
    tapCanvas = e.target;
    tapCount = Math.min(2, tapCount + 1);
    hit(point);
  });
  for (const event of ['pointercancel','lostpointercapture']) document.addEventListener(event, e => {
    if (contact.matches(e)) resetInput();
  });
  window.addEventListener('blur', resetInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput(); });
  window.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || (e.key !== 'Escape' && e.target.matches?.('input,textarea'))) return;
    if (e.key === 'Escape') {
      if (editing()) edit(false);
      else { close(); more.hidden = true; }
    } else if (e.key === 'F2' || e.key === 'ContextMenu') edit(true);
    else if (editing() && e.key.toLowerCase() === 'f') $('#form').click();
    else if (editing() && ['0','+','=','-','_'].includes(e.key))
      scale(e.key === '0' ? 100 : zoom + ('+='.includes(e.key) ? 1 : -1)).catch(ui.error);
    else if (e.key === 'Enter' && e.target.matches?.('canvas')) command('chat').catch(ui.error);
    else return;
    e.preventDefault();
  });
  window.__TAURI__.event.listen('aqua:tray', e => {
    if (e.payload === 'show') pass = false;
    command(e.payload).catch(ui.error);
  }).catch(ui.error);
  // A static region would cut off moving extremities. Probe a single
  // sample of the current skinned surface only while the cursor is in the window.
  let pass = false, pending = false;
  async function probe(sample) {
    if (pending || (document.hidden && !ui.verifying)) return;
    pending = true;
    try {
      const point = ui.verifying ? sample : await invoke('desktop_cursor');
      const element = point && document.elementFromPoint(point[0] * innerWidth, point[1] * innerHeight);
      const dock = element?.closest('.pet-dock');
      const bridge = point && !toolbar.hidden && Math.abs(point[0] - .5) * innerWidth <= 94 && point[1] > .68;
      const controls = editing() || pressed || dock || bridge || element?.closest('#controls,.toy-bead');
      ui.pointer(editing() || pressed || dock || element?.closest('#controls,.toy-bead') ? null : point);
      const ink = !controls && point && ui.ink(...point);
      hover(!!(dock || bridge || ink));
      // While outside, keep the window passive until the next confirmed hit.
      const ignore = !controls && !ink;
      if (pass !== ignore) pass = await invoke('set_click_through', { enabled: ignore });
      return pass;
    } catch (error) {
      if (ui.verifying) throw error;
      ui.pointer(null);
      if (pass) pass = await invoke('set_click_through', { enabled: false }).catch(() => pass);
    } finally { pending = false; }
  }
  if (!ui.verifying) {
    const timer = setInterval(probe, 45);
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
  }
  sync();
  return { sync, probe, command, scale, editing };
}
