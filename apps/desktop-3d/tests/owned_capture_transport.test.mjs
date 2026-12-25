import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {boundedCdp,createJournal,writeExclusive} from './owned_capture_transport.mjs';

class FixtureSocket extends EventTarget {
  readyState=1;
  send(s){
    const e=JSON.parse(s);
    if(e.method==='reply')queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id:e.id,result:{ok:true}})})));
    if(e.method==='close')queueMicrotask(()=>this.close());
    if(e.method==='error')queueMicrotask(()=>this.dispatchEvent(new Event('error')));
  }
  close(){this.readyState=3;this.dispatchEvent(new Event('close'));}
}
test('bounded owned CDP success, deadline, disconnect and socket error settle pending calls',async()=>{
  const rpc=boundedCdp(new FixtureSocket(),()=>{},{timeoutMs:30});
  try{
    assert.deepEqual(await rpc.call('reply'),{ok:true});
    await assert.rejects(rpc.call('unanswered'),/deadline/);
    const blocked=rpc.call('unanswered'),closed=rpc.call('close');
    await Promise.all([assert.rejects(blocked,/closed/),assert.rejects(closed,/closed/)]);
    await assert.rejects(rpc.call('reply'),/unavailable/);
  }finally{rpc.close();}
  const err=boundedCdp(new FixtureSocket(),()=>{},{timeoutMs:30});
  try{await assert.rejects(err.call('error'),/socket error/);}finally{err.close();}
});
test('exclusive durable journal and independent payload survive later interruption',async()=>{
  const parent=path.resolve(os.tmpdir()),dir=await fs.mkdtemp(path.join(parent,'owned-capture-test-'));
  assert.equal(path.dirname(path.resolve(dir)),parent);
  try{
    const journal=await createJournal(dir,{fixture:true},{schema:'transport-test'});
    try{
      const file=path.join(dir,'observed.bin'),bytes=Buffer.from([17,32,64,128]);
      await journal.append([{kind:'receipt',stage:'first',accepted:true},{kind:'sample',stage:'first',draw:1}]);
      const before=await fs.readFile(path.join(dir,'capture.jsonl'),'utf8');
      assert(before.includes('"kind":"receipt"'));assert(!before.includes('"kind":"complete"'));
      await writeExclusive(file,bytes);
      await journal.append([{kind:'frame',stage:'first',file:'observed.bin'},{kind:'complete',stage:'first'}]);
      await assert.rejects(writeExclusive(file,Buffer.from('replace')),e=>e.code==='EEXIST');
      await assert.rejects(journal.append([{kind:'invalid',data:'x'.repeat(129*1024)}]),/Oversized/);
      await journal.append([{kind:'failure',stage:'second',error:'fixture disconnect'}]);
      const rows=(await fs.readFile(path.join(dir,'capture.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(rows.map(r=>r.sequence),[1,2,3,4,5,6]);
      assert(rows.every(r=>r.schema==='transport-test'));
      assert.deepEqual(rows.filter(r=>r.kind==='complete').map(r=>r.stage),['first']);
      assert.deepEqual(await fs.readFile(file),bytes);
      await assert.rejects(createJournal(dir,{fixture:true}),e=>e.code==='EEXIST');
    }finally{await journal.close();}
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
