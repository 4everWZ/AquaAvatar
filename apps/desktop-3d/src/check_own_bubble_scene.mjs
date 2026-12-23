/** Isolated non-input desktop acceptance adapter. It owns only the conversation
 * bubble opened by this scenario. Native consent remains the authority.
 */
import {readBubbleLeanCanvas} from './bubble_lean_geometry.mjs';
import {clearanceShelf} from './clearance_shelf.mjs';
import {createOwnedBubbleClearance} from './owned_bubble_clearance.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const now=()=>performance.now(),need=(v,msg)=>{if(!v)throw Error(msg);};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function createBubbleLeanScene(h){
 const {listen,emitTo}=h.events??window.__TAURI__.event;
 const req=value=>h.invoke('bubble_edge_control',{req:value});
 const clearance=createOwnedBubbleClearance({invoke:h.invoke,now});
 const status=async()=>(await h.invoke('desktop_status')).bubbleEdge;
 const acks=new Map();
 let unlisten=null,seq=0,opened=false,attempt=null,anchor=null,grant=null,absent=false,lastObserved=null,exitToken=null;
 async function wait(msg,fn){const start=now();while(!await fn()){if(now()-start>8500)throw Error(msg);await sleep(30);}}
 async function ack(id){await wait('actual bubble UI reply: '+id,()=>acks.has(id));const a=acks.get(id);acks.delete(id);need(a.ok,a.detail);return a.detail;}
 async function ui(op,arg=null){const id=++seq;await emitTo('bubble','aqua:edge-consent-step',{id,op,arg});return ack(id);}
 const unknown=reason=>({edge:null,body:null,scale:null,physicalAbsent:absent,reason});
 async function verifyAbsent(requireDestroyed=false){const q=await req({op:'verify_bubble_absent'});return q.bubbleAbsent===true&&(!requireDestroyed||q.destroyed===true);}
 function acceptSnapshot(snapshot,sent,ended,initial=false){
  if(!snapshot||!Number.isSafeInteger(snapshot.attempt)||snapshot.attempt<=0||
    !Number.isSafeInteger(snapshot.session)||!Number.isSafeInteger(snapshot.version)||!Number.isSafeInteger(snapshot.generation)||
    !Number.isFinite(snapshot.observedMs)||snapshot.observedMs<0||!Number.isFinite(snapshot.validForMs)||snapshot.validForMs<=0||
    snapshot.validForMs>250||ended-sent>snapshot.validForMs||snapshot.dpi<=0)return null;
  if(!initial&&(snapshot.attempt!==attempt||snapshot.session!==anchor.session||snapshot.version!==anchor.version||
    snapshot.generation!==anchor.generation||snapshot.dpi!==anchor.dpi||snapshot.observedMs<lastObserved||
    !equal(snapshot.topDip,anchor.topDip)||snapshot.viewportWidthDip!==anchor.viewportWidthDip||snapshot.viewportHeightDip!==anchor.viewportHeightDip||ended>=grant.expires))return null;
  return readBubbleLeanCanvas(snapshot.topDip,[snapshot.viewportWidthDip,snapshot.viewportHeightDip],snapshot.dpi/96,h.canvas());
 }
 async function prime(){
  need(!unlisten,'scene already primed');
  unlisten=await listen('aqua:edge-consent-result',({payload})=>{if(payload&&Number.isSafeInteger(payload.id))acks.set(payload.id,payload);});
  absent=await verifyAbsent();need(absent,'private scenario requires actual own bubble absent before opening');
 }
 async function begin({label,height,depth}){
  need(unlisten&&absent&&!opened&&!attempt,'previous real bubble not confirmed destroyed');
  await disposeClearance();
  need(Number.isFinite(height)&&depth&&['center','higher-interrupted'].includes(label),'unsupported private scene layout');
  const before=await h.invoke('window_location',{target:null});
  acks.delete(0);absent=false;await h.openBubble();opened=true;await ack(0);await ui('off');
  const session=await ui('allow');need(Number.isSafeInteger(session),'actual UI did not grant');
  // Native layout without test arrangement is intentionally a negative.
  need(await ui('lean')==='unavailable','natural separated own windows unexpectedly admitted');
  need(!(await req({op:'take_lean'})).leanSnapshot,'default layout issued active attempt');
  need(equal(before,await h.invoke('window_location',{target:null})),'default test moved owner');
  await req({op:'lean_fixture',shift:false,placement:label==='center'?'center':'raised'});
  await sleep(700);await wait('actual own bubble not stable',async()=>{const v=await status();return v?.session===session&&v.phase==='still';});
  need(await ui('lean')==='armed','explicit actual bubble click rejected in test placement');
  const sent=now(),v=await req({op:'take_lean'}),ended=now(),s=v.leanSnapshot;
  need(s?.session===session&&acceptSnapshot(s,sent,ended,true),'missing or stale actual own bubble attempt');
  const remaining=s.hardRemainingMs;
  need(Number.isFinite(remaining)&&remaining>0&&remaining<=12000,'invalid native hard deadline');
  attempt=s.attempt;anchor=s;lastObserved=s.observedMs;
  grant=Object.freeze({id:'own-bubble/'+attempt,revision:attempt,expires:sent+remaining});
  // TakeLean created a native exit permit; its local reference never authorizes contact.
  need(clearance.start({attempt,session:s.session}),'could not bind native exit permit');
  exitToken={attempt,session:s.session,dpi:s.dpi,depth:{zMin:depth.zMin,zMax:depth.zMax,thickness:depth.thickness},retired:false,lastStamp:null};
  return grant;
 }
 async function read(){
  if(!attempt||!anchor||!grant)return unknown('no active authorized attempt');
  const sent=now();let v;try{v=await req({op:'sample_lean',attempt});}catch{await end();return unknown('native observation denied');}
  const ended=now(),s=v?.leanSnapshot,g=acceptSnapshot(s,sent,ended);
  if(!g){await end();return unknown('native observation stale or invalidated');}
  lastObserved=s.observedMs;return{...g,attempt,session:s.session,version:s.version,generation:s.generation,physicalAbsent:false};
 }
 async function end(){
  const old=attempt;attempt=anchor=grant=lastObserved=null;
  if(exitToken?.attempt===old)exitToken.retired=true;
  if(old!==null)await req({op:'end_lean',attempt:old}).catch(()=>{});
 }
 async function readClearance(){
  const token=exitToken,unknown=reason=>({state:'unknown',region:null,reason});
  if(!token?.retired)return unknown('exit permit not active');
  const v=await clearance.sample(),sent=v.stamp;
  const ended=now();
  if(exitToken!==token||v?.attempt!==token.attempt||v.session!==token.session||
    !Number.isFinite(v.validForMs)||v.validForMs<=0||v.validForMs>250||ended>=v.validUntil||
    !Number.isFinite(v.stamp)||v.stamp<0||token.lastStamp!==null&&v.stamp<token.lastStamp)return unknown('stale/mismatched clearance');
  token.lastStamp=v.stamp;
  const common={validUntil:sent+v.validForMs,attempt:token.attempt,session:token.session,stamp:v.stamp};
  if(v.state==='absent')return absent&&!opened?{state:'absent',region:null,...common}:unknown('absence not established by native destruction');
  if(v.state!=='present'||!opened||v.dpi!==token.dpi)return unknown('not fresh present clearance / DPI changed');
  const camera=h.viewProjection?.(),c=h.canvas(),b=c?.getBoundingClientRect?.(),height=h.rig?.()?.height;
  if(!camera||!b||!Number.isFinite(height)||height<=0||
    camera.width!==c.width||camera.height!==c.height||Math.abs(c.width-b.width*Math.min(devicePixelRatio,2))>1||
    Math.abs(c.height-b.height*Math.min(devicePixelRatio,2))>1)return unknown('current visible camera/layout unavailable');
  const q=clearanceShelf({sample:{...v,generation:token.attempt},now:ended,stamp:sent,expectedGeneration:token.attempt,
    authorized:true,scale:v.dpi/96,viewport:[innerWidth,innerHeight],canvas:[b.left,b.top,b.width,b.height],dpr:devicePixelRatio,
    depth:token.depth,bounds:{xMin:-height,xMax:height,yMin:0,yMax:height},vp:camera.vp,project:h.project});
  if(q.status!=='bounded')return unknown(q.reason);
  return{state:'present',region:q.table,...common,frameId:camera.frameId,meshEpoch:camera.meshEpoch};
 }
 async function disposeClearance(){
  const token=exitToken;exitToken=null;
  if(token)await clearance.end();
 }
 async function shift(){
  need(opened,'no real bubble to move');
  await req({op:'lean_fixture',shift:true});const v=await read();
  need(!v.edge&&!v.physicalAbsent,'moving owned bubble kept target or fabricated absence');return v;
 }
 async function close(){
  await end();
  if(opened){await ui('close');await wait('native own bubble destruction not verified',async()=>verifyAbsent(true));opened=false;}
  absent=await verifyAbsent();need(absent,'own bubble remains physically present');
  return{destroyed:true,physicalAbsent:true};
 }
 async function dispose(){try{if(opened)await close();else await end();}finally{await disposeClearance();unlisten?.();unlisten=null;acks.clear();}}
 return{prime,begin,read,shift,close,dispose,readClearance,disposeClearance};
}

