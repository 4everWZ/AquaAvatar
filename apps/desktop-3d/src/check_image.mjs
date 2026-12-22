// Runs only in the hidden debug host with an isolated SSH alias and an in-memory chat.
const invoke = window.__TAURI__.core.invoke, $ = s => document.querySelector(s);
const now = () => performance.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(stage, test, timeout = 45000) {
  const end = now() + timeout;
  while (!(await test())) {
    if (now() > end) throw Error(stage + ': ' + ($('#error').textContent || $('#connection').textContent));
    await sleep(100);
  }
}
async function run() {
  const state = async () => (await invoke('desktop_status')).chat;
  const stageImage = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0000ff'; ctx.fillRect(0, 0, 256, 256);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    const files = new DataTransfer(); files.items.add(new File([blob], 'fixture.png', {type:'image/png'}));
    $('#image-file').files = files.files;
    $('#image-file').dispatchEvent(new Event('change', {bubbles:true}));
    await until('thumbnail', () => !$('#image-preview').hidden && $('#image-preview img').naturalWidth > 0);
  };
  async function send(text, expectedNumber) {
    $('#draft').value = text; $('#draft').dispatchEvent(new Event('input'));
    await until('send enabled', () => !$('[data-action=send]').disabled);
    $('[data-action=send]').click();
    let result;
    await until('model reply', async () => {
      result = await state();
      if (result.error && !result.busy) throw Error(result.error);
      return !result.busy && result.messages.length === expectedNumber && result.messages.at(-1).role === 'assistant';
    }, 140000);
    await until('painted reply, preview gone', () => $('#image-preview').hidden && $('#speech').textContent.includes(result.messages.at(-1).text));
    return result;
  }
  await invoke('desktop_bubble_data', {action:'probe', text:null, memoryId:null});
  await until('vision probe', async () => {
    const snapshot = await state();
    if (snapshot.connection === 'offline') throw Error(snapshot.error || 'probe offline');
    return snapshot.image_input && $('[data-action=pick-image]').getAttribute('aria-disabled') === 'false';
  });
  await stageImage();
  if ((await state()).messages.length !== 0) throw Error('selection sent a turn');
  $('[data-action=remove-image]').click();
  if (!$('#image-preview').hidden || (await state()).messages.length !== 0) throw Error('remove sent a turn');
  await stageImage();
  const first = await send('What color fills the picture? Answer with one English color word.', 2);
  if (!/blue|蓝/i.test(first.messages[1].text) || !first.messages[0].text.includes('〔附图〕')) throw Error('wrong visual answer: ' + first.messages[1].text);
  const second = await send('Without another image, repeat the color you just identified, in one word.', 4);
  if (!/blue|蓝/i.test(second.messages[3].text) || second.messages[2].text.includes('〔附图〕')) throw Error('lost text continuity: ' + second.messages[3].text);
  if (/data:image|iVBORw0KGgo|fixture\.png/.test(JSON.stringify(second))) throw Error('raw attachment leaked to history');
  return 'actual WebView composer; select/remove without sending; synthetic blue PNG -> ' + first.messages[1].text.slice(0,24) + '; text-only follow-up -> ' + second.messages[3].text.slice(0,24) + '; four plain-text messages';
}
try { await invoke('desktop_verify', {passed:true, stage:await run()}); }
catch (err) { await invoke('desktop_verify', {passed:false, stage:'image: ' + String(err)}); }
