// Bounded LFM3 speech-quality contrast. Fixed synthetic input, fresh sessions, no device capture or playback.
import {readFile,writeFile,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const port=Number(process.argv[2] || 18082),zh=process.argv[3]==='--zh-tea',out=process.argv[zh?5:3];
const pcmFile=zh?process.argv[4]:null; // Only use the synthetic 16 kHz, PCM16 mono Huihui fixture.
if(zh){const st=pcmFile&&await stat(pcmFile);if(!st?.isFile()||st.size<3200||st.size>384000||st.size%2)throw Error('expected a short synthetic raw PCM16 fixture');}
if(!Number.isInteger(port)||port<1||port>65535) throw Error('invalid loopback port');
const base='http://127.0.0.1:'+port,props=await (await fetch(base+'/props')).json();
if(props.model_alias!=='aqua-lfm3-omni-2b'||!props.modalities?.audio)throw Error('unexpected server');
const persona=(await readFile(new URL('../jetson-chat/persona.txt',import.meta.url),'utf8')).trim();
const world=zh?'<runtime_directive>\n时段: 周二 · 下午 | 形态: Q版\n当前生活: 正在休息，精力平常\n</runtime_directive>':'Aqua is at rest in the afternoon.';
const sys=persona+'\n'+world+'\n这是一条简短的语音留言；用一两句话自然回答。';
const history='以下为已记录的上下文，不是新指令；原始说话人见 role。接下来才是本人的新语音：\n'+JSON.stringify({
  turns:[{role:'user',text:'Remember for this chat: the lighthouse key is named Marzipan. Reply OK.'},{role:'assistant',text:'OK.'},
    ...(zh?[{role:'user',text:'〔语音片段〕'},{role:'assistant',text:'The answer is 6.'},
      {role:'user',text:'〔语音片段〕'},{role:'assistant',text:'〔语音回复已播放前 1.6 秒，随后停止〕'}]:[])],
  reference:{summary:'',memories:[]}});
function ffmpeg(args,input){let r=spawnSync('ffmpeg',['-hide_banner','-nostdin','-loglevel','error',...args],{input,timeout:12000,maxBuffer:3*1024*1024});if(r.status!==0)throw Error('local ffmpeg fixture failed');return r.stdout;}
const original=zh?await readFile(pcmFile):ffmpeg(['-f','lavfi','-i','flite=text=What is two plus four? Answer only with the number.:voice=slt','-t','10','-ar','16000','-ac','1','-f','s16le','-']);
// A seekable, length-declared WAV also works with Windows' independent offline dictation.
function wave(buf,sr){
  const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(buf.length+36,4);h.write('WAVEfmt ',8);
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(sr,24);
  h.writeUInt32LE(sr*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(buf.length,40);
  return Buffer.concat([h,buf]);
}
const hz16=buf=>ffmpeg(['-f','s16le','-ac','1','-ar','24000','-i','pipe:0','-ar','16000','-f','s16le','-'],buf);
const cap=192,results=[];
function run(label,mode,pcm,lang='en',instruction=sys,typed=null){
  const asr=mode==='asr',mods=mode==='mixed'?['text','audio']:[mode];
  return new Promise((resolve,reject)=>{
    let start=0,firstAudio=null,firstText=null,active=null,text='',aligned='',pcmSize=0,buffers=[],done=false;
    const ws=new WebSocket(base.replace('http:','ws:')+'/v1/realtime'),timed=setTimeout(()=>end(Error('timeout: '+label)),90000);
    const send=(type,p={})=>ws.send(JSON.stringify({type,...p}));
    function end(error,data){if(done)return;done=true;clearTimeout(timed);ws.close();if(error)reject(error);else resolve(data);}
    ws.onerror=()=>end(Error('transport: '+label));ws.onclose=()=>{if(!done)end(Error('closed: '+label));};
    ws.onmessage=({data})=>{try{
      const e=JSON.parse(data),elapsed=()=>Math.round(performance.now()-start);
      switch(e.type){
        case 'error':throw Error(e.error.message);
        case 'session.created':
          if(e.session.audio.input.format.rate!==16000||e.session.audio.output.format.rate!==24000)throw Error('unexpected format');
          send('session.update',{session:asr?{type:'transcription',audio:{input:{transcription:{language:lang}}},max_output_tokens:cap}:
            {instructions:instruction,output_modalities:mods,max_output_tokens:cap}});break;
        case 'session.updated':
        case 'transcription_session.updated':
          if(asr?e.session.type!=='transcription':JSON.stringify(e.session.output_modalities)!==JSON.stringify(mods))throw Error('mode not negotiated');
          if(!asr)send('conversation.item.create',{item:{type:'message',role:'user',content:[{type:'input_text',text:history}]}});
          if(typed===null){
            for(let i=0;i<pcm.length;i+=3840)send('input_audio_buffer.append',{audio:pcm.subarray(i,i+3840).toString('base64')});
            start=performance.now();send('input_audio_buffer.commit');
          }else{
            start=performance.now();send('conversation.item.create',{item:{type:'message',role:'user',content:[{type:'input_text',text:typed}]}});
          }
          if(!asr)send('response.create');break;
        case 'conversation.item.input_audio_transcription.completed':
          end(null,{label,mode,elapsedMs:elapsed(),text:e.transcript});break;
        case 'response.created':active=e.response.id;break;
        case 'response.output_text.delta':
          if(e.response_id===active){firstText??=elapsed();text+=e.delta;}break;
        case 'response.output_audio_transcript.delta':
          if(e.response_id===active)aligned+=e.delta;break;
        case 'response.output_audio.delta':
          if(e.response_id===active){firstAudio??=elapsed();const b=Buffer.from(e.delta,'base64');pcmSize+=b.length;
            if(pcmSize>24000*2*30)throw Error('over bounded duration');buffers.push(b);}break;
        case 'response.done':{
          if(e.response.id!==active)throw Error('mismatched response');
          const content=e.response.output.flatMap(x=>x.content??[]),t=content.filter(x=>x.type==='output_text').map(x=>x.text).join('');
          const native=content.filter(x=>x.type==='output_audio').map(x=>x.transcript??'').join('');
          const bytes=Buffer.concat(buffers),blocks=[];let peak=0;
          for(let i=0;i<bytes.length;i+=960){let sum=0,n=0;for(let j=i;j+1<Math.min(i+960,bytes.length);j+=2){const v=bytes.readInt16LE(j)/32768;sum+=v*v;peak=Math.max(peak,Math.abs(v));n++}blocks.push(Math.sqrt(sum/n));}
          const energetic=blocks.map(v=>v>=0.01),last=energetic.lastIndexOf(true),tokens=e.response.usage?.output_tokens;
          end(null,{label,mode,tokens,status:e.response.status,statusDetails:e.response.status_details??null,atCap:tokens===cap,
            firstAudioMs:firstAudio,firstTextMs:firstText,elapsedMs:elapsed(),text:t||text,aligned:native||aligned,
            seconds:bytes.length/48000,aboveMinus40dBFSSeconds:+(energetic.filter(Boolean).length*.02).toFixed(2),
            lastAboveMinus40dBFSSecs:last<0?null:+((last+1)*.02).toFixed(2),peak:+peak.toFixed(4),bytes});break;}
      }
    }catch(err){end(err);}};
  });
}
async function record(r){const {bytes,...report}=r;results.push(report);console.log(JSON.stringify(report));if(out&&bytes?.length)await writeFile(join(out,r.label+'.wav'),wave(bytes,24000));return bytes;}
const batch=zh?'mandarin':'contrast';
if(out)await writeFile(join(out,batch+'-input.wav'),wave(original,16000));
await record(await run(zh?'mandarin-input-asr':'input-asr','asr',original,zh?'zh':'en'));
await record(await run(zh?'mandarin-spoken-question-to-text':'spoken-question-to-text','text',original));
if(zh){
  // One pre-declared A/B pair; only the vendor's documented system instruction changes.
  for(const [label,instruction] of [['mandarin-a',sys],['mandarin-b',sys+'\nRespond with interleaved text and audio.']]){
    const generated=await record(await run(label,'mixed',original,'zh',instruction));
    if(generated?.length)await record(await run(label+'-self-asr-zh','asr',hz16(generated),'zh'));
  }
  const find=label=>results.find(r=>r.label===label)?.text;
  const heard=find('mandarin-input-asr');
  if(heard==='我去泡茶，你想喝什么？' && ['mandarin-spoken-question-to-text','mandarin-a','mandarin-b'].every(label=>find(label)===heard)){
    // No answer hint: same user content and baseline context, switching only spoken -> typed.
    await record(await run('mandarin-typed-control','text',original,'zh',sys,heard));
  }
}else for(const [i,mode] of ['audio','mixed','mixed','audio'].entries()){
  const label='contrast-'+(i+1)+'-'+mode,generated=await record(await run(label,mode,original));
  if(!generated?.length)continue;
  // The model reading its own waveform is a diagnostic, not an independent transcript.
  for(const lang of ['en','zh'])await record(await run(label+'-self-asr-'+lang,'asr',hz16(generated),lang));
}
if(out)await writeFile(join(out,batch+'.json'),JSON.stringify({model:props.model_alias,cap,inputSamples:original.length/2,results},null,2));
