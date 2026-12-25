import assert from 'node:assert/strict';
import path from 'node:path';
import {boundedCdp,createJournal,writeExclusive} from './owned_capture_transport.mjs';
import {PLAY_STAGES,MATURE_READING_STAGES,observeLocalPlay,ordinaryLocalPlayGate} from './ordinary_local_play.mjs';
import {REST_STAGES,observeLocalRest} from './ordinary_local_rest.mjs';

const delay=ms=>new Promise(ok=>setTimeout(ok,ms));
const IN_SCOPE='/apps/desktop-3d/src/bubble.html';
const DRAFT=('隔离验收用草稿，保留换行和长网址。\nhttps://example.invalid/'+('a'.repeat(96))+'\n').repeat(5)+'未发送的末尾标记';
const MESSAGE='隔离界面测试：今天的鲸鱼书签是蓝色。';
const BOOK='隔离书架验收短书';
const BAD_HOME='http://untrusted.invalid/overlay';
const A='[data-action=';
export const LOCAL_FUNCTION_STAGES=['open','draft-tabs','local-send','cancel-clear','unavailable-media','settings-lock','settings-quiet','settings-pause','settings-restored','home-denied','draft-reopened','gift-book'];

// Exact ordinary bubble URL, same already-selected private browser port,
// and a distinct page. Ambiguous or unexpected targets are not acted on.
export function ownBubble(rows,mainId,port){
 const hits=rows.filter(t=>{
   if(t?.type!=='page'||t.id===mainId)return false;
   let u,w;try{u=new URL(t.url);w=new URL(t.webSocketDebuggerUrl);}catch{return false;}
   const local=(u.protocol==='tauri:'&&u.hostname==='localhost')||(['http:','https:'].includes(u.protocol)&&u.hostname==='tauri.localhost');
   return local&&u.pathname===IN_SCOPE&&w.protocol==='ws:'&&['localhost','127.0.0.1'].includes(w.hostname)&&Number(w.port)===port&&w.pathname==='/devtools/page/'+t.id;
 });
 if(hits.length>1)throw Error('Ambiguous private conversation target');
 return hits[0]??null;
}

export function mediaAvailability(s,v){
 assert.equal(s.connection,'local','No external model/backend may be used in this private scenario');
 assert.notEqual(s.image_input,true);assert.notEqual(s.voice_clip,true);assert.notEqual(s.mandarin_asr,true);
 assert.equal(v.imageAria,'true');assert.equal(v.voiceAria,'true');
 assert.equal(v.imagePreviewHidden,true);assert.equal(v.voiceSendHidden,true);assert.equal(v.asrHidden,true);
 const rec=s.recordingAllowed===true;
 assert.equal(v.recordHidden,!rec);
 return {image:'unavailable',nativeVoice:'unavailable',mandarin:'unavailable',recording:rec?'available-not-exercised':'not-opened'};
}

async function until(label,read,ok,ms=5500){
 const end=Date.now()+ms;let v;
 do{v=await read();if(ok(v))return v;await delay(70);}while(Date.now()<end);
 throw Error(label+' not observed: '+JSON.stringify(v).slice(0,300));
}

function openSocket(target){
 const ws=new WebSocket(target.webSocketDebuggerUrl);
 return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{ws.close();reject(Error('Private bubble CDP connection deadline'));},4000);
   ws.addEventListener('open',()=>{clearTimeout(timer);resolve(ws)},{once:true});
   ws.addEventListener('error',()=>{clearTimeout(timer);ws.close();reject(Error('Private bubble CDP connection failed'))},{once:true});
   ws.addEventListener('close',()=>{clearTimeout(timer);reject(Error('Private bubble CDP closed before opening'))},{once:true});
 });
}

// Browser UI controls only. No synthetic DOM click, value assignment, pose,
// app setter, system pointer, file chooser, microphone, or browser launch.
function page(transport){
 const call=transport.call;
 const evaluate=async expression=>{
   const x=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
   if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description??x.exceptionDetails.text);
   return x.result.value;
 };
 const node=async selector=>{
   const d=await call('DOM.getDocument',{depth:0});
   const {nodeId}=await call('DOM.querySelector',{nodeId:d.root.nodeId,selector});
   assert.ok(nodeId,'Missing UI control '+selector);return nodeId;
 };
 const reveal=async selector=>{
   const nodeId=await node(selector);await call('DOM.scrollIntoViewIfNeeded',{nodeId});return nodeId;
 };
 const box=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled||e.hidden)return null;const b=e.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2,hit=document.elementFromPoint(x,y);return b.width>0&&b.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&(hit===e||e.contains(hit))?{x,y,text:e.textContent}:null})()`);
 const click=async selector=>{
   await reveal(selector);const p=await until('visible control '+selector,()=>box(selector),Boolean,2200);
   const {x,y}=p;
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
   await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
   await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
 };
 const key=async(key,code,n,modifiers=0)=>{
   await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode:n,modifiers});
   await call('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:n,modifiers});
 };
 const focus=async selector=>{
   const nodeId=await reveal(selector);await call('DOM.focus',{nodeId});
   assert.equal(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(selector)})`),true,'UI focus denied');
 };
 const replace=async(selector,text)=>{
   await focus(selector);await key('a','KeyA',65,2);
   // Backspace also clears when the replacement is empty; input events remain
   // browser-generated and take the same real debounce/persistence route.
   if(text)await call('Input.insertText',{text});else await key('Backspace','Backspace',8);
   await until('entered text',()=>evaluate(`document.querySelector(${JSON.stringify(selector)}).value`),v=>v===text,1800);
 };
 const status=()=>evaluate("window.__TAURI__.core.invoke('desktop_status').then(s=>({verifying:s.verifying,walking:s.walkingProfile,recordingAllowed:s.recordingAllowed===true,connection:s.chat.connection,image_input:s.chat.image_input===true,voice_clip:s.chat.voice_clip===true,mandarin_asr:s.chat.mandarin_asr===true,busy:s.chat.busy===true,messages:s.chat.messages.map(m=>({role:m.role,text:m.text})),motion:s.chat.world_state.life.motion??null}))");
 const screenshot=async(file)=>{
   const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true}),b=Buffer.from(shot.data,'base64');
   assert.ok(b.length>500&&b.readUInt32BE(0)===0x89504e47,'No private PNG received');
   await writeExclusive(file,b);return {width:b.readUInt32BE(16),height:b.readUInt32BE(20),bytes:b.length};
 };
 return {evaluate,click,key,focus,replace,status,screenshot,closed:transport.closed,close:transport.close};
}

export async function observeOrdinaryLocalFunctions({mainTransport,mainTarget,port,out,playOnly=false,matureReadingOnly=false,restOnly=false,validTiming=()=>true}){
 const journal=await createJournal(out,{argv:[],scope:'Native ordinary isolated local UI; actual Chromium input and native receipts; no OS pointer, mic, external backend, browser, or user data'},{schema:restOnly?'ordinary-local-rest-v1':playOnly?'ordinary-local-play-v1':'ordinary-local-functions-v1'});
 const rows=[],screens=[],main=page(mainTransport);
 let bubble=null,bubbleId=null,current='startup',failure=null,playResult=null,restResult=null;
 const listing=()=>fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2500)}).then(r=>{assert(r.ok);return r.json()});
 const find=async()=>ownBubble(await listing(),mainTarget.id,port);
 const open=async()=>{
   assert.equal(await find(),null,'Unexpected existing conversation in fresh private flow');
   await main.focus('canvas');await main.key('Enter','Enter',13);
   const target=await until('actual new personal bubble',find,Boolean,9000);
   const ws=await openSocket(target);bubble=page(boundedCdp(ws));bubbleId=target.id;
   // The CDP page can exist before its real Tauri document and compositor.
   // Only this initial handshake may wait for a replaced execution context.
   await until('actual local chat and composer ready',async()=>{
     let ready=false;
     try{ready=await bubble.evaluate(`(()=>{try{return ['http:','https:','tauri:'].includes(location.protocol)&&location.pathname===${JSON.stringify(IN_SCOPE)}&&document.readyState!=='loading'&&!!window.__TAURI__?.core?.invoke&&!!document.querySelector('#draft')&&!!document.querySelector('#connection')}catch{return false}})()`);}
     catch(e){if(!/Cannot find context|execution context.*destroyed|navigated/i.test(String(e)))throw e;}
     if(!ready)return null;
     return {s:await bubble.status(),ui:await ui()};
   },v=>v?.s.verifying===false&&v.s.connection==='local'&&v.ui.ready&&v.ui.mode==='compact',10000);
 };
 const clickClosesBubble=async selector=>{
   // A real close may destroy the target before its last CDP response.
   // Do not retry that input or treat a generic bridge error as success.
   // Only a disconnected owned target AND actual destruction is eligible.
   const old=bubbleId;
   try{await bubble.click(selector);}catch(e){if(!bubble.closed())throw e;}
   await until('actual old bubble page destroyed',async()=>!(await listing()).some(t=>t.id===old),Boolean,7000);
   bubble.close();bubble=null;return old;
 };
 const closeBubble=()=>clickClosesBubble(A+'close]');
 const ui=()=>bubble.evaluate(`(()=>{const $=s=>document.querySelector(s),d=$('#draft');return {ready:!!d&&!!$('#connection').textContent,mode:document.documentElement.dataset.mode,tab:document.documentElement.dataset.tab,draft:d.value,draftHeight:d.clientHeight,draftScroll:d.scrollHeight,confirmHidden:$('#confirm').hidden,sendDisabled:$('#composer [data-action=send]').disabled,stopHidden:$('[data-action=stop]').hidden,imageAria:$('[data-action=pick-image]').getAttribute('aria-disabled'),voiceAria:$('#voice-pick').getAttribute('aria-disabled'),imagePreviewHidden:$('#image-preview').hidden,voiceSendHidden:$('#voice-send').hidden,asrHidden:$('#voice-asr').hidden,recordHidden:$('#voice-record').hidden,error:$('#error').textContent}})()`);
 const saved=()=>bubble.evaluate("window.__TAURI__.core.invoke('desktop_bubble_data',{action:'draft',text:null,memoryId:null})");
 const tab=async name=>{await bubble.click('[data-tab='+name+']');await until('ordinary tab '+name,ui,v=>v.tab===name);};
 const mode=async value=>{await bubble.click(A+(value==='expanded'?'expand':'collapse')+']');await until('ordinary mode '+value,ui,v=>v.mode===value);};
 const sameDraft=async text=>{await until('visible draft',ui,a=>a.draft===text);await until('native saved draft',saved,v=>v===text);};
 const snapshotMain=()=>main.evaluate(`(()=>{const $=s=>document.querySelector(s);return {lock:$('#lock').checked,lively:$('#lively').checked,paused:$('#pause').textContent==='继续',strollDisabled:$('[data-posture=stroll]').disabled,visible:document.visibilityState,form:localStorage.getItem('aqua.form'),panelHidden:$('#controls').hidden}})()`);
 const pref=selector=>bubble.evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-pressed')`);
 const paired=async(selector,expected,mainOk)=>{
   await bubble.click(selector);
   return until('actual main and bubble preference',async()=>({main:await snapshotMain(),pressed:await pref(selector),status:await main.status()}),x=>x.pressed===String(expected)&&mainOk(x.main,x.status));
 };
 const record=async(name,data,capturePage=null)=>{
   const row={name,at:Date.now(),...data};rows.push(row);await journal.append([{kind:'stage',...row}]);
   if(capturePage){const file=name+'.png',png=await capturePage.screenshot(path.join(out,file));screens.push({stage:name,file,...png});await journal.append([{kind:'frame',stage:name,file,...png}]);}
 };
 const assertMessages=async expected=>assert.deepEqual((await bubble.status()).messages,expected);
 const giftBook=async()=>{
   current='gift-book';
   await mode('expanded');await tab('settings');await clickClosesBubble('[data-tray=extras]');
   await until('extras opened own panel',snapshotMain,x=>!x.panelHidden);
   await main.click('details:has(#gift) > summary');
   await main.replace('#gift input[name=title]',BOOK);await main.replace('#gift textarea[name=text]','隔离合成正文第一段。\n第二段测试书架更新。');
   await main.click('#gift button');
   const shelf=await until('ordinary native shelf refresh',()=>main.evaluate("({text:document.querySelector('#shelf').textContent,notice:document.querySelector('#notice').textContent})"),v=>v.text.includes(BOOK),9000);
   await record('gift-book',{shelf,title:BOOK,syntheticTextOnly:true},main);
   await main.click('#panel');
 };
 try{
   current='open';
   const pre=await main.status();assert.equal(pre.verifying,false);assert.equal(pre.connection,'local');assert.deepEqual(pre.messages,[]);
   if(restOnly){restResult=await observeLocalRest({main,mainTransport,out,record,setStage:s=>{current=s;},until});assert.ok(validTiming(),'Unexpected observer pause');}
   else{
   if(matureReadingOnly){
     current='switch-mature';assert.equal(playOnly,true);
     const formState=()=>main.evaluate("({form:localStorage.getItem('aqua.form'),ready:!document.querySelector('#form').disabled,label:document.querySelector('#form').textContent,editing:!document.querySelector('.editor').hidden})");
     await main.focus('canvas');await main.key('F2','F2',113);await until('ordinary editor open',formState,x=>x.editing);
     await main.key('f','KeyF',70);await until('ordinary actual Mature layout',formState,x=>x.form==='mature'&&x.ready&&x.label==='常规版'&&x.editing,15000);
     await main.key('Escape','Escape',27);await until('ordinary editor closed',formState,x=>!x.editing);
   }else await open();
   if(playOnly){playResult=await observeLocalPlay({main,mainTransport,out,record,setStage:s=>{current=s;},gift:async()=>{if(matureReadingOnly)await open();await giftBook();},until,matureReadingOnly});if(!matureReadingOnly){playResult.packageGate=ordinaryLocalPlayGate(rows);assert.ok(playResult.packageGate.passed,'Ordinary Q actual read/play gate: '+JSON.stringify(playResult.packageGate));}assert.ok(validTiming(),'Unexpected observer pause; actual wall-time sample invalid');}
   else {await record('open',{form:(await snapshotMain()).form,bubbleId,status:await bubble.status()},bubble);
   current='draft-tabs';
   await bubble.replace('#draft',DRAFT);await sameDraft(DRAFT);
   const compact=await ui();assert.ok(compact.draftScroll>compact.draftHeight,'long ordinary draft did not scroll');
   await mode('expanded');await tab('settings');await tab('memory');await tab('chat');await sameDraft(DRAFT);await mode('compact');await sameDraft(DRAFT);await mode('expanded');await assertMessages([]);
   await record('draft-tabs',{compact,draftRetained:true,after:await ui()},bubble);
   current='local-send';
   await bubble.replace('#draft',MESSAGE);await sameDraft(MESSAGE);await until('send local enabled',ui,v=>!v.sendDisabled);
   const sendBefore=await bubble.status();assert.equal(sendBefore.connection,'local');assert.equal(sendBefore.messages.length,0);
   // The actual backend-less desktop is a local writing surface, not a
   // synthetic assistant. It must retain the user's message without replying.
   const welcome=await bubble.evaluate("document.querySelector('#messages').textContent");
   assert.ok(welcome.includes('仅保存在本地，Aqua 不会回复'),'Missing explicit local-only explanation');
   await bubble.click(A+'send]');const sent=await until('actual locally stored user message',()=>bubble.status(),s=>!s.busy&&s.messages.length===1,8000);
   assert.equal(sent.connection,'local');assert.deepEqual(sent.messages,[{role:'user',text:MESSAGE}]);
   await until('local message visibly presented',()=>bubble.evaluate("Array.from(document.querySelectorAll('#messages [data-role]'),x=>({role:x.dataset.role,text:x.textContent}))"),v=>v.length===1&&v[0].role==='user'&&v[0].text===MESSAGE);
   await until('local send clears visible draft',ui,v=>v.draft==='');await sameDraft('');
   await record('local-send',{messages:sent.messages,connection:sent.connection,localOnlyExplanation:welcome,draftCleared:true,assistantReply:false},bubble);
   current='cancel-clear';
   await bubble.replace('#draft',DRAFT);await sameDraft(DRAFT);
   await bubble.click(A+'clear]');await until('real clear confirmation',ui,v=>!v.confirmHidden);await bubble.click(A+'cancel-clear]');await until('cancel closed confirmation',ui,v=>v.confirmHidden);
   await assertMessages(sent.messages);await sameDraft(DRAFT);
   await record('cancel-clear',{messagesPreserved:true,draftPreserved:true,generationStop:(await ui()).stopHidden?'not-active-local':'not-tested'},bubble);
   current='unavailable-media';
   const avail=mediaAvailability(await bubble.status(),await ui());
   await bubble.click(A+'pick-image]');const imageDenied=await until('actual unavailable image feedback',ui,v=>v.error.includes('不支持图片')&&v.imagePreviewHidden);
   await bubble.click('#voice-pick');const voiceDenied=await until('actual unavailable voice feedback',ui,v=>v.error.includes('不支持模型原声回复')&&v.voiceSendHidden);
   await assertMessages(sent.messages);await sameDraft(DRAFT);
   await record('unavailable-media',{...avail,imageError:imageDenied.error,voiceError:voiceDenied.error,turnsUnchanged:true,noMediaDevice:true},bubble);
   current='settings-lock';
   await tab('settings');const initial=await snapshotMain();assert.equal(initial.lock,false);assert.equal(initial.lively,true);assert.equal(initial.paused,false);
   const locked=await paired('[data-pref=lock]',true,(m,s)=>m.lock&&m.strollDisabled&&s.motion===null);
   await record('settings-lock',locked,bubble);
   current='settings-quiet';
   const quiet=await paired('[data-pref=quiet]',true,m=>!m.lively&&m.lock);
   await record('settings-quiet',quiet,bubble);
   current='settings-pause';
   const paused=await paired('[data-pref=paused]',true,(m,s)=>m.paused&&m.lock&&m.strollDisabled&&s.motion===null);
   await record('settings-pause',paused,bubble);
   current='settings-restored';
   const resumed=await paired('[data-pref=paused]',false,m=>!m.paused&&m.lock);
   const lively=await paired('[data-pref=lively]',true,m=>m.lively&&m.lock);
   const unlocked=await paired('[data-pref=lock]',false,m=>!m.lock&&!m.strollDisabled);
   await record('settings-restored',{resumed,lively,unlocked},bubble);
   current='home-denied';
   const home=()=>bubble.evaluate("window.__TAURI__.core.invoke('desktop_home',{action:'read'})");
   const homeUi=()=>bubble.evaluate("({phase:document.querySelector('#home-note').dataset.phase,detail:document.querySelector('#home-note').textContent,openDisabled:document.querySelector('#home-open').disabled,saveDisabled:document.querySelector('#home-save').disabled,inputDisabled:document.querySelector('#home-address').disabled})");
   const empty=await until('unconfigured ordinary home',homeUi,v=>v.phase==='empty'&&v.openDisabled&&!v.inputDisabled);
   assert.equal((await home()).base,null);assert.equal((await home()).opened,false);
   await bubble.replace('#home-address',BAD_HOME);await bubble.click('#home-save');
   const denied=await until('actual bad home rejection',homeUi,v=>v.phase==='error'&&v.openDisabled);
   const afterHome=await home();assert.equal(afterHome.base,null);assert.equal(afterHome.opened,false);
   await sameDraft(DRAFT);await assertMessages(sent.messages);
   await record('home-denied',{empty,denied,after:afterHome,neverInvokedOpen:true},bubble);
   await bubble.replace('#home-address','');await tab('chat');await sameDraft(DRAFT);
   current='draft-reopened';
   const previousId=await closeBubble();await open();assert.notEqual(bubbleId,previousId);
   await sameDraft(DRAFT);await assertMessages(sent.messages);
   await record('draft-reopened',{previousId,bubbleId,persistedDraft:await saved(),messagesPreserved:true},bubble);
   await giftBook();
   // The main was not hidden; no physical input or new browser was needed.
   }}
 }catch(e){failure={stage:current,error:String(e)};await journal.append([{kind:'failure',...failure}]).catch(()=>{});}
 finally{
   bubble?.close();main.close();
   const result={argv:[],complete:!failure,...(restOnly?{restResult}:{}),...(playOnly?{...(matureReadingOnly?{form:'mature',readingOnly:true}:{}),playResult,functionalityComplete:playResult?.completeFunctionality===true}:{}),scope:'Private ordinary local function slice; actual Chromium UI and native readback, not physical OS input/all functions',rows,screens,failure,notExercised:['Explorer tray physical click','system pointer hover','microphone','live backend/image/voice/IM','actual home browser open','file drag and real filesystem',...(playOnly&&!matureReadingOnly?[]:['fluke and bead geometry']),'composited desktop frame']};
   await writeExclusive(path.join(out,restOnly?'ordinary-local-rest.json':playOnly?'ordinary-local-play.json':'ordinary-local-functions.json'),JSON.stringify(result,null,2));await journal.close();
 }
 if(failure)throw Error(failure.stage+': '+failure.error);
 assert.deepEqual(rows.map(r=>r.name),restOnly?REST_STAGES:matureReadingOnly?MATURE_READING_STAGES:playOnly?PLAY_STAGES:LOCAL_FUNCTION_STAGES);
}
