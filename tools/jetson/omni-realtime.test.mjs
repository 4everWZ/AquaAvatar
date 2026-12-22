import test from 'node:test';
import assert from 'node:assert/strict';
import { omniOutputGate } from './omni-realtime.mjs';

test('cancel flushes once and forbids old PCM or text even during the next turn', () => {
  const sink=[], text=[], clears=[];
  const gate=omniOutputGate({audio:(pcm,id)=>sink.push([id,pcm.length]),text:s=>text.push(s),clear:id=>clears.push(id)});
  const pcm=id=>({type:'response.output_audio.delta',response_id:id,delta:'AQACAA=='});
  gate.begin('turn-a'); assert.equal(gate.delta(pcm('turn-a')),true);
  assert.equal(gate.interrupt(),true); assert.equal(gate.interrupt(),false);
  assert.equal(gate.delta(pcm('turn-a')),false);
  assert.equal(gate.delta({type:'response.output_text.delta',response_id:'turn-a',delta:'unheard'}),false);
  assert.equal(gate.end('foreign'),false); assert.equal(gate.end('turn-a'),true);
  gate.begin('turn-b'); assert.equal(gate.delta(pcm('turn-a')),false);
  assert.equal(gate.delta(pcm('turn-b')),true); assert.equal(gate.end('turn-b'),true);
  assert.deepEqual(clears,['turn-a']); assert.deepEqual(sink,[['turn-a',4],['turn-b',4]]);
  assert.deepEqual(text,[]);
});
