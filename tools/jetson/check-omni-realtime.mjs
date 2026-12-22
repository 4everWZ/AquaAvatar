// Synthetic loopback voice-in/audio-out and cancellation pilot. Node 24 + local ffmpeg/flite.
import { spawnSync } from 'node:child_process';
import { omniOutputGate } from './omni-realtime.mjs';

const port = Number(process.argv[2] ?? 18082);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid loopback port');
const props = await (await fetch(`http://127.0.0.1:${port}/props`, {signal: AbortSignal.timeout(5000)})).json();
if (props.model_alias !== 'aqua-lfm3-omni-2b' || props.modalities?.audio !== true) throw new Error('not Aqua Omni');
const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/realtime`);
let stage = 0, start = 0, startTurn2 = 0, inputSamples = 0, hz = 0, cut = null, first = null, cleared = 0;
let late = 0, rendered = 0, leaked = 0, peak = 0, followup = '', cancelReceipt = null, result = false;
const elapsed = ms => Math.round(performance.now()-ms);
const send = (type, fields = {}) => ws.send(JSON.stringify({type,...fields}));
const gate = omniOutputGate({
  audio(pcm) {
    if (cut !== null) leaked += pcm.length / 2;
    rendered += pcm.length / 2;
    for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  },
  text(delta) { if (stage === 1) followup += delta; },
  clear() { cleared++; },
});
const timer = setTimeout(() => { console.error('timed out waiting for backend'); ws.close(); }, 90000);
ws.onerror = () => { console.error('realtime transport failed'); ws.close(); };
ws.onclose = () => { clearTimeout(timer); if (!result) process.exitCode = 1; };
ws.onmessage = ({data}) => {
  const e = JSON.parse(data);
  if (e.type === 'error') { console.error('backend error', e.error?.code, e.error?.message); ws.close(); return; }
  if (e.type === 'session.created') {
    hz = e.session.audio.output.format.rate;
    const rate = e.session.audio.input.format.rate;
    // No user content is read. Make the incoming clip at the backend's actual sample rate.
    const synth = spawnSync(process.env.AQUA_FIXTURE_FFMPEG || 'ffmpeg', ['-nostdin','-loglevel','error',
      '-f','lavfi','-i','flite=text=Please tell me a long story about a whale:voice=slt','-ar',String(rate),
      '-ac','1','-f','s16le','-'], {timeout:15000,maxBuffer:1024*1024});
    if (synth.status !== 0 || !synth.stdout?.length) { console.error('synthetic speech fixture unavailable'); ws.close(); return; }
    inputSamples = synth.stdout.length / 2;
    ws.synthetic = synth.stdout;
    send('session.update',{session:{instructions:'You are Aqua. Answer in English. For stories, speak for several sentences.',
      output_modalities:['audio'],max_output_tokens:512}});
  } else if (e.type === 'session.updated') {
    for (let i = 0; i < ws.synthetic.length; i += 3840) {
      send('input_audio_buffer.append',{audio:ws.synthetic.subarray(i,i+3840).toString('base64')});
    }
    delete ws.synthetic;
    start = performance.now();
    send('input_audio_buffer.commit'); send('response.create');
  } else if (e.type === 'response.created') {
    gate.begin(e.response.id);
  } else if (e.type === 'response.output_audio.delta') {
    if (cut !== null) late += Buffer.from(e.delta,'base64').length / 2;
    gate.delta(e);
    if (stage === 0 && first === null && peak > 0) {
      first = elapsed(start); cut = performance.now();
      gate.interrupt();
      send('response.cancel');
    }
  } else if (e.type === 'response.output_text.delta') {
    gate.delta(e);
  } else if (e.type === 'response.done') {
    if (!gate.end(e.response.id)) return;
    if (stage === 0) {
      cancelReceipt = {status:e.response.status,afterSendMs:cut === null ? null : elapsed(cut)};
      stage=1;
      send('conversation.item.create',{item:{type:'message',role:'user',content:[
        {type:'input_text',text:'What is two plus four? Only the digit.'}]}});
      startTurn2=performance.now(); send('response.create',{response:{output_modalities:['text'],max_output_tokens:64}});
    } else {
      result = first !== null && peak > 0 && hz > 0 && cleared === 1 && leaked === 0 &&
        cancelReceipt?.status === 'cancelled' && e.response.status === 'completed' && /^\s*6[.!\s]*$/.test(followup);
      console.log(JSON.stringify({pass:result,inputSamples,outputRate:hz,firstNonSilentPacketMs:first,
        deliveredToTestSinkSamples:rendered,rawLateSamples:late,lateDeliveredToSink:leaked,clearCalls:cleared,
        cancelReceipt,followup,followupMs:elapsed(startTurn2),sink:'synthetic; no physical speaker or microphone'}));
      ws.close();
    }
  }
};
