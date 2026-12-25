import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';

import {standingReadSupported,standingReadSoles} from './check_anatomical_touch.mjs';
import {ROUNDED_DUAL_IDLE_PROFILE,HEEL_DUAL_IDLE_PROFILE} from './idle_cadence.mjs';
// A visible actual held-book point over two real supported shoes. No manufactured pixels.
function bookWitness(h){
 const pose=h.pose(),asset=h.rigAsset(),view=h.rig();
 if(!asset||!standingReadSupported(pose,.95))return null;
 const draw=view.readDrawnSurface(pose);if(!draw||draw.activityDraws?.seat!==0||draw.activityDraws?.book!==11)return null;
 const W=asset.nodes.map((_,i)=>draw.matrices.subarray(i*16,i*16+16)),soles=standingReadSoles(asset,W);if(!soles?.valid)return null;
 const a=getActivityAnchors(asset.nodes,W,pose);
 if(!a)return null;
 const plus=(p,q,k)=>p.map((v,i)=>v+q[i]*k);
 const f=a.forward,right=[f[2],0,-f[0]],up=[0,1,0];
 const outward=plus(f.map(v=>v*.8),up,-.6);
 const vertical=plus(up.map(v=>v*.8),f,.6);
 const middle=a.hands[0].map((x,i)=>(x+a.hands[1][i])/2);
 const handDistance=Math.hypot(...a.hands[0].map((x,i)=>x-a.hands[1][i]));
 const w=Math.max(a.scale*.158,handDistance*.62)*pose.activityPose.read;
 const spine=plus(middle,outward,w*.27);
 const supportY=Math.max(soles.L,soles.R)/1000;
 for(const sign of [-1,1]){
   const edge=plus(right.map(v=>v*sign*.94),outward,-.34);
   const normal=plus(outward.map(v=>v*.94),right,sign*.34);
   const center=plus(plus(spine,edge,w*.5),normal,w*.034);
   for(const offset of [0,.2,-.2]){
     const world=plus(center,vertical,w*offset);
     if(world[1]<=supportY+a.scale*.015)continue;
     const uv=view.projectPoint(world);
     if(!uv||uv.some(v=>v<0||v>=1))continue;
     const hit=view.contactAt(...uv);
     if(hit.part==='prop'&&hit.alpha>0)return {
       uv,bodyTimestamp:pose.timestampMs,handDistance,bookWidth:w,aboveSupport:world[1]-supportY,soles,
       side:sign,source:'real current book plate point, depth hit prop',
     };
   }
 }
 return null;
}
export async function checkHeldBook(h,{step,until,heldNormal,need,rows}){
   await step('read command',()=>h.posture('read'));await until('real reading posture',()=>h.visibleState().posture==='read'&&h.quietEvidence().activity.read>.95);
   const bookBefore=await step('visible book contact before hold',()=>until('actual visible book plate over supported shoes',()=>bookWitness(h)));
   const readBefore=h.counts();await heldNormal('read keeps full cadence',()=>h.visibleState().posture==='read'&&h.quietEvidence().activity.read>.95);
   const bookAfter=await step('visible book contact after hold',()=>until('actual visible book plate after active interval',()=>bookWitness(h)));
   const readAfter=h.counts();const activeRead={draws:readAfter.draws-readBefore.draws,bodySteps:readAfter.bodySteps-readBefore.bodySteps,paired:readAfter.paired-readBefore.paired,bookBefore,bookAfter};
   need(activeRead.draws>0&&activeRead.bodySteps>0&&activeRead.paired===0&&bookAfter.bodyTimestamp>bookBefore.bodyTimestamp,'actual active reading cadence missing');
   rows.push({name:'held visible book across full cadence',bookBefore,bookAfter});
   return activeRead;
}

export async function checkOwnerGroundTravel(h,{step,until,reduced,need,rows,sleep}){
   // Owner chooses a real ground target in the existing map. This is manual
   // navigation, not a fabricated autonomous Life receipt. Its normal path
   // calls window_location for each frame and knows the actual arrival.
   await step('owner map ground travel',async()=>{});
   const nativePosition=()=>h.invoke('window_location',{target:null,stroll:null});
   const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
   const actualStart=await nativePosition(),target=[actualStart[0]<.5?Math.min(.9,actualStart[0]+.16):Math.max(.1,actualStart[0]-.16),1];
   need(Number.isFinite(actualStart[0])&&actualStart[1]>.98&&distance(actualStart,target)>.12,'ground travel start unavailable');
   const jetson=document.querySelector('#jetson');
   need(jetson&&!jetson.checked,'test must use no model');
   const beforeMenu=h.counts();let from=null,started=null;
   let maxDisplacement=0,travelSamples=0,groundMotionSamples=0,arrival=null,awayMotionSamples=0,during=null,travelGrant=null;
   try {
     await h.controls.command('extras');
     const map=document.querySelector('#map'),r=map.getBoundingClientRect();
     const x=r.left+target[0]*r.width,y=r.top+.95*r.height;
     need(!document.querySelector('#controls').hidden&&document.elementFromPoint(x,y)===map,'actual ground map target not visible');
     // The owner's decision begins here. Time waiting to open the map is not motion.
     from=h.counts();started=performance.now();
     map.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1,clientX:x,clientY:y}));
     await until('actual manual movement started',()=>h.quietEvidence().manual&&h.visibleState().moving,5000);
     travelGrant=h.navigationState().grant;
     need(!h.idleClock.reduced,'owner command did not wake active cadence');
     // No parked pointer or open menu may accidentally explain full cadence.
     await h.controls.probe(null);
     const deadline=performance.now()+20000;
     while(performance.now()<deadline){
       const q=h.quietEvidence(),state=h.navigationState(),n=h.counts(),at=await nativePosition();
       need(n.paired===from.paired,'reduced during owner navigation');
       const displacement=distance(at,actualStart);
       maxDisplacement=Math.max(maxDisplacement,displacement);
       if(q.manual||state.moving){
         travelSamples++;
         if(q.loc==='ground'&&q.speed>.008)groundMotionSamples++;
         if(q.admission.pointer===false&&q.admission.pointerAt!==null&&performance.now()-q.admission.pointerAt<=200&&q.admission.quietAt!==null&&performance.now()-q.admission.quietAt<=2500&&q.dockHidden&&q.controlsHidden)awayMotionSamples++;
         need(!q.eligible&&!h.idleClock.reduced,'manual travel admitted quiet cadence');
       }else if(state.arrived&&state.grant!==travelGrant&&distance(at,target)<.025){
         arrival={at,measured:state.measured,bodyTimestamp:h.pose().timestampMs,grant:state.grant};during=n;break;
       }
       await sleep(70);
     }
     need(arrival&&travelSamples>=3&&groundMotionSamples>0&&maxDisplacement>.1&&awayMotionSamples>=2,'no real ground arrival while known-away/full cadence');
     need(during.draws>from.draws&&during.bodySteps>from.bodySteps&&during.paired===from.paired,'ground travel no full rate body steps/draws');
   }catch(error){
     throw Error(String(error)+' '+JSON.stringify({
       target,maxDisplacement,travelSamples,groundMotionSamples,awayMotionSamples,
       travelGrant,arrival,beforeMenu,from,navigation:h.navigationState(),counts:h.counts(),
     }));
   }finally{
     // The real manual completion can re-enable idle autonomy; this QA
     // exercise must drop that temporary authority even on an assertion.
     if(!arrival){
       try{await h.posture('idle');}finally{await h.permit(false);}
     }else await h.permit(false);
   }
   const activeTravel={source:'owner DOM map selects ground point, actual native window_location and nav arrival, no Life motion receipt claimed',
     actualStart,target,arrival,maxDisplacement,travelSamples,groundMotionSamples,awayMotionSamples,pairedBeforeNavigation:from.paired-beforeMenu.paired,
     wallMs:performance.now()-started,draws:during.draws-from.draws,bodySteps:during.bodySteps-from.bodySteps,paired:during.paired-from.paired};
   rows.push({name:'owner map ground travel at full cadence',...activeTravel});
   await step('stand after owner map travel',()=>h.posture('idle'));
   // Demand a new real host life reply as well as an actual recent away result;
   // a pre-travel observation must not prove the returned quiet state.
   const afterTravel=performance.now();
   await h.controls.probe(undefined);
   await until('fresh post-travel life state',()=>{const a=h.quietEvidence().admission;return a.quietAt!==null&&a.quietAt>=afterTravel;});
   await h.controls.probe(null);
   await reduced('fresh quiet after measured ground arrival');
   const endAdmission=h.quietEvidence().admission;
   need(endAdmission.quietAt>=afterTravel&&endAdmission.pointerAt>=afterTravel&&endAdmission.pointer===false,'stale travel quiet evidence');
   activeTravel.restoredAdmission=endAdmission;activeTravel.requiredAfterMs=afterTravel;

   return activeTravel;
}


// Short, isolated ordinary package observer. The native map starts a real
// ground route; the existing action menu interrupts it. Never step the engine,
// change root targets directly, or use a replay as an actual submitted pose.
export async function checkWalkReadHandoff(h){
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),samples=[];
 const need=(v,m)=>{if(!v)throw Error(m);};
 const until=async(label,fn,limit=12000)=>{const end=performance.now()+limit;do{const v=await fn();if(v)return v;await sleep(40);}while(performance.now()<end);throw Error(label);};
 const nativePosition=()=>h.invoke('window_location',{target:null,stroll:null});
 const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
 let phase='setup',actualStart=null,target=null,request=null,held=null,restored=null,from=null,after=null,report;
 try{
   need(h.idlePackageObserver&&h.ordinaryIdleProfile&&[ROUNDED_DUAL_IDLE_PROFILE,HEEL_DUAL_IDLE_PROFILE].includes(h.idleProfile)&&!document.querySelector('#jetson')?.checked,'exact ordinary rounded profile required');
   // permit() cancels its previous scheduled poll; the actual idle menu
   // schedules the new one. This handoff witness needs physical support and
   // the current native grant, not an unrelated reduced-cadence admission.
   await h.switchForm('mature');await h.visibility();
   // The supplied private HWND may start mid-air. A real native position
   // and navigation readback, not a forced pose, establish this ground trial.
   const launch=await nativePosition();
   if(launch[1]<.985)await h.invoke('window_location',{target:[launch[0],1],stroll:null});
   await h.syncNav();
   need(await h.permit(false),'native initial grant not confirmed');
   await h.menu('idle');await h.controls.probe(null);
   const idleLife=life=>!!life&&(life.display_posture??life.posture)==='idle'&&!life.motion&&!life.toys;
   const standReady=()=>{const q=h.quietEvidence(),p=h.pose();return h.form()==='mature'&&q.active&&q.idleModelBound&&q.idlePermitKnown&&q.currentLife==='idle'&&q.currentPosture==='idle'&&!q.manual&&!q.finishing&&!q.stroll&&!q.navMoving&&!q.feedBlocked&&!q.desk&&!q.toyActive&&p?.locomotion==='ground'&&q.speed<.015&&!p.routeSupport?.active&&!p.phaseMotion?.armLayout&&['L','R'].every(s=>p.footContacts?.[s]?.planted===true)&&Object.values(p.activityPose??{}).every(v=>Math.abs(v)<.01);};
   need(idleLife(await h.poll()),'native initial idle readback missing');
   await until('Mature actual standing support',standReady);
   const asset=h.rigAsset(),view=h.rig(),hip=asset?.nodes.find(n=>n.name==='hips')?.i,wrists=['R','L'].map(s=>asset?.nodes.find(n=>n.name==='hand.'+s)?.i);
   need(asset&&Number.isInteger(hip)&&wrists.every(Number.isInteger),'actual Mature wrist/hip binding missing');
   const initial=h.pose().timestampMs;
   h.observeDraw((p,v)=>{
     if(v!==view||h.form()!=='mature'||samples.length>=2000)return;
     const draw=v.readDrawnSurface(p);if(!draw)return;
     const t=p.timestampMs;if(samples.at(-1)?.t===t)return;
     const pos=i=>Array.from(draw.matrices.subarray(i*16+12,i*16+15)),origin=pos(hip),yaw=p.rootYaw??0;
     const local=i=>{const [x,y,z]=pos(i).map((q,j)=>q-origin[j]);return [Math.cos(yaw)*x-Math.sin(yaw)*z,y,Math.sin(yaw)*x+Math.cos(yaw)*z];};
     samples.push({t,wall:performance.now(),id:draw.id,read:p.activityPose?.read??0,layout:p.phaseMotion?.armLayout??0,mode:p.phaseMotion?.mode??null,owner:p.routeSupport?.active===true,
       phase:p.routeSupport?.phase??null,feet:['L','R'].every(s=>p.footContacts?.[s]?.planted===true),book:draw.activityDraws?.book??-1,seat:draw.activityDraws?.seat??-1,wrist:wrists.map(local)});
   });
   actualStart=await nativePosition();target=[actualStart[0]<.5?Math.min(.9,actualStart[0]+.16):Math.max(.1,actualStart[0]-.16),1];
   need(actualStart[1]>.98&&distance(actualStart,target)>.12,'real work area unavailable');
   phase='owner map ground travel';await h.controls.command('extras');
   const map=document.querySelector('#map'),r=map.getBoundingClientRect(),x=r.left+target[0]*r.width,y=r.top+.95*r.height;
   need(!document.querySelector('#controls').hidden&&document.elementFromPoint(x,y)===map,'actual ground map unavailable');
   from=h.counts();map.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1,clientX:x,clientY:y}));
   await until('actual manual movement',()=>h.quietEvidence().manual&&h.visibleState().moving,5000);
   await h.controls.probe(null);
   const midpoint=await until('mid-route true source walking',async()=>{
     const at=await nativePosition(),fraction=distance(at,actualStart)/distance(target,actualStart),s=samples.at(-1),q=h.quietEvidence();
     return fraction>=.30&&fraction<=.75&&q.manual&&h.navigationState().moving&&s?.owner&&s.mode==='swing'&&s.layout>.50&&s.t>initial&&s.read<.001&&s.book===0?{at,fraction,s}:null;
   },12000);
   phase='owner menu read';request={...midpoint,wall:performance.now()};
   await h.menu('read');
   const bookBefore=await until('real held book plate on standing feet',()=>bookWitness(h),16000);
   const stableStart=performance.now();await sleep(1800);
   const bookAfter=await until('actual continued held book plate',()=>bookWitness(h),5000);
   after=h.counts();const during=samples.filter(s=>s.wall>=request.wall&&s.wall<=performance.now()),firstRead=during.find(s=>s.read>.01),book=during.filter(s=>s.read>.95&&s.book===11&&!s.owner&&s.feet);
   const firstBook=during.find(s=>s.book>0),mid=during.filter(s=>s.read>.05&&s.read<.95);
   need(during.length>=8&&firstRead&&!firstRead.owner&&mid.length>=3&&firstBook&&!firstBook.owner&&book.length>=4&&bookAfter.bodyTimestamp>bookBefore.bodyTimestamp,'no gradual supported book take-over');
   need(during.every(s=>!s.owner||s.read<=.01)&&book.every(s=>s.seat===0&&s.layout<.01),'locomotion or seat competed with real book hold');
   const final=book.at(-1),movement=wrists.map((_,i)=>distance(request.s.wrist[i],final.wrist[i]));
   // The final source pose has already handed its arm weight back to rest.
   // The first no-source matrix must agree with it at normal frame spacing;
   // dozens of good frames later holding a book cannot hide a one-draw pop.
   const exitIndex=during.findIndex((s,i)=>i>0&&s.mode===null&&during[i-1].mode==='release'&&s.read<.01);
   need(exitIndex>0,'missing last real arm release and first no-source submission');
   const prev=during[exitIndex-1],next=during[exitIndex],exitDt=next.t-prev.t;
   const releaseEdge={before:prev.t,after:next.t,dt:exitDt,remaining:prev.layout,wristsMm:wrists.map((_,i)=>1000*distance(prev.wrist[i],next.wrist[i]))};
   // At under 3% source layout, allow 5 mm registration + 0.45 m/s ordinary
   // rest velocity. A gap over 50 ms provides no evidence about the seam.
   need(exitDt>0&&exitDt<=50&&prev.layout<.03&&releaseEdge.wristsMm.every(d=>d<=5+.45*exitDt),'last source wrist snaps into rest: '+JSON.stringify(releaseEdge));
   const peakAdjacent=wrists.map((_,i)=>Math.max(...during.slice(1).map((s,j)=>distance(s.wrist[i],during[j].wrist[i])*1000)));
   const intervals=during.slice(1).map((s,j)=>s.t-during[j].t);
   const movingMid=wrists.map((_,i)=>mid.filter(s=>distance(s.wrist[i],request.s.wrist[i])>.010&&distance(s.wrist[i],final.wrist[i])>.010).length);
   need(movement.every(d=>d>.035)&&movingMid.every(n=>n>=2)&&after.draws>from.draws&&after.bodySteps>from.bodySteps,'both wrists did not enter book gradually on actual submissions');
   const heldDraws=during.filter(s=>s.t>=bookBefore.bodyTimestamp&&s.t<=bookAfter.bodyTimestamp);
   need(heldDraws.length>=4&&heldDraws.every(s=>s.book===11&&s.read>.95&&s.feet&&!s.owner&&s.seat===0),'book/feet lost during the actual held interval');
   held={bookBefore,bookAfter,releaseEdge,stableStart,firstRead,firstBook,fullBook:final,heldDraws:heldDraws.length,midSamples:mid.length,movingMid,peakAdjacentMm:peakAdjacent,largestSampleGapMs:Math.max(...intervals),wristDisplacementMm:movement.map(v=>v*1000),draws:after.draws-from.draws,steps:after.bodySteps-from.bodySteps,paired:after.paired-from.paired,position:await nativePosition()};
   phase='owner menu stand';const restAt=performance.now(),previousGrant=h.navigationState().grant;
   need(await h.permit(false),'native final grant not confirmed');
   await h.menu('idle');await h.controls.probe(null);
   const life=await h.poll(),grant=h.navigationState().grant;
   need(idleLife(life)&&Number.isSafeInteger(grant)&&grant>previousGrant,'fresh native rest permission/life missing');
   await until('actual standing rest after book',()=>{const q=h.quietEvidence(),s=samples.at(-1),a=q.admission;return standReady()&&s?.wall>=restAt&&s.read<.001&&s.book===0&&!s.owner&&s.feet&&s.layout<.01&&a.pointer===false&&a.pointerAt>=restAt;},16000);
   const position=await nativePosition(),restDrift=distance(position,held.position);
   need(restDrift<=.004,'native window drift after the held-book stop');
   restored={admission:h.quietEvidence().admission,pose:samples.at(-1),restAt,grant,previousGrant,life:'idle',position,restDrift,reduced:h.idleClock.reduced};
   report={passed:true,actualStart,target,request,held,restored,samples};
 }catch(error){report={passed:false,phase,error:String(error),actualStart,target,request,held,restored,samples,quiet:h.quietEvidence(),counts:h.counts()};}
 finally{h.observeDraw(null);try{await h.permit(false);await h.posture('idle');}catch(error){report.passed=false;report.cleanupError=String(error);}}
 return report;
}

// Standalone private native fixture. No five-minute consent or A/B/A windows.
export async function checkIdleActivity(h){
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),rows=[];
 let phase='private idle activity setup',activeRead=null,activeTravel=null;
 const need=(value,label)=>{if(!value)throw Error(label+' '+JSON.stringify(h.quietEvidence()));};
 const step=async(name,run)=>{phase=name;return await run();};
 const until=async(label,predicate,limit=15000)=>{
   const deadline=performance.now()+limit;
   do{const result=await predicate();if(result)return result;await sleep(50);}while(performance.now()<deadline);
   need(false,label);
 };
 const reduced=async name=>{
   phase=name;const before=h.counts().paired;
   await until(name,()=>h.idleClock.reduced&&h.counts().paired>before);
   const a=h.quietEvidence().admission;
   need(a.pointer===false&&a.pointerAt!==null&&performance.now()-a.pointerAt<=200&&a.quietAt!==null&&performance.now()-a.quietAt<=2500,'quiet evidence not fresh');
   rows.push({name,paired:h.counts().paired,admission:a});
 };
 const heldNormal=async(name,predicate)=>{
   phase=name;const before=h.counts(),end=performance.now()+2700;
   do{
     need(await predicate(),name+' posture not present');
     need(!h.quietEvidence().eligible&&!h.idleClock.reduced&&h.counts().paired===before.paired,name+' wrongly reduced');
     await sleep(100);
   }while(performance.now()<end);
   const after=h.counts();
   need(after.draws>before.draws&&after.bodySteps>before.bodySteps&&after.paired===before.paired,'active rendered interval absent');
   rows.push({name,draws:after.draws-before.draws,bodySteps:after.bodySteps-before.bodySteps,pairedDelta:0});
 };
 let report;
 try{
   need(h.idleClock&&h.quietEvidence().form==='chibi'&&!document.querySelector('#jetson')?.checked,'only isolated Q, no Jetson');
   await step('initial visible quiet posture',async()=>{await h.permit(false);await h.posture('idle');await h.controls.probe(null);});
   await reduced('idle initially qualified');
   activeRead=await checkHeldBook(h,{step,until,heldNormal,need,rows});
   await step('owner requests stand',()=>h.posture('idle'));
   await h.controls.probe(null);await reduced('stand restores cadence');
   activeTravel=await checkOwnerGroundTravel(h,{step,until,reduced,need,rows,sleep});
   report={passed:true,scope:'private non-input Q WebView2 with actual RAF and own-window map; synthetic DOM and pointer probe only, no microphone, Jetson or physical input',rows,activeRead,activeTravel};
 }catch(error){
   report={passed:false,phase,error:String(error),rows,activeRead,activeTravel,quiet:h.quietEvidence(),counts:h.counts(),visible:h.visibleState()};
 }
 try{await h.permit(false);}catch(error){report.passed=false;report.cleanupError=String(error);}
 return report;
}
