// Actual one-clip relay, no network/model/physical audio. A child loads
// a synthetic fetch/WebSocket shim; the production relay itself is unmodified.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const relay=fileURLToPath(new URL('./omni-voice-turn.mjs',import.meta.url));
const mock=String.raw`
let trace=[];
globalThis.fetch=async()=>({json:async()=>({modalities:{audio:true},model_alias:'aqua-lfm3-omni-2b',default_generation_settings:{n_ctx:4096}})});
globalThis.WebSocket=class{
 static OPEN=1;readyState=1;
 constructor(){setImmediate(()=>this.emit({type:'session.created',session:{audio:{input:{format:{rate:16000}},output:{format:{rate:24000}}}}}));}
 emit(v){this.onmessage?.({data:JSON.stringify(v)});}
 send(raw){const msg=JSON.parse(raw);trace.push(msg);if(msg.type==='session.update'){
   this.asr=msg.session.type==='transcription';setImmediate(()=>this.emit({type:'session.updated',session:this.asr?{type:'transcription',audio:{input:{transcription:{language:'zh'}}}}:{output_modalities:['text','audio']}}));
 }else if(msg.type==='input_audio_buffer.commit'&&this.asr)setImmediate(()=>{this.emit({type:'input_audio_buffer.committed',item_id:'a'});this.emit({type:'conversation.item.input_audio_transcription.completed',item_id:'a',content_index:0,transcript:'合成短句'});});
 else if(msg.type==='response.create')setImmediate(()=>{const id='synthetic';this.emit({type:'response.created',response:{id}});this.emit({type:'response.output_audio.delta',response_id:id,delta:Buffer.alloc(3200).toString('base64')});this.emit({type:'response.done',response:{id,status:'completed',output:[],usage:{output_tokens:1}}});});
 }
 close(){this.readyState=3;process.stdout.write(JSON.stringify({fixtureTrace:trace})+'\n');}
};`;
const preload='data:text/javascript;base64,'+Buffer.from(mock).toString('base64');
function run(req){return new Promise((resolve,reject)=>{
 const p=spawn(process.execPath,['--import',preload,relay],{stdio:['pipe','pipe','pipe']});let out='',err='';
 const timer=setTimeout(()=>{p.kill();reject(Error('relay fixture timeout'));},5000);
 p.stdin.write(JSON.stringify(req)+'\n');
 p.stdout.on('data',c=>{out+=c;const lines=out.split('\n').filter(Boolean);for(const l of lines)try{const v=JSON.parse(l);if(v.voice||v.error||v.transcribed){p.stdin.end();break;}}catch{}});
 p.stderr.on('data',c=>err+=c);p.on('exit',code=>{clearTimeout(timer);if(code)reject(Error(err));else resolve(out.trim().split('\n').map(JSON.parse));});
});}
const voice={version:2,op:'voice',pcm:Buffer.alloc(3200).toString('base64'),history:[],context:'安静',instruction:'Aqua'};
test('actual short-clip relay sends complete small reference and recent role-labeled history',async()=>{
 const req={...voice,history:[{role:'user',text:'刚才的消息'},{role:'assistant',text:'回答'}],reference:{summary:'短摘要',memories:['偏好蓝鲸','称呼伙伴']}};
 const rows=await run(req);const trace=rows.find(r=>r.fixtureTrace).fixtureTrace;
 const text=trace.find(e=>e.type==='conversation.item.create').item.content[0].text;
 assert.deepEqual(JSON.parse(text.slice(text.indexOf('\n')+1)),{turns:req.history,reference:req.reference});
 assert.equal(trace.find(e=>e.type==='session.update').session.max_output_tokens,192);
 assert.ok(rows.some(r=>r.voice===true));
});
test('actual relay rejects overfull reference or duration-expanded near-cap context before opening WS',async()=>{
 const huge={...voice,reference:{summary:'',memories:Array(30).fill('中'.repeat(255))}};
 assert.deepEqual(await run(huge),[{error:'voice_unavailable'}]);
 const near={...voice,reference:{summary:'中'.repeat(2100),memories:[]}};
 assert.ok((await run(near)).some(r=>r.voice===true));
 assert.deepEqual(await run({...near,pcm:Buffer.alloc(384000).toString('base64')}),[{error:'voice_unavailable'}]);
});
test('ASR remains PCM only without context, reference or response.create',async()=>{
 const rows=await run({version:2,op:'transcribe_zh',pcm:voice.pcm});const trace=rows.find(r=>r.fixtureTrace).fixtureTrace;
 assert.ok(rows.some(r=>r.transcribed===true));
 assert.ok(!trace.some(e=>e.type==='conversation.item.create'||e.type==='response.create'));
 assert.deepEqual(Object.keys(trace[0].session.audio.input.transcription),['language']);
});
