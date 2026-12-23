import {syntheticRecordingState} from './short_recording.mjs';
const $=s=>document.querySelector(s),invoke=window.__TAURI__.core.invoke;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(label,test,limit=20000){const stop=performance.now()+limit;while(!await test()){if(performance.now()>stop)throw Error(label);await sleep(40);}}
function shown(el){const r=el.getBoundingClientRect();return !el.hidden&&r.width>0&&r.height>0&&r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight&&el===document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);}
async function run(){
 const initial=(await invoke('desktop_status')).chat;
 const before=JSON.stringify(initial.messages),record=$('#voice-record'),preview=$('#voice-preview'),end=$('#voice-end');
 const ledger=async()=>{const s=(await invoke('desktop_status')).chat;if(JSON.stringify(s.messages)!==before||s.busy||s.voice_turn!=null)throw Error('pre-send conversation/voice changed');};
 const stopped=()=>{const s=syntheticRecordingState();return s?.context==='closed'&&s.tracks.length===1&&s.tracks.every(t=>t==='ended');};
 const begin=async()=>{if(!shown(record))throw Error('record button unreachable');record.click();await until('real recording started',()=>record.textContent==='停止录音');};
 const take=async()=>{await begin();await sleep(650);record.click();await until('local selection',()=>shown(preview));await until('source released',stopped);await ledger();};
 const measurements=[];
 for(const mode of ['compact','expanded']){
   if(mode==='expanded'){await invoke('desktop_bubble',{action:'details'});await until('expanded view',()=>innerWidth===380&&innerHeight===480);}
   else if(innerWidth!==310||innerHeight!==154)throw Error('compact window changed');
   await take();preview.click();await until('rendered local preview',()=>Number(preview.dataset.rms)>0);
   const samples=Number(preview.dataset.samples),rms=Number(preview.dataset.rms),frequency=Number(preview.dataset.frequency);
   if(samples<1600||samples>192000||rms<.04||rms>.3||frequency<390||frequency>490||!shown(end))throw Error('invalid rendered clip '+[samples,rms,frequency]);
   measurements.push({mode,viewport:[innerWidth,innerHeight],samples,rms,frequency});await ledger();
   end.click();await until('discarded',()=>preview.hidden&&shown(record));if(['samples','rms','frequency'].some(k=>k in preview.dataset))throw Error('discard left preview metadata');await ledger();
   await begin();await sleep(150);end.click();await until('cancelled and released',()=>stopped()&&preview.hidden&&shown(record));await ledger();
 }
 await begin();await until('12s timeout keeps bounded local clip',()=>shown(preview),18000);await until('timeout source released',stopped);await ledger();
 if(Number(preview.dataset.samples)>192000)throw Error('overlong clip');end.click();await ledger();
 await begin();$('[data-tab="memory"]').click();await until('tab change released source',stopped);await ledger();
 await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'private real WebView2 synthetic MediaStream to MediaRecorder, PCM16 and offline audio preview',measurements,timeout:true,cancel:true,tabChange:true,preSendTurns:0,networkBackend:false,physicalInput:false,physicalOutput:false})});
}
try{await run();}catch(e){await invoke('desktop_verify',{passed:false,stage:'short recording '+String(e)});}
