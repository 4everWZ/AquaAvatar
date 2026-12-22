// The debug host's only audio source is a fixed English and Mandarin synthetic phrases. Its only sink is OfflineAudioContext.
const invoke=window.__TAURI__.core.invoke,$=s=>document.querySelector(s),state=async()=>(await invoke('desktop_status')).chat;
async function until(label,test,ms=55000){const limit=performance.now()+ms;while(!await test()){
  if(performance.now()>limit)throw Error(label+': '+$('#error').textContent+' '+[$('#voice-send').textContent,$('#voice-send').dataset.received,$('#voice-send').dataset.presented,$('#voice-end').dataset.presented].join('/'));
  if($('#error').textContent && !$('#error-box').hidden)throw Error(label+': '+$('#error').textContent);
  await new Promise(r=>setTimeout(r,100));
}}
function wav(pcm){const b=new Uint8Array(44+pcm.length),v=new DataView(b.buffer);
  const tag=(i,s)=>{for(const c of s)b[i++]=c.charCodeAt(0);};tag(0,'RIFF');v.setUint32(4,36+pcm.length,true);tag(8,'WAVEfmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);
  v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,pcm.length,true);b.set(pcm,44);
  return new File([b],'synthetic.wav',{type:'audio/wav'});
}
async function run(){
  await invoke('desktop_bubble_data',{action:'probe',text:null,memoryId:null});
  await until('voice capability',async()=>{const s=await state();if(s.connection==='offline')throw Error(s.error||'offline');return s.voice_clip && $('#voice-pick').getAttribute('aria-disabled')==='false';},25000);
  async function sendText(text,count){
    $('#draft').value=text;$('#draft').dispatchEvent(new Event('input'));
    await until('text control',()=>!$('[data-action=send]').disabled);
    $('[data-action=send]').click();let s;
    await until('text response',async()=>{s=await state();return !s.busy&&s.messages.length===count&&s.messages.at(-1).role==='assistant';});
    return s.messages.at(-1).text;
  }
  await sendText('Remember for this chat: the lighthouse key is named Marzipan. Reply OK.',2);
  const clip=wav(new Uint8Array(await invoke('bubble_voice_fixture',{fixture:'en-arithmetic'})));
  async function select(sample=clip){const f=new DataTransfer();f.items.add(sample);$('#voice-file').files=f.files;$('#voice-file').dispatchEvent(new Event('change'));
    await until('selected',()=>!$('#voice-send').hidden&&!$('#voice-send').disabled);}
  await select();if((await state()).messages.length!==2)throw Error('selection sent a turn');
  $('#voice-end').click();await until('removed',()=>$('#voice-send').hidden);if((await state()).messages.length!==2)throw Error('remove sent a turn');
  await select();$('#voice-send').click();let one;
  await until('first rendered and acknowledged',async()=>{one=await state();return !one.busy&&one.messages.length===4&&$('#voice-send').hidden;});
  const full=Number($('#voice-send').dataset.presented);
  if(full<=0||full!==Number($('#voice-send').dataset.received)||one.messages[2].text!=='〔语音片段〕')throw Error('missing first receipt');
  const english=one.messages[3].text; if(!/\b(6|six)\b/i.test(english))throw Error('unexpected English answer: '+english);
  await until('first parallel answer in original conversation',()=>$('#messages .note:last-child')?.textContent===english&&$('#speech').textContent===english);
  await select();$('#voice-send').click();
  await until('second receiver suspended mid-buffer',()=>$('#voice-send').textContent==='正在播放'&&Number($('#voice-send').dataset.presented)>0&&Number($('#voice-send').dataset.presented)<Number($('#voice-send').dataset.received));
  const generated=Number($('#voice-send').dataset.received);
  const before=await state();if(before.messages.length!==4||document.querySelectorAll('#messages [role=article]').length!==4)throw Error('unplayed words committed');
  $('#voice-end').click();let final;
  await until('stopped',async()=>{final=await state();return !final.busy&&final.messages.length===6;});
  const presented=Number($('#voice-end').dataset.presented);
  if(!final.messages[5].text.includes('随后停止')||presented<=0||presented>=generated||JSON.stringify(final).includes('synthetic.wav'))throw Error('bad cancellation receipt');
  const tea=wav(new Uint8Array(await invoke('bubble_voice_fixture',{fixture:'zh-tea'})));
  await select(tea);$('#voice-send').click();let three;
  await until('Chinese native turn acknowledged',async()=>{three=await state();return !three.busy&&three.messages.length===8&&$('#voice-send').hidden;});
  const chinese=three.messages[7].text,zhSamples=Number($('#voice-send').dataset.presented);
  if(zhSamples<=0||zhSamples!==Number($('#voice-send').dataset.received)||!chinese.trim()||chinese.startsWith('〔语音'))throw Error('missing independent written reply');
  await until('Chinese parallel answer in actual bubble',()=>$('#messages .note:last-child')?.textContent===chinese&&$('#speech').textContent===chinese);
  const recall=await sendText('What name did I give the lighthouse key earlier? Reply with its original English name only.',10);
  if(!/marzipan/i.test(recall))throw Error('lost prior text fact: '+recall);
  return 'actual hidden bubble; native Omni acoustic reply; first rendered '+full+' samples at 24000 Hz; reply note: '+one.messages[3].text.slice(0,58)
    +'; second generated '+generated+', delivered '+presented+', discarded '+(generated-presented)+'; Chinese input, '+zhSamples+' samples, written answer: '+chinese+'; original text recalled: '+recall.slice(0,35)+'; offline sink, no physical mic/speaker';
}
try{await invoke('desktop_verify',{passed:true,stage:await run()});}
catch(e){await invoke('desktop_verify',{passed:false,stage:'voice: '+String(e)});}
