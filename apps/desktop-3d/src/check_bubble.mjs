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
async function check() {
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
  $('[data-action=expand]').click();
  await until('expanded layout', () => mode() === 'expanded' && $('#chat-pane').offsetHeight);
  $('button[data-tab=memory]').click();
  const note = '验收用临时记忆';
  $('#memory-text').value = note;
  $('#memory-text').dispatchEvent(new Event('input'));
  $('#memory-form button').click();
  await until('add memory', () => $('#memory-list').textContent.includes(note));
  const saved = (await invoke('desktop_status')).chat.memories.find(item => item.text === note);
  if (!saved) throw Error('missing memory on host');
  $('#memory-list [data-memory-id="' + saved.id + '"]').click();
  await until('remove memory', () => !$('#memory-list').textContent.includes(note));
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
await check().catch(error => emit('aqua:bubble-check', String(error)));
