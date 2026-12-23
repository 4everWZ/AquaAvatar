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
 for(const form of ['chibi','mature']){
  await ready(form);h.trace();const start=await offer('first hand'),before=(await h.invoke('desktop_status')).chat;picture(form,0,'Offered',start.center);
  const receipt=await playUntilSpent();assert(receipt.revision===2&&receipt.spent&&!same(receipt.center,start.center)&&same(receipt.from,start.center),'invalid physical receipt');
  picture(form,1,'Hand contact',start.center);await h.poll();assert(h.state()?.revision===2,'native poll did not retain the receipt');
  assert((await h.invoke('desktop_status')).chat.messages.length===before.messages.length,'unexpected chat turn');
  const evidence=h.trace().find(e=>e.stage==='contact');assert(evidence,'receipt has no matching live rendered triangle');
  for(let j=0;j<15;j++){h.step();h.render();await sleep(16);}picture(form,2,'After contact',receipt.center);
  rows.push({form,case:'actual rendered touch',start,receipt,evidence});
  h.cancel();await sleep(50);await h.poll();await ready(form);h.trace();
  const alternate=await offer('second hand'),other=await playUntilSpent(),otherHit=h.trace().find(e=>e.stage==='contact');
  assert(otherHit&&otherHit.side!==evidence.side&&other.revision===2,'opposite reachable hand not used by repeated play');
  rows.push({form,case:'opposite visible hand',start:alternate,receipt:other,evidence:otherHit});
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
 if(h.saveSheet){const png=await new Promise(ok=>sheet.toBlob(ok,'image/png'));assert(png&&png.size<8_000_000,'invalid private witness sheet');await h.invoke('desktop_pose_sheet',{kind:'air_ball',png:Array.from(new Uint8Array(await png.arrayBuffer()))});}
 return {adapter:adapter(),scope:'real private WebView2 visible action buttons, main native Life lease and rendered hand witness; no OS pointer injection',rows};
}
