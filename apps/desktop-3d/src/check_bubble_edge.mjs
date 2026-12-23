// Runs through the normal settings controls; the launcher puts both WebViews on a private
// non-input Windows desktop. No fake visibility, arbitrary HWND or selected external app.
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const valid=(b,msg)=>{if(!b)throw Error(msg);};
async function until(msg,test,timeout=8500){const t=performance.now();while(!await test()){if(performance.now()-t>timeout)throw Error(typeof msg==='function'?msg():msg);await sleep(30);}}
const $=s=>document.querySelector(s);
const {core:{invoke},event:{listen,emitTo}}=window.__TAURI__;
const req=q=>invoke('bubble_edge_control',{req:q});
const status=()=>invoke('desktop_status');
export async function bubbleGeometryCheck(){
  const button=$('#bubble-edge'), note=$('#bubble-edge-detail');
  const reply=(id,ok,detail)=>emitTo('main','aqua:edge-consent-result',{id,ok,detail});
  await listen('aqua:edge-consent-step',async({payload:{id,op,arg}})=>{
    try{
      const view=async()=>(await status()).bubbleEdge;
      const off=async()=>button.getAttribute('aria-pressed')==='false'&&!(await view()).session;
      const reject=async q=>{try{await req(q);return false;}catch{return true;}};
      let detail=null;
      if(op==='off'){
        await until('off control unavailable',async()=>button.offsetWidth>0&&!button.disabled&&await off());
        valid(await reject({op:'sample',session:arg??0}),'stale geometry read');detail='off';
      }else if(op==='allow'){
        button.scrollIntoView({block:'center'});const b=button.getBoundingClientRect();
        valid(!button.disabled&&button.getAttribute('aria-pressed')==='false'&&b.top>=0&&b.bottom<=innerHeight,'grant unavailable in actual settings');
        button.click();await until(()=>`no matching visible and fresh native geometry: ${note.textContent}, pressed=${button.getAttribute('aria-pressed')}, disabled=${button.disabled}`,async()=>{
          if(button.getAttribute('aria-pressed')!=='true'||note.dataset.phase!=='still')return false;
          const v=await view();valid(!('rect'in v),'raw window geometry leaked into the status');
          if(v.session==null||v.phase!=='still')return false;detail=v.session;return true;
        });
      }else if(op==='lean'){
        const lean=$('#bubble-lean'),ln=$('#bubble-lean-note'),pane=$('#settings-pane'),currentScroll=pane.scrollTop;
        await until('lean button is not available',()=>lean.offsetWidth>0&&!lean.disabled);
        const draft=$('#draft'),messages=$('#messages'),savedDraft=draft.value,scrollBefore=messages.scrollTop;
        draft.value='私有验收：未发送草稿';draft.dispatchEvent(new Event('input',{bubbles:true}));const draftBefore=draft.value;
        lean.scrollIntoView({block:'center'});const box=lean.getBoundingClientRect();
        valid(box.top>=0&&box.bottom<=innerHeight&&document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===lean,'lean cannot be clicked in real bubble');
        delete ln.dataset.result;lean.click();await until('lean click did not resolve',()=>!!ln.dataset.result);
        detail=ln.dataset.result;pane.scrollTop=currentScroll;
        valid(draft.value===draftBefore&&messages.scrollTop===scrollBefore,'lean changed current draft or scroll');
        draft.value=savedDraft;draft.dispatchEvent(new Event('input',{bubbles:true}));
      }else if(op==='home-check'){
        detail=(await (await import('./check_home_settings.mjs')).verifyHomeSettings())===true;
      }else if(op==='moving'){
        await until('no visible moving state',()=>note.dataset.phase==='moving');
        await until('no stable state after move',()=>note.dataset.phase==='still');detail='moving→still';
      }else if(op==='stop'){
        button.click();await until('manual stop did not take',off);
        valid(await reject({op:'sample',session:arg}),'stopped grant readable');
      }else if(op==='header-stop'){
        $('[data-tab=chat]').click();const stop=$('#edge-stop');valid(!stop.hidden&&stop.offsetWidth>0,'no visible stop on chat');stop.click();
        await until('header did not stop',async()=>stop.hidden&&await off());$('[data-tab=settings]').click();
      }else if(op==='blocked'){
        await until('room mode retained a grant',async()=>await off()&&button.disabled&&!(await view()).permitted);
        valid(await reject({op:'sample',session:arg}),'room mode retained readable geometry');
      }else if(op==='pause'){
        $('[data-pref=paused]').click();
        await until('DND retained a grant',async()=>await off()&&button.disabled&&!(await view()).permitted);
        valid(await reject({op:'sample',session:arg}),'paused grant readable');
      }else if(op==='resume'){
        $('[data-pref=paused]').click();await until('resuming rearmed or stayed blocked',async()=>await off()&&!button.disabled);
      }else if(op==='form'){
        $('[data-pref=mature]').click();
        await until('form switch retained a grant',async()=>await off()&&$('[data-pref=mature]').getAttribute('aria-pressed')==='true');
        valid(await reject({op:'sample',session:arg}),'previous form grant readable');
      }else if(op==='collapse'){
        $('[data-action=collapse]').click();
        await until('compact retained grant',async()=>document.documentElement.dataset.mode==='compact'&&await off());
        valid(await reject({op:'sample',session:arg}),'compact old grant readable');
      }else if(op==='close'){
        await reply(id,true,'closing');$('[data-action=close]').click();return;
      }else throw Error('unknown check');
      await reply(id,true,detail);
    }catch(e){await reply(id,false,String(e));}
  });
  await reply(0,true,'ready');
}
export async function checkBubbleGeometryHost({open,follow,getLife,refreshLife}){
  let currentRead=await getLife();if(currentRead.reading&&currentRead.reading.phase!=='shelved')currentRead=await invoke('desktop_read',{revision:currentRead.revision,action:{kind:'stop'}});
  for(const action of [{kind:'select',book:{id:'aqua-mountain-light',edition:'1'}},{kind:'take_book'},{kind:'seat'},{kind:'progress',unit:0,offset:2}]){
    currentRead=await invoke('desktop_read',{revision:currentRead.revision,action});
  }
  const bookmark=currentRead.reading.book.bookmark;valid(currentRead.reading.phase==='reading'&&bookmark.offset===2,'no initial bookmark');
  const acks=new Map();const unsubscribe=await listen('aqua:edge-consent-result',({payload})=>acks.set(payload.id,payload));
  let seq=0;
  async function result(id,op='ready'){await until(`bubble reply ${id} (${op})`,()=>acks.has(id),11000);const ack=acks.get(id);acks.delete(id);valid(ack.ok,ack.detail);return ack.detail;}
  async function command(op,arg=null){const id=++seq;await emitTo('bubble','aqua:edge-consent-step',{id,op,arg});return result(id,op);}
  const home=await invoke('window_location',{target:null});
  try{
    valid(!(await status()).bubbleEdge.session,'initial grant');
    await open();await result(0);await command('off');
    let refused=false;try{await req({op:'allow',version:(await status()).bubbleEdge.version});}catch{refused=true;}valid(refused,'main could grant access');
    const a=await command('allow');
    const homeEntry=await command('home-check');
    if(homeEntry){
      let denied=false;try{await invoke('desktop_home',{action:'read'});}catch{denied=true;}valid(denied,'main window acquired home settings');
      valid(JSON.stringify(home)===JSON.stringify(await invoke('window_location',{target:null})),'home entry moved desktop pet');
      valid(await status().then(s=>s.bubbleEdge.session)===a,'home entry changed active grant');
    }
    const move=command('moving');
    await invoke('window_location',{target:[home[0]<.5?.85:.15,.48]});await follow();const movement=await move;
    await command('stop',a);
    const sameMark=l=>l.reading?.book.key.id===currentRead.reading.book.key.id&&l.reading.book.bookmark.through===bookmark.through&&l.reading.book.bookmark.offset===bookmark.offset;
    const geometryOnly=await getLife();valid(geometryOnly.reading?.phase==='reading'&&sameMark(geometryOnly)&&geometryOnly.revision===currentRead.revision,'grant/move/stop disturbed reading');
    const g=await command('allow');await invoke('toggle_aqua_space');await command('blocked',g);
    await invoke('toggle_aqua_space');await command('off',g);
    const c=await command('allow');await command('form',c);
    const d=await command('allow');await command('collapse',d);await open();await command('off',d);
    const e=await command('allow');await command('close');
    await until('destroy did not revoke',async()=>!(await status()).bubbleEdge.permitted&&!(await status()).bubbleEdge.session);
    await open();await result(0);await command('off',e);
    const after=await getLife();
    valid(after.reading?.phase==='reading'&&sameMark(after),'window/form lifecycle changed the book');
    const f=await command('allow');await command('header-stop',f);
    // An explicit desktop DND is supposed to pause reading. Compare the same real control
    // with and without a geometry lease, not to the pre-DND phase.
    await command('pause',f);const baseline=await getLife();await command('resume');
    valid(baseline.reading?.phase==='paused'&&sameMark(baseline),'DND control did not pause at the bookmark');
    await refreshLife();let restored=await getLife();
    if(restored.reading.phase==='paused')restored=await invoke('desktop_read',{revision:restored.revision,action:{kind:'resume'}});
    valid(restored.reading?.phase==='reading'&&sameMark(restored),'could not restore the control reading context');
    const b=await command('allow');await command('pause',b);const paired=await getLife();await command('resume');
    valid(paired.reading?.phase===baseline.reading.phase&&sameMark(paired),'geometry consent changed the DND outcome');
    let leanGeometry=null;
    if((await status()).bubbleEdge.leanCheck){
      const chat=(await status()).chat,mainBefore=await invoke('window_location',{target:null}),read=()=>req({op:'take_lean'}),empty=async msg=>valid(!('leanTop'in await read()),msg);
      await empty('unapproved lean was produced');
      const session=await command('allow');await empty('geometry grant alone produced a lean');
      valid(await command('lean')==='unavailable','default separated windows unexpectedly offered an overlapping straight edge');await empty('separate window granted a top');
      let denied=false;try{await req({op:'lean',session,version:(await status()).bubbleEdge.version});}catch{denied=true;}valid(denied,'main could create lean');
      await req({op:'lean_fixture',shift:false});await sleep(700);await until('own overlapping window not stable',async()=>(await status()).bubbleEdge.phase==='still');
      await empty('arranging the real own bubble automatically requested lean');
      valid(await command('lean')==='armed','explicit own bubble click did not admit an actual segment');
      const receipt=await read();valid(receipt.leanTop?.length===3&&receipt.leanTop.every(Number.isFinite)&&receipt.leanTop[0]>=0&&receipt.leanTop[1]-receipt.leanTop[0]>=16&&receipt.leanTop[2]>=0,'invalid relative top evidence');
      const lease=receipt.leanSnapshot,sample=attempt=>req({op:'sample_lean',attempt}),end=attempt=>req({op:'end_lean',attempt});
      valid(lease?.attempt>0&&lease.session===session&&lease.viewportWidthDip>0&&lease.viewportHeightDip>0&&lease.dpi>0&&lease.validForMs>0,'missing actual attempt observation');
      await empty('lean receipt replayed');
      let previous=lease.observedMs;
      for(let i=0;i<3;i++){await sleep(35);const r=(await sample(lease.attempt)).leanSnapshot;valid(r?.attempt===lease.attempt&&r.observedMs>=previous&&r.validForMs>0&&JSON.stringify(r.topDip)===JSON.stringify(lease.topDip),'active geometry did not refresh');previous=r.observedMs;}
      await end(lease.attempt);await end(lease.attempt);valid(!(await sample(lease.attempt)).leanSnapshot,'ended attempt retained geometry');
      valid(await command('lean')==='armed','second explicit control did not arm');
      const next=(await read()).leanSnapshot;valid(next?.attempt>lease.attempt,'new explicit click lacked new attempt');
      await end(lease.attempt);valid((await sample(next.attempt)).leanSnapshot?.attempt===next.attempt,'old end canceled new attempt');
      await req({op:'lean_fixture',shift:true});await empty('moving real bubble kept lean');valid(!(await sample(next.attempt)).leanSnapshot,'moved bubble retained active attempt');
      await sleep(700);await until('own shifted window not stable',async()=>(await status()).bubbleEdge.phase==='still');
      await empty('still after movement repeated lean');
      valid(await command('lean')==='armed','explicit control did not arm before expiry');await sleep(310);await empty('expired click retained a top');
      valid(await command('lean')==='armed','fifth explicit control did not arm');
      await command('stop',session);await empty('revoked grant retained lean');
      await follow();const afterChat=(await status()).chat;
      valid(JSON.stringify(chat.messages)===JSON.stringify(afterChat.messages)&&JSON.stringify(chat.summary)===JSON.stringify(afterChat.summary)&&JSON.stringify(chat.memories)===JSON.stringify(afterChat.memories),'lean wrote conversation');
      valid(JSON.stringify(mainBefore)===JSON.stringify(await invoke('window_location',{target:null})),'lean geometry selection moved main owner');
      leanGeometry={top:receipt.leanTop,geometryOnly:true,explicitAttempts:5,consumed:2,activeFreshSamples:3,oldEndInert:true,unreachableDefault:1,automatic:0,repeated:0,afterMove:0,afterExpiry:0,afterStop:0,physicalContact:false};
    }
    return {source:'actual Aqua bubble HWND, private non-input desktop',leanGeometry,controls:'default off, grant, stop, chat header stop, DND, resume, room, form, collapse, close/reopen',movement,
      homeEntry,sessions:[a,b,c,d,e,f,g].length,dnd:{without:baseline.reading.phase,with:paired.reading.phase},reading:{through:bookmark.through,offset:bookmark.offset}};
  }finally{unsubscribe();}
}
