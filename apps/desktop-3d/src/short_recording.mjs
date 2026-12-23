// Short capture uses Chromium's real MediaRecorder (no audio is played by it).
// Every stream belongs to a single UI gesture, and every path stops its tracks.
export function shortRecording(source, limitMs=12000) {
  let stream,dispose,rec,parts=[],size=0,timer,deadline,ended=false,stopping=false;
  let onReady,onDone;const ready=new Promise(r=>{onReady=r}),finished=new Promise(r=>{onDone=r});
  const clean=()=>{clearTimeout(timer);clearTimeout(deadline);stream?.getTracks().forEach(t=>t.stop());try{dispose?.();}catch{};stream=dispose=null;};
  const result=value=>{if(ended)return;ended=true;clean();parts=[];onReady(false);onDone(value);};
  const cancel=()=>{if(ended)return;try{if(rec?.state==='recording')rec.stop();}catch{};result({cancelled:true});};
  const stop=()=>{
    if(ended||stopping)return;
    if(!rec||rec.state!=='recording'){cancel();return;}
    try{stopping=true;rec.stop();clean();deadline=setTimeout(()=>result({error:'无法完成录音。'}),2000);}
    catch{result({error:'无法完成录音。'});}
  };
  deadline=setTimeout(()=>result({error:'录音授权超时。'}),15000);
  (async()=>{
    try{
      const owned=await source();const input=owned.stream??owned;
      if(ended){input.getTracks().forEach(t=>t.stop());owned.close?.();return;}
      stream=input;dispose=owned.close;const tracks=stream.getAudioTracks();
      if(tracks.length!==1||stream.getVideoTracks().length||tracks[0].readyState!=='live')throw Error('录音输入不可用。');
      tracks[0].addEventListener('ended',()=>{if(!ended&&rec?.state==='recording')result({error:'麦克风连接已结束。'});},{once:true});
      tracks[0].addEventListener('mute',()=>{if(!ended&&rec?.state==='recording'){try{rec.stop();}catch{};result({error:'麦克风已不可用。'});}},{once:true});
      rec=new MediaRecorder(stream,MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?{mimeType:'audio/webm;codecs=opus'}:{});
      rec.ondataavailable=e=>{if(!ended&&e.data?.size){size+=e.data.size;if(size>5*1024*1024){cancel();return;}parts.push(e.data);}};
      rec.onerror=()=>result({error:'录音失败。'});
      rec.onstop=()=>{if(!ended){const blob=new Blob(parts,{type:rec.mimeType});result(blob.size?{blob}:{error:'没有录到声音。'});}};
      rec.start(100);clearTimeout(deadline);timer=setTimeout(stop,limitMs);onReady(true);
    }catch(e){result({error:e?.name==='NotAllowedError'?'麦克风授权未通过。':e?.message||'无法开始录音。'});}
  })();
  return {ready,finished,stop,cancel};
}

// Test-only caller constructs a deterministic input on a MediaStream graph.
// It never connects to the system output or requests an input device.
let lastSynthetic;
export function syntheticRecordingState(){return lastSynthetic&&{tracks:lastSynthetic.stream.getTracks().map(t=>t.readyState),context:lastSynthetic.ctx.state};}
export async function syntheticRecording(){
  const ctx=new AudioContext({sampleRate:16000}),sink=ctx.createMediaStreamDestination(),osc=ctx.createOscillator(),gain=ctx.createGain();
  lastSynthetic={ctx,stream:sink.stream};osc.frequency.value=440;gain.gain.value=.2;osc.connect(gain).connect(sink);osc.start();await ctx.resume();
  return {stream:sink.stream,close(){try{osc.stop();}catch{};void ctx.close().catch(()=>{});}};
}
