// Loaded only by the hidden WebView on the isolated, in-memory host.
const { core: { invoke }, event: { emit, listen } } = window.__TAURI__;
const $ = selector => document.querySelector(selector);
const mode = () => document.documentElement.dataset.mode;
async function until(name, predicate) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() > deadline) throw Error(name + ' ' + $('#warning').textContent);
    await new Promise(resolve => setTimeout(resolve, 40));
  }
}
async function layoutRegression(withFixture) {
  const draft = $('#draft'), speech = $('#speech'), messages = $('#messages');
  const url = 'https://example.test/' + 'a'.repeat(300);
  const reply = ('第一段中文回复，换行后继续阅读。\n' + url + '\n').repeat(8) + '回复完整结束标记';
  const old = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: '旧消息 ' + i + '\n' + '旧正文。'.repeat(70) }));
  const raf = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const rectInside = el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1;
  };
  const status = await invoke('desktop_status'), before = status.chat.messages.length;
  await withFixture(async set => {
    let items = [...old, { role: 'assistant', text: reply }];
    set({ messages: items, readable_replies: [], busy: false });
    await raf();
    if (speech.textContent !== reply || speech.scrollTop > 2 || speech.scrollHeight <= speech.clientHeight
      || speech.scrollWidth > speech.clientWidth + 2 || !rectInside(speech)) throw Error('compact long reply is truncated or starts at its end');
    speech.scrollTop = 45; await raf(); const oldTop = speech.scrollTop;
    items = [...old, { role: 'assistant', text: reply + '\n同一轮追加' }];
    set({messages:items, busy:true, readable_replies:[]}); await raf();
    if (Math.abs(speech.scrollTop - oldTop) > 2) throw Error('compact streamed reply moved reader');
    items = [...items, {role:'assistant',text:reply}];
    set({ messages:items, busy:false, readable_replies:[] }); await raf();
    if (speech.scrollTop > 2) throw Error('new compact reply did not return to its beginning');

    const text = ('中文输入草稿，第二行。\n' + url + '\n').repeat(8) + '末尾编辑标记';
    draft.focus(); draft.value = text; draft.setSelectionRange(text.length,text.length);
    draft.dispatchEvent(new Event('input', { bubbles:true })); await raf();
    if (draft.value !== text || draft.clientHeight < 40 || draft.clientHeight > 44
      || draft.scrollHeight <= draft.clientHeight || draft.scrollTop <= 0 || !rectInside(draft)
      || !rectInside($('[data-action=send]')) || !rectInside(speech)) throw Error('compact long draft not internally scrollable');
    draft.dispatchEvent(new CompositionEvent('compositionstart', { data:'鲸', bubbles:true }));
    draft.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', isComposing:true, bubbles:true, cancelable:true }));
    await raf();
    if (draft.value !== text || (await invoke('desktop_status')).chat.messages.length !== before)
      throw Error('IME composition submitted or discarded draft');
    draft.dispatchEvent(new CompositionEvent('compositionend', { data:'鲸', bubbles:true }));
    draft.setSelectionRange(0, 2);
    // Native edit buffer kept, including Chinese, line breaks and the long unbroken URL.
    draft.setRangeText('修改',0,2,'end'); draft.dispatchEvent(new Event('input',{bubbles:true}));
    if (!draft.value.startsWith('修改') || !draft.value.endsWith('末尾编辑标记')) throw Error('editing long draft lost content');

    $('[data-action=expand]').click();
    await until('expand long draft', () => mode()==='expanded' && messages.offsetHeight);
    await raf();
    if (draft.clientHeight < 80 || draft.clientHeight > 132 || draft.scrollHeight <= draft.clientHeight
      || !rectInside(draft) || !rectInside(messages) || messages.scrollWidth > messages.clientWidth + 2)
      throw Error('expanded layout cannot fit long draft and history');
    if (!messages.textContent.includes('回复完整结束标记')) throw Error('expanded assistant text incomplete');
    messages.scrollTop = 40; await until('old history reader', () => !$('#latest').hidden); await raf();
    const anchor = Array.from(messages.children).find(n=>n.getBoundingClientRect().bottom>messages.getBoundingClientRect().top);
    const top = messages.scrollTop, y = anchor.getBoundingClientRect().top - messages.getBoundingClientRect().top;
    items = [...items,{role:'assistant',text:reply+'\n额外新回复'}];
    set({messages:items,busy:false,readable_replies:[]}); await raf();
    if (anchor.parentElement!==messages || Math.abs(messages.scrollTop-top)>2
      || Math.abs(anchor.getBoundingClientRect().top-messages.getBoundingClientRect().top-y)>2
      || $('#latest').hidden) throw Error('new reply displaced the old reader');
    $('#latest').click(); await raf();
    if (messages.scrollHeight-messages.clientHeight-messages.scrollTop>2 || !$('#latest').hidden)
      throw Error('latest control did not follow the conversation');
    $('[data-action=collapse]').click();
    await until('collapse long draft',()=>mode()==='compact' && speech.offsetHeight); await raf();
    if (!draft.value.endsWith('末尾编辑标记') || draft.clientHeight>44 || !rectInside(draft)) throw Error('collapse lost long draft');
    draft.value='短消息'; draft.setSelectionRange(3,3);draft.dispatchEvent(new Event('input',{bubbles:true}));await raf();
    if (draft.clientHeight>23 || !rectInside($('[data-action=send]'))) throw Error('compact short message grew permanently');
  });
  if ((await invoke('desktop_status')).chat.messages.length!==before) throw Error('layout fixture wrote conversation');
  document.documentElement.dataset.longTextCheck='passed';
}
async function check(withFixture) {
  const status = await invoke('desktop_status');
  if (!status.verifying || status.liveCheck) return;
  await until('compact layout', () => mode() === 'compact' && $('#speech').offsetHeight
    && $('#draft').offsetHeight && $('#draft').getBoundingClientRect().bottom <= innerHeight);
  if (status.chat.connection === 'local') {
    const v=$('#voice-pick');
    if(status.chat.mandarin_asr||!$('#voice-asr').hidden)throw Error('local mode advertises Mandarin recognition');
    if(v.getAttribute('aria-disabled')!=='true')throw Error('local mode advertises voice output');
    v.click();
    if(!$('#error').textContent.includes('不支持模型原声回复') || !$('#voice-send').hidden
         || (await invoke('desktop_status')).chat.messages.length)throw Error('unsupported voice looked accepted');
    const picker = $('[data-action=pick-image]');
    if (picker.getAttribute('aria-disabled') !== 'true') throw Error('local mode advertises images');
    picker.click();
    if (!$('#error').textContent.includes('不支持图片') || !$('#image-preview').hidden
        || (await invoke('desktop_status')).chat.messages.length) throw Error('unsupported image looked accepted');
  }
  await layoutRegression(withFixture);
  $('[data-action=expand]').click();
  await until('expanded layout', () => mode() === 'expanded' && $('#chat-pane').offsetHeight);
  $('button[data-tab=memory]').click();
  const note = '验收用临时记忆，中文长内容与独立会话草稿。'.repeat(5);
  $('#memory-text').value = note;
  $('#memory-text').dispatchEvent(new Event('input'));
  $('#memory-form button').click();
  await until('add memory', () => $('#memory-list').textContent.includes(note));
  const saved = (await invoke('desktop_status')).chat.memories.find(item => item.text === note);
  if (!saved) throw Error('missing memory on host');
  const draftBefore=$('#draft').value;
  const openEdit=()=>$('#memory-list [data-memory-edit-id="'+saved.id+'"]').click();
  const edited='已修正的长期记忆，后续对话应采用本卡内容。'.repeat(5);
  openEdit();
  if($('#memory-text').value!==note)throw Error('edit did not load same card');
  $('#memory-text').value='取消不应持久化';$('#memory-text').dispatchEvent(new Event('input'));
  $('[data-action="memory-cancel"]').click();
  if((await invoke('desktop_status')).chat.memories.find(m=>m.id===saved.id)?.text!==note)throw Error('cancel changed card');
  openEdit();$('#memory-text').value=edited;
  $('#memory-text').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  $('#memory-text').dispatchEvent(new Event('input'));
  if(!$('#memory-submit').disabled)throw Error('IME edit may submit');
  $('#memory-text').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  $('#memory-submit').click();
  await until('save corrected memory',()=>$('#memory-list').textContent.includes(edited));
  const updated=(await invoke('desktop_status')).chat.memories.find(m=>m.id===saved.id);
  if(updated?.text!==edited||updated.created_at!==saved.created_at||$('#draft').value!==draftBefore)throw Error('edit changed identity, draft, or wrong value');
  $('button[data-tab=chat]').click();$('button[data-tab=memory]').click();
  openEdit();if($('#memory-text').value!==edited)throw Error('reopen editor stale');
  $('[data-action="memory-cancel"]').click();
  $('#memory-list [data-memory-id="' + saved.id + '"]').click();
  await until('remove memory', () => !$('#memory-list').textContent.includes(edited));
  if ((await invoke('desktop_status')).chat.memories.some(item => item.id === saved.id)) throw Error('stale memory on host');
  $('button[data-tab=settings]').click();
  const lock = $('[data-pref=lock]');
  await until('prefs', () => !lock.disabled && lock.offsetWidth);
  lock.click();
  await until('bubble lock', () => lock.getAttribute('aria-pressed') === 'true');
  await emit('aqua:bubble-check', 'locked');
  await until('main unlock', () => lock.getAttribute('aria-pressed') === 'false');
  $('[data-action=collapse]').click();
  await until('collapse', () => mode() === 'compact' && $('#speech').offsetHeight);
  // The main window now starts one known stroll. Submit from the actual composer.
  let go = false;
  const stop = await listen('aqua:bubble-submit-check', () => { go = true; });
  try {
    await emit('aqua:bubble-check', 'send-ready');
    await until('body ready', () => go);
    const text = '嗨，我来看你散步。';
    $('#draft').value = text;
    $('#draft').dispatchEvent(new Event('input'));
    $('[data-action="send"]').click();
    await until('committed chat turn', () => !$('#draft').value && $('#speech').textContent.includes(text)
      && !$('[data-action="clear"]').disabled);
    const latest = (await invoke('desktop_status')).chat.messages.at(-1);
    if (latest?.role !== 'user' || latest.text !== text) throw Error('missing local chat turn');
    await emit('aqua:bubble-check', 'done');
  } finally { stop(); }
}
export async function checkBubble(withFixture) { await check(withFixture).catch(error => emit('aqua:bubble-check', String(error))); }
