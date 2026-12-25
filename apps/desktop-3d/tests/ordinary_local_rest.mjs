import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import {writeExclusive} from './owned_capture_transport.mjs';
import {ordinaryMenu} from './ordinary_local_play.mjs';

const sequence=[['stand','idle','站立'],['sit','sit','坐下'],['rise','idle','站立'],['nap','nap','小憩'],['wake','idle','站立'],['eat','eat','吃点心'],['finish','idle','站立']];
export const REST_STAGES=['chibi','mature'].flatMap(f=>sequence.map(([name])=>f+'-'+name));
const K='__aquaOrdinaryRestWitness',key=JSON.stringify(K);
const near=(a,b)=>a?.length===2&&b?.length===2&&Math.hypot(a[0]-b[0],a[1]-b[1])<=.001;
export function restStageEvidence(s,life,form,expected,anchor,position){
 const wanted=expected==='sit'?['open','blink','reopen']:['held'];
 const model=s?.last?.modelEpoch;
 const seen=s?.selected??[];
 return !!(s?.draws>0&&s?.badMove===0&&near(anchor,position)&&model>0&&s.last?.planRevision===life?.revision&&life.posture===expected&&life.display_posture===expected&&
  s.last.form===form&&seen.length===wanted.length&&seen.every((r,i)=>r.label===wanted[i]&&r.confirmed===true&&r.form===form&&r.modelEpoch===model&&r.planEpoch===model&&r.meshEpoch===s.last.meshEpoch&&r.digest===s.last.digest&&typeof r.digest==="string"&&r.digest.length>0&&r.support===(['sit','nap'].includes(expected)?'floor':'feet')&&r.sameReceipt===true&&r.object===(expected==='eat'?'snack':null)&&near(r.nav,anchor)&&r.png&&
   (['sit','nap'].includes(expected)?r.floorHeld===true&&r.held===true&&r.seat>.95&&r.geometryFloor===true&&(form==='mature'?r.mFloor===true&&r.geometryMature===true:r.qFloor===true)&&!r.drawProps:!r.held&&!r.qFloor&&!r.mFloor&&r.seat<.01&&(expected!=='eat'||r.eat>.95&&r.drawProps))&&
   r.morph?.length>0&&(expected==='eat'?Number.isFinite(r.blink):expected==='nap'||r.label==='blink'?r.blink>.85&&r.morph.some(m=>m.bucket>.8)&&(expected!=='nap'||r.napCertified):r.blink<.10&&r.morph.every(m=>m.bucket<.12)))&&
  (expected!=='sit'||seen[0].at<seen[1].at&&seen[1].at<seen[2].at));
}

// Observe only existing successful draw calls. Real renderer world/actual
// cached morph upload key are paired to the very same pose in desktop.render.
async function createRestWitness(main,transport,out){
 const call=transport.call,bps=[];
 await main.evaluate('window['+key+']={stage:null,anchor:null,pending:null,samples:null,images:{},lastAt:-Infinity,asset:null,eyes:null,sole:null}');
 await call('Debugger.enable');
 const watch=async(rel,marker,body)=>{
  const source=(await fs.readFile(new URL(rel,import.meta.url),'utf8')).replace(/\r\n/g,'\n'),i=source.indexOf(marker);
  assert.ok(i>=0&&source.indexOf(marker,i+1)<0,'unique ordinary rest source boundary');
  const condition='(()=>{const o=window['+key+'];if(!o?.stage)return false;'+body+';return false})()';new Function('return '+condition);
  const r=await call('Debugger.setBreakpointByUrl',{urlRegex:rel.split('/').at(-1).replace('.mjs','[.]mjs')+'$',lineNumber:source.slice(0,i).split('\n').length-1,condition});
  bps.push(r.breakpointId);assert.equal(r.locations.length,1);const l=r.locations[0],actual=await call('Debugger.getScriptSource',{scriptId:l.scriptId});
  assert.ok(actual.scriptSource.split(/\r?\n/)[l.lineNumber]?.includes(marker),'actual ordinary source differs');
 };
 const close=async()=>{for(const breakpointId of bps)await call('Debugger.removeBreakpoint',{breakpointId});await call('Debugger.disable');};
 try{
  await watch('../../../packages/aqua-avatar-runtime/src/preview_gl.mjs','lastActivityPose=pose;',
   'const t=performance.now();if(t-o.lastAt<28||!canvas.isConnected||canvas!==document.querySelector("canvas")||spaceMode||restoreMorphs)return false;o.lastAt=t;'+
   'if(o.asset!==asset){o.asset=asset;o.eyes=[];o.sole=null;for(const p of prims)for(let i=0;i<(p.src.targets?.length??0);i++){const name=p.src.targets[i].name;if(/^(Fcl_EYE_Close|EA_blink|eyeBlinkLeft|eyeBlinkRight)$/.test(name))o.eyes.push({p,i,name});}}'+
   'const morph=o.eyes.map(({p,i,name})=>({name,bucket:p.lastMorph?.split(",")[i]?.length?Number(p.lastMorph.split(",")[i]):null})).filter(v=>Number.isFinite(v.bucket));'+
   'const a=getActivityAnchors(asset.nodes,world,pose),hip=asset.nodes.findIndex(n=>/^(J_Bip_C_Hips|hips)$/i.test(n.name));'+
   'o.pending={pose,row:{at:t,body:pose.timestampMs,meshEpoch:assetGen,raster:[canvas.width,canvas.height],morph,blink:pose.blendShapes?.blink,object:actualHandObject,drawProps:!!anchors,desk:!!desk,ball:!!ball,seatAnchor:a?.seat??null,hipY:hip>=0?world[hip][13]:null,qFloor:!!pose.floorSquatReview,mFloor:!!pose.matureFloorRest,geometryFloor:!!a?.floorSquat,geometryMature:!!a?.matureFloorRest,seat:pose.activityPose?.seated,nap:pose.certifiedFloorNap??0,eat:pose.activityPose?.eat,bite:pose.activityPose?.bite},shoe:()=>{if(!o.sole){const ids=["L","R"].map(side=>asset.nodes.findIndex(n=>n.name==="J_Bip_"+side+"_Foot"||n.name==="foot."+side));if(ids.some(i=>i<0))return null;o.sole=footSkinSamples(asset,{L:ids[0],R:ids[1]},m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??""));}const result={};for(const side of ["L","R"]){const terms=o.sole[side];result[side]={count:terms.length,minYmm:terms.length?1000*Math.min(...terms.map(ts=>ts.reduce((sum,[i,x,y,z,w])=>sum+world[i][1]*x+world[i][5]*y+world[i][9]*z+world[i][13]*w,0))):null};}return result;}};');
  await watch('../src/desktop.mjs','if(drew===true&&view===renderer&&canvas.isConnected&&floorSitOwner.needsRestoredDraw())',
   'if(drew!==true||view!==renderer||!canvas.isConnected||displayPose!==frame||!active()||editing||loading||form!==o.stage.form)return false;'+
   'const s=o.samples,n=nav.measured(),moving=nav.moving();s.draws++;if(o.anchor&&(moving||Math.hypot(n[0]-o.anchor[0],n[1]-o.anchor[1])>.001))s.badMove++;'+
   'if(!o.pending||o.pending.pose!==displayPose)return false;const d=o.pending.row,shoe=o.pending.shoe;o.pending=null;'+
   'const plan=displayPose.activityPlan,r=view.activityDrawReceipt(displayPose),a=activityDisplay.receipt(),expected=o.stage.expected,low=expected==="sit"||expected==="nap",held=floorSitOwner.held(),feet=displayPose.footContacts;'+
   'const sameReceipt=r?.plan===plan&&a?.plan===plan&&a.revision===plan.revision&&a.modelEpoch===deskModelEpoch&&plan.modelEpoch===deskModelEpoch&&r.object===a.object&&r.object===d.object;'+
   'const ground=displayPose.locomotion==="ground"&&!moving&&Math.abs(displayPose.rootPosition[1])<.01&&feet?.L?.planted===true&&feet?.R?.planted===true&&Math.hypot(...displayPose.rootVelocity)<.015;'+
   'const floor=low&&held&&a?.floorHeld===true&&d.seat>.95&&d.geometryFloor&&(form==="mature"?d.mFloor&&d.geometryMature:d.qFloor&&!d.geometryMature),empty=!held&&!floorSitOwner.claimed()&&!d.qFloor&&!d.mFloor&&d.seat<.01;'+
   'const good=sameReceipt&&ground&&plan.status==="selected"&&plan.activity===expected&&currentLife===expected&&currentPosture===expected&&!d.desk&&!d.ball&&'+
   '(low?floor&&plan.support==="floor"&&d.object===null&&!d.drawProps:empty&&plan.support==="feet"&&d.object===(expected==="eat"?"snack":null)&&(expected!=="eat"||d.eat>.95&&d.drawProps));'+
   'if(!good)return false;const opened=d.morph.length>0&&d.blink<.10&&d.morph.every(m=>m.bucket<.12),closed=d.morph.length>0&&d.blink>.85&&d.morph.some(m=>m.bucket>.8);'+
   'const row={...d,form,modelEpoch:deskModelEpoch,digest:walking.modelDigest(form),nav:n.slice(),feet,root:displayPose.rootPosition.slice(),support:plan.support,planRevision:plan.revision,planEpoch:plan.modelEpoch,sameReceipt,confirmed:true,floorHeld:a.floorHeld,owner:floorSitOwner.state().activity,held,napCertified:expected==="nap"&&d.nap>.95};'+
   'if(!o.anchor&&expected==="idle"&&opened)o.anchor=n.slice();if(!o.anchor)return false;if(expected==="nap"&&!row.napCertified)return false;s.last=row;'+
   'const labels=expected==="sit"?["open","blink","reopen"]:["held"],label=labels[s.selected.length];if(!label)return false;'+
   'if(!(expected==="eat"?d.morph.length>0&&Number.isFinite(d.blink):expected==="nap"?closed:expected==="sit"?(label==="blink"?closed:opened):opened))return false;'+
   'const name=o.stage.name+"-"+label,png=canvas.toDataURL("image/png");if(!png.startsWith("data:image/png;base64,")||png.length>16000000)return false;'+
   'o.images[name]=png.slice(22);row.label=label;row.png=name+".png";row.sole=shoe();s.selected.push(row);');
 }catch(e){await close().catch(()=>{});throw e;}
 return {
  reset:()=>main.evaluate('window['+key+'].anchor=null'),
  arm:(name,form,expected)=>main.evaluate('(()=>{const o=window['+key+'];o.stage='+JSON.stringify({name,form,expected})+';o.samples={draws:0,badMove:0,selected:[],last:null};o.pending=null;o.lastAt=-Infinity})()'),
  state:()=>main.evaluate('(()=>{const o=window['+key+'];return {...o.samples,anchor:o.anchor}})()'),
  async save(name){
   await main.evaluate('window['+key+'].stage=null');const state=await this.state(),files=[];
   for(const r of state.selected){
    const label=r.png.slice(0,-4);assert.ok(label.startsWith(name)&&/^[a-z-]+$/.test(label));
    const expr='window['+key+'].images['+JSON.stringify(label)+']',len=await main.evaluate(expr+'.length');
    assert.ok(Number.isInteger(len)&&len>500&&len<=16000000);
    const chunks=[];for(let i=0;i<len;i+=48*1024)chunks.push(await main.evaluate(expr+'.slice('+i+','+(i+48*1024)+')'));
    const png=Buffer.from(chunks.join(''),'base64');assert.equal(png.readUInt32BE(0),0x89504e47);assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],r.raster);
    await writeExclusive(path.join(out,r.png),png);files.push({file:r.png,width:r.raster[0],height:r.raster[1],bytes:png.length,at:r.at,body:r.body,epoch:r.modelEpoch});
    await main.evaluate('delete '+expr);
   }
   return {...state,files};
  },close,
 };
}

export async function observeLocalRest({main,mainTransport,out,record,setStage,until}){
 const menu=ordinaryMenu(main),w=await createRestWitness(main,mainTransport,out);
 const native=()=>main.evaluate("window.__TAURI__.core.invoke('desktop_status').then(s=>({ordinary:s.ordinaryBodyPackage,verifying:s.verifying,form:s.chat.world_state.form,life:s.chat.world_state.life,turns:s.chat.messages.length,interactions:s.chat.world_state.interactions}))");
 const position=()=>main.evaluate("window.__TAURI__.core.invoke('window_location',{target:null,stroll:null})");
 const formState=()=>main.evaluate("({form:localStorage.getItem('aqua.form'),ready:!document.querySelector('#form').disabled,editing:!document.querySelector('.editor').hidden})");
 const rows=[];let active=null;
 try{
  for(const form of ['chibi','mature']){
   if(form==='mature'){
    setStage('switch-mature');await main.focus('canvas');await main.key('F2','F2',113);await until('real editor open',formState,x=>x.editing);
    await main.key('f','KeyF',70);await until('actual Mature loaded',formState,x=>x.form===form&&x.ready&&x.editing,15000);
    await main.key('Escape','Escape',27);await until('editor closed',formState,x=>!x.editing);
   }
   await w.reset();let anchor=null,epoch=null,digest=null,mesh=null;
   for(const [phase,expected,label] of sequence){
    const name=form+'-'+phase;setStage(name);active=name;await w.arm(name,form,expected);
    const input=await menu('[data-posture='+expected+']',label);
    const observed=await until('actual ordinary '+name,async()=>{
      const state=await native(),draw=await w.state(),at=await position();
      assert.ok(state.verifying===false&&state.ordinary===true&&state.form===(form==='chibi'?'q':'mature'));
      return {state,draw,at};
    },v=>restStageEvidence(v.draw,v.state.life,form,expected,anchor??v.draw.anchor,v.at),phase==='sit'?15000:12000);
    if(anchor===null){anchor=observed.at;assert.ok(anchor[1]<.985,'ordinary stand is on screen bottom, not requested local support');epoch=observed.draw.last.modelEpoch;digest=observed.draw.last.digest;mesh=observed.draw.last.meshEpoch;}
    assert.ok(observed.draw.last.modelEpoch===epoch&&observed.draw.last.digest===digest&&observed.draw.last.meshEpoch===mesh&&observed.draw.selected.every(r=>r.modelEpoch===epoch&&r.digest===digest&&r.meshEpoch===mesh),'same form changed actual model generation');
    const draw=await w.save(name);active=null;
    await record(name,{input,native:observed.state,position:observed.at,anchor,draw,wakeMethod:phase==='wake'?'ordinary stand menu':null,consumptionConfirmed:false},null);
    rows.push(name);
   }
  }
  const final=await native();assert.equal(final.turns,0);assert.deepEqual(final.interactions,[]);assert.deepEqual(rows,REST_STAGES);
  return {passed:true,forms:['chibi','mature'],stages:rows,consumptionConfirmed:false,scope:'Actual rendered floor rest and presented snack; no food consumption or physical touch claim'};
 }catch(e){
  if(active){let partial;try{partial=await w.save(active);}catch(error){partial={error:String(error)}}await writeExclusive(path.join(out,'partial-'+active+'.json'),JSON.stringify({stage:active,error:String(e),partial})).catch(()=>{});}
  throw e;
 }finally{await w.close();}
}
