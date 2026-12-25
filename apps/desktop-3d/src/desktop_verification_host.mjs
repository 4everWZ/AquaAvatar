import {createCaudalFrameLimiter,evaluatePoseWorldMatrices} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';

const diagnostics=()=>import('./desktop_diagnostics.mjs');
const baseTrace=()=>({reflections:0,attempts:0,receipts:0,accepted:0,dragRequests:0,bubbleRequests:0,bubbleReceipts:0,directedTouches:0,attentionPulses:0});

// The early fixture never initializes the body or runs the autonomous loop.
export async function runEarlyDesktopVerification(status,{invoke,bubble,setStage,listen}){
  if(status.imageCheck||status.voiceCheck||status.readbackCheck||status.recordingCheck){
    setStage('hidden chat composer');
    if(status.readbackCheck)await listen('aqua:readback-close-check',async({payload})=>{
      try{if(!(await invoke('desktop_status')).readbackActive)throw Error('no active reader before close');
        await bubble('close');
        if((await invoke('desktop_status')).readbackActive)throw Error('closing the bubble kept its reader');
        await invoke('desktop_verify',{passed:true,stage:payload+'; closing original WebView revoked active reader'});
      }catch(e){await invoke('desktop_verify',{passed:false,stage:String(e)});}
    });
    await bubble('compact');
    // The bubble owns this verifier. No model loading, sensor poll or autonomous movement.
    await new Promise(()=>{});
  }
  if(status.texturePixelsCheck===true){
    setStage('isolated actual texture pixel comparison');
    const {checkTexturePixels}=await import('./check_texture_pixels.mjs');
    const result=await checkTexturePixels(invoke);
    await invoke('desktop_verify',{passed:result.passed,stage:JSON.stringify(result)});
    await new Promise(()=>{});
  }
}

// The fixture consumes the same displayed body and the same underlying
// quiet twin presentation. It is never used for an ordinary movement tick.
async function prepareMatchedPair(h,b,{prompt,heading=null,limiterOptions,tailSupport=false,drawYaw=null}){
  b.clearTouchSight();
  const twin=await b.loadEngine(),limiter=createCaudalFrameLimiter(h.asset(),limiterOptions);
  b.resetLimiter();
  for(const e of [b.engine,twin]){e.reset();e.relocate([0,0,0]);e.setIntent({prompt,mood:'calm',spatialTarget:[0,0,0]});}
  let quiet,receipt;
  function advance(dt,draw=false){
    const p=h.step(dt);
    // A matched stationary actual-body heading fixture, not a substituted
    // screen map or replay of old pixels. Visible draw and pick still share depth.
    if(heading!==null)b.setFrame({...p,rootYaw:heading});
    quiet=limiter.apply(b.presentQuiet(twin.step(dt)),dt);
    if(heading!==null)quiet={...quiet,rootYaw:heading};
    if(tailSupport)receipt=b.support(h.frame(),evaluatePoseWorldMatrices(h.asset().nodes,h.frame()));
    if(draw){if(drawYaw===null)h.draw();else h.renderer().render(h.frame(),drawYaw);}
    return {pose:h.frame(),quiet,...(tailSupport?{receipt}:{})};
  }
  for(let i=0;i<180;i++)advance(1/60);
  if(tailSupport){for(const e of [b.engine,twin])if(!e.setTailSupport(true))throw Error('support fixture request rejected');for(let i=0;i<210;i++)advance(1/60);}
  if(drawYaw===null)h.draw();else h.renderer().render(h.frame(),drawYaw);
  return {before:receipt,step:dt=>advance(dt,true)};
}

async function runIdle(status,h,p){
  const {$,invoke,wire,posture,permit,poll,switchForm}=h;
  h.setStage(p.idlePackageObserver?'ordinary package idle observer':'private actual idle desktop resource windows');
  const idleTrace=baseTrace();let menuReceipt;
  wire((status.awakeSitCheck||status.walkReadHandoff)?(action=>menuReceipt=posture(action)):posture,null,p.resourceIdle30||p.idlePackageObserver||status.awakeSitCheck?idleTrace:null);
  $('#lively').checked=false;
  const menu=async action=>{menuReceipt=null;$('[data-action=actions]').click();if($('#actions').hidden)throw Error('actual action menu did not open');$('[data-posture='+action+']').click();if(!menuReceipt)throw Error('no menu receipt');return menuReceipt;};
  const {checkIdleResources}=await import('./check_idle_resources.mjs');
  await checkIdleResources({cranialCost:p.cranialCost,invoke,controls:h.controls(),idleTrace,resourceIdle30:p.resourceIdle30,resourceSampledTextures:p.resourceSampledTextures,idlePackageObserver:p.idlePackageObserver,ordinaryIdleProfile:p.ordinaryIdleProfile,idleProfile:status.idleProfile??null,rearHairQuietIdleTrial:p.rearHairQuietIdleTrial,rearHairReceipt:p.rearHairReceipt,idleClock:p.idleClock,idleWakes:p.idleWakes,doubleClickMs:h.doubleClickMs,active:h.active,counts:p.counts,quietEvidence:p.quietEvidence,visibleState:p.visibleState,switchForm,posture,permit,poll,visibility:p.visibility,idleLifecycleCheck:status.idleLifecycleCheck,idleActivityCheck:status.idleActivityCheck,walkReadHandoff:status.walkReadHandoff,awakeSitCheck:status.awakeSitCheck,observeDraw:p.observeDraw,menu,syncNav:()=>h.nav.sync(),bodyTimestamp:()=>h.frame()?.timestampMs,rig:h.renderer,rigAsset:h.asset,pose:h.frame,navigationState:p.navigationState,form:h.form,floorSitCheck:p.floorSitCheck,matureFloorRestExpected:status.matureFloorRest?.enabled===true,matureFloorSourceSha:status.matureFloorRest?.modelSha256??null,floorSitState:p.floorSitState,setStage:h.setStage});
}

async function runDesk(status,h,p){
  p.begin();h.setStage('private packaged desk and supported interruption');const trace=baseTrace();
  h.wire(h.posture,null,trace);await h.permit(false);
  // Only the named, verified non-input desktop starts with a mock floating HWND at (70,70).
  // Test a naturally grounded resting gesture; subsequent selection, withdrawal and chat must never move it.
  await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();
  const {checkOwnDesk}=await import('./check_own_desk.mjs');
  const sampledSwitches=[],measureSwitches=!p.matureDeskTrial&&!status.deskReloadCheck&&!status.deskChatCheck;
  async function checkedSwitch(next){
    await h.switchForm(next);if(measureSwitches){const view=h.renderer();await view.whenTexturesReady();if(view!==h.renderer()||h.form()!==next)throw Error('desk form changed during texture completion');sampledSwitches.push({form:h.form(),...view.textureUploadInfo(),...(p.rearHairReceipt?{rearHair:p.rearHairReceipt()}:{})});}
  }
  const evidence=await checkOwnDesk({invoke:h.invoke,canvas:()=>h.$('canvas'),controls:h.controls(),render:h.draw,pose:h.frame,rig:h.asset,drawn:q=>h.renderer().readDrawnSurface(q),deskState:p.deskState,deskDiagnostics:p.deskDiagnostics,deskTicketDiagnostics:p.deskTicketDiagnostics,trace,switchForm:checkedSwitch,posture:h.posture,step:h.step,project:q=>h.renderer().projectPoint(q),hit:(x,y)=>h.renderer().contactAt(x,y).part,doubleClickMs:h.doubleClickMs,closeBubble:()=>h.bubble('close'),matureDeskTrial:p.matureDeskTrial,combinedQDeskTrial:p.combinedQDeskTrial,combinedQDeskPackage:p.combinedQDeskPackage,supportSide:p.matureDeskTrial?'R':null,deskReloadCheck:status.deskReloadCheck===true,deskReloadEvidence:p.deskReloadEvidence,deskChatCheck:status.deskChatCheck===true,openBubble:()=>h.bubble('details'),ask:id=>window.__TAURI__.event.emit('aqua:desk-chat-ask',id)});
  if(measureSwitches){
    // The real table fixture finishes on Mature after retiring Q's ticket.
    // Re-load Q to attach the optional texture to a new model epoch, without a table grant.
    if(p.rearHairReceipt&&h.form()==='mature'){
      await checkedSwitch('chibi');const now=await h.invoke('desktop_status');
      if(h.form()!=='chibi'||now.combinedQDeskTicket||p.controllerActive())throw Error('paint owner returned with stale desk support');
    }
    evidence.sampledSwitches=sampledSwitches;
  }
  await h.report(evidence);
}

async function runLeafHold(status,h,p){
  h.setStage('private native leaf hold');const trace={...baseTrace(),leafHolds:0,leafReleases:0};
  h.wire(h.posture,null,trace);await h.permit(false);const {checkLeafHold}=await import('./check_leaf_hold.mjs');
  const result=await checkLeafHold({trace,invoke:h.invoke,doubleClickMs:h.doubleClickMs,switchForm:h.switchForm,posture:h.posture,nav:h.nav,rig:h.asset,canvas:()=>h.$('canvas'),view:h.renderer,readPose:h.frame,
    advance:(n,yaw)=>{for(let i=0;i<n;i++)h.step(1/60);h.renderer().render(h.frame(),yaw);},probe:q=>h.controls().probe(q),closeBubble:()=>h.bubble('close'),
    previewActive:p.previewActive,cue:hit=>{const f=h.frame();return h.renderer().leafTouchSight(hit,[f.rootPosition[0],f.rootPosition[1]+EYE_HEIGHT,f.rootPosition[2]],true);},
    prepareReadingPair:yaw=>prepareMatchedPair(h,p.body,{prompt:'read',drawYaw:yaw,limiterOptions:{elastic:true,cloth:true,shaftTissue:true}})
  });
  await h.report(result);
}

async function runGestures(status,h,p){
  const {$,invoke,wire,posture,permit,switchForm,nav}=h;
  h.setStage('private WebView2 pointer gestures');const trace=baseTrace();
  wire(posture,null,trace);await permit(false);
  const {checkPointerGestures}=await import('./check_contact_surface.mjs');
  const result=p.gestureSupportRig||status.packagedBodyCheck?{}:await checkPointerGestures({trace,invoke,doubleClickMs:h.doubleClickMs,switchForm,posture,
    settle:()=>{for(let i=0;i<180;i++)h.step(1/60);h.draw();},nav,canvas:()=>$('canvas'),hit:(x,y)=>h.renderer().contactAt(x,y).part,hitRow:(xs,y)=>h.renderer().contactsOnRow(xs,y).map(hit=>hit.part),
    lock:value=>{if($('#lock').checked!==value)$('#lock').click();},closeBubble:()=>h.bubble('close')});
  if(status.anatomicalTouchCheck){
    const {checkAnatomicalTouch}=await import('./check_anatomical_touch.mjs');
    const live=status.anatomicalTouchLivePath===true?{
      cheekOnly:status.cheekPhraseCheck===true,readingPageOnly:status.anatomicalReadingPage===true,passiveOnly:status.anatomicalPassiveLivePath===true,passiveDiagnostic:status.anatomicalPassiveDiagnostic===true,qAffection:status.anatomicalQAffection===true,qCourtesy:status.qCourtesyCandidate===true,navState:status.qCourtesyCandidate===true?()=>({measured:nav.measured(),moving:nav.moving(),groundRoute:nav.groundRoute(),revision:nav.revision(),physicalTravelPx:nav.physicalTravelPx()}):null,passiveBrowser:status.anatomicalPassiveBrowser===true,refreshLife:h.poll,
      verifiedReadProfile:status.anatomicalRestProfile??null,placeGround:async()=>{await invoke('window_location',{target:[.5,1],stroll:null});await nav.sync();},start:p.startAnatomical,stop:p.stopAnatomical
    }:null;
    const anatomical=await checkAnatomicalTouch({live,invoke,trace,form:h.form,controls:h.controls(),doubleClickMs:h.doubleClickMs,switchForm,posture,canvas:()=>$('canvas'),rig:h.asset,pose:h.frame,draw:q=>h.renderer().render(q),
      hit:(x,y)=>h.renderer().contactAt(x,y),hitRow:(xs,y)=>h.renderer().contactsOnRow(xs,y),
      preparePair:(prompt,_supported,heading=0)=>prepareMatchedPair(h,p.body,{prompt,heading,limiterOptions:{cranial:p.cranialNativeTrial,swingSoleClearance:p.swingSoleClearance}})
    });
    await h.report(anatomical,anatomical.passed);
  }else{
    const {checkBodyAttention}=await import('./check_body_attention.mjs');
    const body=await checkBodyAttention({supportRig:p.gestureSupportRig,trace,invoke,doubleClickMs:h.doubleClickMs,switchForm,posture,canvas:()=>$('canvas'),rig:h.asset,pose:h.frame,previewActive:p.previewActive,draw:q=>h.renderer().render(q),
      hit:(x,y)=>h.renderer().contactAt(x,y).part,hitRow:(xs,y)=>h.renderer().contactsOnRow(xs,y).map(q=>q.part),
      cue:point=>{const f=h.frame();return h.renderer().bodyTouchSight(point,[f.rootPosition[0],f.rootPosition[1]+EYE_HEIGHT,f.rootPosition[2]],h.form()==='mature'&&p.posture()==='read');},
      closeBubble:()=>h.bubble('close'),
      preparePair:(prompt,supported)=>prepareMatchedPair(h,p.body,{prompt,tailSupport:supported,limiterOptions:{cranial:p.ordinaryWalking||p.cranialNativeTrial,swingSoleClearance:p.swingSoleClearance,...(p.gestureSupportRig?{elastic:true,cloth:true,shaftTissue:true}:{})}})
    });
    await h.report({...result,body});
  }
}

// h exposes only the common live-host actions; p is one mode's specific port,
// constructed by the composition root after its existing native admission.
// No test module is even imported by an ordinary renderer.
export async function runDesktopVerification(kind,status,h,p={}){
  const {$,invoke,wire,posture,permit,switchForm,nav,poll}=h;
  switch(kind){
    case 'idle-resources':return runIdle(status,h,p);
    case 'desk':return runDesk(status,h,p);
    case 'air-ball':{
      h.setStage('private native air ball');const direct=status.directBallPointerCheck===true?{attempts:0,receipts:0,accepted:0,bubbleRequests:0,bubbleReceipts:0,dragRequests:0,reflections:0}:null;if(direct)wire(posture,null,direct);else wire();await permit(true);await poll();
      const {checkAirBall}=await import('./check_air_ball.mjs');
      const result=await checkAirBall({direct,hit:(x,y)=>h.renderer().contactAt(x,y,p.pickBall?.()),doubleClickMs:h.doubleClickMs,form:h.form,offerStatus:p.offerStatus,saveSheet:status.airBallLocalSheet===true,ownJourney:status.ownAirJourneyCheck===true,privatePointerOutside:p.privatePointerOutside,captureContact:p.captureContact,followTravel:p.followTravel,lookState:p.lookState,restProfile:status.anatomicalRestProfile,asset:h.asset,camera:()=>h.renderer().viewProjection(),drawn:q=>h.renderer().readDrawnSurface(q),invoke,posture,switchForm,nav,poll,step:h.step,render:h.draw,project:q=>h.renderer().projectPoint(q),trace:p.trace,view:p.view,active:p.active,frame:h.frame,controls:h.controls(),state:p.state,cancel:p.cancel,chat:()=>h.controls().command('chat'),close:()=>h.bubble('close')});
      return h.report(result);
    }
    case 'stomach':{
      h.setStage('private visible stomach drop');const files=wire();await permit(false);await files.ready;await files.refresh();
      const {checkStomachDrop}=await import('./check_contact_surface.mjs');
      const result=await checkStomachDrop({invoke,files,nav,switchForm,posture,rig:h.asset,settle:()=>{for(let i=0;i<180;i++)h.step(1/60);h.draw();},draw:(q,yaw=0)=>h.renderer().render(q,yaw),readPose:h.frame,canvas:()=>$('canvas'),hit:(x,y)=>h.renderer().contactAt(x,y),unready:p.unready,panel:value=>{$('#controls').hidden=!value;$('#files').open=value;}});
      return h.report(result);
    }
    case 'leaf-hold':return runLeafHold(status,h,p);
    case 'gestures':return runGestures(status,h,p);
    case 'editor':{
      h.setStage('real private Win32 editor routing');wire();await permit(false);
      if(status.heldDragResponseCheck===true){const {checkHeldDragResponse}=await import('./check_held_drag_response.mjs');try{const report=await checkHeldDragResponse(h);return h.report(report,report.passed);}catch(error){return h.report({error:String(error)},false);}}
      return (await diagnostics()).checkEditorRouting(p.legacy(),{controls:h.controls(),stepBody:h.step,drawCurrent:c=>h.draw(c),pointerBusy:p.pointerBusy,ownDragProbe:status.ownDeskCandidate===true});
    }
    case 'ledge':{
      h.setStage('isolated native ledge and skinned soles');wire();await permit(true);
      const {checkLedgeSupport,checkLedgeCadence}=await import('./check_ledge_support.mjs');
      const run=status.ledgeCadenceCheck?checkLedgeCadence:checkLedgeSupport;
      const result=await run({invoke,doubleClickMs:h.doubleClickMs,posture,switchForm,certifiedSource:p.surfacePipeSource!==null,certifiedModel:status.ledgePipeModel??null,measureFlow:status.ledgeFlowCheck===true,ownBubbleFlow:status.bubbleLeanFlowCheck===true,deskState:p.deskState,openBubble:()=>h.controls().command('settings'),stageSurface:(q,visible)=>h.renderer().stageSurface(q,visible),currentForm:h.form,canvas:()=>$('canvas'),rig:h.asset,draw:q=>h.renderer().render(q,0,false,'#10244a',false),drawNative:h.draw,readDrawnSurface:p.traceSurface?q=>h.renderer().readDrawnSurface(q):null,viewProjection:p.traceSurface?()=>h.renderer().viewProjection():null,project:q=>h.renderer().projectPoint(q),step:()=>h.step(1/60),pose:h.frame,touches:p.touches});
      return h.report(result,!status.ledgeFlowCheck||result.forearmFlow?.passed===true, status.ledgeFlowCheck?(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v:undefined);
    }
    case 'contact':{
      h.setStage('visible skinned contact');
      return (await diagnostics()).checkNativeContact(p.legacy(),{rig:h.asset,stepBody:h.step,loadEngine:p.loadEngine,flukeBubble:p.flukeBubble,bubbleLabel:p.bubbleLabel,doubleClickMs:h.doubleClickMs,bubbleFrame:dt=>p.bubbleInFrame(h.renderer(),dt),getControls:h.controls});
    }
    case 'toy':{
      h.setStage('virtual toy play');wire();await permit(true);
      const {checkPlayToys}=await import('./check_play_toys.mjs');
      const result=await checkPlayToys({invoke,posture,nav,poll,autonomous:status.selfPlayCheck,interrupt:status.interruptPlayCheck,
        bubblePhase:p.bubblePhase,bubbleFrame:p.bubbleFrame,flukeTip:()=>{const v=h.renderer().flukeLaunch(1);return v&&h.renderer().projectPoint(v.point);},step:()=>h.step(1/60),render:h.draw,probe:q=>h.controls().probe(q),paint:p.paint,finish:p.finishMovement,glancing:p.glancing,
        canvas:()=>$('canvas'),rig:h.asset,readPose:h.frame,draw:q=>h.renderer().render(q),switchForm,refresh:p.refresh});
      return h.report(result);
    }
    case 'memory':{
      h.setStage('private actual memory card edit and native reopen');wire();
      const {checkMemoryEditHost}=await import('./check_memory_edit.mjs');
      const result=await checkMemoryEditHost({invoke,open:()=>h.controls().command('chat')});
      return h.report(result,result.passed===true);
    }
    case 'bubble':{
      h.setStage('private desktop, own bubble geometry');wire();await permit(false);await poll();
      const {checkBubbleGeometryHost}=await import('./check_bubble_edge.mjs');
      const result=await checkBubbleGeometryHost({open:()=>h.controls().command('settings'),follow:()=>h.bubble('follow'),refreshLife:poll,getLife:async()=>(await invoke('desktop_status')).chat.world_state.life});
      return h.report(result);
    }
    case 'edge':{
      h.setStage('hidden owned-window attention');
      return (await diagnostics()).checkOwnedEdge(p.legacy(),{status,eyeHeight:EYE_HEIGHT,doubleClickMs:h.doubleClickMs,rig:h.asset,refreshLife:poll,installSource:p.installSource,setTarget:p.setTarget,revision:p.revision,step:()=>h.step(1/60),drawCurrent:h.draw,adoptLife:p.adoptLife});
    }
    case 'walk':{
      h.setStage('private matched actual native walking');
      const {runNativeWalk}=await import('./check_native_walk.mjs');
      const result=await runNativeWalk({$,invoke,wire,posture,permit,switchForm,nav,finishMovement:p.finishMovement,sourceSteps:p.sourceSteps,shoeModel:p.shoeModel,form:h.form,asset:h.asset,renderer:h.renderer,stroll:p.stroll,frame:h.frame,step:h.step,drawCurrent:h.draw,startOrdinaryRaf:p.startOrdinaryRaf,stopOrdinaryRaf:p.stopOrdinaryRaf,probe:q=>h.controls().probe(q),rearHairReceipt:p.rearHairReceipt,ownerState:p.ownerState,deskLocal:p.deskLocal});
      return h.report(result);
    }
    case 'actions':return (await diagnostics()).checkActions(p.legacy());
    case 'poses':return (await diagnostics()).capturePoses(p.legacy());
    case 'roam':{
      h.setStage('live autonomous session');wire();p.showChat(status.chat);await permit(true);
      return (await diagnostics()).checkRoam(p.legacy(),{poll,interrupt:p.interrupt,tickAttention:p.tickAttention,observer:p.observer,drawCurrent:h.draw});
    }
    case 'desktop':return (await diagnostics()).checkDesktop(p.legacy(),{status,showChat:p.showChat,showShelf:p.showShelf,poll,getControls:h.controls,drawCurrent:h.draw});
    default:throw Error('Unadmitted desktop verification mode');
  }
}
