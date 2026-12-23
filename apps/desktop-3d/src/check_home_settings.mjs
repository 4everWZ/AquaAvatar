// Actual private native bubble fixture; shell dispatch is replaced by the
// isolated host's own loopback fixture. Do not exercise the system browser.
export async function verifyHomeSettings(){
  const $=s=>document.querySelector(s),{core:{invoke}}=window.__TAURI__;
  const call=(action,base)=>invoke('desktop_home',base==null?{action}:{action,base});
  const first=await call('read');
  if(!first.fixtureOrigin||first.fixtureOpens>0)return;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async(label,test)=>{const stop=performance.now()+5000;while(!await test()){if(performance.now()>stop)throw Error(label);await sleep(25);}};
  const check=(v,label)=>{if(!v)throw Error(label);};
  const input=$('#home-address'),save=$('#home-save'),open=$('#home-open'),clear=$('#home-clear'),note=$('#home-note');
  const edit=t=>{input.value=t;input.dispatchEvent(new Event('input',{bubbles:true}));};
  // The whole ordinary settings control is exercised; no alternate panel.
  await until('home settings initial read',()=>note.dataset.phase==='empty');
  check(open.disabled&&first.fixtureOpens===0,'unconfigured page could launch');
  const draft=$('#draft'),original=draft.value,marker='私人家园测试草稿（不发送）';
  draft.value=marker;draft.dispatchEvent(new Event('input',{bubbles:true}));
  await until('saved private draft',async()=>await invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})===marker);
  const size=[screenX,screenY,innerWidth,innerHeight];
  const before=await invoke('desktop_status');
  edit('http://workbench.example.test/overlay');save.click();
  await until('unsafe URL accepted',()=>note.dataset.phase==='error');
  check((await call('read')).base===null&&open.disabled,'invalid configuration changed active address');
  edit(first.fixtureOrigin);save.click();
  await until('save button not committed',()=>note.dataset.phase==='saved'&&!open.disabled);
  check((await call('read')).fixtureOpens===0,'save triggered navigation');
  edit(first.fixtureOrigin+'?q=bad');check(open.disabled,'dirty input opened prior config');
  edit(first.fixtureOrigin);check(!open.disabled,'confirmed address not launchable');
  open.click();
  await until('native local fixture not opened',()=>note.dataset.phase==='opened');
  const result=await call('read'),after=await invoke('desktop_status');
  check(result.fixtureOpens===1,'unexpected fixture launches');
  check(JSON.stringify(size)===JSON.stringify([screenX,screenY,innerWidth,innerHeight]),'bubble geometry changed');
  check(draft.value===marker&&await invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})===marker,'draft changed or transferred');
  check(JSON.stringify(before.chat.messages)===JSON.stringify(after.chat.messages)&&before.chat.revision===after.chat.revision,'chat changed');
  check(before.bubbleEdge.session===after.bubbleEdge.session,'geometry permission changed');
  clear.click();await until('clear did not revoke',()=>note.dataset.phase==='empty'&&open.disabled);
  check((await call('read')).base===null,'persistent fixture authorization survived clear');
  draft.value=original;draft.dispatchEvent(new Event('input',{bubbles:true}));
  await until('restore fixture draft',async()=>await invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})===original);
  return true;
}
