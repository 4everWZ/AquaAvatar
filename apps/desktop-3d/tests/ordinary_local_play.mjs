import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {writeExclusive} from './owned_capture_transport.mjs';

export const MATURE_READING_STAGES=['stand','gift-book','read-book','stop-book','resume-book'];
export const PLAY_STAGES=['gift-book','read-book','stop-book','resume-book','stand','offer-beads','beads-arrived','beads-away','bubble-natural','bubble-cancel'];
const delay=ms=>new Promise(ok=>setTimeout(ok,ms));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const near=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===2&&b.length===2&&Math.hypot(a[0]-b[0],a[1]-b[1])<=.02;
const K='__aquaOrdinaryPlayWitness';
export function readingEvidence(start,later,stopped,resumed) {
 const a=start?.reading,b=later?.reading,c=stopped?.reading,d=resumed?.reading;
 const key=a?.book?.key;
 const stable=!!key&&[b,c,d].every(r=>same(r?.book?.key,key));
 const before=a?.book?.bookmark, after=b?.book?.bookmark;
 const advanced=stable&&after&&(after.through>before.through||after.through===before.through&&after.offset>before.offset);
 return {sameBook:stable,readingPhase:b?.phase??null,stopPhase:c?.phase??null,resumePhase:d?.phase??null,
   advanced:!!advanced,retained:stable&&same(after,c.book.bookmark)&&same(after,d.book.bookmark),
   preparationConfirmed:stable&&b.phase==='reading'&&['paused','shelved'].includes(c.phase)&&d.phase==='reading',
   progressConfirmed:!!advanced&&b.phase==='reading'&&['paused','shelved'].includes(c.phase)&&d.phase==='reading'};
}
export function beadVisible(row,id) {
 return !!row?.hit&&row?.id===id&&row.rgba?.length===4&&row.rgba[3]>220&&(id==='pearl'?row.rgba[2]>row.rgba[0]:id==='coral'&&row.rgba[0]>row.rgba[2]);
}
export function bubbleEvidence(rows,pops,phase) {
 const active=rows.find(r=>r.phase==='floating'&&r.ball?.radius>0&&r.ball.uv?.every(v=>v>=0&&v<=1)&&r.png);
 const cleared=rows.find(r=>active&&r.at>active.at&&r.form===active.form&&r.modelEpoch===active.modelEpoch&&r.digest===active.digest&&r.phase==='idle'&&!r.ball);
 return {submittedVisibleSphere:!!active,cleared:!!cleared,burst:rows.some(r=>r.phase==='burst'&&r.ball?.radius>0),
  actualMaterialPop:pops.some(p=>Number.isSafeInteger(p.triangle)&&p.triangle>=0&&p.point?.length===3),
  outcome:phase==='cancel'?'owner-cancel-requested':pops.length?'material-pop':'no-observed-material-pop'};
}

 const settledAfterClear=s=>{
  const first=s.find(r=>r.phase==='floating'&&r.png&&r.ball);
  return !!first&&s.some(r=>r.at>first.at&&r.phase==='idle'&&!r.ball&&r.form===first.form&&r.modelEpoch===first.modelEpoch&&r.digest===first.digest&&r.locomotion==='ground'&&!r.navMoving&&r.feet?.L?.planted===true&&r.feet?.R?.planted===true&&r.speed<.015);
 };

// The release gate consumes the ordinary Q raw rows, not a content-progress
// or pop claim. Compatibility replay supports the earlier genuine Q receipt
// which predates the additional explicit plan receipt fields.
export function ordinaryLocalPlayGate(rows) {
 const by=Object.fromEntries((rows??[]).map(r=>[r.name,r]));
 const read=by['read-book'],stop=by['stop-book'],resume=by['resume-book'],stand=by.stand;
 const preparation=readingEvidence(read?.initial,read?.later,stop?.life,resume?.resumedAfterDraw);
 const base=read?.draw?.samples?.[0],stages=[read,stop,resume,stand];
 const owner=r=>!!base&&r.confirmed===true&&r.form==='chibi'&&r.modelEpoch===base.modelEpoch&&Number.isSafeInteger(r.modelEpoch)&&r.modelEpoch>0&&typeof r.digest==='string'&&r.digest.length>0&&r.digest===base.digest;
 const ground=r=>owner(r)&&r.locomotion==='ground'&&!r.navMoving;
 const stable=r=>ground(r)&&Number.isFinite(r.speed)&&r.speed<.015&&r.root?.length===3&&base.root?.length===3&&Math.abs(r.root[1])<=.002&&Math.hypot(r.root[0]-base.root[0],r.root[2]-base.root[2])<=.001&&
  Array.isArray(r.nav)&&Array.isArray(base.nav)&&Math.hypot(r.nav[0]-base.nav[0],r.nav[1]-base.nav[1])<=.001&&['L','R'].every(k=>{const a=base.feet?.[k],b=r.feet?.[k];return a&&b?.planted===true&&Math.abs(b.y)<.001&&Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=.001;})&&
  (r.receiptSame===undefined||r.receiptSame===true&&r.planModelEpoch===r.modelEpoch&&r.planSupport==='feet'&&r.planStatus==='selected');
 const support=stages.every((s,i)=>s?.draw?.samples?.length>0&&s.draw.samples.some(r=>r.png)&&s.draw.samples.every(r=>stable(r)&&(i===0||i===2?r.book==='book'&&r.read>.95:r.book===null&&r.read<.05)));
 const offered=by['offer-beads']?.life,arrived=by['beads-arrived'],away=by['beads-away']?.removed;
 const visit=arrived?.life?.toys,material=arrived?.beadEvidence?.materialPixels;
 const beads=!!(offered?.toys?.initiator==='owner'&&offered.toys.beads?.length===2&&visit?.phase==='beside'&&!arrived.life.motion&&same(visit.beads,offered.toys.beads)&&arrived.last?.outcome==='arrived'&&near(arrived.last.point,arrived.at)&&near(arrived.last.point,arrived.last.target)&&near(arrived.last.target,offered.motion?.point)&&
  ['pearl','coral'].every(id=>beadVisible(material?.[id],id))&&beadVisible(arrived.pixels?.find(p=>p.id===visit.target),visit.target)&&away?.hidden===true&&away.count===0&&!away.life?.toys&&!away.life?.motion);
 const bubble=(stage,cancel)=>{
  const s=stage?.draw?.samples??[],p=stage?.draw?.pops??[],w=bubbleEvidence(s,p,cancel?'cancel':'natural'),first=s.find(r=>r.phase==='floating'&&r.png&&r.ball),clear=s.find(r=>first&&r.at>first.at&&r.phase==='idle'&&!r.ball),stop=stage?.draw?.stop;
  // The actual settled visit can contain a legitimate neutral-foot replant.
  // Its native position stays fixed; do not mistake it for an airborne move.
  return !!(w.submittedVisibleSphere&&w.cleared&&s.every(r=>ground(r)&&['L','R'].some(k=>r.feet?.[k]?.planted===true)&&Array.isArray(r.nav)&&Array.isArray(arrived?.at)&&Math.hypot(r.nav[0]-arrived.at[0],r.nav[1]-arrived.at[1])<=.001)&&settledAfterClear(s)&&Array.isArray(stage.draw.gaps)&&stage.draw.gaps.length===0&&
   (cancel?stage.cancel?.label==='收起泡泡'&&stop&&stop.at>=first?.at&&stop.at<=clear?.at&&['floating','burst'].includes(stop.phase)&&stage.launch2?.label==='吹个泡泡':stage.launch?.label==='吹个泡泡'));
 };
 const bubbleNatural=bubble(by['bubble-natural'],false),bubbleCancel=bubble(by['bubble-cancel'],true);
 const gift=by['gift-book'],giftConfirmed=gift?.syntheticTextOnly===true&&typeof gift.title==='string'&&gift.title.length>0&&gift.shelf?.text?.includes(gift.title);
 return {passed:!!(giftConfirmed&&preparation.preparationConfirmed&&preparation.retained&&support&&beads&&bubbleNatural&&bubbleCancel),giftConfirmed:!!giftConfirmed,readingPreparation:preparation.preparationConfirmed&&preparation.retained,support,beads,bubbleNatural,bubbleCancel};
}

// Same non-pausing, false-condition source logpoint technique as existing ordinary
// walk/wake and fluke-bubble-ordinary. Only the private observer stores results.
// Never calls render, step, cursor, contact, or any life/action setter.
async function createWitness(main,transport,out,readingOnly=false) {
 const call=transport.call,Kj=JSON.stringify(K),bps=[];
 await main.evaluate('window['+Kj+']={stage:null,samples:[],pops:[],gaps:[],stop:null,images:{},last:null,anchor:null,support:null}');
 await call('Debugger.enable');
 const watch=async(rel,marker,body)=>{
   const source=(await fs.readFile(new URL(rel,import.meta.url),'utf8')).replace(/\r\n/g,'\n'),n=source.indexOf(marker);
   assert.ok(n>=0&&source.indexOf(marker,n+1)<0,'unique ordinary draw boundary');
   const lineNumber=source.slice(0,n).split('\n').length-1;
   const condition='(()=>{const o=window['+Kj+'];if(!o?.stage)return false;'+body+';return false})()';
   new Function('return '+condition);
   const res=await call('Debugger.setBreakpointByUrl',{urlRegex:rel.split('/').at(-1).replace('.mjs','[.]mjs')+'$',lineNumber,condition});
   bps.push(res.breakpointId);assert.equal(res.locations.length,1);
   const loc=res.locations[0],loaded=await call('Debugger.getScriptSource',{scriptId:loc.scriptId});
   assert.ok(loaded.scriptSource.split(/\r?\n/)[loc.lineNumber]?.includes(marker),'actual loaded source boundary drift');
 };
 const close=async()=>{for(const breakpointId of bps)await call('Debugger.removeBreakpoint',{breakpointId});await call('Debugger.disable');};
 try{
 await watch('../src/desktop.mjs','if(drew===true&&view===renderer&&canvas.isConnected&&floorSitOwner.needsRestoredDraw())',
  'if(drew===true&&view===renderer&&canvas.isConnected&&displayPose===frame&&!loading&&!editing&&active()){'+
  'const r=view.activityDrawReceipt(displayPose),plan=displayPose.activityPlan,phase=flukeBubble.phase(),b=flukeBubble.view(),read=displayPose.activityPose?.read??0,t=performance.now(),book=r?.plan===plan?r.object:null;'+
  'const desired=o.stage.startsWith("bubble")?(phase==="floating"||phase==="burst"||phase==="idle"):o.stage==="stand"||o.stage==="stop-book"?r?.plan===plan&&book===null&&read<.05&&currentLife==="idle"&&displayPose.locomotion==="ground"&&!nav.moving()&&Math.hypot(...displayPose.rootVelocity)<.015:book==="book"&&read>.95;'+
  (readingOnly?
   'const feet=displayPose.footContacts,root=displayPose.rootPosition,n=nav.measured(),digest=walking.modelDigest(form);'+
   'const stable=form==="mature"&&walking.ordinary&&!!digest&&displayPose.locomotion==="ground"&&!nav.moving()&&Math.abs(root[1])<=.002&&Math.hypot(...displayPose.rootVelocity)<.015&&["L","R"].every(k=>feet?.[k]?.planted===true&&Math.abs(feet[k].y)<.001);'+
   'if(!o.anchor&&desired&&stable&&o.stage==="stand"){o.anchor={form,modelEpoch:deskModelEpoch,digest,root:root.slice(),feet:JSON.parse(JSON.stringify(feet)),nav:n.slice()};}'+
   'if(o.anchor){const a=o.anchor,s=o.support,d=Math.hypot(root[0]-a.root[0],root[2]-a.root[2]),foot=Math.max(...["L","R"].map(k=>feet?.[k]?Math.hypot(feet[k].x-a.feet[k].x,feet[k].y-a.feet[k].y,feet[k].z-a.feet[k].z):Infinity)),nd=Math.hypot(n[0]-a.nav[0],n[1]-a.nav[1]);s.count++;s.maxRootXZ=Math.max(s.maxRootXZ,d);s.maxFoot=Math.max(s.maxFoot,foot);s.maxNav=Math.max(s.maxNav,nd);s.maxRootY=Math.max(s.maxRootY,Math.abs(root[1]));if(!stable||form!==a.form||deskModelEpoch!==a.modelEpoch||digest!==a.digest||d>.001||foot>.001||nd>.001)s.invalid++;}if(!o.anchor||!stable)return false;'
   :'')+
  'if(desired&&o.samples.length<64&&(!o.last||o.last.phase!==phase||o.last.book!==book||t-o.last.at>140)){const uv=b?view.projectPoint(b.center):null;'+
  'const row={stage:o.stage,at:t,body:displayPose.timestampMs,form,modelEpoch:deskModelEpoch,digest:walking.modelDigest(form),raster:[canvas.width,canvas.height],confirmed:true,phase,book,read,planRevision:plan?.revision,planModelEpoch:plan?.modelEpoch,planSupport:plan?.support,planStatus:plan?.status,receiptSame:r?.plan===plan,life:currentLife,posture:currentPosture,locomotion:displayPose.locomotion,root:displayPose.rootPosition,feet:displayPose.footContacts,navMoving:nav.moving(),speed:Math.hypot(...displayPose.rootVelocity),ball:b&&{center:b.center.slice(),radius:b.radius,uv},nav:nav.measured()};'+
  'const label=o.stage+(o.stage.startsWith("bubble")?"-"+phase:"")+"-canvas";'+
  'if(!o.images[label]&&(!o.stage.startsWith("bubble")||phase==="burst"||phase==="floating"&&uv?.every(v=>v>=0&&v<=1))){const a=performance.now(),png=canvas.toDataURL("image/png");if(png.startsWith("data:image/png;base64,")&&png.length<16000000){o.images[label]=png.slice(22);row.png=label+".png";}row.encodeMs=performance.now()-a;}'+
  'o.samples.push(row);o.last=row;}}');
 if(!readingOnly){await watch('../src/fluke_bubble.mjs','return engine.noteFlukePop();','if(o.stage.startsWith("bubble")&&o.pops.length<4)o.pops.push({at:performance.now(),triangle:hit.triangle,point:hit.point.slice(),center:event.center.slice(),radius:event.radius,travel:event.travel});');
 await watch('../src/fluke_bubble.mjs','if(owned>.15){bubble.clear();return stepBody(Math.min(.05,seconds));}', 'if(o.stage.startsWith("bubble")&&owned>.15&&o.gaps.length<4)o.gaps.push({at:performance.now(),owned,bodySeconds:seconds});');
 await watch('../src/desktop.mjs',"if(flukeBubble.phase()!=='idle'){clearBubble();return;}",'if(o.stage==="bubble-cancel"&&flukeBubble.phase()!=="idle")o.stop={at:performance.now(),phase:flukeBubble.phase()};');}
 }catch(error){await close().catch(()=>{});throw error;}
 return {
   arm:stage=>main.evaluate('(()=>{const o=window['+Kj+'];o.stage='+JSON.stringify(stage)+';o.samples=[];o.pops=[];o.gaps=[];o.stop=null;o.last=null;o.support={count:0,invalid:0,maxRootXZ:0,maxFoot:0,maxNav:0,maxRootY:0};return true})()'),
   read:()=>main.evaluate('(()=>{const o=window['+Kj+'];return {samples:o.samples,pops:o.pops,gaps:o.gaps,stop:o.stop,anchor:o.anchor,support:o.support}})()'),
   async save(stage){
    await main.evaluate('window['+Kj+'].stage=null');const state=await this.read();
    const files=[];
    for(const r of state.samples.filter(r=>r.png)){
     const key=r.png.slice(0,-4);assert.ok(key.startsWith(stage)&&/^[a-z-]+$/.test(key));
     const expr='window['+Kj+'].images['+JSON.stringify(key)+']';
     const len=await main.evaluate(expr+'.length');assert.ok(Number.isInteger(len)&&len<=16000000&&len>500);
     const chunks=[];for(let i=0;i<len;i+=48*1024)chunks.push(await main.evaluate(expr+'.slice('+i+','+(i+48*1024)+')'));
     const bytes=Buffer.from(chunks.join(''),'base64');assert.equal(bytes.readUInt32BE(0),0x89504e47);assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],r.raster);
     await writeExclusive(path.join(out,r.png),bytes);files.push({file:r.png,bytes:bytes.length,width:r.raster[0],height:r.raster[1],at:r.at,body:r.body,modelEpoch:r.modelEpoch});
     await main.evaluate('delete '+expr);
    }
    return {...state,files};
   },close,
 };
}

export function readingFeetEvidence(draws) {
 const anchor=draws[0]?.anchor;
 const valid=!!anchor&&draws.length===4&&draws.every(d=>same(d.anchor,anchor)&&d.support?.count>0&&d.support.invalid===0&&d.support.maxRootXZ<=.001&&d.support.maxFoot<=.001&&d.support.maxNav<=.001&&d.support.maxRootY<=.002&&d.samples?.length>0&&d.samples.every(r=>r.confirmed===true&&r.form==='mature'&&r.modelEpoch===anchor.modelEpoch&&r.digest===anchor.digest&&r.planModelEpoch===anchor.modelEpoch&&r.receiptSame===true&&r.planSupport==='feet'&&r.planStatus==='selected'&&r.locomotion==='ground'&&!r.navMoving&&['L','R'].every(k=>r.feet?.[k]?.planted===true&&Math.abs(r.feet[k].y)<.001)));
 return {passed:valid,anchor,draws:draws.map(d=>d.support)};
}

export function ordinaryMenu(main){
 // Hidden ancestor on non-input NT desktop is a known limitation; use only
 // the real handler if the normal hover-controlled dock cannot be exposed.
 // Visible route uses trusted Chromium click only. No CSS or native cursor changes.
 return async(selector,label)=>{
   const eventKey='__aquaOrdinaryMenuEvent';
   const read=()=>main.evaluate('(()=>{const a=document.querySelector("[data-action=actions]"),b=document.querySelector('+JSON.stringify(selector)+');return {dockHidden:document.querySelector(".pet-dock").hidden,submenuHidden:document.querySelector("#actions").hidden,label:b?.textContent?.trim(),disabled:b?.disabled,triggerVisible:a.getBoundingClientRect().width>0}})()');
   const pre=await read();assert.equal(pre.label,label);assert.equal(pre.disabled,false);
   await main.evaluate('(()=>{const b=document.querySelector('+JSON.stringify(selector)+');window['+JSON.stringify(eventKey)+']=null;const listener=e=>{if(e.target===b){window['+JSON.stringify(eventKey)+']={at:performance.now(),trusted:e.isTrusted,label:b.textContent.trim(),dockHidden:document.querySelector(".pet-dock").hidden,submenuHidden:document.querySelector("#actions").hidden,box:[b.getBoundingClientRect().width,b.getBoundingClientRect().height]};document.removeEventListener("click",listener,true)}};document.addEventListener("click",listener,true)})()');
   if(pre.triggerVisible&&!pre.dockHidden){if(pre.submenuHidden)await main.click('[data-action=actions]');await main.click(selector);}
   else await main.evaluate('(()=>{const a=document.querySelector("[data-action=actions]"),s=document.querySelector("#actions"),b=document.querySelector('+JSON.stringify(selector)+');if(!document.querySelector(".pet-dock").hidden)throw Error("ordinary dock changed");if(s.hidden)a.click();if(s.hidden||b.disabled||b.textContent.trim()!=='+JSON.stringify(label)+')throw Error("ordinary menu changed");b.click()})()');
   const e=await main.evaluate('window['+JSON.stringify(eventKey)+']');assert.equal(e?.label,label);
   assert.equal(e.submenuHidden,false);return {...e,input:e.trusted?'trusted-chromium-visible-control':'normal-DOM-handler-hidden-ancestor'};
 };
}

export async function observeLocalPlay({main,mainTransport,out,record,setStage,gift,until,matureReadingOnly=false}) {
 const sentBefore=await main.status();
 assert.equal(sentBefore.verifying,false);assert.equal(sentBefore.connection,'local');
 const state=()=>main.evaluate("window.__TAURI__.core.invoke('desktop_status').then(s=>({verifying:s.verifying,form:s.chat.world_state.form,life:s.chat.world_state.life,interactions:s.chat.world_state.interactions,turns:s.chat.messages.length,connection:s.chat.connection,ui:document.querySelector('#activity').textContent,label:document.querySelector('[data-action=fluke-bubble]').textContent,notice:document.querySelector('#notice').textContent}))");
 const life=async()=>{const s=await state();assert.equal(s.verifying,false);assert.equal(s.form,matureReadingOnly?'mature':'q');assert.equal(s.connection,'local');return s.life;};
 const menu=ordinaryMenu(main);
 const witness=await createWitness(main,mainTransport,out,matureReadingOnly);
 let activeStage=null;
 const stage=async name=>{setStage(name);activeStage=name;await witness.arm(name);};
 const save=async name=>{const captured=await witness.save(name);activeStage=null;return captured;};
 const waitDraw=async what=>until(what,()=>witness.read(),v=>v.samples.length>0,7000);
 const stand=async()=>{const touch=await menu('[data-posture=idle]','站立');const l=await until('native idle',life,x=>x.posture==='idle'&&!x.motion&&!x.toys,7000);return {touch,life:l};};
 const result={};
 try{
  let initialStand=null;
  if(matureReadingOnly){
   await stage('stand');const initial=await stand();await waitDraw('actual Mature standing support');await delay(450);initialStand=await save('stand');
   await record('stand',{...initial,draw:initialStand},main);
  }
  setStage('gift-book');await gift();
  // Direct user action settles any actual startup route; no forced model pose.
  if(!matureReadingOnly)await stand();
  await stage('read-book');const input=await menu('[data-posture=read]','看书');
  const initial=await until('native selected book',life,x=>x.reading?.book&&x.display_posture==='read',7000);
  await waitDraw('actual held book draw');await delay(5500);
  const later=await life(),draw=await save('read-book');
  await record('read-book',{input,initial,later,draw},main);
  await stage('stop-book');const stopped=await stand();await waitDraw('actual book removed and standing');
  const stoppedDraw=await save('stop-book');await record('stop-book',{...stopped,draw:stoppedDraw},main);
  await stage('resume-book');const resume=await menu('[data-posture=read]','看书');
  const resumed=await until('native resumed selection',life,x=>x.reading?.book&&x.display_posture==='read',7000);
  await waitDraw('actual book returned');await delay(1200);const resumedAfterDraw=await life();result.reading=readingEvidence(initial,later,stopped.life,resumedAfterDraw);
  const resumedDraw=await save('resume-book');
  if(matureReadingOnly)result.support=readingFeetEvidence([initialStand,draw,stoppedDraw,resumedDraw]);
  await record('resume-book',{resume,resumed,resumedAfterDraw,reading:result.reading,draw:resumedDraw,...(matureReadingOnly?{support:result.support}:{})},main);
  if(matureReadingOnly){
   const final=await state();assert.equal(final.form,'mature');assert.equal(final.turns,sentBefore.messages.length);assert.deepEqual(final.interactions,[]);
   assert.ok(result.support.passed,'Mature same-owner actual grounded draw support not preserved');
   assert.ok(result.reading.preparationConfirmed&&result.reading.retained,'Mature actual read and same-book resume not confirmed');
   return {...result,completeFunctionality:result.reading.progressConfirmed,readingPreparationConfirmed:true};
  }

  await stage('stand');const s=await stand();await waitDraw('actual ordinary ground standing');
  await record('stand',{...s,draw:await save('stand')},main);
  setStage('offer-beads');const offer=await menu('[data-action=toys]','放两颗玩具珠');
  const offered=await until('native two owner beads',life,x=>x.toys?.beads?.length===2&&x.toys.initiator==='owner',5500);
  await record('offer-beads',{offer,life:offered},main);
  setStage('beads-arrived');
  const pixels=()=>main.evaluate(`(()=>{const s=document.querySelector('.toy-stage'),c=s?.querySelector('canvas');if(!c||s.hidden)return [];return ['pearl','coral'].map(id=>{const b=s.querySelector('[data-toy='+id+']');if(!b||b.hidden)return {id,offscreen:true};const r=b.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;return {id,xy:[x,y],hit:document.elementFromPoint(x,y)===b,rgba:Array.from(c.getContext('2d').getImageData(Math.floor(x*c.width/innerWidth),Math.floor(y*c.height/innerHeight),1,1).data)}})})()`);
  const position=()=>main.evaluate("window.__TAURI__.core.invoke('window_location',{target:null,stroll:null})");
  const witnesses={},observed=await until('actual native bead arrival',async()=>{const l=await life(),p=await pixels();for(const r of p)if(beadVisible(r,r.id))witnesses[r.id]=r;return {life:l,pixels:p};},v=>v.life.toys?.phase==='beside'&&!v.life.motion,18000);
  const arrived=observed.life,at=await position(),last=arrived.recent_motion?.at(-1);
  result.beads={sameRound:same(offered.toys.beads,arrived.toys.beads),arrived:last?.outcome==='arrived'&&near(last.point,at)&&near(last.point,last.target),
    materialPixels:witnesses,visibleBoth:Object.keys(witnesses).length===2,targetVisible:beadVisible(observed.pixels.find(p=>p.id===arrived.toys.target),arrived.toys.target)};
  assert.ok(result.beads.sameRound&&result.beads.arrived&&result.beads.targetVisible,'native beads not actually rendered/arrived');
  await record('beads-arrived',{...observed,at,last,beadEvidence:result.beads},main);
  setStage('beads-away');const away=await menu('[data-action=toys]','收起玩具');
  const removed=await until('native props and actual layer removed',async()=>({life:await life(),hidden:await main.evaluate("document.querySelector('.toy-stage').hidden"),count:await main.evaluate("document.querySelectorAll('.toy-bead').length")}),x=>!x.life.toys&&!x.life.motion&&x.hidden&&x.count===0,6000);
  await record('beads-away',{away,removed},main);

  await stage('bubble-natural');await stand();await until('idle real draw before blowing',()=>witness.read(),v=>v.samples.some(r=>r.phase==='idle'&&r.life==='idle'&&r.locomotion==='ground'&&r.feet?.L?.planted===true&&r.feet?.R?.planted===true&&!r.navMoving&&r.speed<.015),7000);
  const launch=await menu('[data-action=fluke-bubble]','吹个泡泡');
  await until('actual bubble submitted',()=>witness.read(),v=>v.samples.some(r=>r.phase==='floating'&&r.png),5500);
  await until('natural bubble finished',()=>witness.read(),v=>bubbleEvidence(v.samples,v.pops,'natural').cleared&&settledAfterClear(v.samples),8500);
  const natural=await save('bubble-natural');result.bubbleNatural={...bubbleEvidence(natural.samples,natural.pops,'natural'),gaps:natural.gaps,normalClock:natural.gaps.length===0};
  await record('bubble-natural',{launch,draw:natural,bubble:result.bubbleNatural},main);
  await stage('bubble-cancel');
  const launch2=await menu('[data-action=fluke-bubble]','吹个泡泡');
  await until('second real bubble visible',()=>witness.read(),v=>v.samples.some(r=>r.phase==='floating'&&r.png),4000);
  const cancel=await menu('[data-action=fluke-bubble]','收起泡泡');
  await until('actual bubble withdrawn',()=>witness.read(),v=>bubbleEvidence(v.samples,v.pops,'cancel').cleared&&settledAfterClear(v.samples),7000);
  const cancelled=await save('bubble-cancel');result.bubbleCancel={...bubbleEvidence(cancelled.samples,cancelled.pops,'cancel'),stop:cancelled.stop,gaps:cancelled.gaps,explicitStop:!!cancelled.stop&&cancelled.gaps.length===0};
  const final=await state();assert.equal(final.turns,sentBefore.messages.length);
  assert.deepEqual(final.interactions,[],'toy contact must not become user interaction');
  await record('bubble-cancel',{launch2,cancel,draw:cancelled,bubble:result.bubbleCancel,final},main);
  result.completeFunctionality=!!(result.reading.progressConfirmed&&result.reading.retained&&result.beads.visibleBoth&&result.bubbleNatural.normalClock&&result.bubbleNatural.submittedVisibleSphere&&result.bubbleNatural.cleared&&result.bubbleCancel.explicitStop&&result.bubbleCancel.cleared);
  return result;
 }catch(error){
  if(activeStage){let partial;try{partial=await witness.save(activeStage);}catch(e){partial={error:String(e)};}
   await writeExclusive(path.join(out,'partial-'+activeStage+'.json'),JSON.stringify({stage:activeStage,error:String(error),partial})).catch(()=>{});}
  throw error;
 }finally{await witness.close();}
}
