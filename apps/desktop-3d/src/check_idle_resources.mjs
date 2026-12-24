// Native non-input QA only. The installed companion does not start this fixture.
export async function checkIdleResources(h){
    const {invoke,controls,idleTrace,resourceIdle30,resourceSampledTextures,idleClock,idleWakes,doubleClickMs,active,counts,quietEvidence,visibleState,switchForm,posture,permit,poll,visibility}=h;
    const $=q=>document.querySelector(q);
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
      async function waitVisible(v){const until=performance.now()+10000;while(performance.now()<until){if(!!active()===v&&visibleState().hidden===!v&&(!v||!document.hidden))return;await sleep(100);}throw Error('private background visibility refused '+JSON.stringify(visibleState()));}
      // Use existing native tray show/hide and production RAF, explicit lock on autonomy (not rendering).
      await control('show');await waitVisible(true);await invoke('window_location',{target:[.5,1],stroll:null});await h.syncNav();await permit(false);await visibility();
      if(h.idleLifecycleCheck){
        const {checkIdleLifecycle}=await import('./check_idle_lifecycle.mjs');
        const life=await checkIdleLifecycle({invoke,control,controls:{...controls,probe:resourceProbe},pauseAway,switchForm,posture,permit,poll,quietEvidence,counts,visibleState,waitVisible,idleClock});
        await invoke('desktop_verify',{passed:life.passed===true,stage:JSON.stringify({idleLifecycle:true,...life})});
      }else if(h.idleActivityCheck){
        h.setStage('private actual idle activity');
        const {checkIdleActivity}=await import('./check_idle_activity.mjs');
        const result=await checkIdleActivity({...h,controls:{...controls,probe:resourceProbe}});
        await invoke('desktop_verify',{passed:result.passed===true,stage:JSON.stringify({idleActivity:true,...result})});
      }else{
        const windows=[];
        for(const [name,visible] of [['a',true],['b',false],['a2',true]]){
          h.setStage('isolated idle resource '+name);const warmFrom=counts();await control(visible?'show':'hide');await waitVisible(visible);
          // Give the real tray/visibility path time to resume before issuing the stand command; it shares the same life generation.
          await sleep(name==='a'?12000:5000);if(visible){const warm=counts();require(warm.draws>warmFrom.draws&&warm.polls>warmFrom.polls,'restore missing native draws or life polls '+JSON.stringify({warmFrom,warm,state:visibleState(),completed:windows}));await permit(false);await posture('idle');await sleep(1500);}
          if(visible)await resourceProbe(null);
          if(visible&&resourceIdle30){const samples=[];for(let i=0;i<18&&counts().paired===warmFrom.paired;i++){samples.push(quietEvidence());await sleep(250);}require(counts().paired>warmFrom.paired,'no paired idle after real stand, qualification: '+JSON.stringify(samples.slice(-4)));}
          const from=counts(),stateBefore=visibleState(),bodyBefore=h.bodyTimestamp(),t0=performance.now(),nativeBefore=await control('begin-'+name);
          await sleep(31000);const nativeAfter=await control('end-'+name),t1=performance.now(),to=counts(),stateAfter=visibleState();
          const delta=Object.fromEntries(Object.keys(to).map(k=>[k,to[k]-from[k]]));
          require(stateBefore.active===visible&&stateAfter.active===visible&&nativeBefore.visible===visible&&nativeAfter.visible===visible&&!nativeBefore.minimized&&!nativeAfter.minimized,'native or page visibility not stable');
          require(!stateBefore.moving&&!stateAfter.moving&&!stateBefore.toy&&!stateAfter.toy&&!stateBefore.desk&&!stateAfter.desk&&stateBefore.posture==='idle'&&stateAfter.posture==='idle'&&delta.nonIdlePolls===0,'activity contaminated fixed idle '+JSON.stringify({stateBefore,stateAfter,delta}));
          require(visible?delta.raf>0&&delta.draws>0&&delta.polls>0:delta.raf===0&&delta.draws===0&&delta.polls===0,'production draw/poll visibility gate failed '+JSON.stringify({delta,stateBefore,stateAfter,completed:windows}));
          windows.push({name,visible,elapsedMs:t1-t0,bodyElapsedMs:h.bodyTimestamp()-bodyBefore,nativeBefore,nativeAfter,stateBefore,stateAfter,...delta});
        }
        let idleTouch=null;
        if(resourceIdle30){
          require(windows.filter(w=>w.visible).every(w=>w.paired>0&&w.skips>0&&w.steps>=w.paired&&w.steps<=2*w.paired),'no qualified paired cadence in actual visible windows');
          const end=performance.now()+12000;while(!idleClock.reduced&&performance.now()<end)await sleep(25);require(idleClock.reduced,'no actual quiescent opportunity to test wake');
          const canvas=$('canvas'),r=canvas.getBoundingClientRect();let point=null;
          for(let y=.30;y<=.62&&!point;y+=.025)for(let x=.30;x<=.70;x+=.025)if(h.rig().contactAt(x,y).part==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===canvas){point=[x,y];break;}
          require(point,'no actual visible body hit in private frame');const old={...idleTrace},start=idleWakes.length;
          require(await resourceProbe(point)===false,'native own body route not accepted');
          for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:71,clientX:r.left+point[0]*r.width,clientY:r.top+point[1]*r.height,button:0,buttons:type==='pointerup'?0:1}));
          await sleep(doubleClickMs+250);const events=idleWakes.slice(start),first=events.find(e=>e.wasReduced),press=events.find(e=>e.reason==='body-press'),reflect=events.find(e=>e.reason==='touch-reflect'),native=events.find(e=>e.reason==='native-feedback');
          const nextDraw=e=>e&&e.firstDrawMs>=0&&e.firstDrawMs<250&&e.rafOffset>=0&&e.rafOffset<=1;require(first?.reason==='pointer-near'&&first.wasReduced===true&&nextDraw(first)&&nextDraw(press)&&nextDraw(reflect)&&nextDraw(native),'first actual reduced wake or subsequent native body feedback missed next draw '+JSON.stringify(events));
          require(idleTrace.receipts===old.receipts+1&&idleTrace.accepted===old.accepted+1&&idleTrace.bubbleRequests===old.bubbleRequests&&idleTrace.attentionPulses+idleTrace.reflections>old.attentionPulses+old.reflections,'body feedback receipt not unique');
          require(!idleClock.reduced,'pointer interaction remained reduced');
          idleTouch={source:'actual visible body mesh hit; synthetic controls.probe point and DOM pointer events; native touch receipt, not physical mouse input',first,press,reflect,native,events,receipts:1,accepted:1,feedback:idleTrace.attentionPulses+idleTrace.reflections-old.attentionPulses-old.reflections};
          await resourceProbe(null);
        }
        await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'private non-input native Q standing; same owner rest command at each visible start, normal quiet life cadence, same 45ms synthetic own-window away refresh for both policies, suspended while hidden, no model or system pointer polling; DWM background',form:h.form(),windows,resourceIdle30,resourceSampledTextures,textureUploadInfo:h.rig().textureUploadInfo(),idleTouch,...actual(),counts:'successful WebGL render submissions; not compositor FPS'})});
      }
    }finally{stopProbe();window.removeEventListener('pagehide',stopProbe);}
}
