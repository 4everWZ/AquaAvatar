// Private real WebView2: the ordinary DOM handlers, hit shader and native
// accepted desktop_touch are used. Only the matched quiet body is a fixture.
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {standingReadSupported,standingReadSoles,readPelvis,readingBookFrame,readMeasurementDelta} from './check_anatomical_touch.mjs';
const need=(v,s)=>{if(!v)throw Error(s);},sleep=ms=>new Promise(r=>setTimeout(r,ms)),distance=(a,b)=>1000*Math.hypot(...a.map((x,i)=>x-b[i]));
export async function checkBodyAttention(h){
  const rows=[],images=[],snap=async()=>(await h.invoke('desktop_status')).chat,trace=()=>({...h.trace});
  function capture(){
    const source=h.canvas(),copy=document.createElement('canvas');copy.width=source.width;copy.height=source.height;
    copy.getContext('2d').drawImage(source,0,0);return copy;
  }
  function changedPixels(a,b){
    const pixels=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    const A=pixels(a),B=pixels(b);let count=0;
    for(let i=0;i<A.length;i+=4)if(A[i+3]>220&&B[i+3]>220&&Math.max(Math.abs(A[i]-B[i]),Math.abs(A[i+1]-B[i+1]),Math.abs(A[i+2]-B[i+2]))>=8)count++;
    return count;
  }
  function pointer(type,[x,y],id=91){
    const c=h.canvas(),box=c.getBoundingClientRect(),clientX=box.left+x,clientY=box.top+y;
    c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:id,clientX,clientY,screenX:clientX,screenY:clientY,button:0,buttons:type==='pointerdown'?1:0}));
  }
  function tap(p){pointer('pointerdown',p);pointer('pointerup',p);}
  function dbl([x,y]){const c=h.canvas(),b=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:b.left+x,clientY:b.top+y,button:0,detail:2}));}
  function item(side){
    const c=h.canvas(),w=c.clientWidth,ht=c.clientHeight,choices=[];
    for(let y=.3;y<=.80;y+=.035){
      const xs=Array.from({length:29},(_,i)=>.29+i*.015),parts=h.hitRow(xs,y);
      for(let i=1;i<xs.length-1;i++)if((xs[i]-.5)*side>.032&&parts[i]==='body'&&parts[i-1]==='body'&&parts[i+1]==='body'){
        const x=Math.round(xs[i]*w),py=Math.round(y*ht),u=x/w,v=py/ht,cue=h.cue([u,v]);
        if(h.hit(u,v)==='body'&&cue?.target?.length===3&&(cue.target[0]-h.pose().rootPosition[0])*side>0)choices.push({p:[x,py],cue,rank:Math.abs(Math.abs(xs[i]-.5)-.07)+Math.abs(y-.52)*.15});
      }
    }
    choices.sort((a,b)=>a.rank-b.rank);need(choices.length,'no actual visible lateral body point');return choices[0];
  }
  async function trial(form,posture,side,support){
    await sleep(2100);await h.posture(posture);
    const pair=await h.preparePair(posture,support),start=h.pose(),hit=item(side);
    if(posture==='read')need(standingReadSupported(start,.95),'fixture has no standing held book');
    if(support)need(pair.before?.established,'fixture tail support was never established');
    const before=trace(),ledger=await snap();tap(hit.p);
    const releasedAt=performance.now(),early=trace();
    need(early.attempts===before.attempts&&early.reflections===before.reflections&&early.attentionPulses===before.attentionPulses+1
      &&early.directedTouches===before.directedTouches&&h.previewActive(),'body release should preview visually without accounting');
    const deadline=releasedAt+h.doubleClickMs+2700;
    let finalHand=0,finalSeat=0;
    let head=0,earlyHead=0,earlyRaised=0,earlyChangedPixels=null,earlyFirstMs=null,earlyImage=null,earlyQuiet=null,earlyCaptureMs=null,raised=0,hand=0,seat=0,root=0,rootYaw=0,tailMatrix=0,verified=0,total=0,previous=releasedAt,last,received=null,receivedAt=null;const missing=[];
    const g=h.rig(),tailIds=g.nodes.flatMap((n,i)=>/^(Aqua_caudal_0[1-7]|J_Opt_C_FoxTail[1-5]_01|J_Opt_C_FoxTail5_end_01|Q fluke\.[LR]|Aqua_fluke\.[LR])$/.test(n.name)?[i]:[]);
    need(tailIds.length>=8,'fixture lacks actual caudal chain');
    for(let i=0;i<320&&performance.now()<(receivedAt==null?deadline:receivedAt+1750);i++){
      const now=performance.now(),d=i?Math.max(.001,Math.min(.05,(now-previous)/1000)):1/60;previous=now;
      const {pose:a,quiet:b,receipt}=pair.step(d),A=evaluatePoseWorldMatrices(g.nodes,a),B=evaluatePoseWorldMatrices(g.nodes,b),aa=getActivityAnchors(g.nodes,A,a),bb=getActivityAnchors(g.nodes,B,b);
      need(aa&&bb,'fixture hand/pelvis anchors missing');
      if(posture==='read'){
        need(standingReadSupported(a,.95)&&standingReadSupported(b,.95),'read fixture left real stance');
        if(i%8===0)need(standingReadSoles(g,A)?.valid&&standingReadSoles(g,B)?.valid,'actual read shoes lost floor');
        const x=readMeasurementDelta({...aa,pelvis:readPelvis(g,A),book:readingBookFrame(aa,a.activityPose.read)},{...bb,pelvis:readPelvis(g,B),book:readingBookFrame(bb,b.activityPose.read)});
        need(x&&x.hand<3&&x.pelvis<.02&&x.bookSpine<3&&x.bookWidth<3&&x.bookLocal<3,'read palms/real book changed');
      }
      const directional=(a.headYaw-b.headYaw)*side,up=b.headPitch-a.headPitch,instant=trace();
      if(instant.attempts===before.attempts){
        earlyHead=Math.max(earlyHead,directional);earlyRaised=Math.max(earlyRaised,up);
        if(earlyFirstMs==null&&directional>.25*Math.PI/180)earlyFirstMs=performance.now()-releasedAt;
        if(posture==='read'&&side===-1&&!earlyImage&&directional>2*Math.PI/180){earlyImage=capture();earlyQuiet=b;earlyCaptureMs=performance.now()-releasedAt;}
      }
      if(!received&&instant.receipts===before.receipts+1){received=instant;receivedAt=performance.now();}
      head=Math.max(head,directional);raised=Math.max(raised,up);finalHand=Math.max(...aa.hands.map((x,k)=>distance(x,bb.hands[k])));finalSeat=distance(aa.seat,bb.seat);hand=Math.max(hand,finalHand);seat=Math.max(seat,finalSeat);root=Math.max(root,distance(a.rootPosition,b.rootPosition));rootYaw=Math.max(rootYaw,Math.abs(a.rootYaw-b.rootYaw));
      tailMatrix=Math.max(tailMatrix,...tailIds.map(j=>Math.max(...A[j].map((x,k)=>Math.abs(x-B[j][k])))));
      need(JSON.stringify(a.activityPose)===JSON.stringify(b.activityPose)&&JSON.stringify(a.footContacts)===JSON.stringify(b.footContacts),'body attention replaced held action');
      if(support){need(a.tailSupport===true,'body tap cancelled established support');verified+=receipt?.established?1:0;if(!receipt?.established&&missing.length<4)missing.push({tick:total,age:receipt?.age,v:receipt?.verified,speed:receipt?.speed,hi:receipt?.minima,lo:receipt?.lowerMinima,dt:d});}
      total++;last=Math.abs(a.headYaw-b.headYaw);await sleep(16);
    }
    const after=trace(),world=await snap();
    need(received&&received.attempts===before.attempts+1&&received.receipts===before.receipts+1&&received.accepted===before.accepted+1
      &&received.directedTouches===before.directedTouches+1&&received.attentionPulses===before.attentionPulses+1,'body receipt/cue not exactly once '+JSON.stringify(received));
    need(earlyFirstMs!=null&&earlyFirstMs<h.doubleClickMs&&earlyHead>2*Math.PI/180&&head>2*Math.PI/180&&last<1.5*Math.PI/180,
      'no visible pre-accounting lateral attention and recovery '+JSON.stringify({earlyHead,earlyFirstMs,head,last}));
    if(posture==='read'&&side===-1){
      need(earlyImage&&earlyQuiet,'missing actual early readable pair');
      h.draw(earlyQuiet);const quietImage=capture();h.draw(h.pose());
      earlyChangedPixels=changedPixels(earlyImage,quietImage);need(earlyChangedPixels>20,'no independently observable changed skin in the early rendered pair');
      images.push({form,quietImage,earlyImage,ms:earlyCaptureMs});
    }
    if(form==='mature'&&posture==='read')need(hit.cue.raisedFromBook&&raised>Math.PI/180&&raised<=12*Math.PI/180&&head<=12*Math.PI/180,'Mature did not lift from its own held book in the measured short range '+JSON.stringify({head,raised,cue:hit.cue}));
    else need(!hit.cue.raisedFromBook,'unrelated pose used the Mature book cue');
    const motion={form,posture,side,support,hand,seat,root,rootYaw,tailMatrix,finalHand,finalSeat};
    need(root<.02&&rootYaw<.001,'touch displaced navigation root '+JSON.stringify(motion));
    if(posture==='read'||support){
      need(hand<3&&seat<.02&&tailMatrix<1e-5,'held book/seat or supported tail changed '+JSON.stringify(motion));
    }else{
      // Two free arms now react to touch. Stance and root stay owned throughout;
      // at the end of the pulse the wrists and pelvis must return to the quiet twin.
      need(finalHand<3&&finalSeat<.25,'free touch did not settle to the quiet body '+JSON.stringify(motion));
    }
    need(!support||verified===total,'established caudal support receipt lost '+JSON.stringify({form,side,verified,total,missing}));
    need(after.attentionPulses===received.attentionPulses&&after.reflections===before.reflections&&after.accepted===received.accepted,'body cue was renewed');
    need(JSON.stringify(world.world_state.interactions)===JSON.stringify([...ledger.world_state.interactions,'poke'].slice(-3))&&world.messages.length===ledger.messages.length,'body tap changed native ledger/chat unexpectedly');
    if(posture==='read'){const a=world.world_state.life.reading,b=ledger.world_state.life.reading;need(a&&b&&a.phase===b.phase&&JSON.stringify(a.book)===JSON.stringify(b.book),'book/reading data advanced from body touch');}
    rows.push({form,posture,side,actualPoint:hit.p,received:1,pulses:1,earlyFirstMs,earlyCaptureMs,earlyChangedPixels,earlyHeadDeg:earlyHead*180/Math.PI,earlyRaisedDeg:earlyRaised*180/Math.PI,receiptMs:receivedAt-releasedAt,headDeg:head*180/Math.PI,finalDeg:last*180/Math.PI,raisedDeg:raised*180/Math.PI,handMm:hand,seatMm:seat,finalHandMm:finalHand,finalSeatMm:finalSeat,rootMm:root,tailMatrix,supportTicks:support?[verified,total]:null});
  }
  for(const form of ['chibi','mature']){
    await h.switchForm(form);
    // The old r18 Mature leaf is above the floor in this stance. It cannot certify a load-bearing tail.
    // The independently fitted private support rig must prove contact before and throughout the touch.
    if(h.supportRig){await trial(form,'idle',-1,true);await trial(form,'idle',1,true);continue;}
    await trial(form,'read',-1,false);await trial(form,'read',1,false);await trial(form,'idle',-1,false);
    // Only once: a previously completed body tap must not arrive in a new
    // life revision; a body double-click still opens exactly one chat.
    if(form==='chibi'){
      await sleep(2100);await h.posture('read');await h.preparePair('read',false);let before=trace();tap(item(-1).p);
      await h.posture('idle');await sleep(h.doubleClickMs+150);let after=trace();
      need(after.attempts===before.attempts&&after.attentionPulses===before.attentionPulses+1&&!h.previewActive(),'pending tap leaked across life revision');rows.push({form,case:'changed life',receipt:0,pulse:1,previewCleared:true});
      await h.preparePair('idle',false);const p=item(-1).p;before=trace();const ledgerBefore=await snap();tap(p);need(h.previewActive(),'double first release lacked preview');await sleep(75);tap(p);dbl(p);need(!h.previewActive(),'double retained body preview');
      const deadline=performance.now()+h.doubleClickMs+3000;while(trace().bubbleReceipts===before.bubbleReceipts&&performance.now()<deadline)await sleep(20);
      await sleep(h.doubleClickMs+100);after=trace();const ledgerAfter=await snap();
      need(after.bubbleRequests===before.bubbleRequests+1&&after.bubbleReceipts===before.bubbleReceipts+1&&after.attempts===before.attempts
        &&after.directedTouches===before.directedTouches&&after.attentionPulses===before.attentionPulses+1&&!h.previewActive()
        &&JSON.stringify(ledgerAfter.world_state.interactions)===JSON.stringify(ledgerBefore.world_state.interactions),'body double click affected touch');
      await h.closeBubble();rows.push({form,case:'double',chat:1,receipt:0,pulse:1,previewCleared:true});
    }
  }
  // Use only the current private renderer and matched quiet pose, never an OS screenshot.
  // Export to this named, private interaction route; do not overwrite an unrelated witness.
  if(images.length===2){
    const sheet=document.createElement('canvas');sheet.width=1040;sheet.height=820;
    const c=sheet.getContext('2d');c.fillStyle='#edf2f8';c.fillRect(0,0,1040,820);
    c.fillStyle='#162f4a';c.font='bold 23px sans-serif';c.fillText('Reading body tap: real visible release preview',14,30);
    c.font='14px sans-serif';c.fillText('Private WebView2 · matched quiet body versus actual early frame, before native touch attempt',14,53);
    images.forEach(({form,quietImage,earlyImage,ms},i)=>{
      const y=68+i*374;c.fillStyle='#162f4a';c.font='bold 15px sans-serif';
      c.fillText(form+' · matched quiet (old pending behavior)',14,y+18);c.fillText(form+' · actual preview +'+Math.round(ms)+' ms',526,y+18);
      for(const [x,im] of [[14,quietImage],[526,earlyImage]]){
        c.fillStyle='#f8fafc';c.fillRect(x,y+24,500,340);
        const scale=Math.min(500/im.width,340/im.height),w=im.width*scale,ht=im.height*scale;
        c.drawImage(im,x+(500-w)/2,y+24+(340-ht)/2,w,ht);
      }
    });
    const blob=await new Promise(ok=>sheet.toBlob(ok,'image/png'));need(blob&&blob.size<8000000,'invalid preview evidence');
    await h.invoke('desktop_pose_sheet',{kind:'body_attention',png:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  }
  const gl=h.canvas().getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
  return {scope:'private native real body taps and matched actual rig',rig:h.supportRig?'organic-y, established tail contact':'selected r18, no tail contact inferred',adapter:gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),rows};
}
