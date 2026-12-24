import {connectStomach,resolveStomachDrop} from './stomach.mjs';

// Only DOM presentation is here; the life owner still commits posture,
// revision, current toy and stored book state in the composition root.
export function paintShelf($,{catalog,life},currentPosture) {
  $('[data-posture=invite]').textContent = life.pending ? '取消邀请' : '邀她休息';
  if (catalog) $('#shelf').replaceChildren(...catalog.map(book => {
    const line = document.createElement('div');
    line.textContent = '《' + book.title + '》 ' + book.bookmark.through + ' / ' + book.unit_count;
    return line;
  }));
  const reading = life.reading;
  const play = life.toys, bead = play?.target === 'pearl' ? '珍珠' : '珊瑚珠';
  $('#activity').textContent = play ? (play.phase === 'beside' ? '停在' : '走向') + bead + (play.phase === 'beside' ? '旁' : '') : reading && reading.phase !== 'shelved'
    ? reading.book.title + ' · ' + ({ awaiting_book: '待取书', awaiting_seat: '待落座', reading: '阅读中', paused: '已暂停' }[reading.phase] ?? '')
    : ({ idle: '站立', nap: '小憩', eat: '吃点心', read: '看书', sit: '坐下', walk: '散步' }[currentPosture] ?? currentPosture);
}

export function wireDesktopPanels({$,tauri,notice,dropState,preferences,controls,windowOwner,shelf}) {
  // This is the only explicit off-character feeding target; its enclosing
  // details/section remains hidden until the user opens the files panel.
  const feed=document.createElement('div');
  feed.dataset.stomachFeedTarget='';feed.className='stomach-feed';
  feed.textContent='投喂区：把文件拖到这里（原件留在原处）';
  $('#items').before(feed);
  const files = connectStomach(tauri, items => {
    $('#count').textContent = items.length;
    $('#items').replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.textContent = '退回 · ' + item.name;
      button.onclick = () => files.release(item.id);
      return button;
    }));
  }, notice, position=>{
    const canvas=$('canvas'),dpr=devicePixelRatio,s=dropState();
    const rendered=canvas&&canvas.width===Math.round(innerWidth*Math.min(dpr,2))&&
      canvas.height===Math.round(innerHeight*Math.min(dpr,2));
    const enabled=Boolean(s.renderer&&rendered&&!s.loading&&!s.hidden&&!s.paused&&!s.editing&&!s.dragging&&!s.feedBlocked&&
      (s.verifying||!document.hidden));
    return resolveStomachDrop(position,{enabled,dpr,width:innerWidth,height:innerHeight,canvas,
      elementAt:(x,y)=>document.elementFromPoint(x,y),hit:(x,y)=>s.renderer.contactAt(x,y)});
  });
  files.refresh();
  for (const option of ['jetson', 'lock', 'lively']) {
    const input = $('#' + option);
    input.onchange = () => {
      preferences.beforeChange(option,input.checked);
      if (!preferences.verifying()) localStorage.setItem('aqua.' + option, String(input.checked));
      controls().sync();
      if (preferences.syncAllowed()) windowOwner.visibility().catch(() => notice('桌面状态未同步。'));
    };
  }
  $('#undo').onclick = files.undo;
  $('#close').onclick = windowOwner.close;
  window.addEventListener('pagehide', () => files.dispose(), { once: true });
  window.addEventListener('resize', windowOwner.resize);
  $('#form').onclick = () => windowOwner.toggleForm().catch(() => notice(windowOwner.formFailure()));
  $('#pause').disabled = false;
  $('#pause').onclick = () => {
    $('#pause').textContent = windowOwner.togglePause() ? '继续' : '暂停';
    controls().sync();
    windowOwner.visibility().catch(() => notice('位置未同步。'));
  };
  document.addEventListener('visibilitychange', () => windowOwner.visibility().catch(() => notice('位置未同步。')));
  $('#map').onclick = async event => {
    if (!windowOwner.active() || $('#lock').checked || !event.detail) return;
    const rect = $('#map').getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    $('#controls').hidden = true;
    await windowOwner.move([Math.max(0, Math.min(1, x)), y > 0.9 ? 1 : Math.max(0, y)], 'move');
  };
  $('#gift').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData($('#gift'));
    const book = { key: { id: crypto.randomUUID(), edition: '1' }, title: data.get('title').trim(),
      units: data.get('text').split(/\r?\n/).map(line => line.trim()).filter(Boolean) };
    try {
      await shelf.gift(book);
      notice('已加入本机书架。');
      $('#gift').reset();
      await shelf.refresh();
    } catch { notice('赠书未确认，请检查内容和书架。'); }
  };
  return files;
}
export function createDesktopNotice($,rendererReady){
  let toast;
  return text=>{
    clearTimeout(toast);
    $('#notice').textContent=text;
    if(rendererReady()&&text)toast=setTimeout(()=>{$('#notice').textContent='';},3500);
  };
}

export function paintMotionStatus($,{life,blocked,manual,source}){
  const last = life.last_decision;
  const origin = last?.source === 'jetson' ? 'Jetson' : '本地';
  const label = blocked ? '免打扰' : $('#lock').checked ? '已锁定' : manual ? '手动移动'
    : life.motion ? ({ jetson:'Jetson', manual:'手动' }[life.motion_source] ?? '本地') + ' · ' + life.motion.prompt
    : last ? origin + ' · ' + ({ keep: '保持当前活动', stop: '停下', move: '当前无移动目标', tail: life.tail ? '调整尾姿' : '保持当前活动' }[last.action] ?? '休息')
    : '等待自主选择';
  const sourceLabel=source==='neural'?'神经导航':'基础导航 · 缺少可用权重';
  $('#motionStatus').textContent=sourceLabel+'　'+label;
}

export function paintDeskLabel($,{controller,approaching,pending}){
  const b=$('[data-posture=own-desk]');if(!b)return;
  b.hidden=!controller;
  const caption=approaching?'取消摆桌':(controller?.active||pending)?'收起小桌':'小桌边歇会儿';
  if(b.textContent!==caption)b.textContent=caption;
}
