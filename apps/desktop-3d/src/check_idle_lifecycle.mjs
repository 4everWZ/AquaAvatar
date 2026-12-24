// Strict native resource fixture, no physical input or model.
export async function checkIdleLifecycle(h){
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),rows=[];
 let phase='install fixture listener',operation=phase,lastBubble=null;
 const at=async(name,run)=>{operation=name;return await run();};
 const step=async(name,run)=>{phase=name;return await at(name,run);};
 const need=(v,m)=>{if(!v)throw Error(m+' '+JSON.stringify(h.quietEvidence()));};
 let ready=0;const unsubscribe=await window.__TAURI__.event.listen('aqua:idle-fixture-ready',()=>ready++);
 const edgeAcks=new Map();let edgeSequence=0,edgeConsent=null,activeRead=null;
 const unsubscribeEdge=await window.__TAURI__.event.listen('aqua:edge-consent-result',({payload})=>edgeAcks.set(payload.id,payload));
 const until=async(name,p,limit=15000)=>{const end=performance.now()+limit;do{const value=await p();if(value)return value;await sleep(50);}while(performance.now()<end);need(false,name);};
 const bubble=async()=>{lastBubble=await at('native own bubble-state',()=>h.control('bubble-state'));return lastBubble;};
 const reduced=async(name)=>{phase=name;const start=h.counts().paired;await until(name,()=>h.idleClock.reduced&&h.counts().paired>start);rows.push({name,paired:h.counts().paired,admission:h.quietEvidence().admission,bubble:await bubble()});};
 const heldNormal=async(name,check)=>{phase=name;const start=h.counts().paired;const end=performance.now()+2700;do{need(await check(),name+' wrong authority');need(!h.quietEvidence().eligible&&!h.idleClock.reduced&&h.counts().paired===start,name+' reduced during interaction');await sleep(100);}while(performance.now()<end);rows.push({name,pairedDelta:0,bubble:await bubble(),form:h.quietEvidence().form,posture:h.visibleState().posture});};
 const open=async(name,action='chat')=>{phase=name;const before=ready;await at('owner real '+action+' command',()=>h.controls.command(action));await until('own bubble visible/DOM ready',async()=>{const b=await bubble();return ready>before&&b.known===true&&b.exists&&b.visible&&!b.minimized;});await until('owner exited cadence on open',()=>!h.idleClock.reduced);};
 const close=async(action)=>{phase=action+' dispatch and actual destruction';const receipt=await at('native '+action+' dispatch',()=>h.control(action));need(receipt.dispatched===true,'close dispatch not acknowledged');await until('own bubble destruction',async()=>{const b=await bubble();return b.known===true&&b.exists===false&&b.destroyed===true;});};
 const visibleBubble=async()=>{const b=await bubble();return b.known===true&&b.exists&&b.visible&&!b.minimized&&b.busy===true;};
 const edgeView=async()=>{const v=(await h.invoke('desktop_status')).bubbleEdge;need(v&&!('rect' in v),'unexpected geometry payload');return v;};
 const edgeStep=async(op,arg=null)=>{
   const id=++edgeSequence;await at('own settings '+op,()=>window.__TAURI__.event.emitTo('bubble','aqua:edge-consent-step',{id,op,arg}));
   const r=await until('own edge '+op+' DOM/native receipt',()=>edgeAcks.get(id));need(r.ok===true,JSON.stringify(r));return r.detail;
 };
 const awake=async(name,check,ms=2700)=>{
   const start=h.counts(),end=performance.now()+ms;
   do{need(await check(),name+' authority failed');need(!h.idleClock.reduced&&!h.quietEvidence().eligible&&h.counts().paired===start.paired,name+' wrongly reduced');await sleep(150);}while(performance.now()<end);
   const after=h.counts();need(after.draws>start.draws&&after.bodySteps>start.bodySteps,name+' no actual drawing/steps');return {draws:after.draws-start.draws,bodySteps:after.bodySteps-start.bodySteps,paired:after.paired-start.paired};
 };
 try {
   await step('initial permit/idle/away',async()=>{await at('permit(false)',()=>h.permit(false));await at('posture idle',()=>h.posture('idle'));await at('known away probe',()=>h.controls.probe(null));});await reduced('idle initially qualified');
   // No new sample: the prior away expires even while the native life poll continues.
   await step('pause synthetic away refresh',()=>h.pauseAway());
   const awayExpired=()=>{const a=h.quietEvidence().admission;return a.pointer===false&&a.pointerAt!==null&&performance.now()-a.pointerAt>200;};
   await until('missing pointer acknowledgement wakes',()=>awayExpired()&&!h.quietEvidence().eligible&&!h.idleClock.reduced);
   await heldNormal('expired away sample',awayExpired);
   await step('fresh away after expiry',()=>h.controls.probe(null));await reduced('fresh away after lost sample');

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
   await step('read command',()=>h.posture('read'));await until('real reading posture',()=>h.visibleState().posture==='read'&&h.quietEvidence().activity.read>.5);
   const readBefore=h.counts();await heldNormal('read keeps full cadence',()=>h.visibleState().posture==='read'&&h.quietEvidence().activity.read>.5);
   const readAfter=h.counts();activeRead={draws:readAfter.draws-readBefore.draws,bodySteps:readAfter.bodySteps-readBefore.bodySteps,paired:readAfter.paired-readBefore.paired};
   need(activeRead.draws>0&&activeRead.bodySteps>0&&activeRead.paired===0,'actual active reading cadence missing');
   await step('stand command',()=>h.posture('idle'));await at('known away probe',()=>h.controls.probe(null));await reduced('stand restores cadence');
   await step('switch Mature',()=>h.switchForm('mature'));await at('known away probe',()=>h.controls.probe(null));await heldNormal('Mature never reduced',()=>h.quietEvidence().form==='mature');
   await step('switch Q',()=>h.switchForm('chibi'));await at('known away probe',()=>h.controls.probe(null));await reduced('Q restores after form switch');
   // Real consent is granted by the existing visible settings control. It is
   // orthogonal to whether the scheduler is allowed to walk; stop autonomous
   // movement for the long actual TTL observation without revoking visible edge consent.
   phase='edge grant with native permit(true)';await h.permit(true);await open('real edge settings','settings');
   const s1=await edgeStep('allow');need(Number.isSafeInteger(s1)&&s1>0,'no real consent session');
   await h.permit(false);await h.posture('idle');
   const active1=await edgeView();need(active1.session===s1&&active1.phase==='still','first consent not actually stable');
   const granted=await awake('real consent granted',async()=>await visibleBubble()&&(await edgeView()).session===s1);
   phase='explicit Stop';await edgeStep('stop',s1);need((await edgeView()).session==null,'Stop retained lease');
   const stopped=await awake('Stop while bubble still open',async()=>await visibleBubble()&&(await edgeView()).session==null);
   // Grant again; wait the unmodified native wall-clock TTL. No clock advance,
   // no fake geometry. The real bubble samples itself through its existing UI.
   phase='real second consent and wall-clock expiry';const requested=performance.now(),s2=await edgeStep('allow');
   need(Number.isSafeInteger(s2)&&s2>s1,'new consent reused old session');
   const expiryStart=h.counts(),deadline=requested+315000;let expiredAt=null,lastEdge=null;
   while(performance.now()<deadline){
     lastEdge=await edgeView();
     need(await visibleBubble()&&!h.idleClock.reduced&&!h.quietEvidence().eligible&&h.counts().paired===expiryStart.paired,'cadence or bubble changed during native TTL');
     if(lastEdge.session==null){expiredAt=performance.now();break;}
     need(lastEdge.session===s2,'unexpected grant generation');
     await sleep(900);
   }
   need(expiredAt!==null&&expiredAt-requested>=299000&&expiredAt-requested<=315000,'native lease did not expire at real five minutes');
   await edgeStep('off',s2); // real UI off plus rejected stale native sample
   const expiryEnd=h.counts();need(expiryEnd.draws>expiryStart.draws&&expiryEnd.bodySteps>expiryStart.bodySteps,'no actual draw/step during TTL');
   const expired=await awake('expired grant while visible chat remains open',async()=>await visibleBubble()&&(await edgeView()).session==null);
   phase='close with live third grant';const s3=await edgeStep('allow');need(s3>s2,'third consent generation not fresh');
   await h.controls.probe(undefined);const old=h.quietEvidence().admission;
   await close('bubble-x');need((await edgeView()).session==null,'destroyed bubble retained consent');
   await until('fresh post-close native idle sample',()=>{const a=h.quietEvidence().admission;return a.revision>old.revision&&a.quietAt!==null;});
   const unknown=await awake('after close with unknown pointer',()=>h.quietEvidence().admission.pointer!==false);
   const postureAtClose=h.visibleState().posture,restAt=performance.now();
   edgeConsent={sessions:[s1,s2,s3],granted,stopped,expired,unknown,expiryMs:expiredAt-requested,expiryDraws:expiryEnd.draws-expiryStart.draws,expiryBodySteps:expiryEnd.bodySteps-expiryStart.bodySteps,expiryPaired:expiryEnd.paired-expiryStart.paired,oldSampleRejectedAfterStop:true,oldSampleRejectedAfterExpiry:true,destroyedGrantRevoked:true,freshPostCloseEvidence:false,postureAtClose,scope:'real own bubble geometry was still after grant; visible bubble independently blocks cadence, so lease-only causation is not isolated'};
   // Five real minutes may legitimately end in a quiet sit. Permission to reduce never changes her posture.
   phase='restore standing eligibility after native grant ends';
   if(postureAtClose!=='idle'){need(!h.quietEvidence().eligible&&!h.idleClock.reduced,'active posture reduced');await at('owner requests stand',()=>h.posture('idle'));}
   await until('actual standing with a fresh native quiet readback',()=>{const q=h.quietEvidence();return q.currentPosture==='idle'&&q.currentLife==='idle'&&q.activity&&Object.values(q.activity).every(v=>Math.abs(v)<.01)&&q.admission.quietAt>=restAt;});
   need(h.quietEvidence().admission.pointer!==false,'standing invented a pointer sample');
   await h.controls.probe(null);const before=h.counts().paired;await until('fresh away restores after actual grant revoked',()=>h.idleClock.reduced&&h.counts().paired>before);
   const fresh=h.quietEvidence().admission;need(fresh.revision>old.revision&&fresh.quietAt>=restAt&&fresh.pointer===false&&fresh.pointerAt>=restAt,'old evidence restored paired');
   edgeConsent.freshPostCloseEvidence=true;edgeConsent.finalAdmission=fresh;
   return {passed:true,source:'actual private WebView2 native own bubble/window state and production RAF; synthetic DOM X/Escape and controls.probe; no physical pointer',rows,edgeConsent,activeRead};
 }catch(error){return {passed:false,phase,operation,error:String(error),rows,lastBubble,edgeConsent,activeRead,quiet:h.quietEvidence(),counts:h.counts(),visible:h.visibleState()};}
 finally{unsubscribe();unsubscribeEdge();}
}
