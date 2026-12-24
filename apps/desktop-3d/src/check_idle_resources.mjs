// Native non-input QA only. The installed companion does not start this fixture.
export async function checkIdleResources(h){
    const {invoke,controls,idleTrace,resourceIdle30,resourceSampledTextures,idleClock,idleWakes,doubleClickMs,active,counts,quietEvidence,visibleState,switchForm,posture,permit,poll,visibility}=h;
    const $=q=>document.querySelector(q);
    const packageObserver=h.idlePackageObserver===true,policyEnabled=resourceIdle30||packageObserver&&h.ordinaryIdleProfile===true;
    let syntheticAway=false,syntheticProbe=null;
    const pauseAway=async()=>{syntheticAway=false;await syntheticProbe;};
    const resourceProbe=async point=>{
      await pauseAway();
      const r=await controls.probe(point);
      syntheticAway=point===null;
      return r;
    };
    // Private non-input fixture only: a known synthetic away observation is
    // refreshed via the same probe, not treated as permanent evidence.
    const probeTimer=setInterval(()=>{
      if(syntheticAway&&active()&&!syntheticProbe){
        syntheticProbe=controls.probe(null).catch(()=>{}).finally(()=>{syntheticProbe=null;});
      }
    },45);
    const stopProbe=()=>{syntheticAway=false;clearInterval(probeTimer);};
    window.addEventListener('pagehide',stopProbe,{once:true});
    try {
      const control=action=>invoke('desktop_resource_probe',{action});const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const require=(v,m)=>{if(!v)throw Error(m);};
      const actual=()=>{const gl=$('canvas').getContext('webgl2');return {adapter:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),raster:[$('canvas').width,$('canvas').height],dpi:devicePixelRatio};};
      async function until(check,n=12000){const until=performance.now()+n;do{if(await check())return;await sleep(50);}while(performance.now()<until);throw Error('observer condition timed out '+JSON.stringify({quiet:quietEvidence(),visible:visibleState(),counts:counts()}));}
      const rearHairChecks=[],rearHairTrial=packageObserver&&h.rearHairQuietIdleTrial===true;
      function rearHairWitness(label,form){
        if(!rearHairTrial)return null;
        const r=h.rearHairReceipt?.();
        require(r?.available===true&&r.requested===true&&r.classic===false&&r.form===form&&r.stale===false&&r.ready===(form==='chibi'),'mixed or failed native paint/idle trial '+label);
        const t=r.texture;
        require(form==='mature'?r.owner===null&&r.chartSha256===null
          :r.owner?.modelEpoch===r.modelEpoch&&r.chartSha256==='21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d'&&t?.ready===true&&t.textureWidth===512&&t.textureHeight===768,'native paint receipt missing '+label);
        rearHairChecks.push({label,receipt:r});return r;
      }
      const waitReduced=()=>until(()=>idleClock?.reduced===true);
      async function waitVisible(v){const until=performance.now()+10000;while(performance.now()<until){if(!!active()===v&&visibleState().hidden===!v&&(!v||!document.hidden))return;await sleep(100);}throw Error('private background visibility refused '+JSON.stringify(visibleState()));}
      // Use existing native tray show/hide and production RAF, explicit lock on autonomy (not rendering).
      await control('show');await waitVisible(true);await invoke('window_location',{target:[.5,1],stroll:null});await h.syncNav();await permit(false);await visibility();
      if(h.awakeSitCheck){
        h.setStage('private awake sit actual menu and RAF');
        const {checkAwakeSit}=await import('./check_awake_sit.mjs');
        const result=await checkAwakeSit({...h,controls:{...controls,probe:resourceProbe}},control);
        await invoke('desktop_verify',{passed:result.passed,stage:JSON.stringify(result)});
      }else if(h.idleLifecycleCheck){
        const {checkIdleLifecycle}=await import('./check_idle_lifecycle.mjs');
        const life=await checkIdleLifecycle({invoke,control,controls:{...controls,probe:resourceProbe},pauseAway,switchForm,posture,permit,poll,quietEvidence,counts,visibleState,waitVisible,idleClock});
        await invoke('desktop_verify',{passed:life.passed===true,stage:JSON.stringify({idleLifecycle:true,...life})});
      }else if(h.idleActivityCheck){
        h.setStage('private actual idle activity');
        const {checkIdleActivity}=await import('./check_idle_activity.mjs');
        const result=await checkIdleActivity({...h,controls:{...controls,probe:resourceProbe}});
        await invoke('desktop_verify',{passed:result.passed===true,stage:JSON.stringify({idleActivity:true,...result})});
      }else{
        const windows=[];rearHairWitness("initial","chibi");
        for(const [name,visible] of [['a',true],['b',false],['a2',true]]){
          h.setStage('isolated idle resource '+name);const warmFrom=counts();await control(visible?'show':'hide');await waitVisible(visible);
          // Give the real tray/visibility path time to resume before issuing the stand command; it shares the same life generation.
          await sleep(name==='a'?12000:5000);if(visible){const warm=counts();require(warm.draws>warmFrom.draws&&warm.polls>warmFrom.polls,'restore missing native draws or life polls '+JSON.stringify({warmFrom,warm,state:visibleState(),completed:windows}));await permit(false);await posture('idle');await sleep(1500);}
          if(visible)await resourceProbe(null);
          if(visible&&policyEnabled){const samples=[];for(let i=0;i<18&&counts().paired===warmFrom.paired;i++){samples.push(quietEvidence());await sleep(250);}require(counts().paired>warmFrom.paired,'no paired idle after real stand, qualification: '+JSON.stringify(samples.slice(-4)));}
          const paintBefore=rearHairWitness(name+"-begin","chibi");
          const from=counts(),stateBefore=visibleState(),bodyBefore=h.bodyTimestamp(),t0=performance.now(),nativeBefore=await control('begin-'+name);
          await sleep(31000);const nativeAfter=await control('end-'+name),t1=performance.now(),to=counts(),stateAfter=visibleState();
          const paintAfter=rearHairWitness(name+"-end","chibi");
          if(rearHairTrial)require(paintBefore.modelEpoch===paintAfter.modelEpoch,"paint owner changed across measured window");
          const delta=Object.fromEntries(Object.keys(to).map(k=>[k,to[k]-from[k]]));
          require(stateBefore.active===visible&&stateAfter.active===visible&&nativeBefore.visible===visible&&nativeAfter.visible===visible&&!nativeBefore.minimized&&!nativeAfter.minimized,'native or page visibility not stable');
          require(!stateBefore.moving&&!stateAfter.moving&&!stateBefore.toy&&!stateAfter.toy&&!stateBefore.desk&&!stateAfter.desk&&stateBefore.posture==='idle'&&stateAfter.posture==='idle'&&delta.nonIdlePolls===0,'activity contaminated fixed idle '+JSON.stringify({stateBefore,stateAfter,delta}));
          require(visible?delta.raf>0&&delta.draws>0&&delta.polls>0:delta.raf===0&&delta.draws===0&&delta.polls===0,'production draw/poll visibility gate failed '+JSON.stringify({delta,stateBefore,stateAfter,completed:windows}));
          windows.push({name,visible,elapsedMs:t1-t0,bodyElapsedMs:h.bodyTimestamp()-bodyBefore,nativeBefore,nativeAfter,stateBefore,stateAfter,...delta});
        }
        let idleTouch=null,uiObserver=null;
        if(policyEnabled){
          require(windows.filter(w=>w.visible).every(w=>w.paired>0&&w.skips>0&&w.steps>=w.paired&&w.steps<=2*w.paired),'no qualified paired cadence in actual visible windows');
          await waitReduced();
        }
        if(policyEnabled||packageObserver){
          const canvas=$('canvas'),r=canvas.getBoundingClientRect();let point=null;
          for(let y=.30;y<=.62&&!point;y+=.025)for(let x=.30;x<=.70;x+=.025)if(h.rig().contactAt(x,y).part==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===canvas){point=[x,y];break;}
          require(point,'no actual visible body hit in private frame');const old={...idleTrace},start=idleWakes.length,beforeTouch=counts();
          require(await resourceProbe(point)===false,'native own body route not accepted');
          for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:71,clientX:r.left+point[0]*r.width,clientY:r.top+point[1]*r.height,button:0,buttons:type==='pointerup'?0:1}));
          await sleep(doubleClickMs+250);const events=idleWakes.slice(start),first=events.find(e=>e.wasReduced),press=events.find(e=>e.reason==='body-press'),reflect=events.find(e=>e.reason==='touch-reflect'),native=events.find(e=>e.reason==='native-feedback');
          const nextDraw=e=>e&&e.firstDrawMs>=0&&e.firstDrawMs<250&&e.rafOffset>=0&&e.rafOffset<=1;if(policyEnabled)require(first?.reason==='pointer-near'&&first.wasReduced===true&&nextDraw(first)&&nextDraw(press)&&nextDraw(reflect)&&nextDraw(native),'first actual reduced wake or subsequent native body feedback missed next draw '+JSON.stringify(events));else require(counts().draws>beforeTouch.draws&&!events.length,'full-rate observer lost actual response draw');
          require(idleTrace.receipts===old.receipts+1&&idleTrace.accepted===old.accepted+1&&idleTrace.bubbleRequests===old.bubbleRequests&&idleTrace.attentionPulses+idleTrace.reflections>old.attentionPulses+old.reflections,'body feedback receipt not unique');
          require(!idleClock?.reduced,'pointer interaction remained reduced');
          idleTouch={source:'actual visible body mesh hit; synthetic controls.probe point and DOM pointer events; native touch receipt, not physical mouse input',first,press,reflect,native,events,receipts:1,accepted:1,feedback:idleTrace.attentionPulses+idleTrace.reflections-old.attentionPulses-old.reflections};
          await resourceProbe(null);
        }
        if(packageObserver){
          // Ordinary setup remains marker/argv-driven, never supplied by this observer.
          const stableFull=async(name,ms=800)=>{
            const from=counts(),end=performance.now()+ms;
            do{require(!idleClock?.reduced&&counts().paired===from.paired,name+' unexpectedly paired');await sleep(100);}while(performance.now()<end);
            const to=counts();require(to.draws>from.draws&&to.bodySteps>from.bodySteps,name+' no actual full draw/step');
            return {draws:to.draws-from.draws,steps:to.bodySteps-from.bodySteps,paired:to.paired-from.paired};
          };
          uiObserver={modelBound:quietEvidence().idleModelBound,policyEnabled};
          if(policyEnabled){
            await resourceProbe(null);await waitReduced();
            const expired=performance.now();await pauseAway();
            await until(()=>!idleClock.reduced&&quietEvidence().admission?.pointerAt!==null&&performance.now()-quietEvidence().admission.pointerAt>200);
            uiObserver.expired=await stableFull('missing away');
            await resourceProbe(undefined);
            require(quietEvidence().admission?.pointer!==false&&!quietEvidence().eligible,'bad sample retained away authority');
            uiObserver.bad=await stableFull('bad away');
            const recoverAfter=performance.now();await resourceProbe(null);await waitReduced();
            const a=quietEvidence().admission;
            require(a.pointer===false&&a.pointerAt>=recoverAfter&&a.quietAt>=expired,'stale evidence restored cadence');
            uiObserver.recovered={pointerAt:a.pointerAt,quietAt:a.quietAt,revision:a.revision};
          }
          let ready=0;const off=await window.__TAURI__.event.listen('aqua:idle-fixture-ready',()=>ready++);
          try{
            await controls.command('chat');
            await until(async()=>{const b=await control('bubble-state');return ready>0&&b.known&&b.exists&&b.visible&&!b.minimized;});
            await resourceProbe(null);
            uiObserver.chat=await stableFull('visible real chat',2300);
            await control('bubble-x');await until(async()=>{const b=await control('bubble-state');return b.known&&!b.exists&&b.destroyed;});
            if(policyEnabled)await waitReduced();
          }finally{off();}
          await posture('read');
          await until(()=>visibleState().posture==='read'&&quietEvidence().activity?.read>.85,18000);
          uiObserver.read=await stableFull('reading',2300);
          await posture('idle');await until(()=>visibleState().posture==='idle'&&quietEvidence().activity&&Object.values(quietEvidence().activity).every(v=>Math.abs(v)<.01));
          if(policyEnabled)await waitReduced();
          await switchForm('mature');await posture('idle');await resourceProbe(null);
          await until(()=>h.form()==='mature'&&active()&&visibleState().posture==='idle'&&quietEvidence().activity&&Object.values(quietEvidence().activity).every(v=>Math.abs(v)<.01));
          uiObserver.mature=await stableFull('Mature',2700);rearHairWitness('mature','mature');
          await switchForm('chibi');await posture('idle');await resourceProbe(null);await until(()=>h.form()==='chibi'&&active());
          if(policyEnabled){await waitReduced();uiObserver.returnQ=quietEvidence().admission;require(quietEvidence().idleModelBound,'returned Q lost digest binding');}
          else uiObserver.returnQ=await stableFull('full-rate returned Q');
          rearHairWitness('returnQ','chibi');
        }
        await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'private non-input native Q standing; same owner rest command at each visible start, normal quiet life cadence, same 45ms synthetic own-window away refresh for both policies, suspended while hidden, no model or system pointer polling; DWM background',form:h.form(),windows,resourceIdle30,resourceSampledTextures,idlePackageObserver:packageObserver,ordinaryIdleProfile:packageObserver&&h.ordinaryIdleProfile===true,idleProfile:packageObserver?h.idleProfile:null,...(rearHairTrial?{rearHairQuietIdleTrial:true,rearHairChecks}:{}),uiObserver,textureUploadInfo:h.rig().textureUploadInfo(),idleTouch,...actual(),counts:'successful WebGL render submissions; not compositor FPS'})});
      }
    }finally{stopProbe();window.removeEventListener('pagehide',stopProbe);}
}
