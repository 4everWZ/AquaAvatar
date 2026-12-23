// A short clip stays local through preparation and audition. Sending or transcription is explicit.
import {shortRecording} from './short_recording.mjs';
const RATE=16000, MAX=12, pause=ms=>new Promise(r=>setTimeout(r,ms));
function encode(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
function decode(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}

async function prepare(file){
  if(!file || !file.size || file.size>5*1024*1024)throw Error('请选择 5 MiB 以内的短 WAV。');
  const data=await file.arrayBuffer(),head=new Uint8Array(data,0,Math.min(12,data.byteLength));
  if(String.fromCharCode(...head.subarray(0,4))!=='RIFF'||String.fromCharCode(...head.subarray(8,12))!=='WAVE')throw Error('请使用 WAV 录音。');
  return prepareAudio(data,false);
}
async function prepareAudio(data,recorded){
  const b=await new OfflineAudioContext(1,1,RATE).decodeAudioData(data);
  if(![1,2].includes(b.numberOfChannels)||b.duration<0.1||(!recorded&&b.duration>MAX))throw Error('语音须为 0.1 至 12 秒的单声道或双声道。');
  const length=Math.min(b.length,RATE*MAX),bytes=new Uint8Array(length*2),v=new DataView(bytes.buffer);
  const l=b.getChannelData(0),r=b.getChannelData(b.numberOfChannels-1);
  for(let i=0;i<length;i++){const x=Math.max(-1,Math.min(1,(l[i]+r[i])/2));v.setInt16(2*i,Math.round(x*(x<0?32768:32767)),true);}
  return {pcm:encode(bytes),seconds:length/RATE};
}

function outputBuffer(ctx, reply){
  const bytes=reply.bytes instanceof Uint8Array?reply.bytes:decode(reply.pcm);
  if(reply.rate!==24000 || reply.samples<1 || reply.samples>24000*22 || bytes.length!==2*reply.samples)throw Error('回复音频无效。');
  const data=new DataView(bytes.buffer),b=ctx.createBuffer(1,reply.samples,reply.rate),a=b.getChannelData(0);
  for(let i=0;i<a.length;i++)a[i]=data.getInt16(2*i,true)/32768;
  return b;
}

// Presentation time of the output device, not wall time, queue length, or model completion.
export function speaker(){
  const ctx=new AudioContext(),ready=ctx.resume();let source,start=0,total=0,hz=24000,closed=false;
  function delivered(){
    if(!source||!ctx.getOutputTimestamp)return 0;
    const time=ctx.getOutputTimestamp().contextTime;
    return Math.max(0,Math.min(total,Math.floor((time-start)*hz)));
  }
  return {
    async play(reply,onProgress){await ready;if(closed)return 0;
      if(typeof ctx.getOutputTimestamp!=='function')throw Error('当前播放设备不提供进度回执。');
      source=ctx.createBufferSource();source.buffer=outputBuffer(ctx,reply);source.connect(ctx.destination);
      total=reply.samples;hz=reply.rate;start=ctx.currentTime+.04;source.start(start);
      const deadline=performance.now()+total/hz*1000+4000;
      while(!closed && performance.now()<deadline){const n=delivered();onProgress(n);if(n===total)return n;await pause(25);}
      return delivered();
    },
    stop(){const n=delivered();closed=true;try{source?.stop();}catch{};void ctx.close().catch(()=>{});return n;},
  };
}

// A real offline Web Audio render is the acceptance receiver; it never connects to speakers.
export function monitor(freeze){
  let shown=0,closed=false,releaseRemainder;
  return {
    async play(reply,onProgress){
      if(closed)return 0;
      // Physically render a whole prefix into the offline receiver. The second half is never
      // submitted to the sink in the interruption case; headless clocks need not advance.
      const take=freeze?Math.max(1,Math.floor(reply.samples/2/128)*128):reply.samples;
      const ctx=new OfflineAudioContext(1,take,reply.rate);
      const source=ctx.createBufferSource();source.buffer=outputBuffer(ctx,reply);source.connect(ctx.destination);source.start();
      const rendered=await ctx.startRendering();
      if(closed)return shown;
      if(!rendered.getChannelData(0).some(x=>Math.abs(x)>0.001))throw Error('模型返回了静音。');
      shown=rendered.length;onProgress(shown);
      if(take<reply.samples)await new Promise(r=>{releaseRemainder=r;if(closed)r();});
      return shown;
    },
    stop(){closed=true;releaseRemainder?.();return shown;},
  };
}

export function voiceComposer({$,invoke,state,isCheck,recordAvailable=()=>false,recordCheck=()=>false,recordSource,canRecord=()=>true,report,redraw,refresh,presentReply,clearPreview,reviewTranscript}){
  let selected=null,phase='idle',epoch=0,token=null,output=null,drawBusy=false,checkTurns=0,openedRev=-1,settling=null;
  const pick=$('#voice-pick'),send=$('#voice-send'),asr=$('#voice-asr'),end=$('#voice-end'),file=$('#voice-file');
  const record=$('#voice-record'),preview=$('#voice-preview');let capture,previewContext,recordForm;
  const recording=()=>['record-permission','recording','record-processing'].includes(phase);
  function stopPreview(){if(previewContext){void previewContext.close().catch(()=>{});previewContext=null;}preview.textContent='试听';}
  const recordCurrent=()=>canRecord()&&(recordCheck()||(!document.hidden&&document.hasFocus()));
  const engaged=()=>phase!=='idle';
  const recognizing=()=>phase==='transcribing'||phase==='asr-release';
  function draw(otherBusy=false){
    drawBusy=otherBusy;pick.hidden=engaged();pick.disabled=otherBusy||!!state().busy;
    record.hidden=!(recordAvailable()&&(phase==='idle'||recording()));record.disabled=phase==='record-permission'||phase==='record-processing'||phase==='idle'&&(otherBusy||!!state().busy||!canRecord());
    record.textContent=phase==='recording'?'停止录音':phase==='record-permission'?'等待授权…':phase==='record-processing'?'处理中…':'录一段';
    preview.hidden=phase!=='selected';preview.disabled=phase!=='selected';
    pick.setAttribute('aria-disabled',String(!(state().voice_clip||state().mandarin_asr)||pick.disabled));
    pick.title=state().mandarin_asr?'选择一段 WAV，转成可修改的普通话文字或另选原声回复':state().voice_clip?'选择一段 WAV，仅本轮使用':'当前设备未提供语音或转写';
    asr.hidden=!(phase==='selected'||recognizing())||!state().mandarin_asr;
    asr.disabled=phase!=='selected'||!state().mandarin_asr||state().busy;
    asr.textContent=recognizing()?'正在转写…':'转成文字';
    send.hidden=!engaged()||recognizing()||recording()||(phase==='selected'&&!state().voice_clip);send.disabled=phase!=='selected'||!state().voice_clip||state().busy;
    send.textContent=({loading:'读取中',selected:'发送语音 '+(selected?.seconds??0).toFixed(1)+'s',rendering:'等待原声…',playing:'正在播放',finishing:'已播完'})[phase]||'';
    end.hidden=!engaged()||phase==='finishing';end.textContent=['playing','rendering','transcribing','asr-release'].includes(phase)?'停止':'×';
    end.title=phase==='selected'||recording()?'丢弃未发送的语音':recognizing()?'取消转写，不发消息':'停止且不再播放本轮剩余声音';
  }
  function release(){capture?.cancel();capture=null;recordForm=null;stopPreview();for(const k of ['samples','rms','frequency'])delete preview.dataset[k];selected=null;file.value='';token=null;output=null;settling=null;phase='idle';clearPreview();redraw();}
  async function stop(){
    if(!engaged())return;
    if(settling){try{await settling;}catch{}return;}
    ++epoch;const t=token,n=output?.stop()??0;release();end.dataset.presented=String(n);
    if(t!==null)try{await invoke('bubble_voice_finish',{token:t,presented:n,textShown:false});}
      catch(e){report(String(e?.message??e));}
    void refresh();
  }
  record.addEventListener('click',async event=>{
    if(phase==='recording'){capture?.stop();phase='record-processing';redraw();return;}
    if(engaged()||drawBusy||state().busy||!recordAvailable()||!recordCurrent()||(!recordCheck()&&!event.isTrusted))return;
    const ticket=++epoch;phase='record-permission';recordForm=state().world_state?.body?.form;report('');redraw();
    const session=shortRecording(recordSource);capture=session;
    try{
      if(await session.ready){if(ticket!==epoch||!recordCurrent()){session.cancel();if(ticket===epoch)release();return;}phase='recording';redraw();}
      const result=await session.finished;if(ticket!==epoch)return;
      if(result.cancelled||!recordCurrent()){release();return;}
      if(result.error)throw Error(result.error);
      phase='record-processing';redraw();
      const f=await prepareAudio(await result.blob.arrayBuffer(),true);if(ticket!==epoch||!recordCurrent()){if(ticket===epoch)release();return;}
      capture=null;selected=f;phase='selected';preview.dataset.samples=String(Math.round(f.seconds*RATE));redraw();
    }catch(e){if(ticket===epoch){release();report(String(e?.message??e));}}
  });
  preview.addEventListener('click',async()=>{
    if(phase!=='selected'||!selected)return;
    if(previewContext){stopPreview();return;}
    const clip=selected,ticket=epoch,bytes=decode(clip.pcm),samples=bytes.length/2;
    try{
      const ctx=recordCheck()?new OfflineAudioContext(1,samples,RATE):new AudioContext();
      const buffer=ctx.createBuffer(1,samples,RATE),channel=buffer.getChannelData(0),view=new DataView(bytes.buffer);
      for(let i=0;i<samples;i++)channel[i]=view.getInt16(i*2,true)/32768;
      const src=ctx.createBufferSource();src.buffer=buffer;src.connect(ctx.destination);
      if(recordCheck()){
        src.start();const actual=(await ctx.startRendering()).getChannelData(0);if(ticket!==epoch)return;
        let energy=0,crossings=0;for(let i=0;i<actual.length;i++){energy+=actual[i]**2;if(i&&actual[i-1]<=0&&actual[i]>0)crossings++;}
        preview.dataset.samples=String(actual.length);preview.dataset.rms=String(Math.sqrt(energy/actual.length));preview.dataset.frequency=String(crossings*RATE/actual.length);return;
      }
      previewContext=ctx;preview.textContent='停止试听';await ctx.resume();if(ticket!==epoch||previewContext!==ctx)return;
      src.onended=()=>{if(previewContext===ctx)stopPreview();};src.start();
    }catch(e){stopPreview();report(String(e?.message??e));}
  });
  pick.addEventListener('click',()=>{
    if(drawBusy||state().busy)return;
    if(!state().voice_clip&&!state().mandarin_asr){report('当前连接不支持模型原声回复或中文转写，可以继续用文字。');return;}
    file.click();
  });
  file.addEventListener('change',async()=>{
    if(!file.files?.[0]||!(state().voice_clip||state().mandarin_asr)||state().busy||engaged())return;
    const ticket=++epoch;phase='loading';report('');redraw();
    try{const f=await prepare(file.files[0]);if(ticket!==epoch)return;selected=f;phase='selected';}
    catch(e){if(ticket===epoch){release();report(e.message||'无法读取录音。');}}
    finally{file.value='';redraw();}
  });
  asr.addEventListener('click',async()=>{
    if(phase!=='selected'||!selected||!state().mandarin_asr)return;
    stopPreview();const ticket=++epoch, request=selected; selected=null;phase='transcribing';report('');redraw();
    try{
      openedRev=state().revision;
      const own=await invoke('bubble_transcription_open');
      if(ticket!==epoch){await invoke('bubble_voice_finish',{token:own,presented:0,textShown:false});return;}
      token=own;
      const result=await invoke('bubble_transcription_read',{token:own,pcm:request.pcm});
      if(ticket!==epoch)return;
      phase='asr-release';
      await invoke('bubble_voice_finish',{token:own,presented:0,textShown:false});
      if(ticket!==epoch)return;
      release();reviewTranscript(result);void refresh();
    }catch(e){if(ticket===epoch){await stop();report(String(e?.message??e));}}
  });
  send.addEventListener('click',async()=>{
    if(phase!=='selected'||!state().voice_clip||!selected)return;
    stopPreview();const ticket=++epoch;let own;
    try{
      output=isCheck()?monitor(++checkTurns===2):speaker();
      const request=selected;selected=null;phase='rendering';send.dataset.received='0';report('');redraw();
      openedRev=state().revision;own=await invoke('bubble_voice_open');
      if(ticket!==epoch){await invoke('bubble_voice_finish',{token:own,presented:0,textShown:false});return;}token=own;
      const reply=await invoke('bubble_voice_render',{token:own,pcm:request.pcm});
      if(ticket!==epoch)return;
      phase='playing';send.dataset.received=String(reply.samples);send.dataset.presented='0';redraw();
      const n=await output.play(reply,x=>{if(ticket===epoch)send.dataset.presented=String(x);});
      if(ticket!==epoch)return;
      phase='finishing';redraw();
      const textShown=n===reply.samples && presentReply(reply.reply_text);
      settling=invoke('bubble_voice_finish',{token:own,presented:n,textShown});
      await settling;
      if(ticket!==epoch)return;
      output.stop();release();void refresh();
    }catch(e){if(ticket===epoch){if(settling){output?.stop();release();void refresh();}else await stop();report(String(e?.message??e));}}
  });
  end.addEventListener('click',()=>void stop());
  window.addEventListener('pagehide',()=>void stop());
  window.addEventListener('blur',()=>{if(!isCheck()&&!recordCheck()&&['playing','rendering','transcribing','asr-release','recording','record-processing'].includes(phase))void stop();else if(!recordCheck())stopPreview();});
  document.addEventListener('visibilitychange',()=>{if(!isCheck()&&!recordCheck()&&document.hidden)void stop();});
  const observe=s=>{if((recording()||recordForm!=null)&&(!canRecord()||s.world_state?.body?.form!==recordForm))void stop();if(!settling&&phase!=='asr-release'&&token!==null&&s.revision>openedRev&&s.voice_turn!==token)void stop();};
  return {draw,stop,engaged,observe,recognizing};
}
