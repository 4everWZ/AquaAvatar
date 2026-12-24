/* Thin DOM adapter for alpha.15's Bubble and BubbleTabs. Chat and memory
   remain in the personal Chat session, preferences remain in the main window. */
import { bubbleEdgeControl } from './bubble_edge.mjs';
import { homeSettings } from './home_settings.mjs';
import { preparePhoto } from './chat_image.mjs';
import { voiceComposer } from './chat_voice.mjs';
import { systemReadback } from './chat_readback.mjs';
const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const { invoke } = window.__TAURI__.core;
homeSettings({input:$('#home-address'),save:$('#home-save'),open:$('#home-open'),clear:$('#home-clear'),note:$('#home-note'),invoke});
const { emit, listen } = window.__TAURI__.event;
const root = document.documentElement;
const params = new URLSearchParams(location.search);
let chat = { revision: -1, connection: 'unknown', busy: false, messages: [] };
let prefs = null;
let pending = false;
let confirming = '';
let expanded = params.get('mode') === 'expanded';
let tab = params.get('tab') === 'settings' ? 'settings' : 'chat';
let error = '';
let timer, status;
let refreshing = false;
let sequence = 0;
let draftQueue = Promise.resolve();
let draftChanged = false;
let beforeTranscript = null; // Unconfirmed recognition and edits stay in this WebView until ordinary Send.
let composing = false;
let memoryEdit=null,memoryComposing=false;
let following = true;
let photo = null, preparing = false, photoEpoch = 0, submittedPhotoText = null;
let messageSignature, memorySignature, worldSignature, voicePreview='';
let speechKey, draftLayoutKey, layoutFixture = false;
const draft = $('#draft');
const messages = $('#messages');
const voice = voiceComposer({ $, invoke, state:()=>chat, isCheck:()=>status?.voiceCheck===true,
  recordAvailable:()=>status?.recordingCheck===true||status?.recordingAllowed===true,
  recordCheck:()=>status?.recordingCheck===true,
  canRecord:()=>tab==='chat'&&(status?.recordingCheck===true||status?.recordingAllowed===true),
  recordSource:async()=>{if(status?.recordingCheck===true)return (await import('./short_recording.mjs')).syntheticRecording();
    if(status?.recordingAllowed!==true)throw Error('当前录音权限不可用。');return navigator.mediaDevices.getUserMedia({audio:true,video:false});},
  report:text=>{error=text;updateControls();}, redraw:()=>updateControls(), refresh, presentReply, clearPreview, reviewTranscript });

const bubbleEdge=bubbleEdgeControl({button:$('#bubble-edge'),note:$('#bubble-edge-detail'),quickStop:$('#edge-stop'),lean:$('#bubble-lean'),leanRow:$('#bubble-lean-row'),leanNote:$('#bubble-lean-note'),invoke,refresh});
const readback = systemReadback({ $, invoke, view:()=>({chat,tab,expanded,permitted:status?.readbackAllowed===true,voiceBusy:voice.engaged()||pending||!!confirming}),
  isCheck:()=>status?.readbackCheck===true, report:text=>{error=text;updateControls();} });
const connectionLabels = { local: '本地试写', unknown: '正在连接', connecting: '连接 Jetson', ready: 'Jetson 在线', offline: '连接中断' };
const moodLabels = { calm: '平静', cheerful: '开心', sleepy: '困倦', pouty: '小傲娇', focused: '专注' };
const sceneLabels = { chat: '闲聊', late_night: '深夜', quiet_work: '专注', rest: '休息' };
const postureLabels = {
  idle: '站立', sit: '坐着', read: '看书', eat: '吃点心', nap: '睡觉', walk: '走动',
  close_book: '合书', put_book: '放书', stand: '起身', stroll: '散步', sit_bed: '坐到床边', tuck_in: '盖被子',
};
const locationLabels = { sofa: '沙发', room: '房间', bedside: '床边', bed: '床上' };
const bookLabels = { hand: '手里', sofa: '沙发边', unknown: '位置未确认' };
const readingLabels = { awaiting_book: '待取书', awaiting_seat: '待落座', reading: '阅读中', paused: '已暂停' };
const setText = (selector, value) => { $(selector).textContent = value; };
function block(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
const host = action => invoke('desktop_bubble', { action });
const tray = action => emit('aqua:tray', action);
const data = (action, text = null, memoryId = null, expectedText = null) => invoke('desktop_bubble_data', { action, text, memoryId, expectedText });
const canSend = () => !pending && !chat.busy && ['ready', 'local'].includes(chat.connection)
  && !voice.engaged() && !confirming && !preparing && (!photo || chat.image_input === true) && (!!draft.value.trim() || !!photo);

function discardPhoto() {
  ++photoEpoch; preparing = false; photo = null;
  $('#image-file').value = '';
  $('#image-preview img').removeAttribute('src');
  $('#image-preview').hidden = true;
}

async function selectPhoto(file) {
  if (!file || pending || chat.busy || !chat.image_input) return;
  const epoch = ++photoEpoch;
  preparing = true; error = ''; updateControls();
  try {
    const result = await preparePhoto(file);
    if (epoch === photoEpoch) {
      photo = result; $('#image-preview img').src = result.url; $('#image-preview').hidden = false;
    }
  } catch (cause) { if (epoch === photoEpoch) error = cause?.message || '这张图片无法读取。'; }
  finally { if (epoch === photoEpoch) { preparing = false; $('#image-file').value = ''; updateControls(); } }
}

// Grow only the existing input, then scroll inside it. Native host window and hit region never change.
function fitDraft() {
  if (!draft.clientWidth) return;
  const key = JSON.stringify([expanded, draft.clientWidth, window.innerHeight, draft.value]);
  if (key === draftLayoutKey) return;
  draftLayoutKey = key;
  const oldTop = draft.scrollTop;
  const end = document.activeElement === draft && draft.selectionStart === draft.value.length && draft.selectionEnd === draft.value.length;
  const min = expanded ? 42 : 22;
  const max = expanded ? Math.max(min, Math.min(132, Math.floor(innerHeight * .28))) : 44;
  draft.style.height = min + 'px';
  draft.style.height = Math.max(min, Math.min(max, draft.scrollHeight)) + 'px';
  draft.scrollTop = end ? draft.scrollHeight : oldTop;
  if (following && expanded && tab === 'chat') scrollLatest();
}
function updateControls() {
  fitDraft();
  readback.draw();
  voice.draw(!!photo || preparing || pending || beforeTranscript!==null);
  const local = chat.connection === 'local';
  const busy = !!chat.busy;
  const offline = chat.connection === 'offline';
  root.dataset.connection = chat.connection;
  root.dataset.busy = String(busy);
  setText('#connection', voice.recognizing() ? '正在转写' : busy ? '正在回复' : connectionLabels[chat.connection] ?? '正在连接');
  draft.placeholder = local ? '写下想说的话…' : '和 Aqua 说话…';
  $('#undo-transcript').hidden=beforeTranscript===null;
  draft.setAttribute('aria-label',beforeTranscript===null?'发给 Aqua 的消息':'普通话转写草稿，可修改，按发送后才进入对话');
  setText('#draft-note', beforeTranscript!==null?'转写草稿 · 可修改后发送':draft.value.length > 3600 ? draft.value.length + ' / 4000' : local ? '仅本地 · Shift + Enter 换行' : 'Shift + Enter 换行');
  $('[data-action="send"]').disabled = !canSend();
  const pick = $('[data-action="pick-image"]');
  pick.hidden = !!photo || voice.engaged() || beforeTranscript!==null;
  pick.disabled = pending || busy || preparing || voice.engaged();
  pick.setAttribute('aria-disabled', String(!chat.image_input || pick.disabled));
  pick.title = preparing ? '正在准备图片' : chat.image_input ? '选择图片，仅本次发送' : '当前连接不支持图片，可继续文字聊天';
  $('#image-preview').disabled = pending;
  $('[data-action="send"]').hidden = busy || voice.engaged();
  $('[data-action="stop"]').hidden = !busy;
  $('[data-action="stop"]').disabled = pending;
  $('[data-action="clear"]').disabled = pending || busy || !chat.messages.length;
  $('[data-action="compact-chat"]').disabled = pending || busy || !chat.messages.length || chat.connection !== 'ready';
  $('[data-action="clear-memories"]').disabled = pending || !!memoryEdit || !(chat.memories?.length);
  $('#memory-submit').disabled = pending || memoryComposing || !$('#memory-text').value.trim() || chat.revision < 0 || (!memoryEdit&&(chat.memories?.length ?? 0) >= 30);
  $('[data-action="memory-cancel"]').disabled=pending;
  $('#memory-text').disabled=pending;
  $$('#memory-list button').forEach(button => { button.disabled = pending || !!memoryEdit; });
  const message = error || chat.error || (offline ? '暂时连不上，草稿还在。' : '');
  $('#error-box').hidden = !message;
  setText('#error', message);
  $('[data-action="probe"]').hidden = !offline && chat.connection !== 'unknown';
  $('[data-action="probe"]').disabled = pending;
  $('#warning').hidden = !expanded || !chat.compaction_warning;
  setText('#warning', chat.compaction_warning ?? '');
  setText('#occupancy', chat.revision < 0 ? '—' : (chat.occupancy_pct ?? 0) + '%');
  $('#occupancy').title = '上下文占用 · Epoch ' + (chat.epoch ?? 0) + ' · 缓存命中 ' + (chat.cached_tokens ?? 0);
}

function scrollLatest() {
  messages.scrollTop = messages.scrollHeight;
  $('#latest').hidden = true;
}

// Publish a parallel written answer through the same chat surface, only after full audio delivery.
function presentReply(text) {
  if (!text || tab!=='chat' || (document.hidden && !status?.voiceCheck)) return false;
  voicePreview=text; renderHistory();
  const node=expanded?messages.lastElementChild:$('#speech'), pane=expanded?messages:node;
  const r=node?.getBoundingClientRect(), p=pane?.getBoundingClientRect();
  const shown=node?.textContent===text && r?.width>0 && r.height>0 && r.bottom>p.top && r.top<p.bottom;
  if(!shown)clearPreview();
  return !!shown;
}
function clearPreview() { if(voicePreview){voicePreview='';renderHistory();} }
function renderHistory() {
  const last = chat.messages.at(-1);
  const generating=chat.busy && !voice.recognizing();
  const waiting = generating && last?.role !== 'assistant';
  const signature = JSON.stringify([chat.messages, chat.readable_replies, generating, chat.connection, voicePreview]);
  if (signature === messageSignature) return;
  messageSignature = signature;
  const hint = chat.connection === 'local' ? '可以在这里试写，暂时不会收到回复。'
    : chat.connection === 'ready' ? '想聊点什么？' : '正在连接…';
  const speech = $('#speech');
  const speechText = voicePreview || (waiting ? '想一想…' : last ? (last.role === 'user' ? '我　' : '') + last.text : hint);
  const nextSpeechKey = (voicePreview ? 'voice' : waiting ? 'waiting' : last?.role ?? 'hint') + ':' + chat.messages.length;
  if (speech.textContent !== speechText || speechKey !== nextSpeechKey) {
    const previousTop = speech.scrollTop;
    speech.textContent = speechText;
    // New reply starts at its beginning; a growing reply keeps the reader's position.
    speech.scrollTop = speechKey === nextSpeechKey ? previousTop : 0;
    speechKey = nextSpeechKey;
  }
  const oldTop = messages.scrollTop;
  const oldNodes = Array.from(messages.children);
  const panelTop = messages.getBoundingClientRect().top;
  const anchor = following ? null : oldNodes.find(node => node.getBoundingClientRect().bottom > panelTop);
  const anchorOffset = anchor ? anchor.getBoundingClientRect().top - panelTop : 0;
  const nodes = [];
  if (!chat.messages.length && !generating) {
    const welcome = block('div', 'chat-welcome');
    welcome.append(block('strong', '', chat.connection === 'local' ? '本地试写' : '暂无对话'),
      block('span', '', chat.connection === 'local' ? '仅保存在本地，Aqua 不会回复' : chat.connection === 'offline' ? '可以先写草稿，重连后再发送' : '输入消息开始对话'));
    nodes.push(welcome);
  }
  chat.messages.forEach(({ role, text }, index) => {
    const readable = role==='assistant' && !!chat.readable_replies?.includes(index);
    const typing = generating && role === 'assistant' && index === chat.messages.length - 1;
    const key = JSON.stringify([role,text,readable,typing]);
    const former = oldNodes[index];
    if (former?.chatLayoutKey === key) { nodes.push(former); return; }
    const note = block('div', role === 'user' ? 'mine' : 'note', text);
    note.chatLayoutKey = key;
    note.dataset.role = role;
    note.setAttribute('role', 'article');
    note.setAttribute('aria-label', role === 'user' ? '我' : 'Aqua');
    if (readable) readback.addButton(note,index);
    if (typing) note.append(block('i', 'typing'));
    nodes.push(note);
  });
  if (voicePreview) {
    const note=block('div','note',voicePreview); note.dataset.role='assistant';
    note.setAttribute('role','article');note.setAttribute('aria-label','Aqua 的文字回复');nodes.push(note);
  } else if (waiting) {
    const note = block('div', 'note');
    note.setAttribute('aria-label', '等待回复');
    note.append(block('i', 'typing'));
    nodes.push(note);
  }
  // Keep unchanged articles mounted: updating the current response must not destroy
  // the reader's selection or jump them away from older messages.
  nodes.forEach((node, i) => {
    if (messages.children[i] !== node) messages.insertBefore(node, messages.children[i] ?? null);
  });
  while (messages.children.length > nodes.length) messages.lastElementChild.remove();
  messages.setAttribute('aria-busy', String(generating));
  if (following) scrollLatest();
  else {
    messages.scrollTop = oldTop;
    if (anchor?.parentElement === messages) {
      messages.scrollTop += anchor.getBoundingClientRect().top - messages.getBoundingClientRect().top - anchorOffset;
    }
  }
}

function renderMemory() {
  const memories = chat.memories ?? [];
  const signature = JSON.stringify([memories, chat.revision < 0, chat.summary, chat.epoch, chat.archived_count, chat.compaction_count]);
  if (memorySignature === signature) return;
  memorySignature = signature;
  setText('#memory-count', chat.revision < 0 ? '正在读取…' : '长期记忆 ' + memories.length + ' / 30');
  const list = memories.map(memory => {
    const row = block('li');
    const edit=block('button','','修改');
    edit.type='button';edit.dataset.memoryEditId=memory.id;edit.setAttribute('aria-label','修改记忆卡 '+memory.text);
    const button = block('button', '', '删除记忆卡');
    button.type = 'button';
    button.dataset.memoryId = memory.id;
    button.setAttribute('aria-label', '删除记忆卡 ' + memory.text);
    const actions=block('div','memory-actions');actions.append(edit,button);
    row.append(block('span', '', memory.text), actions);
    return row;
  });
  $('#memory-list').replaceChildren(...(list.length ? list : [block('li', 'memory-empty', chat.revision < 0 ? '正在读取…' : '暂无已确认的长期记忆')]));
  setText('#summary-title', '前情摘要（Epoch ' + (chat.epoch ?? 0) + '）');
  setText('#archive-count', '压缩 ' + (chat.compaction_count ?? 0) + ' 次 · 归档 ' + (chat.archived_count ?? 0) + ' 轮');
  setText('#summary', chat.summary?.trim() || '当前尚无压缩摘要。');
}

function renderWorld() {
  const world = chat.world_state;
  if (!world) return;
  const signature = JSON.stringify(world);
  if (worldSignature === signature) return;
  worldSignature = signature;
  const life = world.life;
  const reading = life?.reading;
  const activity = reading && reading.phase !== 'shelved'
    ? [reading.book?.title, readingLabels[reading.phase] ?? reading.phase].filter(Boolean).join(' · ')
    : postureLabels[life?.step] ?? postureLabels[world.posture] ?? world.posture;
  const facts = [
    ['心情', moodLabels[world.mood] ?? world.mood], ['活动', activity],
    ['精力', life?.energy != null ? life.energy + ' / 100' : '—'],
    ['位置', locationLabels[life?.location] ?? life?.location],
    ['时段', [world.weekday, world.period].filter(Boolean).join(' · ')],
    ['场景', sceneLabels[world.scene] ?? world.scene], ['书本', bookLabels[life?.book] ?? life?.book],
    ['近期互动', world.interactions?.join(' / ') || '无'],
    ['生活记录', life?.recent_events?.slice(-3).join(' · ') || '暂无'],
  ];
  if (life?.save_error) facts.push(['存档', '暂未保存']);
  $('#world-state').replaceChildren(...facts.map(([label, text]) => {
    const row = block('div');
    row.append(block('dt', '', label), block('dd', '', text ?? '—'));
    return row;
  }));
}

function renderPrefs() {
  for (const button of $$('[data-pref]')) {
    const key = button.dataset.pref;
    button.disabled = !prefs || (key === 'jetson' && chat.connection === 'local');
    if (!prefs) continue;
    const selected = {
      quiet: !prefs.lively, lively: prefs.lively, chibi: prefs.form === 'chibi' || prefs.form === 'q',
      mature: prefs.form === 'mature', lock: prefs.lock, jetson: prefs.jetson, paused: prefs.paused,
    }[key];
    button.setAttribute('aria-pressed', String(!!selected));
    if (key === 'lock') button.textContent = selected ? '已锁定' : '可拖动';
    if (key === 'jetson') button.textContent = chat.connection === 'local' ? '未配置' : selected ? '已开启' : '已关闭';
    if (key === 'paused') button.textContent = selected ? '已暂停' : '正常活动';
  }
}

function publish(next) {
  if (!next || next.revision < chat.revision) return;
  if (!next.busy && submittedPhotoText !== null) {
    if (next.error && !draft.value.trim() && submittedPhotoText) {
      draft.value = submittedPhotoText; void saveDraft(draft.value);
    }
    submittedPhotoText = null;
  }
  chat = next;
  if (!chat.busy) voicePreview='';
  voice.observe(chat);
  renderHistory();
  renderMemory();
  renderWorld();
  renderPrefs();
  updateControls();
  root.dataset.ready = '1';
}

function schedule() {
  clearTimeout(timer);
  if (layoutFixture) return;
  timer = setTimeout(refresh, chat.busy || chat.connection === 'connecting' ? 140 : 1300);
}

async function refresh() {
  if (refreshing || pending || layoutFixture) return;
  refreshing = true;
  const ticket = ++sequence;
  try {
    const result = await invoke('desktop_status');
    if (ticket === sequence) {
      status = result;
      bubbleEdge.apply(result.bubbleEdge);
      if (error === '未取得对话状态。') error = '';
      publish(result.chat);
    }
  } catch {
    if (ticket === sequence) {
      error = '未取得对话状态。';
      updateControls();
    }
  } finally {
    refreshing = false;
    if (!pending) schedule();
  }
}

function reviewTranscript(text) {
  if(typeof text!=='string'||!text.trim())throw Error('没有识别到文字。');
  const prior=draft.value, join=prior && !prior.endsWith('\n')?'\n':'';
  if((prior+join+text).length>draft.maxLength)throw Error('原草稿和转写文字太长。已保留原草稿，请缩短后重试。');
  beforeTranscript=prior;draft.value=prior+join+text;draft.focus({preventScroll:true});
  draft.setSelectionRange(prior.length+join.length,draft.value.length);updateControls();
}
function abandonTranscript(){
  if(beforeTranscript===null)return;
  draft.value=beforeTranscript;beforeTranscript=null;updateControls();
}
$('#undo-transcript').addEventListener('click',()=>{abandonTranscript();draft.focus({preventScroll:true});});
function saveDraft(text) {
  draftChanged = true;
  draftQueue = draftQueue.catch(() => {}).then(() => data('draft', text)).catch(cause => {
    error = String(cause);
    updateControls();
  });
  return draftQueue;
}

function setMemoryEdit(card=null){
  memoryEdit=card?{id:card.id,expected:card.text}:null;
  const input=$('#memory-text');input.value=card?.text??'';
  input.setAttribute('aria-label',card?'修改长期记忆卡':'新增长期记忆');
  $('#memory-submit').textContent=card?'保存':'添加';
  $('[data-action="memory-cancel"]').hidden=!card;
  updateControls();
  if(card)input.focus({preventScroll:true});
}

async function perform(action, text = null, memoryId = null, expectedText = null) {
  if (pending || (action === 'send' && (!canSend() || composing))) return;
  pending = true;
  await readback.stop();
  error = '';
  ++sequence;
  clearTimeout(timer);
  updateControls();
  try {
    await draftQueue;
    const result = action === 'send'
      ? await invoke('chat_send', { petId: 1, text: text.trim() || '看看这张图。', ...(photo ? { imagePng: photo.data } : {}) })
      : await data(action, text, memoryId, expectedText);
    if (action === 'send' && photo && !result.error) submittedPhotoText = text;
    publish(result);
    if (action === 'send' && !result.error) {
      beforeTranscript=null; discardPhoto();
      // Sending updates the conversation. The normal life poll owns the body.
      following = true;
      if (draft.value === text) {
        draft.value = '';
        await saveDraft('');
      } else await saveDraft(draft.value);
    }
    if (action === 'clear') {
      beforeTranscript=null; discardPhoto();
      draft.value = '';
      await saveDraft('');
      following = true;
    }
    if (action === 'memory_add' || action === 'memory_edit') setMemoryEdit();
    if (following) scrollLatest();
  } catch (cause) {
    error = String(cause);
  } finally {
    pending = false;
    confirmation('');
    updateControls();
    schedule();
    if (!expanded || tab === 'chat') draft.focus({ preventScroll: true });
  }
}

function confirmation(action) {
  confirming = action;
  $('#confirm').hidden = !confirming;
  setText('#confirm-text', action === 'memory_clear' ? '清空长期记忆？' : '清空对话和草稿？');
  updateControls();
}

function setView(nextExpanded, nextTab = 'chat') {
  if (expanded !== nextExpanded || tab !== nextTab) void readback.stop();
  expanded = nextExpanded;
  tab = nextExpanded && ['chat', 'memory', 'settings'].includes(nextTab) ? nextTab : 'chat';
  if(tab!=='chat'){void voice.stop();abandonTranscript();}
  root.dataset.mode = expanded ? 'expanded' : 'compact';
  root.dataset.tab = tab;
  for (const id of ['chat', 'memory', 'settings']) {
    $('#' + id + '-pane').hidden = !expanded || tab !== id;
    $('[data-tab="' + id + '"]').setAttribute('aria-selected', String(tab === id));
  }
  $('#composer').hidden = expanded && tab !== 'chat';
  draft.rows = expanded ? 2 : 1;
  confirmation('');
  if (tab === 'chat') {
    draft.focus({ preventScroll: true });
    if (following) requestAnimationFrame(scrollLatest);
  }
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const { action, tab: selectedTab, tray: trayAction, pref, memoryId, memoryEditId } = button.dataset;
  try {
    if (selectedTab) return setView(expanded, selectedTab);
    if (trayAction) {
      if (['quiet', 'lively', 'chibi', 'mature'].includes(pref) && button.getAttribute('aria-pressed') === 'true') return;
      await tray(trayAction);
      if (trayAction === 'edit' || trayAction === 'extras') await host('close');
      return;
    }
    if (memoryEditId != null) {
      if(memoryEdit)return; // Save or cancel this local edit before selecting another.
      const card=chat.memories?.find(m=>m.id===Number(memoryEditId));
      if(card)setMemoryEdit(card);
      return;
    }
    if (memoryId != null) return perform('memory_delete', '', Number(memoryId));
    if(action==='memory-cancel')return setMemoryEdit();
    switch (action) {
      case 'expand': await host('details'); break;
      case 'collapse': await host('compact'); break;
      case 'close': await readback.stop(); await voice.stop(); abandonTranscript(); discardPhoto(); await draftQueue; await host('close'); break;
      case 'pick-image':
        void readback.stop();
        if (chat.image_input) $('#image-file').click();
        else { error = '当前连接不支持图片，可以继续文字聊天。'; updateControls(); }
        break;
      case 'remove-image': discardPhoto(); error = ''; updateControls(); break;
      case 'clear': confirmation('clear'); break;
      case 'clear-memories': confirmation('memory_clear'); break;
      case 'cancel-clear': confirmation(''); break;
      case 'confirm-clear': if (confirming) await perform(confirming); break;
      case 'stop': if (voice.engaged()) await voice.stop(); else await perform(action); break;
      case 'probe': await perform(action); break;
      case 'compact-chat': await perform('compact'); break;
    }
  } catch (cause) {
    error = String(cause);
    updateControls();
  }
});

$('#voice-pick').addEventListener('click',()=>void readback.stop(),{capture:true});
$('#voice-record').addEventListener('click',()=>void readback.stop(),{capture:true});
$('#voice-preview').addEventListener('click',()=>void readback.stop(),{capture:true});
$('#image-file').addEventListener('change', event => { void selectPhoto(event.target.files?.[0]); });
window.addEventListener('pagehide',()=>{discardPhoto();abandonTranscript();});
$('#composer').addEventListener('submit', event => {
  event.preventDefault();
  void perform('send', draft.value);
});
$('#memory-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = $('#memory-text').value.trim();
  if(!text||memoryComposing||pending)return;
  if(memoryEdit)void perform('memory_edit',text,memoryEdit.id,memoryEdit.expected);
  else void perform('memory_add',text);
});
$('#memory-text').addEventListener('input', updateControls);
$('#memory-text').addEventListener('compositionstart',()=>{memoryComposing=true;updateControls();});
$('#memory-text').addEventListener('compositionend',()=>{memoryComposing=false;updateControls();});
draft.addEventListener('input', () => { if(beforeTranscript===null)saveDraft(draft.value); updateControls(); });
draft.addEventListener('compositionstart', () => { composing = true; });
draft.addEventListener('compositionend', () => { composing = false; draftLayoutKey = undefined; fitDraft(); });
window.addEventListener('resize', () => { draftLayoutKey = undefined; fitDraft(); });
draft.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || composing || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat) void perform('send', draft.value);
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || composing || memoryComposing) return;
  if (confirming) confirmation('');
  else if(tab==='memory'&&memoryEdit&&!pending)setMemoryEdit();
  else void draftQueue.then(() => host('close'));
});
messages.addEventListener('scroll', () => {
  if (!expanded || tab !== 'chat') return;
  following = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 24;
  $('#latest').hidden = following;
});
$('#latest').addEventListener('click', () => { following = true; scrollLatest(); });

// An explicit chat request returns from settings or memory. Reopening an already
// visible chat leaves its current layout, history position and composition intact.
await listen('aqua:bubble-activate-chat',()=>{
  if(tab!=='chat')setView(expanded,'chat');
  else if(document.activeElement!==draft)draft.focus({preventScroll:true});
});
await listen('aqua:bubble-view', ({ payload }) => {
  setView(payload.expanded, payload.tab);
  void tray('prefs');
  void refresh();
});
await listen('aqua:readback-stop',()=>readback.stop());
await listen('aqua:voice-stop',()=>{void readback.stop();abandonTranscript();return voice.stop();});
await listen('aqua:prefs', ({ payload }) => {
  if (!payload || typeof payload !== 'object') return;
  prefs = { ...prefs, ...payload };
  renderPrefs();
});
window.addEventListener('focus', () => { void tray('prefs'); void refresh(); });
setView(expanded, tab);
renderPrefs();
await tray('prefs');
const [saved] = await Promise.all([data('draft').catch(() => null), refresh()]);
if (!draftChanged && typeof saved === 'string') draft.value = saved;
updateControls();
if (chat.connection === 'unknown' && !chat.busy && (!status?.verifying || status?.deskChatCheck)) await perform('probe');
await host('ready');
if(status?.memoryEditCheck){
  await (await import('./check_memory_edit.mjs')).checkMemoryEditBubble();
}
else if(status?.idleLifecycleCheck||status?.idlePackageObserver){
  // Only the strict private native lifecycle fixture; use the real DOM entry.
  await listen('aqua:idle-fixture-close',({payload})=>{
    if(payload==='bubble-escape')window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    else if(payload==='bubble-x'){
      const button=$('[data-action="close"]'),r=button?.getBoundingClientRect();
      if(r&&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))button.click();
    }
  });
  // Reuse the existing actual settings/consent test controls; never grant via a test-only IPC.
  if(status.idleLifecycleCheck)await (await import('./check_bubble_edge.mjs')).bubbleGeometryCheck();
  await emit('aqua:idle-fixture-ready');
}
else if(status?.deskChatCheck){
  // Fixed synthetic text only; normal composer, draft, send button and IPC.
  const asks=['小桌边歇会儿吧。','收起小桌吧。','再去小桌边歇一会儿吧。','现在可以再靠一下小桌吗？'];
  const seen=new Set();
  await listen('aqua:desk-chat-ask',({payload})=>{
    const id=payload;if(!Number.isInteger(id)||id<1||id>asks.length||seen.has(id)||pending||chat.busy)return;
    const text=asks[id-1];if(chat.messages.some(m=>m.role==='user'&&m.text===text))return;
    if(!expanded||tab!=='chat')return;draft.value=text;draft.dispatchEvent(new Event('input',{bubbles:true}));
    const send=$('[data-action="send"]');if(send.disabled||send.hidden)return;
    const r=send.getBoundingClientRect();if(!send.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))return;
    seen.add(id);send.click();
  });
}
else if(status?.recordingCheck) await import('./check_short_recording.mjs');
else if (status?.bubbleGeometryCheck) await (await import('./check_bubble_edge.mjs')).bubbleGeometryCheck();
else if (status?.readbackCheck) await import('./check_readback.mjs');
else if (status?.voiceCheck) await import('./check_voice.mjs');
else if (status?.imageCheck) await import('./check_image.mjs');
else if(status?.gestureCheck){
  // Private native fixture only: actual DOM, synthetic text. Never creates an
  // assistant turn or reads the user's persistent chat store.
  layoutFixture=true;++sequence;clearTimeout(timer);
  const instance=String(performance.timeOrigin)+'-'+Math.random();
  const reply=('第一段中文回复，换行后继续阅读。\n这是一条用于检验长回复阅读体验的完整消息。\n').repeat(22)+'回复完整结束标记';
  const text=('中文输入草稿：保留换行和长文本。\nhttps://example.test/'+'a'.repeat(100)+'\n').repeat(6)+'末尾编辑标记';
  chat={...chat,busy:false,messages:[...Array.from({length:6},(_,i)=>({role:i%2?'assistant':'user',text:'旧消息 '+i+'\n'+'旧记录。'.repeat(40)})),{role:'assistant',text:reply}]};
  renderHistory();updateControls();draft.value=text;draft.dispatchEvent(new Event('input',{bubbles:true}));
  const raf=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  await raf();speech.scrollTop=45;draft.scrollTop=60;await raf();
  const inspect=()=>({instance,mode:root.dataset.mode,tab:root.dataset.tab,focus:document.activeElement===draft,draft:draft.value,reply:speech.textContent,
      draftTop:draft.scrollTop,speechTop:speech.scrollTop,historyTop:messages.scrollTop,
      viewport:[innerWidth,innerHeight],draftHeight:draft.clientHeight,speechHeight:speech.clientHeight});
  await listen('aqua:gesture-bubble-probe',async({payload})=>{
    if(payload==='expanded'){
      await raf();messages.scrollTop=80;draft.scrollTop=55;await raf();root.dataset.gestureCapture='expanded';
    }else if(payload==='select-settings'||payload==='select-memory'){
      $('[data-tab="'+payload.slice(7)+'"]').click();await raf();
    }
    await emit('aqua:gesture-bubble-state',inspect());
  });
  root.dataset.gestureCapture='compact';await emit('aqua:gesture-bubble-ready',inspect());
}
// The owner-action replay opens the real conversation to interrupt a toy. It
// must not start the separate settings exercise that toggles the owner's lock.
else if (status?.verifying && !status.airBallCheck && !status.resourceCheck) {
  const { checkBubble } = await import('./check_bubble.mjs');
  await checkBubble(async run => {
    // The isolated verification host owns the real native window. Supply text fixtures
    // only to this WebView, without creating a fake persisted assistant turn or reaching a model.
    const real = chat, initialDraft = draft.value;
    layoutFixture = true; ++sequence; clearTimeout(timer);
    try {
      await run(value => { chat = { ...real, ...value }; renderHistory(); updateControls(); });
    } finally {
      layoutFixture = false; chat = real; following = true; messageSignature = undefined;
      draft.value = initialDraft; await saveDraft(initialDraft);
      renderHistory(); updateControls(); schedule();
    }
  });
}
