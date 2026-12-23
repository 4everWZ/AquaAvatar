// Private real WebView2: the ordinary DOM handlers, hit shader and native
// accepted desktop_touch are used. Only the matched quiet body is a fixture.
import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const need=(v,s)=>{if(!v)throw Error(s);},sleep=ms=>new Promise(r=>setTimeout(r,ms)),distance=(a,b)=>1000*Math.hypot(...a.map((x,i)=>x-b[i]));
export async function checkBodyAttention(h){
  const rows=[],snap=async()=>(await h.invoke('desktop_status')).chat,trace=()=>({...h.trace});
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
    if(posture==='read')need(start.activityPose.read>.95,'fixture has no held book');
    if(support)need(pair.before?.established,'fixture tail support was never established');
    const before=trace(),ledger=await snap();tap(hit.p);
    const early=trace();need(early.attempts===before.attempts&&early.reflections===before.reflections&&early.attentionPulses===before.attentionPulses,'directed body tap prematurely reflected/accounted');
    const deadline=performance.now()+h.doubleClickMs+2700;
    while(trace().attentionPulses===before.attentionPulses&&performance.now()<deadline)await sleep(10);
    const received=trace();need(received.attempts===before.attempts+1&&received.receipts===before.receipts+1&&received.accepted===before.accepted+1&&received.directedTouches===before.directedTouches+1&&received.attentionPulses===before.attentionPulses+1,'body receipt/cue not exactly once '+JSON.stringify(received));
    let head=0,raised=0,hand=0,seat=0,root=0,rootYaw=0,tailMatrix=0,verified=0,total=0,previous=performance.now(),last;const missing=[];
    const g=h.rig(),tailIds=g.nodes.flatMap((n,i)=>/^(Aqua_caudal_0[1-7]|J_Opt_C_FoxTail[1-5]_01|J_Opt_C_FoxTail5_end_01|Q fluke\.[LR]|Aqua_fluke\.[LR])$/.test(n.name)?[i]:[]);
    need(tailIds.length>=8,'fixture lacks actual caudal chain');
    const end=performance.now()+1750;
    for(let i=0;i<180&&performance.now()<end;i++){
      const now=performance.now(),d=i?Math.max(.001,Math.min(.05,(now-previous)/1000)):1/60;previous=now;
      const {pose:a,quiet:b,receipt}=pair.step(d),A=evaluatePoseWorldMatrices(g.nodes,a),B=evaluatePoseWorldMatrices(g.nodes,b),aa=getActivityAnchors(g.nodes,A,a),bb=getActivityAnchors(g.nodes,B,b);
      need(aa&&bb,'fixture hand/seat anchors missing');
      head=Math.max(head,(a.headYaw-b.headYaw)*side);raised=Math.max(raised,b.headPitch-a.headPitch);hand=Math.max(hand,...aa.hands.map((x,k)=>distance(x,bb.hands[k])));seat=Math.max(seat,distance(aa.seat,bb.seat));root=Math.max(root,distance(a.rootPosition,b.rootPosition));rootYaw=Math.max(rootYaw,Math.abs(a.rootYaw-b.rootYaw));
      tailMatrix=Math.max(tailMatrix,...tailIds.map(j=>Math.max(...A[j].map((x,k)=>Math.abs(x-B[j][k])))));
      need(JSON.stringify(a.activityPose)===JSON.stringify(b.activityPose)&&JSON.stringify(a.footContacts)===JSON.stringify(b.footContacts),'body attention replaced held action');
      if(support){need(a.tailSupport===true,'body tap cancelled established support');verified+=receipt?.established?1:0;if(!receipt?.established&&missing.length<4)missing.push({tick:total,age:receipt?.age,v:receipt?.verified,speed:receipt?.speed,hi:receipt?.minima,lo:receipt?.lowerMinima,dt:d});}
      total++;last=Math.abs(a.headYaw-b.headYaw);await sleep(16);
    }
    const after=trace(),world=await snap();
    need(head>2*Math.PI/180&&last<1.5*Math.PI/180,'no lateral attention and recovery '+JSON.stringify({head,last}));
    if(form==='mature'&&posture==='read')need(hit.cue.raisedFromBook&&raised>Math.PI/180&&raised<=12*Math.PI/180&&head<=12*Math.PI/180,'Mature did not lift from its own held book in the measured short range '+JSON.stringify({head,raised,cue:hit.cue}));
    else need(!hit.cue.raisedFromBook,'unrelated pose used the Mature book cue');
    need(hand<3&&seat<.02&&root<.02&&rootYaw<.001&&tailMatrix<1e-5,'held hand/seat/root or tail changed '+JSON.stringify({hand,seat,root,rootYaw,tailMatrix}));
    need(!support||verified===total,'established caudal support receipt lost '+JSON.stringify({form,side,verified,total,missing}));
    need(after.attentionPulses===received.attentionPulses&&after.reflections===before.reflections&&after.accepted===received.accepted,'body cue was renewed');
    need(JSON.stringify(world.world_state.interactions)===JSON.stringify([...ledger.world_state.interactions,'poke'].slice(-3))&&world.messages.length===ledger.messages.length,'body tap changed native ledger/chat unexpectedly');
    if(posture==='read'){const a=world.world_state.life.reading,b=ledger.world_state.life.reading;need(a&&b&&a.phase===b.phase&&JSON.stringify(a.book)===JSON.stringify(b.book),'book/reading data advanced from body touch');}
    rows.push({form,posture,side,actualPoint:hit.p,received:1,pulses:1,headDeg:head*180/Math.PI,finalDeg:last*180/Math.PI,raisedDeg:raised*180/Math.PI,handMm:hand,seatMm:seat,rootMm:root,tailMatrix,supportTicks:support?[verified,total]:null});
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
      need(after.attempts===before.attempts&&after.attentionPulses===before.attentionPulses,'pending tap leaked across life revision');rows.push({form,case:'changed life',receipt:0,pulse:0});
      await h.preparePair('idle',false);const p=item(-1).p;before=trace();tap(p);await sleep(75);tap(p);dbl(p);
      const deadline=performance.now()+h.doubleClickMs+3000;while(trace().bubbleReceipts===before.bubbleReceipts&&performance.now()<deadline)await sleep(20);
      await sleep(h.doubleClickMs+100);after=trace();need(after.bubbleRequests===before.bubbleRequests+1&&after.bubbleReceipts===before.bubbleReceipts+1&&after.attempts===before.attempts&&after.attentionPulses===before.attentionPulses,'body double click affected touch');await h.closeBubble();rows.push({form,case:'double',chat:1,receipt:0,pulse:0});
    }
  }
  const gl=h.canvas().getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
  return {scope:'private native real body taps and matched actual rig',rig:h.supportRig?'organic-y, established tail contact':'selected r18, no tail contact inferred',adapter:gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),rows};
}
