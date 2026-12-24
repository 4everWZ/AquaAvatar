const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const assert=(c,m)=>{if(!c)throw Error(m);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function checkAirBall(h){
 const rows=[];
 const adapter=()=>{const gl=document.querySelector('canvas').getContext('webgl2'),s=gl.getExtension('WEBGL_debug_renderer_info');return gl.getParameter(s?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);};
 const accessible=b=>{if(!b)return false;const r=b.getBoundingClientRect();return r.width>0&&r.height>0&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));};
 async function waitFor(f,label){const end=performance.now()+2400;while(!f()&&performance.now()<end)await sleep(12);assert(f(),label);}
 async function clickAction(name){
  const c=document.querySelector('canvas'),gl=c.getContext('webgl2'),w=c.width,ht=c.height,rgba=new Uint8Array(w*ht*4);
  h.render();gl.readPixels(0,0,w,ht,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  let point;for(let y=Math.floor(ht*.28);y<ht*.55&&!point;y+=8){for(let x=Math.floor(w*.24);x<w*.76;x+=6){if(rgba[4*((ht-1-y)*w+x)+3]>245){point=[(x+.5)/w,(y+.5)/ht];break;}}}
  assert(point,'no visible original canvas point for toolbar hover');await h.controls.probe(point);
  const trigger=document.querySelector('[data-action=actions]'),button=document.querySelector('[data-action='+name+']');
  await waitFor(()=>accessible(trigger),'action toolbar not physically reachable');
  if(name==='air-ball'){trigger.click();assert(accessible(button),'bubble action clipped or covered in native WebView');const label=h.active()?(h.state()?.spent?'收起浮泡':'把浮泡拨开'):'放个浮泡';assert(button.textContent===label,'stale visible action label');}
  else assert(accessible(button),'chat button clipped or covered in native WebView');
  button.click();
 }
 const sheet=document.createElement('canvas');sheet.width=1020;sheet.height=790;
 const ctx=sheet.getContext('2d');ctx.fillStyle='#eaf0f7';ctx.fillRect(0,0,sheet.width,sheet.height);
 const journeySheet=h.ownJourney?document.createElement('canvas'):null;
 const jc=journeySheet?.getContext('2d');
 if(journeySheet){
  journeySheet.width=1260;journeySheet.height=1000;
  jc.fillStyle='#eaf0f7';jc.fillRect(0,0,1260,1000);
  jc.fillStyle='#152b45';jc.font='bold 29px sans-serif';jc.fillText('Aqua · A real autonomous hand-play journey',18,36);
  jc.font='15px sans-serif';jc.fillText('Private daylight verification · actual elapsed waiting, native HWND arrival and visible hand receipt',18,61);
 }
 function cloneVisible(c){
  const copy=document.createElement('canvas');copy.width=c.width;copy.height=c.height;
  copy.getContext('2d').drawImage(c,0,0);
  // An empty/compositor-cleared canvas is not evidence. This tiny read is
  // solely a check on the recorded pixels, not a synthetic render.
  const sample=document.createElement('canvas');sample.width=32;sample.height=26;
  const sc=sample.getContext('2d');sc.drawImage(copy,0,0,32,26);
  assert(sc.getImageData(0,0,32,26).data.some((v,i)=>i%4===3&&v>0),'empty private canvas capture');
  return copy;
 }
 function journeyPicture(form,walk,placed,contact,recorded,start,at,hit,elapsed){
  assert(jc&&walk?.canvas&&placed&&contact?.canvas&&contact.uv,'missing real journey image');
  const y=form==='chibi'?79:537,cardW=404,cardH=330,xs=[18,428,838];
  jc.fillStyle='#152b45';jc.font='bold 21px sans-serif';jc.fillText(form==='chibi'?'Chibi':'Mature',18,y+23);
  const labels=['01 / Walking','02 / Own bubble offered','03 / Visible hand contact'];
  for(let i=0;i<3;i++){
   const x=xs[i],im=[walk.canvas,placed,contact.canvas][i];
   jc.fillStyle='#f8fafc';jc.fillRect(x,y+35,cardW,cardH);
   jc.fillStyle='#263f59';jc.font='bold 17px sans-serif';jc.fillText(labels[i],x+10,y+57);
   const scale=Math.min(cardW/im.width,(cardH-28)/im.height),w=im.width*scale,ht=im.height*scale;
   jc.drawImage(im,x+(cardW-w)/2,y+65,w,ht);
  }
  // Inset is an explicitly labelled crop of the exact submitted frame, never
  // a second pose or a repeat of a requested motion.
  const im=contact.canvas,uv=contact.uv,cw=im.width*.26,ch=im.height*.23;
  const sx=Math.max(0,Math.min(im.width-cw,uv[0]*im.width-cw/2));
  const sy=Math.max(0,Math.min(im.height-ch,uv[1]*im.height-ch/2));
  const iz=uv[0]>.5?xs[2]+7:xs[2]+cardW-152,iy=y+273;
  jc.fillStyle='#d9e4f1';jc.fillRect(iz,iy,145,87);
  jc.drawImage(im,sx,sy,cw,ch,iz+3,iy+3,139,64);
  jc.fillStyle='#263f59';jc.font='12px sans-serif';jc.fillText('Same frame, detail crop',iz+5,iy+81);
  const fmt=n=>Number(n).toFixed(3);
  jc.fillStyle='#263f59';jc.font='14px sans-serif';
  jc.fillText('Measured HWND x (normalized workspace)',18,y+389);
  const left=18,width=760,lineY=y+414;
  jc.strokeStyle='#8a9daf';jc.lineWidth=1;jc.beginPath();jc.moveTo(left,lineY);jc.lineTo(left+width,lineY);jc.stroke();
  jc.strokeStyle='#277b9a';jc.lineWidth=3;jc.beginPath();jc.moveTo(left+start[0]*width,lineY);jc.lineTo(left+at[0]*width,lineY);jc.stroke();
  for(const [p,col] of [[start,'#50667e'],[walk.anchor,'#ee9e3c'],[at,'#277b9a']]){
   jc.fillStyle=col;jc.beginPath();jc.arc(left+p[0]*width,lineY,5,0,2*Math.PI);jc.fill();
  }
  jc.fillStyle='#263f59';jc.font='13px sans-serif';
  jc.fillText(`Start ${fmt(start[0])} → walking ${fmt(walk.anchor[0])} → arrived ${fmt(at[0])}   |   Δx ${fmt(Math.abs(at[0]-start[0]))}`,18,y+438);
  jc.fillText(`Actual y: ${fmt(recorded.point[1])} · elapsed ${elapsed.toFixed(1)} s`,18,y+454);
  jc.fillStyle='#263f59';jc.font='bold 15px sans-serif';
  jc.fillText(`Native receipt r2 · ${Math.round(hit.ms)} ms after offer`,838,y+389);
  jc.font='14px sans-serif';jc.fillText(`${hit.visiblePixels} visible contact samples · hand ${hit.side}`,838,y+413);
  jc.fillText('No extra chat turns',838,y+438);
 }
 function picture(form,col,caption,point){
  h.render();const c=document.querySelector('canvas'),uv=h.project(point),x=340*col,y=form==='chibi'?0:395;assert(uv,'floating toy not projectable');
  const px=Math.max(0,Math.min(c.width*.7,uv[0]*c.width-c.width*.15)),py=Math.max(0,Math.min(c.height*.77,uv[1]*c.height-c.height*.115));
  ctx.fillStyle='#1e3248';ctx.font='bold 15px sans-serif';ctx.fillText((form==='chibi'?'Chibi':'Mature')+'  /  '+caption,x+9,y+22);
  ctx.drawImage(c,x+3,y+28,334,271);
  for(const [left,color] of [[x+3,'#f1f5fb'],[x+171,'#25374c']]){ctx.fillStyle=color;ctx.fillRect(left,y+300,166,88);ctx.drawImage(c,px,py,c.width*.30,c.height*.23,left+8,y+300,148,88);}
 }
 async function ready(form){
  if(h.form?.()!==form)await h.switchForm(form);
  await h.invoke('window_location',{target:[.5,1],stroll:null});await h.nav.sync();
  await h.posture('idle');await h.poll();
  for(let i=0;i<180;i++)h.step();h.render();
  assert(!h.active(),'previous lease still active');
  assert(h.frame().locomotion==='ground'&&Math.hypot(...h.frame().rootVelocity)<.03,form+' did not settle into a real grounded idle '+JSON.stringify({actual:h.nav.measured(),root:h.frame().rootPosition,locomotion:h.frame().locomotion,velocity:h.frame().rootVelocity}));
 }
 async function offer(scenario){
  await clickAction('air-ball');
  try {await waitFor(()=>h.active(),'no proposal/lease');}
  catch(error){
   const status=await h.invoke('desktop_status'),life=status.chat?.world_state?.life,n=document.querySelector('#notice')?.textContent;
   throw Error(h.form()+' '+scenario+': '+String(error)+'; '+JSON.stringify({notice:n,local:h.offerStatus(),life:{posture:life?.posture,revision:life?.revision,energy:life?.energy}}));
  }
  const start=h.state();assert(start.revision===1&&!start.spent,'native offer invalid');
  h.render();return start;
 }
 async function playUntilSpent(){
  const start=performance.now(),until=start+1900,ticks=[];
  while(performance.now()<until){const begin=performance.now();h.step();h.render();const drawn=performance.now();await sleep(16);const end=performance.now();ticks.push([Math.round(begin-start),Math.round(drawn-begin),Math.round(end-drawn)]);const r=h.state();if(r?.spent)return r;}
  const events=h.trace(),compact=events.length>12?[events[0],events[Math.floor(events.length/3)],events[Math.floor(events.length*2/3)],...events.slice(-6)]:events;throw Error('visible hand contact did not produce one native receipt '+JSON.stringify({samples:events.length,compact,state:h.state(),hidden:document.hidden,adapter:adapter(),notice:document.querySelector('#notice')?.textContent,cadence:ticks.slice(-5)}));
 }
 async function ownJourney(form,ownerLease,before){
  // Daylight, the selector's random epoch and the pointer sample are registered.
  // Time, ordinary offline policy, real HWND arrival and hand contact run normally.
  const started=performance.now(),limit=started+128000,t0=await h.invoke('window_location',{target:null});
  const counter=before.messages.length;let motion=null,arrival=null,latest=null,offered=null,lastPoll=0,lastFrame=started,demonstrationFaded=false;const opportunities=[];
  let walkImage=null,placedImage=null,contactImage=null;
  h.captureContact?.((request,canvas,uv)=>{
   // Executed at the verified winner frame, before native Contact is awaited.
   // Accept it later only if this exact lease and triangle receive the receipt.
   contactImage={canvas:cloneVisible(canvas),uv:uv&&[...uv],request:{...request}};
  });
  assert(t0?.[1]>=.998,'native starting location is not on the floor: '+JSON.stringify(t0));
  const initialRoute = await h.controls.probe(null); // known pointer outside Aqua
  assert(initialRoute===true && h.privatePointerOutside(),'no confirmed outside-pointer pass-through before private outing');
  h.trace();
  while(performance.now()<limit&&!offered){
   const time=performance.now();let dt=Math.min(.1,(time-lastFrame)/1000);lastFrame=time;
   while(dt>.0001){const d=Math.min(dt,1/60);h.step(d);dt-=d;}
   // Driving the actual controller/host matters here: never feed its target back as arrival.
   h.render();
   // Read the preceding accepted position from the real navigation adapter (its
   // last native HWND response). Copy this canvas synchronously, before the next
   // host move/compositor task can clear the visible WebGL drawing buffer.
   if(motion&&h.nav.moving()){
    const actual=h.nav.measured(),f=h.frame(),span=motion.to[0]-motion.from[0];
    const progress=actual&&Math.abs(span)>.04?(actual[0]-motion.from[0])/span:-1;
    const swing=Math.abs(f.legSwingL-f.legSwingR),speed=Math.hypot(...f.rootVelocity);
    if(actual&&progress>.16&&progress<.84&&Math.abs(actual[0]-motion.from[0])>.012
       &&f.locomotion==='ground'&&speed>.025&&(!walkImage||swing>walkImage.swing+.04)){
     walkImage={canvas:cloneVisible(document.querySelector('canvas')),anchor:[...actual],swing,speed,legSwingL:f.legSwingL,legSwingR:f.legSwingR,progress};
    }
   }
   const ended=await h.followTravel();if(ended)arrival=ended;
   if(!h.active())demonstrationFaded=true;
   if(time-lastPoll>900){lastPoll=time;const life=await h.poll();if(life){latest=life;
    if(life.motion){assert(life.toys==null&&life.motion_source==='offline','owner/pearl/model route was substituted for an autonomous offline stroll');if(!motion){motion={from:t0,to:life.motion.point,revision:life.revision};assert(motion.to[1]===1,'registered outing chose an unsupported destination '+JSON.stringify({form,t0,initialRoute,motion}));}else{assert(same(life.motion.point,motion.to),'the verified outing changed destination before earning a toy');}}
   }}
   opportunities.push(...h.trace().filter(e=>e.stage==='private opportunity'));
   const miss=opportunities.find(e=>e.result!=='placed');
   if(miss)throw Error('valid invitation had no grounded visible hand reach '+JSON.stringify({form,from:t0,motion,arrivalRevision:arrival?.revision,miss}));
   const b=h.state();
   if(b&&b.lease!==ownerLease){assert(demonstrationFaded&&motion&&arrival,'hand toy placed without a prior real walk and arrival');offered=b;
    h.render();placedImage=cloneVisible(document.querySelector('canvas'));break;}
   await sleep(motion?16:40);
  }
  if(!offered)throw Error('self-play did not produce a fresh local hand toy '+JSON.stringify({form,t0,initialRoute:initialRoute??null,demonstrationFaded,motion,arrival,life:latest&&{posture:latest.posture,energy:latest.energy,revision:latest.revision,decision:latest.last_decision,recent:latest.recent_motion.slice(-1)},opportunities,events:h.trace().slice(-6)}));
  const recorded=arrival.recent_motion.at(-1),at=await h.invoke('window_location',{target:null}),delta=Math.hypot(at[0]-t0[0],at[1]-t0[1]);
  assert(recorded?.outcome==='arrived'&&same(recorded.target,motion.to)&&recorded.point?.[1]>=.998&&delta>.04&&Math.hypot(at[0]-recorded.point[0],at[1]-recorded.point[1])<=.002,'no independently measured HWND arrival');
  const spent=await playUntilSpent(),ev=h.trace(),hit=ev.find(e=>e.stage==='contact');
  h.captureContact?.(null);
  assert(opportunities.some(e=>e.result==='placed')&&hit&&spent.revision===2&&spent.lease===offered.lease,'own return did not use the same visible hand pipeline');
  assert(walkImage&&placedImage&&contactImage&&contactImage.request.lease===spent.lease&&contactImage.request.revision===1
      &&contactImage.request.mesh===hit.mesh&&contactImage.request.primitive===hit.primitive&&contactImage.request.triangle===hit.triangle
      &&hit.visiblePixels>0&&walkImage.swing>.015,'missing matched real mid-walk or accepted contact capture');
  const elapsed=Math.round((performance.now()-started)/100)/10;
  journeyPicture(form,walkImage,placedImage,contactImage,recorded,t0,at,hit,elapsed);
  const after=(await h.invoke('desktop_status')).chat;assert(after.messages.length===counter,'autonomous play wrote into the conversation');
  rows.push({form,case:'spontaneous hand play after real walk',input:'cursor leaves own isolated window after an explicit, visibly completed demonstration',source:'offline',durationSec:elapsed,ownerLease,ownLease:spent.lease,actualWindowTravel:delta,arrival:recorded,contact:hit,chatTurnsAdded:after.messages.length-counter,
   journeyPictures:{from:t0,walking:walkImage.anchor,duringLocomotion:'ground',legSwing:[walkImage.legSwingL,walkImage.legSwingR],speed:walkImage.speed,progress:walkImage.progress,offeredAt:at,receiptLease:contactImage.request.lease,receiptTriangle:contactImage.request.triangle,receiptProjected:contactImage.uv}});
 }
 for(const form of ['chibi','mature']){
  await ready(form);const freeArmAtOffer=h.frame()?.emptyHandLayout===1;h.trace();const start=await offer('first hand'),before=(await h.invoke('desktop_status')).chat;picture(form,0,'Offered',start.center);
  const receipt=await playUntilSpent();assert(receipt.revision===2&&receipt.spent&&!same(receipt.center,start.center)&&same(receipt.from,start.center),'invalid physical receipt');
  picture(form,1,'Hand contact',start.center);await h.poll();assert(h.state()?.revision===2,'native poll did not retain the receipt');
  assert((await h.invoke('desktop_status')).chat.messages.length===before.messages.length,'unexpected chat turn');
  const evidence=h.trace().find(e=>e.stage==='contact');assert(evidence,'receipt has no matching live rendered triangle');
  for(let j=0;j<15;j++){h.step();h.render();await sleep(16);}picture(form,2,'After contact',receipt.center);
  rows.push({form,case:'actual rendered touch',freeArmAtOffer,start,receipt,evidence});
  h.cancel();await sleep(50);await h.poll();await ready(form);h.trace();
  const alternate=await offer('second hand'),other=await playUntilSpent(),otherHit=h.trace().find(e=>e.stage==='contact');
  assert(otherHit&&otherHit.side!==evidence.side&&other.revision===2,'opposite reachable hand not used by repeated play');
  rows.push({form,case:'opposite visible hand',start:alternate,receipt:other,evidence:otherHit});
  if(h.ownJourney)await ownJourney(form,other.lease,before);
  h.cancel();await sleep(50);await h.poll();await ready(form);
  const old=await offer('owner nudge');await clickAction('air-ball');await waitFor(()=>h.state()?.spent,'native owner nudge timed out');const nudged=h.state();assert(nudged?.revision===2&&nudged.spent,'owner nudge missing');
  for(let i=0;i<24;i++){h.step();h.render();await sleep(16);}
  assert(h.state()?.revision===2&&same(h.state().center,nudged.center),'stale reach after user nudge');
  rows.push({form,case:'owner nudge',old,nudged});h.cancel();await sleep(50);await h.poll();
  await ready(form);await offer('open chat');const beforeLock=h.offerStatus().locked;await clickAction('chat');await waitFor(()=>!h.active(),'chat did not revoke local interaction');await h.close();await h.poll();assert(h.offerStatus().locked===beforeLock,'opening the conversation changed the owner lock');
  rows.push({form,case:'chat cancellation',active:h.active()});
  await ready(form);const delayed=await offer('late frame');await sleep(2050);h.step();h.render();await h.poll();assert(!h.active(),'late presentation revived an expired reach');
  assert(!(h.trace().some(e=>e.stage==='contact')),'delayed frame invented a surface receipt');rows.push({form,case:'expired display frame',lease:delayed.lease,active:false});
 }
 if(h.saveSheet){const png=await new Promise(ok=>(journeySheet??sheet).toBlob(ok,'image/png'));assert(png&&png.size<8_000_000,'invalid private witness sheet');await h.invoke('desktop_pose_sheet',{kind:'air_ball',png:Array.from(new Uint8Array(await png.arrayBuffer()))});}
 return {adapter:adapter(),scope:'real private WebView2 visible action buttons, main native Life lease and rendered hand witness; no OS pointer injection',rows};
}
