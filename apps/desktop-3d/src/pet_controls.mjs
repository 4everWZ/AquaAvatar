// desktop-v2 PetToolbar / Editor / interaction.ts, using the live 3D canvas.
// The canvas is replaced on a form change, so input belongs to the document.
import {defaultFormScale,actualFormScale,editorVisual} from './desktop_window_layout.mjs';
import { gesture, petGesture, corners, handleScale, clampScale, relativePoint, editorRectangle, editorLine, tapArbiter, contactIdentity, passivePetGesture, passiveRubThreshold } from './pet_gesture.mjs';

const $ = selector => document.querySelector(selector);
const CURSOR_PERIOD_MS = 45;

// A timed-out sample is never reused, and an unresolved bridge request still
// occupies its single slot. Only a new observation may restore input ownership.
function cursorProbeGate(waitMs=3*CURSOR_PERIOD_MS) {
  let flight=null;
  return {
    get busy(){return flight!==null;},
    async read(readCursor){
      if(flight)throw Error('cursor request already pending');
      const job=Promise.resolve().then(readCursor);flight=job;
      const finished=()=>{if(flight===job)flight=null;};
      job.then(finished,finished);
      let timer;
      try{return await Promise.race([job,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('cursor sample unavailable')),waitMs);})]);}
      finally{clearTimeout(timer);}
    },
  };
}

export function installControls(ui) {
  const { invoke } = window.__TAURI__.core;
  const toolbar = $('.pet-dock'), editor = $('.editor'), more = $('#controls');
  const contact = petGesture(gesture());
  let pressCanvas=null,pressPart=null,pressPoint=null,pressStart=null,headSpan=null,strokePoint=null,pressAt=0;
  let dragPress=null,lastBallPress=false,priorBallPress=false;
  // Pointer capture remains on the owned canvas. At most one native position
  // request is outstanding; subsequent physical move events coalesce, without
  // queuing stale positions or letting release become a tap.
  function pumpDrag(d){
    if(d.busy||!d.session||d.ended)return;
    d.busy=true;
    (async()=>{
      try{
        while(!d.closed&&d.pending){d.pending=false;await d.session.move();}
      }catch(e){d.closed=true;if(dragPress===d){dragPress=null;pressed=false;try{if(d.canvas.hasPointerCapture(d.id))d.canvas.releasePointerCapture(d.id);}catch{}}ui.error(e);}
      finally{
        d.busy=false;
        if(d.closed&&!d.ended){d.ended=true;try{await d.session.end();}catch(e){ui.error(e);}}
        else if(d.pending)pumpDrag(d);
      }
    })();
  }
  function finishDrag(id=null){
    const d=dragPress;if(!d||(id!==null&&d.id!==id))return false;
    dragPress=null;d.closed=true;pressed=false;
    try{if(d.canvas.hasPointerCapture(d.id))d.canvas.releasePointerCapture(d.id);}catch{}
    pumpDrag(d);return true;
  }
  function beginDrag(e,part){
    const d={id:e.pointerId,canvas:e.target,session:null,pending:false,busy:false,closed:false,ended:false};
    dragPress=d;pressed=true;
    Promise.resolve(ui.drag(part)).then(session=>{
      d.session=session;if(!session){if(dragPress===d)finishDrag(d.id);return;}pumpDrag(d);
    },error=>{if(dragPress===d)finishDrag(d.id);ui.error(error);});
  }
  const passive=passivePetGesture();
  let mouse=null,motionSerial=0,usedMotion=0,passiveSpan=null,visitSerial=0,visitEpoch=0; const visitEnabled=ui.visitAcknowledgement===true;
  const reactionNow=()=>ui.verifying&&ui.passiveNow?ui.passiveNow():performance.now();
  const hasPassive=()=>typeof ui.contactDetail==='function'&&typeof ui.onPassiveGesture==='function';
  const diag=ui.passiveDiagnostic;
  const canvasIds=diag?new WeakMap():null;let nextCanvasId=0;
  function canvasId(c){if(!canvasIds||!c)return null;if(!canvasIds.has(c))canvasIds.set(c,++nextCanvasId);return canvasIds.get(c);}
  const resetPassive=(reason='unspecified',e=null)=>{
    if(diag)diag({kind:'passiveReset',at:performance.now(),reason:typeof reason==='string'?reason:reason?.type??'event',hadMouse:!!mouse,serial:motionSerial,used:usedMotion,mouseCanvasId:canvasId(mouse?.canvas),currentCanvasId:canvasId($('canvas')),
      ...(e?{eventType:e.type,trusted:e.isTrusted,mouseType:e.pointerType??null,buttons:e.buttons??null,canvas:e.target===$('canvas'),related:e.relatedTarget===null?'null':e.relatedTarget===$('canvas')?'canvas':e.relatedTarget?.tagName??'other'}:{})});
    if(visitEnabled){visitEpoch++;if(['pointerdown','dblclick','drag-release','dragenter','blur','screen-origin-or-canvas','pointerout','pointerleave','pointercancel','cursor-busy','probe-hidden','host-clearTouch'].includes(typeof reason==='string'?reason:reason?.type)||String(reason).startsWith('command:'))ui.cancelVisit?.();}
    passive.reset();mouse=null;usedMotion=motionSerial;passiveSpan=null;
  };
  // A detail belongs to the same visible skin ray as its coarse part. Keep
  // the legacy point shape when a richer region cannot be established.
  function contactDetail(point) {
    const detail=ui.contactDetail?.(point);
    return contactIdentity(detail)&&detail.broadPart===point.part?detail:null;
  }
  function detailed(point,gesture) {
    return point.detail?{...point,gesture,dwellMs:Math.max(0,reactionNow()-pressAt)}:point;
  }
  function rememberMouse(e) {
    // Verification supplies a fake clock only in the existing isolated fixture.
    const trusted=e.isTrusted||(ui.verifying&&typeof ui.passiveNow==='function');
    if(!hasPassive()||!trusted||e.pointerType!=='mouse'||!e.isPrimary||e.buttons!==0||
        e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.target!==$('canvas')||
        ![e.clientX,e.clientY,e.screenX,e.screenY].every(Number.isFinite)){
      if(diag)diag({kind:'rememberRejected',trusted:e.isTrusted,mouse:e.pointerType==='mouse',primary:e.isPrimary,buttons:e.buttons,modifier:!!(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey),canvas:e.target===$('canvas')});
      resetPassive('remember-rejected',e);return;
    }
    const client=[e.clientX,e.clientY],screen=[e.screenX,e.screenY];
    const origin=[screen[0]-client[0],screen[1]-client[1]];
    // Moving/resizing the host can change local coordinates while the real
    // mouse stays still. Such movement cannot count toward a rub.
    const changedOrigin=mouse&&Math.hypot(origin[0]-mouse.origin[0],origin[1]-mouse.origin[1]);
    if(diag)diag({kind:'rememberDelta',prior:!!mouse,clientDelta:mouse?Math.hypot(client[0]-mouse.client[0],client[1]-mouse.client[1]):null,screenDelta:mouse?Math.hypot(screen[0]-mouse.screen[0],screen[1]-mouse.screen[1]):null,originDelta:changedOrigin??null,originReset:!!(mouse&&(mouse.canvas!==e.target||changedOrigin>3))});
    if(mouse&&(mouse.canvas!==e.target||changedOrigin>3))resetPassive('screen-origin-or-canvas',e);
    // Compare to the last landmark, not the last raw event: a high-polling-rate
    // mouse can advance by <1 CSS pixel per event along exactly the same stroke.
    let landmark=mouse?.landmark??screen;
    if(mouse&&Math.hypot(screen[0]-landmark[0],screen[1]-landmark[1])>=1){motionSerial++;landmark=screen;}
    mouse={canvas:e.target,client,screen,origin,landmark,serial:motionSerial};
    if(diag)diag({kind:'rememberAccepted',at:performance.now(),serial:motionSerial,used:usedMotion,canvas:e.target===$('canvas'),canvasId:canvasId(e.target)});
  }
  let leafHold=null,leafTimer=null,leafSeed=null,leafConsumed=false;
  const kind=point=>point.part==='head'?'pet':point.part==='tail'?'tail':'poke';
  const live=entry=>entry.canvas===$('canvas')&&!editing()&&(!document.hidden||ui.verifying)&&(ui.validTouch?.(entry.point)??true);
  const hit=point=>ui.touch(kind(point),point).catch(ui.error);
  const glance=point=>{try{ui.reflect?.(kind(point),point);}catch(error){ui.error(error);}};
  const taps=tapArbiter({doubleClickMs:ui.doubleClickMs,valid:live,
    settle:entry=>hit(entry.point),reflect:entry=>glance(entry.point),discard:entry=>ui.discardTouch?.(entry.point),
    open:()=>command('chat').catch(ui.error)});
  function stopLeafHold(){
    clearTimeout(leafTimer);leafTimer=null;leafSeed=null;
    if(leafHold){try{ui.releaseLeafHold?.(leafHold);}catch(error){ui.error(error);}leafHold=null;}
  }
  function leafPoint(seed){
    if(!pressed||editing()||(document.hidden&&!ui.verifying)||seed.canvas!==$('canvas'))return null;
    const box=seed.canvas.getBoundingClientRect(),{clientX:x,clientY:y}=seed;
    if(document.elementFromPoint(x,y)!==seed.canvas)return null;
    const point=relativePoint(x,y,box);if(!point||point.x<0||point.x>=1||point.y<0||point.y>=1)return null;
    return {...point,part:'tail'};
  }
  function armLeafHold(e,point,paired){
    if(paired||point?.part!=='tail'||!ui.prepareLeafHold)return;
    const initial=ui.prepareLeafHold(point);if(!initial)return;
    const seed={canvas:e.target,clientX:e.clientX,clientY:e.clientY,x:e.screenX,y:e.screenY,id:e.pointerId,start:performance.now(),initial};leafSeed=seed;
    const check=()=>{
      leafTimer=null;if(leafSeed!==seed)return;
      try{const now=performance.now(),point=leafPoint(seed);
        if(!point||now-seed.start>=3000){leafConsumed=true;stopLeafHold();return;}
        if(!leafHold){leafHold=ui.beginLeafHold(seed.initial,point);if(!leafHold){leafConsumed=true;stopLeafHold();return;}leafConsumed=true;taps.release();if(!leafHold.attention)glance(point);}
        else if(!ui.refreshLeafHold(leafHold,point)){stopLeafHold();return;}
        leafTimer=setTimeout(check,150);
      }catch(error){leafConsumed=true;stopLeafHold();ui.error(error);}
    };
    leafTimer=setTimeout(check,Math.max(420,Math.min(1000,Number(ui.doubleClickMs)||500)));
  }
  function clearPress(release=true) {
    finishDrag();stopLeafHold();leafConsumed=false;
    contact.cancel();pressCanvas=pressPart=pressPoint=pressStart=headSpan=strokePoint=null;
    pressed=false;if(release)taps.release();
  }
  function resetInput(reason='cancelInput',preserveDrag=false){resetPassive(reason);taps.cancel();if(preserveDrag&&dragPress)return;clearPress();}
  // The toolbar bridge and a recent hover sample can route a transparent
  // pixel to this WebView. Check current coverage before accepting contact.
  function inkAt(e) {
    if (e.target !== $('canvas')) return null;
    const p = relativePoint(e.clientX, e.clientY, e.target.getBoundingClientRect());
    if (!p || !(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1)) return null;
    try {
      const part=ui.ink(p.x,p.y);
      if(!part)return null;
      if(part==='hand-ball'){const token=ui.ballToken?.();return token?{...p,part,token}:null;}
      const point={...p,part},detail=contactDetail(point);
      return detail?{...point,detail}:point;
    }
    catch (error) { ui.error(error); return null; }
  }
  let openTimer, closeTimer, pressed = false, zoom = actualFormScale(), grip, nextZoom, resizing = false;
  $('.percent').textContent = Math.round(zoom) + '%';
  const editing = () => !editor.hidden;
  let editRect=null, editInk=null, editSize=null;
  function refreshEditorBounds() {
    editRect=editInk=editSize=null;
    const ink=ui.editorInk(),rect=editorRectangle(ink,innerWidth,innerHeight);
    if(!rect||typeof ink?.hit!=='function')return false;
    editInk=ink;editSize=[innerWidth,innerHeight];editRect=rect;
    Object.assign(editor.style,{left:(rect.left*100)+'%',top:(rect.top*100)+'%',
      right:((1-rect.right)*100)+'%',bottom:((1-rect.bottom)*100)+'%'});
    return true;
  }
  const editorPoint = point => {
    if(!editing()||!point||!editInk||!editRect||editSize?.[0]!==innerWidth||editSize?.[1]!==innerHeight)return false;
    const outline=editor.querySelector('.outline')?.getBoundingClientRect();
    return editInk.hit(point)||editorLine(point,outline,innerWidth,innerHeight);
  };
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
    const { lock, lively, paused,form } = ui.prefs();
    if(ui.formLayout&&!resizing){zoom=ui.formLayout.actual(form);$('.percent').textContent=Math.round(zoom)+'%';}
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
    if(ui.formLayout&&$('#form').disabled)return;
    nextZoom = clampScale(value);
    if (resizing) return;
    resizing = true;
    try {
      while (nextZoom !== undefined) {
        const percent = nextZoom;
        nextZoom = undefined;
        const visual=editorVisual(editing()?editInk:ui.formLayout?ui.editorInk():null);
        if(editing()&&!visual?.anchor)throw Error('当前角色支点不可用');
        zoom = ui.formLayout?await ui.formLayout.resize(ui.prefs().form,percent,visual):await invoke('desktop_scale', { percent,visual });
        $('.percent').textContent = Math.round(zoom) + '%';

      }
      await ui.bubble('follow');
      if(editing()) requestAnimationFrame(()=>{if(editing())refreshEditorBounds();});
    } finally { resizing = false; }
  }
  function edit(value) {
    close();
    more.hidden = true;
    grip = null;
    resetInput('editor');
    if(value){
      // ui.edit freezes the current body frame synchronously before the owned-canvas measurement.
      const freeze=ui.edit(true);
      if(!refreshEditorBounds()){
        editor.hidden=true;editRect=editInk=editSize=null;ui.edit(false).catch(ui.error);ui.error();return;
      }
      editor.hidden=false;freeze.catch(ui.error);
    }else{
      editor.hidden=true;editRect=editInk=editSize=null;ui.edit(false).catch(ui.error);
    }
  }
  async function command(action) {
    resetPassive('command:'+action);
    if (action === 'prefs') return sync();
    if (action === 'actions') return submenu($('#actions').hidden);
    if (action === 'toys') {close();return ui.toys();}
    if (action === 'fluke-bubble') {close();return ui.flukeBubble();}
    if(action==='air-ball'){close();return ui.airBall?.();}
    if (action === 'edit') return edit(true);
    if (action === 'hide' || action === 'show') {
      if (action === 'hide') {
        close();
        more.hidden = true;
        editor.hidden = true;editRect=editInk=editSize=null;
        resetInput('hide');
      }
      return ui.visible(action === 'show');
    }
    if (!['lively', 'lock'].includes(action)) close();
    if (action === 'extras') {
      if (editing()) edit(false);
      more.hidden = false;
    } else if (action === 'form' || action === 'pause') {
      resetInput('form-or-pause');$('#' + action).click();
    } else if (['lively','jetson','lock'].includes(action)) {
      $('#' + action).click();
    } else if (['chat','details','settings'].includes(action)) {
      more.hidden = true;
      await ui.bubble(action==='chat'?'chat-open':action);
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
  $('.percent').onclick = () => scale(ui.formLayout?defaultFormScale(ui.prefs().form):100).catch(ui.error);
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
      const rect=editor.getBoundingClientRect();
      grip = { x: event.screenX, y: event.screenY, zoom, id: event.pointerId,
        size:{width:rect.width*100/zoom,height:rect.height*100/zoom} };
    };
    button.onpointermove = event => {
      if (grip?.id === event.pointerId) scale(handleScale(grip.zoom, event.screenX - grip.x,
        event.screenY - grip.y, corner, grip.size)).catch(ui.error);
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = () => { grip = null; };
    editor.append(button);
  }
  document.addEventListener('contextmenu', event => {
    if (!event.target.matches('canvas')) return;
    event.preventDefault();
    const surface=inkAt(event);
    if (editorPoint([event.clientX/innerWidth,event.clientY/innerHeight]) || (surface && surface.part!=='hand-ball')) edit(true);
  });
  document.addEventListener('dblclick',event=>{
    resetPassive('dblclick',event);if(editing()||pressed||event.target!==$('canvas'))return;
    const point=inkAt(event);
    if(point&&point.part!=='hand-ball'&&!lastBallPress&&!priorBallPress)taps.double({canvas:event.target,part:point.part,point});
  });
  // Lazily bracket the actual horizontal head chord on the first meaningful
  // move, with at most ten one-pixel contact probes per gesture. A narrow fringe
  // has a small threshold; an open transparent margin contributes nothing.
  function horizontalHeadChord(start,canvas){
    const box=canvas.getBoundingClientRect(),step=Math.max(6,Math.min(22,12*zoom/100));
    const center=relativePoint(start.clientX,start.clientY,box);if(!center)return 20;
    const us=[-1,1].flatMap(sign=>Array.from({length:5},(_,i)=>center.x+sign*(i+1)*step/box.width));
    const parts=ui.inkRow(us,center.y);let extent=0;
    for(let side=0;side<2;side++)for(let i=0;i<5&&parts[side*5+i]==='head';i++)extent+=step;
    return Math.max(20,extent+step);
  }
  document.addEventListener('pointerdown',e=>{
    if(!e.isPrimary)return;
    resetPassive('pointerdown',e);
    if(!e.target.matches('canvas')||e.button!==0){clearPress();return;}
    if(!more.hidden){more.hidden=true;resetInput('more-close');return;}
    if(editing()&&!editorPoint([e.clientX/innerWidth,e.clientY/innerHeight])){clearPress();return;}
    const point=editing()?null:inkAt(e);
    if(!editing()&&!point){clearPress();return;}
    if(pressed)clearPress();
    priorBallPress=lastBallPress;lastBallPress=point?.part==='hand-ball';
    if(point&&point.part!=='hand-ball')ui.onBodyPress?.(); // A real character hit; merely hovering a menu, a prop or a transparent pixel does not dismiss a rest.
    pressed=true;pressCanvas=e.target;pressPart=point?.part;pressPoint=point;pressStart=e;pressAt=reactionNow();headSpan=strokePoint=null;
    const paired=point&&point.part!=='hand-ball'?taps.hold({canvas:pressCanvas,part:pressPart,point}):false;
    if(point)try{armLeafHold(e,point,paired);}catch(error){stopLeafHold();ui.error(error);}
    close();
    contact.begin(e,editing(),innerWidth,{part:pressPart,locked:ui.prefs().lock});
    if(e.isTrusted)e.target.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove',e=>{
    if(dragPress){
      const d=dragPress;if(e.pointerId!==d.id)return;
      if(!(e.buttons&1)||d.canvas!==$('canvas')){finishDrag(d.id);return;}
      d.pending=true;pumpDrag(d);return;
    }
    if(!pressed){rememberMouse(e);return;}
    if(!contact.matches(e))return;
    if(!(e.buttons&1)){clearPress();return;}
    if(pressCanvas!==$('canvas')||e.target!==pressCanvas){resetInput('pressed-canvas-changed');return;}
    if(pressPart==='hand-ball'){if(Math.hypot(e.screenX-pressStart.screenX,e.screenY-pressStart.screenY)>8)clearPress();return;}
    if(leafSeed&&Math.hypot(e.screenX-leafSeed.x,e.screenY-leafSeed.y)>6){leafConsumed=true;stopLeafHold();}
    let point=null,inside=true;
    if(pressPart==='head'){
      if(headSpan===null&&Math.hypot(e.screenX-pressStart.screenX,e.screenY-pressStart.screenY)>=4){
        try{headSpan=horizontalHeadChord(pressStart,pressCanvas);}catch(error){ui.error(error);headSpan=48;}
      }
      point=inkAt(e);inside=point?.part==='head';
    }
    const move=contact.move(e,{headInside:inside,headSpan:headSpan??undefined});
    if(move?.action==='stroke'&&inside){
      if(!strokePoint)taps.release();
      strokePoint=detailed(point,'rub');glance(strokePoint);
    }
    if(move?.action==='hold'){
      // A drag produces no tap. Withdraw only its provisional pose; a separate
      // completed single retains its ordinary native validity/deadline.
      const grabbedPart=editing()?null:pressPart;ui.cancelReflex?.();clearPress();
      // Keep actual pointer capture until release; no OS title-bar drag.
      // Synthetic prior fixture still records the gesture, never physical input.
      if(e.isTrusted||ui.verifying)beginDrag(e,grabbedPart);
    }
  });
  document.addEventListener('pointerup',e=>{
    if(finishDrag(e.pointerId)){resetPassive('drag-release',e);return;}
    if(!contact.matches(e))return;
    resetPassive('pointerup',e);
    if(pressPart==='hand-ball'){
      const initial=pressPoint,point=pressCanvas===e.target&&inkAt(e),start=pressStart;
      clearPress();
      if(point?.part==='hand-ball'&&point.token===initial.token&&reactionNow()-pressAt<=500&&Math.hypot(e.screenX-start.screenX,e.screenY-start.screenY)<=8)
        Promise.resolve(ui.nudgeBall?.(initial.token)).catch(ui.error);
      return;
    }
    const consumed=leafConsumed;const result=contact.finish(e),canvas=pressCanvas,part=pressPart,stroke=strokePoint,initial=pressPoint;
    const point=result==='tap'&&canvas===e.target&&canvas===$('canvas')&&inkAt(e);
    const accepted=point&&point.part===part&&contactIdentity(point.detail)===contactIdentity(initial?.detail)?detailed(point,'tap'):null;
    clearPress(false);
    if(consumed){taps.release();return;}
    if(result==='stroke'&&stroke&&canvas===$('canvas')){taps.release();hit(stroke);return;}
    if(accepted){
      let committedPoint=accepted;
      try{committedPoint=ui.prepareTouch?.(accepted,e.isTrusted)??accepted;}catch(error){ui.error(error);}
      taps.tap({canvas,part,point:committedPoint});
    }else taps.release();
  });
  for(const event of ['pointercancel','lostpointercapture'])document.addEventListener(event,e=>{
    resetPassive(event,e);if(!finishDrag(e.pointerId)&&contact.matches(e))clearPress();
  });
  // A completed tap remains an eligible single while focus moves elsewhere.
  // Blur only cancels the still-pressed pointer gesture. Explicit hide/form/edit
  // changes continue to cancel the pending owner-specific tap queue.
  window.addEventListener('blur', e=>{resetPassive('blur',e);clearPress();});
  document.addEventListener('pointerout',e=>{if(e.target===$('canvas')&&e.relatedTarget!==e.target)resetPassive('pointerout',e);});
  document.addEventListener('dragenter',e=>resetPassive('dragenter',e));
  window.addEventListener('pagehide', ()=>resetInput('pagehide'), {once:true});
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput('visibility-hidden'); });
  window.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || (e.key !== 'Escape' && e.target.matches?.('input,textarea'))) return;
    if (e.key === 'Escape') {
      if (editing()) edit(false);
      else { close(); more.hidden = true; }
    } else if (e.key === 'F2' || e.key === 'ContextMenu') edit(true);
    else if (editing() && e.key.toLowerCase() === 'f') $('#form').click();
    else if (editing() && ['0','+','=','-','_'].includes(e.key))
      scale(e.key === '0' ? (ui.formLayout?defaultFormScale(ui.prefs().form):100) : zoom + ('+='.includes(e.key) ? 1 : -1)).catch(ui.error);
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
  let pass=false,pending=false,lost=false,retryAt=0;
  const cursor=cursorProbeGate();
  async function yieldUnknownRoute(){
    if(lost&&(pass===true||pass===null&&performance.now()<retryAt))return pass;
    lost=true;
    try{pass=await invoke('set_click_through',{enabled:true})===true?true:null;}
    catch{pass=null;}
    if(pass===null)retryAt=performance.now()+5*CURSOR_PERIOD_MS;
    return pass;
  }
  function reactToPassive(point,ink,element){
    if(!hasPassive()||!point||!ink||element!==$('canvas')||!mouse||
       mouse.canvas!==element||taps.busy()||!more.hidden||
       ui.canPassiveGesture?.()!==true){
      if(diag)diag({kind:'passiveRejected',configured:hasPassive(),point:!!point,ink:ink??null,canvas:element===$('canvas'),mouse:!!mouse,sameCanvas:mouse?.canvas===element,tapBusy:taps.busy(),controlsHidden:more.hidden,host:ui.passiveEligibilityState?.()});
      resetPassive('passive-rejected');return;}
    const position=[point[0]*innerWidth,point[1]*innerHeight];
    const sampleDelta=Math.hypot(position[0]-mouse.client[0],position[1]-mouse.client[1]);
    if(sampleDelta>4){if(diag)diag({kind:'positionMismatch',sampleDelta});resetPassive('probe-position-mismatch');return;}
    const moved=mouse.serial>usedMotion;usedMotion=mouse.serial;if(visitEnabled&&moved)ui.cancelVisit?.();
    const p={x:point[0],y:point[1],part:ink},detail=contactDetail(p);
    if(!detail){if(diag)diag({kind:'detailRejected',ink});resetPassive('no-detail');return;}
    if(ink==='head'&&moved&&passiveSpan===null){
      passiveSpan=typeof ui.inkRow==='function'?horizontalHeadChord({clientX:position[0],clientY:position[1]},element):64;
    }else if(ink!=='head')passiveSpan=null;
    const event=passive.sample({at:reactionNow(),canvas:element,position,detail,moved,headSpan:passiveSpan??64});
    if(diag)diag({kind:'passiveSample',moved,region:detail.region,side:detail.side,span:passiveSpan??64,threshold:passiveRubThreshold(passiveSpan??64,detail.region),result:event?.kind??null});
    if(!event)return;
    // No synthetic button, tap, relationship receipt, raw screen coordinate,
    // drag, or model call. The runtime verifies the local owner before posing.
    const visit=visitEnabled&&event.kind==='hover'?{serial:++visitSerial,current:(()=>{const epoch=visitEpoch,serial=motionSerial;return()=>epoch===visitEpoch&&serial===motionSerial&&mouse?.canvas===element;})()}:null;
    try { Promise.resolve(ui.onPassiveGesture({...event,gesture:event.kind,point:p,detail,...(visit?{visit}:{})})).catch(ui.error); }
    catch(error){ui.error(error);}
  }
  async function probe(sample) {
    if (document.hidden&&!ui.verifying){resetPassive('probe-hidden');return;}
    if (pending) return;
    if(cursor.busy){
      resetPassive('cursor-busy');
      // The cursor RPC can still be stuck when its first passive-route acknowledgement failed.
      // Retry only the route after a short backoff; never queue a second cursor request.
      if(lost&&pass===null&&performance.now()>=retryAt){
        pending=true;try{return await yieldUnknownRoute();}finally{pending=false;}
      }
      return;
    }
    pending = true;
    const idleTicket=ui.idlePointerTicket?.();
    const idleStarted=idleTicket===undefined?undefined:performance.now();
    const idleSample=known=>idleTicket===undefined?undefined:{ticket:idleTicket,started:idleStarted,known};
    try {
      const point = await cursor.read(()=>ui.verifying ? sample : invoke('desktop_cursor'));
      if(point!==null&&(!Array.isArray(point)||point.length!==2||!point.every(v=>Number.isFinite(v)&&v>=0&&v<1)))throw Error('invalid cursor sample');
      if(editing()&&!grip&&(editSize?.[0]!==innerWidth||editSize?.[1]!==innerHeight))refreshEditorBounds();
      const element = point && document.elementFromPoint(point[0] * innerWidth, point[1] * innerHeight);
      // Native cursor polling already exists: cancel if the window or pointer
      // moved under a held stationary finger, including no DOM pointermove.
      if(leafSeed&&(!point||element!==leafSeed.canvas||Math.hypot(point[0]*innerWidth-leafSeed.clientX,point[1]*innerHeight-leafSeed.clientY)>6)){leafConsumed=true;stopLeafHold();}
      const dock = element?.closest('.pet-dock');
      const bridge = point && !toolbar.hidden && Math.abs(point[0] - .5) * innerWidth <= 94 && point[1] > .68;
      const controls = editorPoint(point) || pressed || grip || dock || bridge || element?.closest('#controls,.toy-bead,.editor .grip,.editor .edit-tools button');
      const ink = !editing() && !controls && point && ui.ink(...point);
      if(diag)diag({kind:'probeBeforePointer',at:performance.now(),mouse:!!mouse,mouseCanvasId:canvasId(mouse?.canvas),currentCanvasId:canvasId($('canvas')),focused:document.hasFocus(),hidden:document.hidden,ink:ink??null,controls:!!controls,point:!!point,delta:mouse&&point?Math.hypot(point[0]*innerWidth-mouse.client[0],point[1]*innerHeight-mouse.client[1]):null});
      ui.pointer(editing() || pressed || dock || element?.closest('#controls,.toy-bead') ? null : point,!!(editing()||controls||ink),idleSample(true));
      if(diag)diag({kind:'probeAfterPointer',at:performance.now(),mouse:!!mouse});
      hover(!!(dock || bridge || ink&&ink!=='hand-ball'));
      // While outside, keep the window passive until the next confirmed hit.
      const ignore = !controls && !ink;
      if (pass !== ignore) pass = await invoke('set_click_through', { enabled: ignore });
      if(pass===false&&!controls&&!ignore&&ink!=='hand-ball'){
        try{reactToPassive(point,ink,element);}catch(error){resetPassive('passive-exception');ui.error(error);}
      }else {if(diag)diag({kind:'routeRejected',pass,controls:!!controls,ignore,dock:!!dock,bridge:!!bridge,ink:ink??null});resetPassive('probe-route-rejected');}
      lost=false;return pass;
    } catch (error) {
      // A lost sample or broken projection is not permission to capture pixels.
      // Cancel only an unfinished press; a completed tap retains its own receipt.
      resetPassive('probe-exception');grip=null;clearPress();close();
      try{ui.pointer(null,true,idleSample(false));}catch{} // Unknown cannot grant private play.
      // Reassert the route on the first loss even if the last-known state was
      // passive. An unanswered native write is not a successful handoff.
      return await yieldUnknownRoute();
    } finally { pending = false; }
  }
  if (!ui.verifying) {
    const timer = setInterval(probe, CURSOR_PERIOD_MS);
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
  }
  sync();
  const passiveThresholdAt=ui.passiveFixture===true?(point,detail)=>{
    const element=$('canvas'),box=element.getBoundingClientRect();
    const span=detail.broadPart==='head'?horizontalHeadChord({clientX:box.left+point[0]*box.width,clientY:box.top+point[1]*box.height},element):64;
    return {span,threshold:passiveRubThreshold(span,detail.region)};
  }:undefined;
  return { sync, probe, command, scale, editing, cancelInput:resetInput, refreshEditorBounds:()=>editing()&&refreshEditorBounds(), ...(passiveThresholdAt?{passiveThresholdAt}:{}) };
}
