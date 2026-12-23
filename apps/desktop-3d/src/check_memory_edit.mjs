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
const entries=[
 ['琥珀天球','展厅里的黄铜球体记录了季节和地平坐标，光照变换时适合从不同方向观察。'],
 ['松木陀螺','木工小组试着调整轴尖与重心，旋转时会出现有趣的摆动，适合比较不同木料。'],
 ['珊瑚标本','自然馆保存了海洋无脊椎动物的骨骼标本，旁边的说明牌介绍了生态修复。'],
 ['雁鸣湿地','观鸟团在芦苇边记录迁徙日期，尽量选择不惊扰水鸟的位置。'],
 ['雾岭步道','山路的石阶略滑，入口有饮水处和路线示意，途中需要注意天气变化。'],
 ['铜铃回廊','旧建筑走廊挂着手工制成的铜铃，风起时能听见不同的音色。'],
 ['月桂庭园','庭园角落铺着小石径，香草分类摆放，需要留出浇水和修剪空间。'],
 ['石榴瓷盆','陶艺馆展示了一批釉面斑驳的器皿，适合观察烧制前后的色差。'],
 ['棕榈邮局','历史街区的邮政柜台保留了机械秤和旧式信封展示，墙面有城市沿革。'],
 ['银河钟摆','科学馆利用摆长和重力解释计时规则，还准备了互动演示和记录表。'],
 ['雪原茶屋','山麓的小屋提供热茶、取暖炉及当地植物展，访客可以在此短暂停留。'],
 ['花岗石桥','河谷桥梁的栏杆和拱券采用不同石料，雨后适合观察表面与排水沟。'],
 ['燕尾屏风','工艺室介绍折叠屏风的榫卯结构，织物面与木框的接合细节很值得研究。'],
 ['银杏长椅','校园小径用不同树种丰富季相，座椅背后的落叶可以作为观察材料。'],
 ['竹编提篮','民艺工坊讲解竹条的弯曲和交织方式，展示了传统篮筐的结构。'],
 ['蛋壳彩绘','工作室用轻薄材料制作小型装饰，操作过程强调颜料层次与干燥时间。'],
 ['砂岩洞窟','地质展区展示风化形成的孔洞，观众可近距离观察岩石的纹理。'],
 ['栗色画架','绘画教室将画板按高度分类，练习以静物轮廓和透视为主要内容。'],
 ['樱桃木盒','手工盒的盖板通过榫槽开合，表面有自然木纹，适合比较做工细节。'],
 ['远山航标','海边博物馆介绍航标灯的频率和颜色，船员凭借规则识别岸线位置。'],
 ['水晶沙漏','计时器展台排列不同孔径的沙漏，通过颗粒流量介绍简易计时现象。'],
 ['枫叶拓印','植物展的体验桌提供自然落叶和绘画纸张，讲解叶脉形态的记录方法。'],
 ['麦秆编席','村落工坊展示谷物秸秆的晾晒与编织，说明收获季节和实用品制作。'],
 ['墨竹灯罩','手工灯具用竹骨架与半透明纸构成，能够呈现柔和均匀的室内光线。'],
 ['赤陶茶壶','陶器专题展比较壶嘴、壶把与釉层的设计，泡茶演示关注水温和容器。'],
 ['鹿纹鼓面','乐器馆展示了图案各异的鼓，以及不同鼓皮张力对音高的影响。'],
 ['蒲公英风筝','户外体验课观察细线张力和风向，强调开阔场地中的放飞规则。'],
 ['浮雕木门','展厅记录门扇雕刻和把手结构，参观者可比较浅浮雕与深浮雕。'],
 ['靛蓝纸鹤','纸艺活动折出立体鸟形，选择薄纸以保留折痕，成品适合摆放在小架上。']
];
const sentence1='这里的参观安排通常会留出一段自由观察时间，先了解基本说明，再选择感兴趣的实物逐一记录。工作人员建议从整体结构开始，随后关注材料、表面处理和局部构造，不必匆忙完成所有项目。';
const sentence2='同行成员可以提前商量记录分工，有人负责观察比例，有人负责整理文字和照片，离开展区后再把不同视角的材料放在一起讨论。';
const fillers=['入场前查看开放安排，保留足够休息时间。','记录宜简洁，具体细节可以回去再整理。','若遇人多，先在安静区域完成准备。','携带轻便用品即可，不必准备过多装备。','不要打扰其他参观者，按现场要求行动。','有些展品不能触摸，应遵循提示。'];
function fixtureCards(){
 return entries.map(([topic,detail],i)=>{
   let text='MEM'+String(i+1).padStart(2,'0')+' '+topic+'：'+detail+sentence1+sentence2;
   for(const f of fillers){if([...text].length<242&&[...text+f].length<=256)text+=f;}
   if([...text].length<238||[...text].length>256)throw Error('fixture card length '+i+': '+[...text].length);
   return text;
 });
}

const estimate=text=>{let cjk=0,ascii=0;for(const c of text){if(c.codePointAt(0)<128)ascii++;else cjk++;}return text?Math.max(1,Math.ceil(cjk*3/2)+Math.ceil(ascii/4)):0;};
async function checkOverflowChat(invoke,green,before){
  // Use ordinary, existing memory service to fill the isolated session.
  // The green card above originated in the actual memory editor.
  const cards=fixtureCards(),all=[green.text,...cards];
  for(const text of cards) await invoke('desktop_bubble_data',{action:'memory_add',text,memoryId:null,expectedText:null});
  await until('all 30 memory cards rendered',()=>document.querySelectorAll('#memory-list [data-memory-edit-id]').length===30);
  const seeded=(await snapshot(invoke)).chat;
  need(same(seeded.memories.map(m=>m.text),all)&&same(seeded.messages,before.messages)&&seeded.summary===before.summary,'seeded card archive/history mismatch');
  need($('#draft').value===draftMarker&&await savedDraft(invoke)===draftMarker,'seeding changed preserved draft');
  // Verifying mode intentionally skips automatic probe. Use the existing
  // private chat action, not a different IPC or mock status.
  await invoke('desktop_bubble_data',{action:'probe',text:null,memoryId:null,expectedText:null});
  await until('private backend advertises 4096',async()=>{const s=(await snapshot(invoke)).chat;return s.connection==='ready'&&s.ctx_size===4096&&!s.busy;});
  await click($('[data-tab=chat]'));
  await until('normal chat composer visible',()=>document.documentElement.dataset.tab==='chat'&&!$('#composer').hidden);
  const tests=[
    ['琥珀天球 松木陀螺 绿色书签',[0,1,2]],
    ['早安呀',[]],
    ['靛蓝纸鹤',[29]],
    ['绿色书签',[0]],
  ];
  const receipts=[],history=[...before.messages],ids=i=>i===0?'GREEN':'MEM'+String(i).padStart(2,'0');
  for(const [query,indices] of tests){
    type($('#draft'),query);
    await until('normal send enabled',()=>!$('[data-action="send"]').disabled);
    await click($('[data-action="send"]'));
    const after=await until('actual backend reply',async()=>{
      const s=(await snapshot(invoke)).chat;
      if(s.error&&!s.busy)throw Error('chat error: '+s.error);
      return !s.busy&&s.messages.length===history.length+2&&s.messages.at(-1)?.role==='assistant'&&s;
    });
    const reply=after.messages.at(-1).text;
    const expected=indices.map(i=>ids(i)+':'+[...all[i]].length).join(',')||'无';
    const expectedMemory=indices.reduce((n,i)=>n+estimate(all[i])+4,0);
    const m=/^记忆核对｜(.+)｜条数=(\d+)｜记忆估算=(\d+)｜总估算=(\d+)｜窗口=4096$/.exec(reply);
    need(m&&m[1]===expected&&+m[2]===indices.length&&+m[3]===expectedMemory&&+m[3]<=1024&&+m[4]<=4096,'actual request slice/budget mismatch: '+reply);
    history.push({role:'user',text:query},{role:'assistant',text:reply});
    need(same(after.messages,history)&&same(after.memories,seeded.memories)&&after.summary===before.summary,'normal chat changed archive or dropped history');
    await until('normal send clears draft',async()=>$('#draft').value===''&&await savedDraft(invoke)==='');
    await until('actual reply is rendered and readable',()=>{
      const pane=$('#messages'),node=pane.lastElementChild;
      if(node?.dataset.role!=='assistant'||node.firstChild?.textContent!==reply)return false;
      const a=node.getBoundingClientRect(),b=pane.getBoundingClientRect();
      return a.width>0&&a.height>0&&a.bottom>b.top&&a.top<b.bottom;
    });
    receipts.push({query,actualSlice:m[1],count:+m[2],memoryEstimate:+m[3],totalEstimate:+m[4],rendered:true});
  }
  await click($('[data-tab=memory]'));await until('all memory cards still displayed',()=>document.querySelectorAll('#memory-list [data-memory-edit-id]').length===30);
  const last=(await snapshot(invoke)).chat;
  need(same(last.messages,history)&&same(last.memories,seeded.memories)&&last.summary===before.summary,'final memory/history mismatch');
  return {receipts,cardCount:last.memories.length,historyCount:last.messages.length,historyPreserved:true,archivePreserved:true,draftClearedBySend:true,ctxSize:last.ctx_size};
}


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
     phase='actual budgeted chat';const budget=await checkOverflowChat(invoke,previous,after);
     await emit(event,{phase:'chat-budget',...budget});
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
   phase='native memory budget chat';const budget=await next('chat-budget');
   need(budget.cardCount===30&&budget.ctxSize===4096&&budget.receipts.length===4&&budget.historyPreserved&&budget.archivePreserved&&budget.draftClearedBySend,'budget receipt incomplete');
   phase='second native destruction';const secondDestroyed=await absent();
   return {passed:true,memoryEdit:true,cardId:first.card.id,cardCount:1,budgetCardCount:budget.cardCount,budgetReceipts:budget.receipts,budgetHistoryCount:budget.historyCount,budgetArchivePreserved:budget.archivePreserved,budgetDraftCleared:budget.draftClearedBySend,createdAtSame:true,actualDestroyBeforeReopen:firstDestroyed.destroyed,actualDestroyAfterReopen:secondDestroyed.destroyed,cardReopened:true,draftSame:true,cancelled:true,ime:true,historySame:true,source:'private non-input native WebView2, two own window lifetimes, synthetic DOM controls, in-memory personal Chat fixture'};
 }catch(error){return {passed:false,memoryEdit:true,phase,error:String(error),first,second};}finally{stop();}
}
