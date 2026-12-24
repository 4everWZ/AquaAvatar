import {evaluatePoseWorldMatrices,getActivityAnchors} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';

import {standingReadSupported,standingReadSoles} from './check_anatomical_touch.mjs';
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
