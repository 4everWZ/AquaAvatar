// Debug-only original bubble. Every utterance is synthetic; the sole receiver is an OfflineAudioContext.
const $=s=>document.querySelector(s), invoke=window.__TAURI__.core.invoke, emit=window.__TAURI__.event.emit;
const B=$('#read-last'), metadata=()=>invoke('desktop_status'), data=(action)=>invoke('desktop_bubble_data',{action,text:null,memoryId:null});
const until=async(name,fn,ms=15000)=>{const end=performance.now()+ms;while(!await fn()){
  if(performance.now()>end)throw Error(name+' '+JSON.stringify(B.dataset)+' '+$('#error').textContent);await new Promise(r=>setTimeout(r,50));}};
const expect=(v,s)=>{if(!v)throw Error(s);};
async function denied(op,params){try{await invoke(op,params);}catch{return;}throw Error('unexpected '+op+' access');}
async function say(v,n,reply){const input=$('#draft');input.value=v;input.dispatchEvent(new Event('input'));
  await until('send available',()=>!$('[data-action=send]').disabled);$('[data-action=send]').click();
  await until('written reply '+n,async()=>{const s=(await metadata()).chat;return !s.busy && s.messages.length===n && $('#speech').textContent===reply;});}
async function partial(button){button.click();await until('prefix rendered',()=>B.dataset.phase==='playing'&&+B.dataset.presented>0&&+B.dataset.presented<+B.dataset.generated);}
const sig=async()=>JSON.stringify((await metadata()).chat.messages);
const counts=()=>[+B.dataset.presented,+B.dataset.generated].join('/');
try{
  const owner=visible=>invoke('desktop_control',{visible,allowed:false,jetson:false,lively:false});
  await owner(true);await data('probe');await until('ready',async()=>(await metadata()).chat.connection==='ready');
  const first='你好，今晚想喝什么？',answer='我去泡茶，我想喝绿茶。';
  await say('你好，Aqua',2,first);await say('你想喝绿茶还是红茶？',4,answer);
  await until('installed voice and visible button',()=>!B.hidden&&!B.disabled);
  const name=await invoke('readback_voice'),raw=await sig();
  expect(B.dataset.phase===undefined&&!(await metadata()).readbackActive,'spoken without explicit click');
  expect(B.getBoundingClientRect().width>0&&document.documentElement.scrollWidth<=innerWidth,'compact read control outside original bubble');
  await denied('readback_open',{index:0,expected:'你好，Aqua'});await denied('readback_open',{index:3,expected:'替换的内容'});
  B.click();await until('full local render',()=>B.dataset.phase==='completed');const full=counts();
  expect(+B.dataset.generated>2400 && +B.dataset.generated===+B.dataset.presented,'full receipt missing');
  $('[data-action=expand]').click();await until('expanded original history',()=>document.documentElement.dataset.mode==='expanded');
  const older=()=>$('button[data-read-index="1"]'),later=()=>$('button[data-read-index="3"]');
  expect(document.querySelectorAll('button[data-read-index]').length===2&&!$('button[data-read-index="0"]'),'wrong bubbles exposed');
  await partial(older());older().click();await until('explicit stop',()=>B.dataset.phase==='stopped');const partialReceipt=counts();
  expect(+B.dataset.presented<+B.dataset.generated,'stopped reported as fully rendered');
  await partial(later());await invoke('avatar_form',{form:'mature'});await until('shape stopped',()=>B.dataset.phase==='stopped');
  const signal=(dnd)=>({app_category:'other',continuous_typing_secs:0,dnd_active:dnd,fullscreen_active:false,privacy_paused:false});
  await partial(later());await invoke('care_tick',{signal:signal(true)});
  await until('permission revoked',()=>B.dataset.phase==='stopped');
  await denied('readback_open',{index:3,expected:answer});
  await invoke('care_tick',{signal:signal(false)});
  await until('permission restored',()=>!later().disabled);
  await partial(later());await owner(false);await until('owner paused',()=>B.dataset.phase==='stopped');
  await denied('readback_open',{index:3,expected:answer});await owner(true);await until('owner restored',()=>!later().disabled);
  expect(await sig()===raw&&await data('draft')==='','readback changed chat or draft');
  await partial(later());await emit('aqua:readback-close-check',name+'; 24kHz samples: full '+full+', explicit stop '+partialReceipt+
    '; second/older replies, no autoplay, user/stale text denied, shape, DND and owner pause cancelled; 4 messages and empty draft unchanged');
}catch(e){await invoke('desktop_verify',{passed:false,stage:'system readback: '+e.message});}
