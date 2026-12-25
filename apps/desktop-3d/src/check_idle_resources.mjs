// Native non-input QA only. The installed companion does not start this fixture.
import {editorInkSnapshot} from './pet_gesture.mjs';
import {DUAL_IDLE_PROFILE,ROUNDED_DUAL_IDLE_PROFILE,HEEL_DUAL_IDLE_PROFILE} from './idle_cadence.mjs';
export async function checkIdleResources(h){
    const {invoke,controls,idleTrace,resourceIdle30,resourceSampledTextures,idleClock,idleWakes,doubleClickMs,active,counts,quietEvidence,visibleState,switchForm,posture,permit,poll,visibility}=h;
    const $=q=>document.querySelector(q);
    const packageObserver=h.idlePackageObserver===true,policyEnabled=resourceIdle30||packageObserver&&h.ordinaryIdleProfile===true;
    const dualPolicy=packageObserver&&policyEnabled&&[DUAL_IDLE_PROFILE,ROUNDED_DUAL_IDLE_PROFILE,HEEL_DUAL_IDLE_PROFILE].includes(h.idleProfile);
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
      const figureFinish=h.rig().figureFinish,finishEvidence=[];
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
      // The observer only reads the actual submitted pose. It never selects a
      // cranial solver or a model, and uses the same counters in both policies.
      function observeQuietPose(form){
        const owner=h.rig(),epoch=h.rearHairReceipt?.()?.modelEpoch;
        let bmin=1,bmax=0,open=0,closed=0,jaw=0,mixed=0,draws=0,profileDraws=0,maxRecords=0,minRecords=Infinity,binding=null,bindingNodes=[];
        h.observeDraw((p,v)=>{
          draws++;if(v!==owner||h.form()!==form||visibleState().posture!=='idle')mixed++;
          const r=p.secondary?.breath,b=p.blendShapes?.blink;
          if(Number.isFinite(r)){bmin=Math.min(bmin,r);bmax=Math.max(bmax,r);}
          if(b<.1)open++;if(b>.8)closed++;if(p.blendShapes?.jawOpen>.02)jaw++;
          const k=p.cranialKinematic;
          if(k){
            profileDraws++;if(binding&&k.binding!==binding)mixed++;
            if(!binding){binding=k.binding;bindingNodes=binding.bindings.map(b=>binding.owner[b.i]?.name??String(b.i));}
            const records=k.records.size;maxRecords=Math.max(maxRecords,records);minRecords=Math.min(minRecords,records);
          }
        });
        return ()=>{
          h.observeDraw(null);
          require(h.rig()===owner&&h.form()===form&&h.rearHairReceipt?.()?.modelEpoch===epoch,'quiet pose owner changed');
          return {form,epoch,sourceSha256:h.rearHairReceipt?.()?.sourceSha256,figureFinish:owner.figureFinish,raster:actual(),textures:owner.textureUploadInfo(),draws,breathRange:bmax-bmin,open,closed,jaw,mixed,profileDraws,bindingNodes,bindingCount:bindingNodes.length,minRecords:profileDraws?minRecords:0,maxRecords};
        };
      }
      // Outside all 31s measurement windows: one exact current visible draw
      // per form. The original-color default framebuffer is not the editor
      // bitmap. The latter is a filtered depth-tested body ID pass, no props
      // and no soft shadow. No second renderer or modified pose is used.
      async function observeFinish(form){
        if(figureFinish!=='skin-contact')return;
        const r={form,figureFinish,sourceSha256:h.rearHairReceipt?.()?.sourceSha256,raster:null,passed:false};finishEvidence.push(r);
        let done=false;
        h.observeDraw((p,v,c)=>{
          if(done||v!==h.rig()||h.form()!==form||visibleState().posture!=='idle'||p.locomotion!=='ground'||Math.hypot(...p.rootVelocity)>.01||!p.footContacts?.L?.planted||!p.footContacts?.R?.planted)return;
          done=true;
          try{
            r.figureFinish=v.figureFinish;const a=v.readFramePixels(p);if(!a||a.pose!==p||a.origin!=='bottom-left')throw Error('missing actual normal submitted frame');
            const {width:w,height:h0,rgba:normal}=a;r.raster=[w,h0];r.normalPng=c.toDataURL('image/png').split(',')[1];
            const b=v.readBodyFrame(p),after=v.readFramePixels(p);r.scope=b?.scope??null;
            if(!b||b.scope!=='body-layout'||b.pose!==p||b.origin!==a.origin||b.width!==w||b.height!==h0||!after||after.pose!==p||after.width!==w||after.height!==h0)throw Error('invalid actual editor body receipt');
            r.sameRaster=normal.length===after.rgba.length&&normal.every((x,i)=>x===after.rgba[i]);
            const ink=editorInkSnapshot(b.rgba,w,h0,undefined,b.origin);if(!ink)throw Error('body ID ink empty');
            const point=i=>[(i%w+.5)/w,(h0-1-Math.floor(i/w)+.5)/h0];
            const pixels=w*h0,shadow=new Uint8Array(pixels);let count=0,shadowIndex=-1,bodyIndex=-1,bgIndex=-1,bestAlpha=-1;
            // On the actual lower footprint, test the premultiplied soft
            // shadow shader's RGB ratio and a non-body alpha pixel. This
            // excludes similarly colored opaque clothing and AA at the rim.
            for(let i=0;i<pixels;i++){
              const off=4*i,a0=normal[off+3],m=b.rgba[off+3],x=(i%w+.5)/w,y=(h0-1-Math.floor(i/w)+.5)/h0;
              if(!m&&a0>=8&&a0<=61&&y>=ink.bottom-.08&&y<=ink.bottom+.06&&Math.abs(normal[off]-.12*a0)<=2&&Math.abs(normal[off+1]-.15*a0)<=2&&Math.abs(normal[off+2]-.23*a0)<=2){shadow[i]=1;count++;}
              if(bodyIndex<0&&m>240&&x>.42&&x<.58&&y>.32&&y<.60)bodyIndex=i;
              if(bgIndex<0&&!m&&!a0&&x<.05&&y<.05)bgIndex=i;
            }
            // Require a real multi-pixel patch rather than one coincidental
            // low-alpha material/edge; then cross-check its actual pick ID.
            for(let i=w;i<pixels-w;i++)if(shadow[i]&&i%w>0&&i%w<w-1){const local=shadow[i-1]+shadow[i+1]+shadow[i-w]+shadow[i+w];if(local>=2&&normal[4*i+3]>bestAlpha){shadowIndex=i;bestAlpha=normal[4*i+3];}}
            const inspect=i=>{if(i<0)return null;const q=point(i),hit=v.contactAt(...q);return {point:q,rgba:Array.from(normal.subarray(4*i,4*i+4)),idRgba:Array.from(b.rgba.subarray(4*i,4*i+4)),part:hit.part,alpha:hit.alpha,editorHit:ink.hit(q)};};
            r.shadowPixels=count;r.shadow=inspect(shadowIndex);r.background=inspect(bgIndex);r.body=inspect(bodyIndex);r.bounds={left:ink.left,top:ink.top,right:ink.right,bottom:ink.bottom};
            r.passed=r.figureFinish==='skin-contact'&&r.sameRaster&&!!r.shadow&&r.shadow.part===null&&!r.shadow.editorHit&&!!r.background&&r.background.part===null&&!r.background.editorHit&&['head','body','tail'].includes(r.body?.part)&&r.body.editorHit;
          }catch(error){r.error=String(error);}
        });
        try{await until(()=>done,5000);}catch(error){r.error=String(error);}finally{h.observeDraw(null);}
      }
      async function waitVisible(v){const until=performance.now()+10000;while(performance.now()<until){if(!!active()===v&&visibleState().hidden===!v&&(!v||!document.hidden))return;await sleep(100);}throw Error('private background visibility refused '+JSON.stringify(visibleState()));}
      // Use existing native tray show/hide and production RAF, explicit lock on autonomy (not rendering).
      await control('show');await waitVisible(true);await invoke('window_location',{target:[.5,1],stroll:null});await h.syncNav();await permit(false);await visibility();
      if(h.cranialCost){
        const result=await checkCranialResource(h,control,resourceProbe,actual);
        await invoke('desktop_verify',{passed:result.passed,stage:JSON.stringify(result)});
      }else if(h.awakeSitCheck){
        h.setStage('private awake sit actual menu and RAF');
        const {checkAwakeSit}=await import('./check_awake_sit.mjs');
        const result=await checkAwakeSit({...h,controls:{...controls,probe:resourceProbe}},control);
        await invoke('desktop_verify',{passed:result.passed,stage:JSON.stringify(result)});
      }else if(h.walkReadHandoff){
        h.setStage('private ordinary Mature ground-to-book handoff');
        const {checkWalkReadHandoff}=await import('./check_idle_activity.mjs');
        const result=await checkWalkReadHandoff({...h,controls:{...controls,probe:resourceProbe}});
        await invoke('desktop_verify',{passed:result.passed===true,stage:JSON.stringify({walkReadHandoff:true,...result})});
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
          const finishPose=rearHairTrial&&visible?observeQuietPose('chibi'):null;
          const from=counts(),stateBefore=visibleState(),bodyBefore=h.bodyTimestamp(),t0=performance.now(),nativeBefore=await control('begin-'+name);
          await sleep(31000);const nativeAfter=await control('end-'+name),t1=performance.now(),to=counts(),stateAfter=visibleState();
          const poseEvidence=finishPose?.()??null;
          const paintAfter=rearHairWitness(name+"-end","chibi");
          if(rearHairTrial)require(paintBefore.modelEpoch===paintAfter.modelEpoch,"paint owner changed across measured window");
          const delta=Object.fromEntries(Object.keys(to).map(k=>[k,to[k]-from[k]]));
          require(stateBefore.active===visible&&stateAfter.active===visible&&nativeBefore.visible===visible&&nativeAfter.visible===visible&&!nativeBefore.minimized&&!nativeAfter.minimized,'native or page visibility not stable');
          require(!stateBefore.moving&&!stateAfter.moving&&!stateBefore.toy&&!stateAfter.toy&&!stateBefore.desk&&!stateAfter.desk&&stateBefore.posture==='idle'&&stateAfter.posture==='idle'&&delta.nonIdlePolls===0,'activity contaminated fixed idle '+JSON.stringify({stateBefore,stateAfter,delta}));
          require(visible?delta.raf>0&&delta.draws>0&&delta.polls>0:delta.raf===0&&delta.draws===0&&delta.polls===0,'production draw/poll visibility gate failed '+JSON.stringify({delta,stateBefore,stateAfter,completed:windows}));
          windows.push({name,visible,elapsedMs:t1-t0,bodyElapsedMs:h.bodyTimestamp()-bodyBefore,nativeBefore,nativeAfter,stateBefore,stateAfter,...delta,...(poseEvidence?{poseEvidence}:{})});
        }
        await observeFinish('chibi');
        let idleTouch=null,uiObserver=null;
        if(policyEnabled){
          require(windows.filter(w=>w.visible).every(w=>w.paired>0&&w.skips>0&&w.steps>=w.paired&&w.steps<=2*w.paired),'no qualified paired cadence in actual visible windows');
          await waitReduced();
        }
        const touchWake=async()=>{
          const canvas=$('canvas'),r=canvas.getBoundingClientRect();let point=null;
          for(let y=.30;y<=.62&&!point;y+=.025)for(let x=.30;x<=.70;x+=.025)if(h.rig().contactAt(x,y).part==='body'&&document.elementFromPoint(r.left+x*r.width,r.top+y*r.height)===canvas){point=[x,y];break;}
          require(point,'no actual visible body hit in private frame');const old={...idleTrace},start=idleWakes.length,beforeTouch=counts();
          require(await resourceProbe(point)===false,'native own body route not accepted');
          let released=null,firstSubmitMs=null,firstAcceptedSubmitMs=null;
          h.observeDraw(()=>{
            if(released===null)return;
            const elapsed=performance.now()-released;
            firstSubmitMs??=elapsed;
            if(idleTrace.accepted===old.accepted+1)firstAcceptedSubmitMs??=elapsed;
          });
          try{
            for(const type of ['pointerdown','pointerup']){
              if(type==='pointerup')released=performance.now();
              canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'mouse',isPrimary:true,pointerId:71,clientX:r.left+point[0]*r.width,clientY:r.top+point[1]*r.height,button:0,buttons:type==='pointerup'?0:1}));
            }
            await sleep(doubleClickMs+250);
          }finally{h.observeDraw(null);}
          const events=idleWakes.slice(start),first=events.find(e=>e.wasReduced),press=events.find(e=>e.reason==='body-press'),reflect=events.find(e=>e.reason==='touch-reflect'),native=events.find(e=>e.reason==='native-feedback');
          const nextDraw=e=>e&&e.firstDrawMs>=0&&e.firstDrawMs<250&&e.rafOffset>=0&&e.rafOffset<=1;if(policyEnabled)require(first?.reason==='pointer-near'&&first.wasReduced===true&&nextDraw(first)&&nextDraw(press)&&nextDraw(reflect)&&nextDraw(native),'first actual reduced wake or subsequent native body feedback missed next draw '+JSON.stringify(events));else require(counts().draws>beforeTouch.draws&&!events.length,'full-rate observer lost actual response draw');
          require(idleTrace.receipts===old.receipts+1&&idleTrace.accepted===old.accepted+1&&idleTrace.bubbleRequests===old.bubbleRequests&&idleTrace.attentionPulses+idleTrace.reflections>old.attentionPulses+old.reflections,'body feedback receipt not unique');
          require(!idleClock?.reduced,'pointer interaction remained reduced');
          const receipt={source:'actual visible body mesh hit; synthetic controls.probe point and DOM pointer events; native touch receipt, not physical mouse input',first,press,reflect,native,events,firstSubmitMs,firstAcceptedSubmitMs,receipts:1,accepted:1,feedback:idleTrace.attentionPulses+idleTrace.reflections-old.attentionPulses-old.reflections};
          await resourceProbe(null);return receipt;
        };
        if(policyEnabled||packageObserver)idleTouch=await touchWake();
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
          const chatWake=async()=>{
            let ready=0;const off=await window.__TAURI__.event.listen('aqua:idle-fixture-ready',()=>ready++);
            try{
              await controls.command('chat');
              await until(async()=>{const b=await control('bubble-state');return ready>0&&b.known&&b.exists&&b.visible&&!b.minimized;});
              await resourceProbe(null);
              const receipt=await stableFull('visible real chat',2300);
              await control('bubble-x');await until(async()=>{const b=await control('bubble-state');return b.known&&!b.exists&&b.destroyed;});
              if(policyEnabled)await waitReduced();
              return receipt;
            }finally{off();}
          };
          uiObserver.chat=await chatWake();
          await posture('read');
          await until(()=>visibleState().posture==='read'&&quietEvidence().activity?.read>.85,18000);
          uiObserver.read=await stableFull('reading',2300);
          await posture('idle');await until(()=>visibleState().posture==='idle'&&quietEvidence().activity&&Object.values(quietEvidence().activity).every(v=>Math.abs(v)<.01));
          if(policyEnabled)await waitReduced();
          await switchForm('mature');await posture('idle');await resourceProbe(null);
          await until(()=>h.form()==='mature'&&active()&&visibleState().posture==='idle'&&quietEvidence().activity&&Object.values(quietEvidence().activity).every(v=>Math.abs(v)<.01));
          if(rearHairTrial){
            // The painted marker is also known on full-rate rollback; the
            // dual policy name is intentionally not exposed when disabled.
            // Reuse an existing visible native marker after the Q A/B/A
            // sequence. Only the test reader assigns it the mature phase.
            h.setStage('isolated idle resource mature');
            await permit(false);const lease=await posture('idle');await resourceProbe(null);await sleep(1500);
            require(lease?.display_posture==='idle'&&lease.next_at-lease.changed_at>=45,'Mature fixed idle lease unavailable');
            if(dualPolicy){await waitReduced();require(quietEvidence().idleModelBound,'Mature actual digest not bound');}
            const finishPose=observeQuietPose('mature'),from=counts(),stateBefore=visibleState(),body=h.bodyTimestamp(),t0=performance.now(),nativeBefore=await control('begin-a');
            await sleep(31000);const nativeAfter=await control('end-a'),t1=performance.now(),to=counts(),stateAfter=visibleState();
            const witness=finishPose(),elapsed=t1-t0,bodyDelta=h.bodyTimestamp()-body,delta=Object.fromEntries(Object.keys(to).map(k=>[k,to[k]-from[k]]));
            const m=uiObserver.mature={draws:delta.draws,steps:delta.bodySteps,paired:delta.paired,skips:delta.skips,elapsedMs:elapsed,bodyElapsedMs:bodyDelta,breathRange:witness.breathRange,open:witness.open,closed:witness.closed,mixed:witness.mixed};
            require(nativeBefore.visible&&nativeAfter.visible&&!nativeBefore.minimized&&!nativeAfter.minimized&&stateBefore.active&&stateAfter.active
              &&stateAfter.posture==='idle'&&!stateAfter.moving&&!stateAfter.toy&&!stateAfter.desk&&!delta.nonIdlePolls&&delta.polls>0
              &&m.draws>0&&m.steps>0&&Math.abs(bodyDelta-elapsed)<1000
              &&m.breathRange>.35&&m.open>0&&m.closed>0&&!m.mixed
              &&(dualPolicy?m.paired>0&&m.skips>0&&!quietEvidence().loading:m.paired===0&&m.skips===0),'Mature measured quiet pose/cadence failed '+JSON.stringify(m));
            windows.push({name:'mature',visible:true,elapsedMs:elapsed,bodyElapsedMs:bodyDelta,nativeBefore,nativeAfter,stateBefore,stateAfter,...delta,poseEvidence:witness});
          }else uiObserver.mature=await stableFull('Mature',2700);
          await observeFinish('mature');
          if(dualPolicy){await posture('idle');await resourceProbe(null);await waitReduced();
            // Expired and fresh native evidence around a real M touch, then
            // the same actual chat and owner map navigation already used for Q.
            await pauseAway();await until(()=>!idleClock.reduced&&performance.now()-(quietEvidence().admission?.pointerAt??0)>200);
            uiObserver.matureExpired=await stableFull('Mature missing away');
            const after=performance.now();await resourceProbe(null);await waitReduced();
            const recovered=quietEvidence().admission;
            require(recovered.pointerAt>=after&&recovered.pointer===false,'Mature missing-away authority replay');
            idleWakes.length=0;uiObserver.matureTouch=await touchWake();await waitReduced();
            uiObserver.matureChat=await chatWake();
            // Existing verified owner map and native arrival, not a second
            // navigation implementation. Reset rest time before its real use.
            await posture('idle');await resourceProbe(null);await waitReduced();
            const {checkOwnerGroundTravel}=await import('./check_idle_activity.mjs'),rows=[];
            uiObserver.matureTravel=await checkOwnerGroundTravel({...h,controls:{...controls,probe:resourceProbe}},{
              step:async(_name,fn)=>fn(),until:(_name,fn,limit)=>until(fn,limit),reduced:async()=>{await waitReduced();},need:require,rows,sleep});
          }else if(rearHairTrial&&!policyEnabled){await posture('idle');await resourceProbe(null);idleWakes.length=0;uiObserver.matureTouch=await touchWake();}
          rearHairWitness('mature','mature');
          await switchForm('chibi');await posture('idle');await resourceProbe(null);await until(()=>h.form()==='chibi'&&active());
          if(policyEnabled){await waitReduced();uiObserver.returnQ=quietEvidence().admission;require(quietEvidence().idleModelBound,'returned Q lost digest binding');}
          else uiObserver.returnQ=await stableFull('full-rate returned Q');
          rearHairWitness('returnQ','chibi');
        }
        await invoke('desktop_verify',{passed:true,stage:JSON.stringify({scope:'private non-input native Q standing A/B/A; painted package also M standing, same owner rest command at each visible start, normal quiet life cadence, same 45ms synthetic own-window away refresh for both policies, suspended while hidden, no model or system pointer polling; DWM background',form:h.form(),windows,resourceIdle30,resourceSampledTextures,idlePackageObserver:packageObserver,ordinaryIdleProfile:packageObserver&&h.ordinaryIdleProfile===true,idleProfile:packageObserver?h.idleProfile:null,...(rearHairTrial?{rearHairQuietIdleTrial:true,rearHairChecks}:{}),uiObserver,textureUploadInfo:h.rig().textureUploadInfo(),idleTouch,figureFinish,...(figureFinish==='skin-contact'?{finishEvidence}:{}),...actual(),counts:'successful WebGL render submissions; not compositor FPS'})});
      }
    }finally{h.observeDraw?.(null);stopProbe();window.removeEventListener('pagehide',stopProbe);}
}

// Private same-window causal cost replay. This is not an autonomous model
// benchmark, a real mouse event, display FPS, or device power measurement.
async function checkCranialResource(h,mark,probe,actual){
  const windows=[],sleep=ms=>new Promise(r=>setTimeout(r,Math.max(0,ms)));
  const need=(ok,message)=>{if(!ok)throw Error(message);};
  const stable=()=>{const v=h.visibleState();return v.active&&!v.hidden&&!v.documentHidden&&!v.moving&&!v.toy&&!v.desk&&v.posture==='idle';};
  const delta=(a,b)=>Object.fromEntries(Object.keys(b).map(k=>[k,b[k]-a[k]]));
  const deadline=async(t,at)=>sleep(t+at-performance.now());
  function distribution(values){const sorted=values.slice().sort((a,b)=>a-b);return {n:sorted.length,p50:sorted[Math.floor((sorted.length-1)*.5)]??null,p95:sorted[Math.floor((sorted.length-1)*.95)]??null,max:sorted.at(-1)??null};}
  need(h.resourceSampledTextures&&!h.ordinaryIdleProfile&&!h.resourceIdle30,'not identical full-rate sampled renderer');
  try {
    for(const [form,order] of [['chibi',[['qoff',false],['qon',true]]],['mature',[['mon',true],['moff',false]]]]){
      if(h.form()!==form){await h.switchForm(form);await h.visibility();}
      const view=h.rig(),asset=h.rigAsset();
      need(!!asset&&h.form()===form,'wrong actual selected rig');
      await view.whenTexturesReady();
      await probe(null);await h.permit(false);await h.posture('idle');await sleep(4000);
      const raster=actual(),textures=view.textureUploadInfo();
      need(textures?.policy==='sampled'&&textures.failedUploads===0&&textures.completedUploads===textures.uniqueUploads,'sampled native texture receipt missing');
      let ownerEpoch=null;
      for(const [name,on] of order){
        h.setStage('private same-window cranial '+name);
        // Give both halves the same genuine owner request. Four seconds of warmup
        // and 31 s of observation fit the native idle lease, without suppressing life polls.
        const owner=await h.posture('idle');
        const idleLease=owner&&{posture:owner.display_posture??owner.posture,changedAt:owner.changed_at,nextAt:owner.next_at};
        need(idleLease?.posture==='idle'&&Number.isFinite(idleLease.nextAt)&&idleLease.nextAt-idleLease.changedAt>=45,'owner did not establish the bounded ordinary idle window');
        h.cranialCost.gaze(0);const epoch=h.cranialCost.select(on);
        if(ownerEpoch===null)ownerEpoch=epoch;
        // Fresh secondary-motion/limiter history; same native life remains
        // active. Begin clocks after warmup, not during reconstruction.
        await sleep(4000);
        need(epoch===ownerEpoch&&h.rig()===view&&h.rigAsset()===asset&&stable(),'renderer/model changed or fixed idle unavailable');
        const cues=[],intervals=[],gaps=[];let heading=h.pose().headYaw,last=null,invalid=0,profile=0,records=0,draw=0,pending=null,segment=null;
        h.observeDraw((p,v,c)=>{
          const now=performance.now(),yaw=p.headYaw;
          if(last!==null)gaps.push(now-last);last=now;
          draw++;if(v!==view||!stable()||!Number.isFinite(yaw)||c.width!==raster.raster[0]||c.height!==raster.raster[1])invalid++;
          if(p.cranialKinematic){profile++;records=Math.max(records,p.cranialKinematic.records.size);}
          if(segment){segment.draws++;segment.minYaw=Math.min(segment.minYaw,yaw);segment.maxYaw=Math.max(segment.maxYaw,yaw);}
          if(pending){if(pending.firstSubmitMs===null)pending.firstSubmitMs=now-pending.at;
            if(pending.firstAngularChangeMs===null&&Math.abs(yaw-pending.fromYaw)>.025)pending.firstAngularChangeMs=now-pending.at;}
        });
        const command=side=>{
          const at=performance.now(),fromYaw=h.pose().headYaw;
          pending={side,at,fromYaw,firstSubmitMs:null,firstAngularChangeMs:null};
          cues.push(pending);h.cranialCost.gaze(side);
        };
        const startSegment=label=>{segment={label,at:performance.now(),draws:0,minYaw:Infinity,maxYaw:-Infinity};intervals.push(segment);};
        const finishSegment=()=>{segment.elapsedMs=performance.now()-segment.at;segment=null;};
        const nativeBefore=await mark('begin-'+name),before=h.counts(),bodyStart=h.bodyTimestamp(),t=performance.now();
        startSegment('quiet');
        for(const [at,side,label] of [[11000,-1,'left'],[19000,1,'right'],[27000,0,'return']]){
          await deadline(t,at);finishSegment();command(side);startSegment(label);
        }
        await deadline(t,31000);finishSegment();h.observeDraw(null);
        const to=h.counts(),end=performance.now(),bodyEnd=h.bodyTimestamp(),nativeAfter=await mark('end-'+name),counts=delta(before,to);
        need(stable(),'fixed posture or interaction changed: '+JSON.stringify(h.visibleState()));
        need(nativeBefore.visible&&nativeAfter.visible&&!nativeBefore.minimized&&!nativeAfter.minimized,'native window visibility changed');
        need(h.rig()===view&&h.rigAsset()===asset,'renderer/asset owner changed');
        const a=actual();
        need(a.adapter===raster.adapter&&a.dpi===raster.dpi&&a.raster.every((n,i)=>n===raster.raster[i]),'renderer/raster changed');
        need(!invalid&&counts.draws>0&&counts.bodySteps>0&&counts.polls>0&&!counts.nonIdlePolls&&!counts.paired&&!counts.skips,'fixed existing cadence contaminated');
        need(on?profile===draw&&records>0:profile===0,'requested cranial mode not observed in actual submitted poses');
        need(cues.every(r=>r.firstSubmitMs!==null&&r.firstAngularChangeMs!==null&&r.firstAngularChangeMs<1500)&&intervals.every(r=>r.draws>0)&&Math.abs(intervals[1].minYaw-intervals[2].maxYaw)>.1,'actual directed head motion not demonstrated');
        windows.push({name,form,cranial:on,epoch,raster,textures,idleLease,elapsedMs:end-t,bodyElapsedMs:bodyEnd-bodyStart,heading,nativeBefore,nativeAfter,counts,profileDraws:profile,maxProfileRecords:records,submissionGapMs:distribution(gaps),intervals:intervals.map(({at,...r})=>({...r,offsetMs:at-t})),cues:cues.map(({at,...r})=>({...r,offsetMs:at-t}))});
      }
    }
    return {passed:true,cranialCost:true,scope:'same process and native visible non-input WebView2; unchanged renderer per form; full-rate sampled texture policy; quiet + two injected local gaze targets + return; current registered GLBs only',windows,displayFPS:null,physicalInput:false,gpuPower:null};
  }catch(error){return {passed:false,cranialCost:true,windows,error:String(error),counts:h.counts(),visible:h.visibleState()};}
  finally {h.observeDraw(null);h.cranialCost.gaze(0);}
}
