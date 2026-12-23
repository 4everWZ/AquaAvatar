// Strict native resource fixture, no physical input or model.
export async function checkIdleLifecycle(h){
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),rows=[];
 let phase='install fixture listener',operation=phase,lastBubble=null;
 const at=async(name,run)=>{operation=name;return await run();};
 const step=async(name,run)=>{phase=name;return await at(name,run);};
 const need=(v,m)=>{if(!v)throw Error(m+' '+JSON.stringify(h.quietEvidence()));};
 let ready=0;const unsubscribe=await window.__TAURI__.event.listen('aqua:idle-fixture-ready',()=>ready++);
 const until=async(name,p,limit=15000)=>{const end=performance.now()+limit;do{const value=await p();if(value)return value;await sleep(50);}while(performance.now()<end);need(false,name);};
 const bubble=async()=>{lastBubble=await at('native own bubble-state',()=>h.control('bubble-state'));return lastBubble;};
 const reduced=async(name)=>{phase=name;const start=h.counts().paired;await until(name,()=>h.idleClock.reduced&&h.counts().paired>start);rows.push({name,paired:h.counts().paired,admission:h.quietEvidence().admission,bubble:await bubble()});};
 const heldNormal=async(name,check)=>{phase=name;const start=h.counts().paired;const end=performance.now()+2700;do{need(await check(),name+' wrong authority');need(!h.quietEvidence().eligible&&!h.idleClock.reduced&&h.counts().paired===start,name+' reduced during interaction');await sleep(100);}while(performance.now()<end);rows.push({name,pairedDelta:0,bubble:await bubble(),form:h.quietEvidence().form,posture:h.visibleState().posture});};
 const open=async(name)=>{phase=name;const before=ready;await at('owner real chat command',()=>h.controls.command('chat'));await until('own bubble visible/DOM ready',async()=>{const b=await bubble();return ready>before&&b.known===true&&b.exists&&b.visible&&!b.minimized;});await until('owner exited cadence on open',()=>!h.idleClock.reduced);};
 const close=async(action)=>{phase=action+' dispatch and actual destruction';const receipt=await at('native '+action+' dispatch',()=>h.control(action));need(receipt.dispatched===true,'close dispatch not acknowledged');await until('own bubble destruction',async()=>{const b=await bubble();return b.known===true&&b.exists===false&&b.destroyed===true;});};
 const visibleBubble=async()=>{const b=await bubble();return b.known===true&&b.exists&&b.visible&&!b.minimized&&b.busy===true;};
 try {
   await step('initial permit/idle/away',async()=>{await at('permit(false)',()=>h.permit(false));await at('posture idle',()=>h.posture('idle'));await at('known away probe',()=>h.controls.probe(null));});await reduced('idle initially qualified');
   await step('unknown pointer sample',()=>h.controls.probe(undefined));await until('unknown sample wakes',()=>!h.idleClock.reduced);await heldNormal('unknown pointer',()=>h.quietEvidence().admission.pointer!==false);
   await step('known-away sample',()=>h.controls.probe(null));await reduced('known-away restores cadence');
   await open('first real chat open');await heldNormal('real chat opened',visibleBubble);await close('bubble-escape');await reduced('Escape destroyed own bubble');
   await open('second real chat open');await heldNormal('reopened chat',visibleBubble);await close('bubble-x');await reduced('X destroyed own bubble');
   await open('third real chat open');await close('bubble-x');await open('rapid reopen');await heldNormal('rapid close reopen',visibleBubble);await close('bubble-escape');await reduced('close after reopen restores cadence');
   await open('chat before tray hide');await step('native tray hide',()=>h.control('hide'));await at('wait main hidden',()=>h.waitVisible(false));const hidden=await until('owned bubble hidden, retained',async()=>{const b=await bubble();return b.known===true&&b.exists&&!b.visible&&b;});
   // Main flags change before asynchronous visibility() has finished revoking.
   // Do not issue another desktop_control while that operation is still pending.
   await step('wait real hide authorization settled',()=>until('hide transition still pending',()=>h.visibleState().visibilityPending===0&&!h.visibleState().active));
   const beforeShow=h.counts();
   await step('native tray show',()=>h.control('show'));await at('wait main visible',()=>h.waitVisible(true));
   await step('wait real resumed rendering and life poll',()=>until('visibility resume not completed',()=>{const c=h.counts();return h.visibleState().visibilityPending===0&&h.visibleState().active&&c.draws>beforeShow.draws&&c.polls>beforeShow.polls;}));
   // visibility() already uses permit(false) in resource mode. Its normal scheduler
   // must have resumed before the fixture changes any generation again.
   await at('known away probe',()=>h.controls.probe(null));await reduced('tray restore with hidden bubble');
   rows.push({name:'tray retained hidden bubble',hidden,bubble:await bubble()});
   // Reuse the same retained bubble, not a new page, and close through actual UI.
   await step('reshow retained chat',()=>h.controls.command('chat'));await until('same retained bubble reshow',visibleBubble);await close('bubble-x');await reduced('retained bubble closed');
   await step('read command',()=>h.posture('read'));await until('real reading posture',()=>h.visibleState().posture==='read');await heldNormal('read keeps full cadence',()=>h.visibleState().posture==='read');
   await step('stand command',()=>h.posture('idle'));await at('known away probe',()=>h.controls.probe(null));await reduced('stand restores cadence');
   await step('switch Mature',()=>h.switchForm('mature'));await at('known away probe',()=>h.controls.probe(null));await heldNormal('Mature never reduced',()=>h.quietEvidence().form==='mature');
   await step('switch Q',()=>h.switchForm('chibi'));await at('known away probe',()=>h.controls.probe(null));await reduced('Q restores after form switch');
   return {passed:true,source:'actual private WebView2 native own bubble/window state and production RAF; synthetic DOM X/Escape and controls.probe; no physical pointer',rows,edgeConsent:'not granted: resource fixture permit(false); independent domain/geometry suite covers actual consent'};
 }catch(error){return {passed:false,phase,operation,error:String(error),rows,lastBubble,quiet:h.quietEvidence(),counts:h.counts(),visible:h.visibleState()};}
 finally{unsubscribe();}
}
