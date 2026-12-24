import {createCheekPhrase} from './cheek_phrase.mjs';
import {createQAffection} from './q_affection.mjs';
// Event-driven physical touch. A visible, confirmed local surface supplies the
// region and anatomical side; no mouse pressure, camera contents or chat facts
// are inferred. World/actor services remain the only life and permission owners.
const regions=new Set(['crown','face','fin','hair','torso','shoulder','sleeve','hand','skirt','leg','foot','shaft','leaf']);
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const smooth=(x)=>{x=clamp(x,0,1);return x*x*(3-2*x);};
const inert=Object.freeze({});
export function createEmbodiedTouch(){
  const events=[];let stimulation=0,centerFaceTurn=1,footOwner=null;
  const phrase=createCheekPhrase(),affection=createQAffection();
  function clear(release=false){events.length=0;stimulation=0;centerFaceTurn=1;footOwner=null;if(release){phrase.cancel();affection.cancel();}else{phrase.reset();affection.reset();}}
  // Only an owner-validated, completed visible pointer tap may enter this
  // transient lane. A provisional event consumes no stimulation/semantic credit.
  function preview(token,options={}){
    const {region,side=null}=options;
    if(!token||!['face','crown','hair','fin','torso','shoulder','sleeve','hand','skirt','leg','foot'].includes(region)||
       ![null,'L','R'].includes(side)||events.some(e=>e.provisional||e.region===region&&e.side===side)||events.length>=4)return false;
    events.push({region,side,gesture:'tap',amount:0,drive:0,age:0,elapsed:0,fidget:0,centerTurn:region==='face'&&side===null?-centerFaceTurn:centerFaceTurn,provisional:token});
    return true;
  }
  function cancelPreview(token){
    const e=events.find(e=>e.provisional===token);if(!e)return false;
    e.provisional=null;e.cancelled=true;e.drive=0;return true;
  }
  function offer(options={}){
    const {region,side=null,gesture='tap'}=options;
    if(!regions.has(region)||!['tap','rub','hold','hover'].includes(gesture)||![null,'L','R'].includes(side))return false;
    // A glance spends no tactile tolerance. Close repeated presses/rubs elicit a
    // guarded withdrawal, then natural recovery; no penalty or persistent score.
    const gazeOnly=gesture==='hover';
    const duration=clamp(Number(options.dwellMs)||0,0,1500)/1500;
    const fidget=gazeOnly?0:Math.max(options.mood==='pouty'?.42:0,smooth((stimulation-.45)/.65));
    if(!gazeOnly){phrase.offer({...options,gesture},fidget);affection.offer({...options,gesture},fidget);}
    if(!gazeOnly)stimulation=Math.min(5,stimulation+({rub:.72,hold:.77,tap:.62}[gesture]??0)+duration*.17);
    // A continuing stroke carries a lower sustained impulse than first contact;
    // tempo describes screen motion only. Prolonged contact may be refused for
    // this bout without magnifying the whole body or starting another greeting.
    const continuing=gesture==='rub'&&options.continuation===true;
    const tempo=clamp(Number.isFinite(options.tempo)?options.tempo:.5,0,1);
    const intensity=gazeOnly?.32:gesture==='rub'?(continuing?.62:.79)+.15*duration+.09*tempo:gesture==='hold'?.61+.14*duration:.95;
    const provisional=events.find(e=>e.provisional===options.previewToken&&e.region===region&&e.side===side);
    if(provisional&&options.previewToken){
      // Promote the same displacement rather than replaying a second onset.
      if(region==='face'&&side===null)centerFaceTurn=provisional.centerTurn;
      provisional.provisional=null;provisional.drive=intensity;provisional.fidget=fidget;
      provisional.gesture=gesture;return true;
    }
    const existing=events.find(e=>!e.provisional&&e.region===region&&e.side===side);
    if(existing){
      if((region==='foot'||region==='leg')&&gazeOnly&&existing.gesture!=='hover')return true;
      if((region==='foot'||region==='leg')&&!gazeOnly&&existing.gesture==='hover'){existing.footAge=0;existing.amount=0;}
      // Preserve current displacement even when a second tap arrives during
      // recovery: add a bounded impulse, never restart at a neutral keyframe.
      existing.cancelled=false;existing.drive=Math.min(1.25,existing.drive*.52+intensity);existing.age=0;existing.fidget=fidget;
      existing.gesture=gesture;
    }else{
      if(events.length===4)events.splice(events.reduce((j,e,i)=>e.amount+e.drive<events[j].amount+events[j].drive?i:j,0),1);
      if(region==='face'&&side===null)centerFaceTurn*=-1;
      events.push({region,side,gesture,amount:0,drive:intensity,age:0,fidget,centerTurn:centerFaceTurn});
    }
    return true;
  }
  function step(dt){
    if(!(dt>0&&Number.isFinite(dt)))return;
    stimulation*=Math.exp(-dt/4.6);
    const a=Math.exp(-dt/.29),b=Math.exp(-dt/.062);
    for(let i=events.length-1;i>=0;i--){
      const e=events[i];
      if(e.provisional){
        // Brief soft onset then a small anticipation hold until OS arbitration.
        // Exact exponential steps independent of display cadence.
        const age=e.elapsed, next=age+dt;
        const first=Math.max(0,Math.min(dt,.12-age)), rest=dt-first;
        e.amount=.12+(e.amount-.12)*Math.exp(-first/.035);
        e.amount=.035+(e.amount-.035)*Math.exp(-rest/.12);
        e.elapsed=next;e.age=Math.min(.08,next);
        if(next>5.5)cancelPreview(e.provisional);
        continue;
      }
      if(!e.cancelled){e.age+=dt;e.footAge=(e.footAge??0)+dt;}
      e.amount=e.amount*b+e.drive*(a-b)/(1-.062/.29);e.drive*=a;
      if(e.amount<.00065&&e.drive<.00065)events.splice(i,1);
    }
  }
  function apply(frame,opts={}){
    if(!events.length)return frame;
    const act=frame.activityPose??inert, carried=Math.max(act.read??0,act.eat??0),seated=act.seated??0,nap=act.nap??0;
    if(footOwner&&!events.includes(footOwner))footOwner=null;
    const candidates=events.filter(e=>['foot','leg'].includes(e.region)&&e.side&&!e.cancelled&&!e.provisional&&!e.footBlocked&&e.gesture!=='hover');
    if(!footOwner&&candidates.length===1)footOwner=candidates[0];
    const held=opts.hold===true||!!frame.ownedForearmSupport||!!frame.ownedForearmEgress||!!frame.toyReach;
    const handsFree=held?0:1-smooth(carried),trunk=held?0:handsFree*(1-.70*seated), awake=1-.77*nap;
    const plantedBoth=frame.locomotion==='ground'&&frame.footContacts?.L?.planted&&frame.footContacts?.R?.planted;
    const add=(name,v,max)=>{frame[name]=clamp((frame[name]??0)+v,-max,max);};
    let active=null,guard=0,lateral=0;const footRequests=[];
    const quietFeet=plantedBoth&&!opts.footHeld&&!held&&seated<.001&&carried<.001&&nap<.001&&!frame.tailSupport&&!frame.routeSupport?.active&&!frame.phaseMotion&&!frame.strideProgression&&Number.isFinite(frame.navigation?.yawRate??0)&&Math.abs(frame.navigation?.yawRate??0)<.03&&Array.isArray(frame.rootVelocity)&&Math.hypot(...frame.rootVelocity)<.008;
    for(const e of events){
      const {region,side,gesture,age,fidget}=e;
      const s=side==='L'?-1:side==='R'?1:0;
      const val=clamp(e.amount*awake,0,1), away=1-2*fidget;
      if(val<.0002)continue;
      if(!active||e.amount>active.amount)active=e;
      // Texture or button hover is attention only, never a pretend impulse.
      if(gesture==='hover'){
        if(!opts.hasGaze){add('headYaw',s*val*.19,.87);add('headPitch',-val*.032,.58);}
        continue;
      }
      let head=0,tilt=0,nod=0,chest=0,tuck=0,arm=0,sway=0;
      switch(region){
        case 'face':
          // One move away and one shorter counterturn beyond neutral, then settle.
          head=-(s||e.centerTurn)*(.24+.23*fidget)*(1-1.7*smooth((age-.12)/.30));nod=-.032;tilt=-s*.077;tuck=-.043;break;
        case 'fin': head=-s*(.095+.14*fidget);tilt=-s*(.16+.075*fidget);chest=s*.046;tuck=-.018;break;
        case 'crown':case 'hair':
          head=s*(.08*away-.17*fidget);tilt=s*(gesture==='rub'?.21:.135)*away;
          // A centred contact with the top/back of the hair has no invented
          // left or right roll. Lower the crown slightly and let its locks lag.
          nod=s?.03*away:(region==='hair'?.125:.085)*away;tuck=.026;break;
        case 'hand':case 'sleeve':case 'shoulder':
          head=s*(region==='hand'?.22:.15);chest=-s*.13;tuck=-.052;
          arm=region==='hand'?-.40:region==='sleeve'?-.30:-.19;sway=-s*.010;break;
        case 'foot':case 'leg':
          head=s*.06;nod=.045;chest=0;tuck=0;arm=0;
          if(!e.provisional&&!e.cancelled&&side){
            if(!quietFeet||footOwner!==e)e.footBlocked=true;
            if(!e.footBlocked){const q={side,amount:val,roll:val*smooth(((e.footAge??0)-.09)/.15)*(region==='foot'?1:.65),guard:fidget};e.footLast=q;footRequests.push(q);}
            // No new contact actuation in travel. An already raised toe may
            // finish its release during the existing dual-support load, before
            // the planner actually frees either shoe. Use measured preload.
            else if(footOwner===e&&e.footLast&&plantedBoth&&!held&&!opts.footHeld&&seated<.001&&carried<.001&&nap<.001&&!frame.tailSupport&&frame.routeSupport?.active&&frame.routeSupport.phase==='load'&&Math.hypot(...(frame.rootVelocity??[Infinity]))<.008){
              const d=frame.routeSupport,f=frame.footContacts[d.support],r=frame.rootPosition,y=frame.rootYaw;
              if(f&&r&&[f.x,f.z,r[0],r[2],y,d.preload].every(Number.isFinite)){const wanted=clamp(.22*Math.abs((f.x-r[0])*Math.cos(y)-(f.z-r[2])*Math.sin(y)),0,.018),ready=Math.max(.0015,.20*wanted),span=wanted-ready;
                const factor=span>0?1-smooth(Math.abs(d.preload)/span):0;e.releaseFactor=Math.min(e.releaseFactor??1,factor);
                if(e.releaseFactor>.001){const q=e.footLast;footRequests.push({...q,amount:q.amount*e.releaseFactor,roll:q.roll*e.releaseFactor,release:true});}
              }
            }
          }
          break;
        case 'shaft':case 'leaf':
          head=s*(.21+.14*fidget);tilt=s*.042;chest=s*.19;tuck=-.047;
          arm=.065;sway=-s*.008;break;
        case 'skirt':case 'torso':
          head=s*.15;tilt=-s*.06;chest=-s*(.115+.09*fidget);tuck=-.091;arm=-.10;sway=-s*.009;
          // A reader keeps the book and seated trunk. At the sternum no anatomical
          // side exists; notice a gentle touch, then lift the chin away if it continues.
          if(region==='torso'&&!s&&!held)nod=smooth(act.read??0)*(1-smooth(nap))*(.075-.30*fidget);
          break;
      }
      const holdGaze=opts.hasGaze===true && region!=='face'&&region!=='fin';
      add('headYaw',(holdGaze?.16:1)*head*val,.87);
      add('headPitch',(holdGaze?.25:1)*nod*val,.56);
      add('headRoll',tilt*val,.42);add('chestYaw',chest*val*trunk,.52);
      add('chestPitch',tuck*val*trunk,.46);
      if(side&&handsFree>0){
        add('armPitch'+side,arm*val*handsFree,1.2);
        add('shoulderYaw'+side,-s*arm*.59*val*handsFree,.55);
      }
      if(!e.provisional&&!e.cancelled&&plantedBoth&&!held&&seated<.01)lateral+=sway*val;
      guard=Math.max(guard,fidget*val);
    }
    if(active){
      const e=active;
      // A centred rib/waist poke recruits free arms to shield the touched
      // area. A held prop, elbow support or nap keeps its existing owner.
      const shelter=e.region==='torso'&&e.gesture!=='hover'&&handsFree>.001&&nap<.01
        ?clamp(e.amount*handsFree*(.78+.18*e.fidget),0,.94):0;
      frame.tactile={region:e.region,side:e.side,amount:e.amount*awake,gesture:e.gesture,...((e.provisional||e.cancelled)?{provisional:true}:{}),guarded:guard,lateral:clamp(lateral,-.025,.025),shelter,...(footRequests.length===1?{foot:footRequests[0]}:{})};
    }
    return frame;
  }
  return {clear,offer,preview,cancelPreview,step,apply,hasFrameLayer:()=>events.length>0||phrase.needsFrame()||affection.needsFrame(),enableCheekPhrase:phrase.enable,enableQAffection:affection.enable,applyCheekPhrase:phrase.apply,applyContactPhrases:(f,dt,held,activityOwner,eyesOwned)=>{phrase.apply(f,dt,held,activityOwner,eyesOwned);return affection.apply(f,dt,held,activityOwner,eyesOwned);},releaseCheekPhrase:phrase.cancel,releaseContactPhrases:()=>{phrase.cancel();affection.cancel();},cheekPhraseBlocksActivity:phrase.blocksActivity};
}
