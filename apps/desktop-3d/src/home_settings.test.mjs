import test from 'node:test';
import assert from 'node:assert/strict';
import {homeSettings} from './home_settings.mjs';
class Control extends EventTarget {
  value='';disabled=false;textContent='';dataset={};
  click(){this.dispatchEvent(new Event('click'));}
  edit(value){this.value=value;this.dispatchEvent(new Event('input'));}
}
const flush=()=>new Promise(r=>setImmediate(r));
test('home UI only reads, explicitly stores, explicitly opens, revokes; dirty input cannot launch',async()=>{
  const input=new Control(),save=new Control(),open=new Control(),clear=new Control(),note=new Control();
  const calls=[];let base=null;
  homeSettings({input,save,open,clear,note,invoke:async(name,data)=>{
    assert.equal(name,'desktop_home');calls.push({...data});
    if(data.action==='save'){if(data.base.includes('overlay'))throw Error('not allowed');base=data.base;}
    if(data.action==='clear')base=null;
    return {base,opened:data.action==='open'};
  }});
  await flush();assert.deepEqual(calls,[{action:'read'}]);assert.equal(open.disabled,true);
  input.edit('https://private.example.test/overlay');save.click();await flush();assert.equal(note.dataset.phase,'error');assert.equal(open.disabled,true);
  input.edit('http://127.0.0.1:8765/');save.click();await flush();assert.equal(open.disabled,false);
  assert.equal(calls.filter(c=>c.action==='open').length,0);
  input.edit('https://another.example.test/');open.click();assert.equal(calls.filter(c=>c.action==='open').length,0);
  const unchanged=calls.length;input.edit('http://127.0.0.1:8765/');assert.equal(note.dataset.phase,'saved');assert.match(note.textContent,/已配置/);assert.equal(save.disabled,true);assert.equal(open.disabled,false);assert.equal(calls.length,unchanged);
  open.click();await flush();assert.deepEqual(calls.at(-1),{action:'open'});assert.equal(note.dataset.phase,'opened');
  clear.click();await flush();assert.equal(open.disabled,true);assert.equal(input.value,'');assert.equal(note.dataset.phase,'empty');
});
