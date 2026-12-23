// Only the explicitly gated private debug or isolated packaged fixture. Both WebViews use the
// ordinary controls and Chat service. No OS input, real user data, or device.
const $=s=>document.querySelector(s),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const note='蓝色书签，明天一起看看图书里的海洋故事。'.repeat(5);
const corrected='绿色书签，后来更喜欢在安静的下午阅读海洋故事。'.repeat(5);
const draftMarker='等下再发送这段中文草稿。\n第二行还没写完。';
const event='aqua:memory-edit-fixture';
const need=(v,m)=>{if(!v)throw Error(m);};
async function until(name,p,limit=12000){const end=performance.now()+limit;do{const value=await p();if(value)return value;await sleep(40);}while(performance.now()<end);throw Error(name);}
async function click(el){
 need(el,'missing control');el.scrollIntoView({block:'nearest',inline:'nearest'});await sleep(60);
 const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
 need(!el.disabled&&!el.hidden&&r.width>0&&r.height>0&&el.contains(hit),'control not reachable: '+(el.id||el.textContent));
 hit.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,detail:1,clientX:x,clientY:y}));
}
function type(el,value){el.focus({preventScroll:true});el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}
const snapshot=invoke=>invoke('desktop_status');
const savedDraft=invoke=>invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function checkMemoryEditBubble(){
 const {core:{invoke},event:{emit}}=window.__TAURI__;
 let phase='initial snapshot';
 try {
   const initial=await snapshot(invoke);
   need(initial.memoryEditCheck===true&&initial.verifying,'private fixture gate missing');
   const before=initial.chat;
   const previous=before.memories.find(m=>m.text===corrected);
   if(previous){
     phase='reopened document and loaded draft';
     need($('#draft').value===draftMarker&&await savedDraft(invoke)===draftMarker,'draft did not reopen');
     await click($('[data-action=expand]'));await until('expanded reopen',()=>document.documentElement.dataset.mode==='expanded');
     await click($('[data-tab=memory]'));await until('reopened card',()=>$('[data-memory-edit-id="'+previous.id+'"]'));
     await click($('[data-memory-edit-id="'+previous.id+'"]'));
     need($('#memory-text').value===corrected,'reopened editor did not load corrected card');
     await click($('[data-action=memory-cancel]'));
     const after=(await snapshot(invoke)).chat;
     await emit(event,{phase:'reopened',card:after.memories.find(m=>m.id===previous.id),draft:$('#draft').value,history:after.messages,summary:after.summary});
     await click($('[data-action=close]'));
     return;
   }
   need(before.memories.length===0,'private fixture not empty');
   phase='persist distinct draft';type($('#draft'),draftMarker);await until('draft durable in personal session',async()=>await savedDraft(invoke)===draftMarker);
   phase='add card';await click($('[data-action=expand]'));await until('expanded',()=>document.documentElement.dataset.mode==='expanded');
   await click($('[data-tab=memory]'));await until('memory pane',()=>document.documentElement.dataset.tab==='memory');
   type($('#memory-text'),note);await click($('#memory-submit'));
   const original=await until('original card committed',async()=>{const s=await snapshot(invoke);return s.chat.memories.find(m=>m.text===note);});
   const editButton=()=>$('[data-memory-edit-id="'+original.id+'"]');
   await until('edit button enabled',()=>editButton()&&!editButton().disabled);
   phase='cancel actual edit';await click(editButton());need($('#memory-text').value===note,'original field mismatch');
   type($('#memory-text'),'这条修改取消，不进入记忆。');await click($('[data-action=memory-cancel]'));
   need(same((await snapshot(invoke)).chat.memories,[original]),'cancel changed card');
   phase='save actual edit';await click(editButton());type($('#memory-text'),corrected);
   $('#memory-text').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));$('#memory-text').dispatchEvent(new Event('input',{bubbles:true}));need($('#memory-submit').disabled,'IME may submit');
   $('#memory-text').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));await click($('#memory-submit'));
   const after=await until('corrected card committed',async()=>{const s=(await snapshot(invoke)).chat;return s.memories.find(m=>m.id===original.id)?.text===corrected&&s;});
   const card=after.memories.find(m=>m.id===original.id);
   need(after.memories.length===1&&card.created_at===original.created_at&&same(before.messages,after.messages)&&before.summary===after.summary,'identity or chat changed');
   need($('#draft').value===draftMarker&&await savedDraft(invoke)===draftMarker,'draft changed during edit');
   await until('save UI completed',()=>!$('[data-action=close]').disabled&&$('#memory-submit').textContent==='添加');
   phase='close actual first bubble';await emit(event,{phase:'saved',card,draft:$('#draft').value,history:after.messages,summary:after.summary,cancelled:true,ime:true});
   await click($('[data-action=close]'));
 }catch(error){await emit(event,{phase:'error',step:phase,error:String(error)});}
}
export async function checkMemoryEditHost(h){
 let phase='listen',first=null,second=null;const queue=[];
 const stop=await window.__TAURI__.event.listen(event,({payload})=>queue.push(payload));
 const next=async(expected)=>{
   const e=await until(expected+' receipt',()=>queue.shift());need(e.phase===expected,JSON.stringify(e));return e;
 };
 const absent=()=>until('actual owned bubble destroyed',async()=>{const b=(await snapshot(h.invoke)).memoryEditBubble;return b?.exists===false&&b.destroyed===true&&b;});
 try{
   phase='open first native bubble';await h.open();first=await next('saved');
   need(first.cancelled===true&&first.ime===true&&first.card.text===corrected,'first edit receipt missing');
   phase='first native destruction';const firstDestroyed=await absent();
   phase='open new native bubble';await h.open();second=await next('reopened');
   need(same(first.card,second.card)&&first.draft===second.draft&&first.draft===draftMarker&&same(first.history,second.history)&&first.summary===second.summary,'reopened identity/history mismatch');
   phase='second native destruction';const secondDestroyed=await absent();
   return {passed:true,memoryEdit:true,cardId:first.card.id,cardCount:1,createdAtSame:true,actualDestroyBeforeReopen:firstDestroyed.destroyed,actualDestroyAfterReopen:secondDestroyed.destroyed,cardReopened:true,draftSame:true,cancelled:true,ime:true,historySame:true,source:'private non-input native WebView2, two own window lifetimes, synthetic DOM controls, in-memory personal Chat fixture'};
 }catch(error){return {passed:false,memoryEdit:true,phase,error:String(error),first,second};}finally{stop();}
}
