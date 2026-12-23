import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shortRecording} from './short_recording.mjs';

const next = () => new Promise(resolve => setImmediate(resolve));
function track(kind = 'audio') {
  return {kind, readyState:'live', stop() { this.readyState = 'ended'; }};
}
function stream(tracks) {
  return {getTracks:() => tracks, getAudioTracks:() => tracks.filter(t => t.kind==='audio'), getVideoTracks:() => tracks.filter(t => t.kind==='video')};
}

test('permission rejected keeps an empty local result and never starts recording', async () => {
  const take=shortRecording(async () => { const e=new Error('denied'); e.name='NotAllowedError'; throw e; });
  assert.equal(await take.ready,false);
  assert.deepEqual(await take.finished,{error:'麦克风授权未通过。'});
});

test('source returned after cancellation closes every track without recording', async () => {
  let source,closed=0;
  const t=track(),take=shortRecording(() => new Promise(r=>{source=r;}));
  take.cancel();
  assert.equal(await take.ready,false); assert.deepEqual(await take.finished,{cancelled:true});
  source({stream:stream([t]),close:()=>{closed++;}}); await next();
  assert.equal(t.readyState,'ended'); assert.equal(closed,1);
});

test('audio with a video track is not an accepted capture source', async () => {
  const tracks=[track(),track('video')]; let closed=0;
  const take=shortRecording(async()=>({stream:stream(tracks),close:()=>{closed++;}}));
  assert.equal(await take.ready,false);
  assert.deepEqual(await take.finished,{error:'录音输入不可用。'});
  assert.ok(tracks.every(t=>t.readyState==='ended')); assert.equal(closed,1);
});
