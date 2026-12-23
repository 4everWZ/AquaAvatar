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
  const pane=$('#settings-pane'),root=document.documentElement,rows=[];
  const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  // Scroll the ordinary pane and prove the control's actual on-screen centre
  // belongs to it before sending a synthetic click to that hit element.
  async function locate(element,{scroll=true}={}){
    if(scroll)element.scrollIntoView({block:'nearest',inline:'nearest'});
    await raf();await raf();
    const b=element.getBoundingClientRect(),within=pane.contains(element),p=within?pane.getBoundingClientRect():{left:0,top:0,right:innerWidth,bottom:innerHeight};
    const x=(b.left+b.right)/2,y=(b.top+b.bottom)/2,hit=document.elementFromPoint(x,y);
    check(b.width>0&&b.height>0&&b.left>=Math.max(0,p.left)-1&&b.right<=Math.min(innerWidth,p.right)+1&&b.top>=Math.max(0,p.top)-1&&b.bottom<=Math.min(innerHeight,p.bottom)+1&&hit&&(hit===element||element.contains(hit)),'control not actually visible/hittable: '+(element.id||element.dataset.tab)+' '+JSON.stringify({rect:[b.left,b.top,b.right,b.bottom],pane:[p.left,p.top,p.right,p.bottom],viewport:[innerWidth,innerHeight],hit:hit?.id||hit?.tagName}));
    rows.push({control:element.id||element.dataset.tab||element.dataset.action,scroll:pane.scrollTop,rect:[b.left,b.top,b.right,b.bottom],hit:hit.id||hit.tagName});
    return {hit,x,y};
  }
  async function click(element,options){
    check(!element.disabled,'disabled control '+element.id);
    const {hit,x,y}=await locate(element,options);
    hit.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0,detail:1}));
  }
  async function edit(t){await locate(input);input.focus({preventScroll:true});check(document.activeElement===input,'address could not receive focus');input.value=t;input.dispatchEvent(new Event('input',{bubbles:true}));}
  async function visit(tab){await click($('[data-tab='+tab+']'),{scroll:false});await until('tab '+tab,()=>root.dataset.tab===tab);}
  async function findHome(){
    const card=input.closest('.home-settings');pane.scrollTop=0;await raf();
    let steps=0;
    while(card.getBoundingClientRect().top+20>pane.getBoundingClientRect().bottom){
      const before=pane.scrollTop;pane.scrollTop+=Math.max(38,pane.clientHeight*.60);await raf();
      check(pane.scrollTop>before&&steps++<20,'home card cannot be reached by scrolling');
    }
    card.scrollIntoView({block:'center',inline:'nearest'});await raf();await raf();
    check(pane.scrollTop>0,'home card not in its scrollable settings pane');
    return steps;
  }
  // The whole ordinary settings control is exercised; no alternate panel.
  await until('home settings initial read',()=>note.dataset.phase==='empty');
  check(open.disabled&&first.fixtureOpens===0,'unconfigured page could launch');
  await visit('chat');
  const draft=$('#draft'),original=draft.value,marker='明天再一起看看家园，今天先把计划整理好。';
  await locate(draft);
  draft.value=marker;draft.dispatchEvent(new Event('input',{bubbles:true}));
  await until('saved private draft',async()=>await invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})===marker);
  await visit('settings');const scrollSteps=await findHome();
  const size=[screenX,screenY,innerWidth,innerHeight];
  const before=await invoke('desktop_status');
  await edit('http://workbench.example.test/overlay');await click(save);
  await until('unsafe URL accepted',()=>note.dataset.phase==='error');
  check((await call('read')).base===null&&open.disabled,'invalid configuration changed active address');
  await edit(first.fixtureOrigin);await click(save);
  await until('save button not committed',()=>note.dataset.phase==='saved'&&!open.disabled);
  check((await call('read')).fixtureOpens===0,'save triggered navigation');
  // Show the committed card, including the address, three buttons and status.
  input.blur();await findHome();await locate(input,{scroll:false});await locate(open,{scroll:false});await locate(clear,{scroll:false});await locate(note,{scroll:false});
  root.dataset.homeCapture='saved';await sleep(1200);delete root.dataset.homeCapture;
  await edit(first.fixtureOrigin+'?q=bad');check(open.disabled,'dirty input opened prior config');
  await edit(first.fixtureOrigin);check(!open.disabled&&save.disabled&&note.dataset.phase==='saved'&&note.textContent.includes('已配置'),'reverted saved address state inconsistent');
  await click(open);
  await until('native local fixture not opened',()=>note.dataset.phase==='opened');
  const result=await call('read'),after=await invoke('desktop_status');
  check(result.fixtureOpens===1,'unexpected fixture launches');
  check(JSON.stringify(size)===JSON.stringify([screenX,screenY,innerWidth,innerHeight]),'bubble geometry changed');
  check(draft.value===marker&&await invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})===marker,'draft changed or transferred');
  check(JSON.stringify(before.chat.messages)===JSON.stringify(after.chat.messages)&&before.chat.revision===after.chat.revision,'chat changed');
  check(before.bubbleEdge.session===after.bubbleEdge.session,'geometry permission changed');
  await click(clear);await until('clear did not revoke',()=>note.dataset.phase==='empty'&&open.disabled);
  check((await call('read')).base===null,'persistent fixture authorization survived clear');
  await visit('chat');await locate(draft);check(draft.value===marker,'returning to chat lost the draft');
  draft.value=original;draft.dispatchEvent(new Event('input',{bubbles:true}));
  await until('restore fixture draft',async()=>await invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})===original);
  await visit('settings');
  console.info('home-ui-visible '+JSON.stringify({scrollSteps,window:size,rows,fixtureOpens:result.fixtureOpens,returnedToDraft:true}));
  return true;
}
