// Optional contact-driven launch and stop of a controlled terrestrial route.
// Logical metres are the existing contact space; planLegs maps them to each
// actual rig's measured ankle width and leg length. Never synthesize contacts.
import {createFootfallPlanner} from './footfall_planner.mjs';
import {qCruiseCalibration} from './q_cruise.mjs';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const angle=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
const speed=f=>Math.hypot(f.rootVelocity[0],f.rootVelocity[2]);
const sides=['L','R'];
const opposite=s=>s==='L'?'R':'L';
const FOOT_READY=.003;
const ARRIVAL=.002;
const SPEED_READY=.008;
const ALIGN=.34; // about 19.5 degrees, no substantial side-on launch
const REDIRECT=.62; // brake before a meaningful change of travel direction
const approaches=(x,t,dt,tau)=>x+(t-x)*-Math.expm1(-dt/tau);
export function createRouteSupport({qCruiseMode}={}){
  let route=null,parkYaw,shift=0,compression=0,priorSwing='R',last=null,calibration=null,witness=null,footfall=null,qFootfall=null,qCruise=null;
  let arrival=ARRIVAL;
  // A host may request a smaller geometric arrival radius for its measured
  // physical output lattice. Never relax the contact/FK/witness thresholds.
  function setArrivalRadius(value=ARRIVAL){
    if(!(Number.isFinite(value)&&value>0&&value<=ARRIVAL))return false;
    arrival=value;return true;
  }
  function reset(){footfall?.reset();qFootfall?.reset();route=null;parkYaw=undefined;shift=compression=0;last=null;}
  // Static actual model calibration, minted once by the asset binding owner.
  // No per-tick mesh/pixel query and no name/shape guesses.
  function setFeet(info,handoffWitness,measuredFootfalls=false){
    footfall=null;qFootfall=null;qCruise=null;
    const pair=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
    if(!info||!pair(info.pivot)||!pair(info.ankleL)||!pair(info.ankleR)||
        !Number.isFinite(info.half)||Math.abs(info.half-.062)>1e-8||
        !Number.isFinite(info.scale)||info.scale<.1||info.scale>10||
        Math.abs((info.ankleR[0]-info.ankleL[0])/(2*info.half)-info.scale)>1e-5){
      calibration=witness=null;reset();return false;
    }
    if(handoffWitness!==undefined&&handoffWitness!==null&&typeof handoffWitness!=='function'){calibration=witness=null;reset();return false;}
    if(qCruiseMode!==undefined){
      const q=!measuredFootfalls&&['qslow','qstride'].includes(qCruiseMode)?qCruiseCalibration(info):null;
      if(!q){calibration=witness=null;reset();return false;}
      qCruise={...q,mode:qCruiseMode};
      if(qCruiseMode==='qstride'){
        qFootfall=createFootfallPlanner(info,{qCruise});if(!qFootfall){calibration=witness=qCruise=null;reset();return false;}
      }
    }else if(measuredFootfalls===true){footfall=createFootfallPlanner(info);if(!footfall){calibration=witness=null;reset();return false;}}
    calibration={keepTurnChart:measuredFootfalls===true,half:info.half,scale:info.scale,pivot:[...info.pivot],ankleL:[...info.ankleL],ankleR:[...info.ankleR]};
    witness=handoffWitness??null;reset();return true;
  }
  function neutralFeet(root,yaw,w){
    const c=Math.cos(yaw),s=Math.sin(yaw),out={};
    for(const side of sides){
      const sign=side==='L'?-1:1;
      if(calibration){
        const h=calibration.pivot,a=calibration['ankle'+side],x=a[0]-h[0],z=a[1]-h[1];
        out[side]=[root[0]+sign*w+(h[0]+c*x+s*z-a[0])/calibration.scale,
          root[2]+(h[1]-s*x+c*z-a[1])/calibration.scale];
      }else out[side]=[root[0]+sign*w*c,root[2]-sign*w*s];
    }
    return out;
  }
  function face(yaw,frame){
    if(!Number.isFinite(yaw)||frame.locomotion!=='ground'||(route&&route.phase!=='settled'))return false;
    if(Math.abs(angle(yaw,frame.rootYaw))<.075)return true;
    route={target:[...frame.rootPosition],heading:yaw,phase:'load',selected:null,facingOnly:true};
    parkYaw=undefined;return true;
  }
  // Ground rest may need a sub-stride replant even at exactly the current heading.
  // It uses the same calibrated actual ankle chart and serial single-foot landing.
  function prepareRest(frame){
    if(!calibration||frame.locomotion!=='ground'||(route&&route.phase!=='settled')||
       !Number.isFinite(frame.rootYaw)||!frame.rootPosition?.every(Number.isFinite)||speed(frame)>=SPEED_READY||
       !sides.every(side=>frame.footContacts?.[side]?.planted&&Math.abs(frame.footContacts[side].y)<.001))return false;
    route={target:[...frame.rootPosition],heading:frame.rootYaw,phase:'settle',selected:null,interrupted:true,restSupport:true};parkYaw=undefined;return true;
  }
  // Retire this activity's authority without teleporting an already swinging foot.
  // A hard caller reset/rebind still uses the existing general route reset.
  function cancelRest(){if(route?.restSupport!==true)return false;if(route.phase==='failed'){reset();return true;}route.restSupport=false;return true;}
  function interrupt(target,frame){
    if(!route||route.phase==='settled'||route.phase==='failed'||frame.locomotion!=='ground')return false;
    route={target:[...target],heading:frame.rootYaw,phase:'settle',selected:null,interrupted:true};
    parkYaw=undefined;return true;
  }
  function choose(frame,heading,nav,d){
    const root=frame.rootPosition,w=frame.footReferenceHalfWidth??.062,c=Math.cos(heading),s=Math.sin(heading);
    const lead=Math.min(d*.45,(nav.strideTrigger??.06)*.65,w*.65,Math.hypot(nav.rootVelX,nav.rootVelZ)*(nav.swingDuration??.17)*.5);
    const dist=side=>{
      const sign=side==='L'?-1:1,p=frame.footContacts[side];
      return Math.hypot(p.x-(root[0]+sign*w*c+lead*s),p.z-(root[2]-sign*w*s+lead*c));
    };
    const dl=dist('L'),dr=dist('R'),swing=Math.abs(dl-dr)<1e-6?opposite(priorSwing):dl>dr?'L':'R';
    return {swing,lead:[lead*s,lead*c]};
  }
  function begin({frame,target,nav,eligible,walking,dt,yawRate}){
    if(!eligible||!nav||frame.locomotion!=='ground'||!frame.footContacts?.L||!frame.footContacts?.R){
      reset();return null;
    }
    const root=frame.rootPosition,dx=target[0]-root[0],dz=target[2]-root[2],distance=Math.hypot(dx,dz);
    const yaw=frame.rootYaw,currentSpeed=speed(frame),both=sides.every(s=>frame.footContacts[s].planted);
    const support=sides.find(s=>frame.footContacts[s].planted&&!frame.footContacts[opposite(s)].planted);
    const heading=distance>arrival?Math.atan2(dx,dz):route?.heading??parkYaw??yaw;
    const changed=!route||Math.hypot(target[0]-route.target[0],target[2]-route.target[2])>.004;
    if(!walking&&changed&&distance>.012&&(!route||route.phase==='settled')){reset();return null;}
    // A small same-direction retarget keeps its current gait; an opposed
    // retarget first arrests actual velocity instead of walking backwards.
    if(changed&&distance>.012&&walking){
      const redirect=route&&Math.abs(angle(heading,route.heading))>REDIRECT;
      if(!route||redirect||route.phase==='settled'||route.phase==='failed'||route.restSupport!==undefined){
        // A new real walk supersedes a short rest replant, even when its
        // requested heading happens to agree with the old stationary chart.
        // load/turn lets the already airborne foot finish its contact.
        route={target:[...target],heading,phase:currentSpeed>.035?'brake':'load',selected:null};
      }else{route.target=[...target];route.heading=heading;}
      parkYaw=undefined;
    }else if(changed&&route&&route.phase!=='settled'&&route.phase!=='failed'&&!route.facingOnly){
      // Explicit stop/replace with the actual position: no inherited goal.
      route={target:[...target],heading:yaw,phase:'settle',selected:null,interrupted:true};
    }
    if(!route||route.phase==='settled'){
      shift=approaches(shift,0,dt,.095);compression=approaches(compression,0,dt,.075);
      last=null;
      if(parkYaw===undefined)return null;
      nav.rootVelX=nav.rootVelZ=0;nav.yawRate=0;
      return {parkYaw,phase:'settled',finalFeet:neutralFeet(root,parkYaw,frame.footReferenceHalfWidth??.062),geometryCalibrated:!!calibration};
    }
    const r=route;
    if(r.phase==='failed'){
      nav.rootVelX=nav.rootVelZ=nav.yawRate=0;nav.flightOverlap=0;
      return {phase:'failed',active:true,settled:false,failed:true,failure:r.failure,
        parkYaw:r.heading,finalFeet:r.replant?neutralFeet(root,r.heading,frame.footReferenceHalfWidth??.062):undefined,geometryCalibrated:!!calibration};
    }
    if(r.phase==='travel'&&distance>.045)r.heading=heading;
    if(r.phase==='brake'&&currentSpeed<.025&&both){r.phase='load';r.selected=null;}
    if(r.phase==='load'&&!r.selected)r.selected=choose(frame,r.heading,nav,distance);
    let loading=r.phase==='load'||r.phase==='turn';
    let wanted=0;
    const loadSide=loading?(support??opposite(r.selected?.swing??priorSwing)):null;
    if(loadSide){
      const f=frame.footContacts[loadSide],local=(f.x-root[0])*Math.cos(yaw)-(f.z-root[2])*Math.sin(yaw);
      wanted=clamp(.22*local,-.018,.018);
    }
    shift=approaches(shift,wanted,dt,.095);
    compression=approaches(compression,loading?-.015:0,dt,.075);
    const loaded=Math.abs(wanted-shift)<=Math.max(.0015,Math.abs(wanted)*.20);
    const err=Math.abs(angle(r.heading,yaw));
    let forceSwing,lead,holdStep=false,yawGoal,cap=1;
    if(r.phase==='brake'){
      cap=0;yawGoal=yaw;
    }else if(r.phase==='load'){
      cap=0;yawGoal=yaw;holdStep=true;
      if(both&&loaded){
        forceSwing=r.selected.swing;priorSwing=forceSwing;r.lead=err<=ALIGN?r.selected.lead:[0,0];lead=r.lead;
        r.phase='turn';
      }else if(support&&loaded){r.phase='turn';}
    }else if(r.phase==='turn'){
      cap=0;yawGoal=r.heading;lead=r.lead;
      if(both&&err<=ALIGN&&!r.facingOnly){
        const selected=choose(frame,r.heading,nav,distance);
        forceSwing=selected.swing;priorSwing=forceSwing;r.selected=selected;r.lead=selected.lead;lead=r.lead;
      }
      if(r.facingOnly&&err<.075){r.phase='settle';lead=undefined;}
      if(!r.facingOnly&&support&&frame.footContacts[opposite(support)].y>FOOT_READY&&err<=ALIGN){
        r.phase='travel';loading=false;lead=undefined;
      }
    }
    if(r.phase==='travel'){
      // Let the learned progress resume only on a genuine supported swing,
      // then bound remaining command speed by alignment and braking distance.
      cap=clamp((Math.cos(err)-.35)/.65,0,1);
      if(err>REDIRECT&&distance>.045){r.phase='brake';cap=0;yawGoal=yaw;}
      if(distance<=arrival&&currentSpeed<.025){r.phase='settle';cap=0;yawGoal=r.heading;}
    }
    if(r.phase==='settle'&&!r.replant&&!r.interrupted&&distance>arrival+.0008&&currentSpeed<SPEED_READY){r.phase='travel';cap=1;}
    let finalTrigger,finalFeet;
    if(r.phase==='settle'){
      cap=0;yawGoal=r.heading;
      // Once translation and rotation are genuinely almost at rest, freeze
      // the current support-chart heading, not the camera. Finish one foot at
      // a time using the same contact IK. Small residuals get small lifts.
      if(!r.replant&&both&&currentSpeed<SPEED_READY&&Math.abs(yawRate)<.025&&Math.abs(angle(r.heading,yaw))<.015){
        r.replant=true;r.heading=yaw;yawGoal=yaw;
      }
      if(r.replant){
        const w=frame.footReferenceHalfWidth??.062;
        finalTrigger=w*.0002;finalFeet=neutralFeet(root,r.heading,w);
        const error=Math.max(...sides.map(side=>{
          const f=frame.footContacts[side],t=finalFeet[side];
          return Math.hypot(f.x-t[0],f.z-t[1]);
        }));
        // Preserve this low contact transition through a genuinely active swing.
        if(both)r.finalLift=clamp(.55*error,.0015,nav.footLift??.032);
        nav.footLift=r.finalLift??.0015;
      }
    }
    const maxSpeed=Math.sqrt(2*2.6*Math.max(0,distance-arrival*.25));
    const requested=Math.hypot(nav.rootVelX,nav.rootVelZ);
    let gain=Math.min(cap,requested>1e-9?maxSpeed/requested:0);
    // Contact state gates the original command; no velocity invented.
    nav.rootVelX*=gain;nav.rootVelZ*=gain;nav.flightOverlap=0;
    if(qCruise&&r.phase==='travel'){
      const speed=Math.hypot(nav.rootVelX,nav.rootVelZ),qCap=speed>0?Math.min(1,qCruise.controllerSpeed/speed):1;
      nav.rootVelX*=qCap;nav.rootVelZ*=qCap;gain*=qCap;
    }
    if(yawGoal!==undefined)nav.yawRate=clamp(angle(yawGoal,yaw)*4.2,-1.95,1.95);
    let planned=null;
    const travelPlanner=footfall??qFootfall;
    if(travelPlanner){
      if(r.phase==='travel')planned=travelPlanner.plan({frame,heading:r.heading,target,nav,distance});
      else {travelPlanner.reset();if(r.phase==='settle'&&!r.replant)planned={holdStep:true};}
    }
    const useTurnChart=calibration?.keepTurnChart===true;
    const flying=useTurnChart?sides.find(side=>!frame.footContacts[side].planted):undefined;
    // Keep the physical ankle chart of an already-airborne turning foot.
    // An intent phase transition does not replace its coordinate system.
    const turnOwned=useTurnChart&&(r.phase==='turn'||(flying&&last?.turnFeet));
    const turnFeet=turnOwned?neutralFeet(root,yaw,frame.footReferenceHalfWidth??.062):undefined;
    // The root may brake, but a previously admitted actual swing still has
    // its frozen landing. Only explicit user interrupt retires it.
    if(useTurnChart&&r.phase==='brake'&&flying&&last?.plannedSwing?.side===flying&&!r.interrupted)
      planned={holdStep:true,plannedSwing:last.plannedSwing};
    // Explicit stop retires the old landing; an airborne foot seeks the
    // actual current neutral chart before normal final contact acceptance.
    const stopFeet=useTurnChart&&r.phase==='settle'&&flying&&!r.replant?neutralFeet(root,yaw,frame.footReferenceHalfWidth??.062):undefined;
    last={phase:r.phase,heading:r.heading,turnFeet:turnFeet??stopFeet,support:loadSide??support??null,preload:shift,compression,
      requested,gain,distance,forceSwing,holdStep,lead,...planned,parkYaw:yawGoal,finalTrigger,finalFeet,replant:!!r.replant,geometryCalibrated:!!calibration};
    if(qCruise)last.qCruise=qCruise; // actual once-calibrated mode witness, no per-tick geometry
    return last;
  }
  function finish(frame,target,yawRate,decision){
    if(!decision)return frame;
    if(!route)return frame;
    // Use the already established small rig-scaled pelvis translation in
    // planLegs; not a claimed force/COM estimate. Fade once travel begins.
    if(Math.abs(shift)>1e-5||Math.abs(compression)>1e-5){
      frame={...frame,groundedGait:{...(frame.groundedGait??{}),lateral:shift,compression,
        support:decision.support}};
    }
    let handoffReady=null;
    if(route.phase==='settle'){
      const dt=clamp(frame.dtMs*.001,0,.05);route.settleElapsed=(route.settleElapsed??0)+dt;
      const root=frame.rootPosition,w=frame.footReferenceHalfWidth??.062,t=neutralFeet(root,route.heading,w);
      const supportReady=sides.every(side=>{
        const f=frame.footContacts[side];
        return f.planted&&Math.hypot(f.x-t[side][0],f.z-t[side][1])<=w*.00025;
      });
      if(route.replant&&(route.interrupted||Math.hypot(target[0]-root[0],target[2]-root[2])<=arrival)&&speed(frame)<SPEED_READY
        &&supportReady&&Math.abs(root[1])<.00010&&Math.abs(shift)<.00003&&Math.abs(compression)<.00003
        &&Math.abs(yawRate)<.025&&Math.abs(angle(route.heading,frame.rootYaw))<.015){
        // Only the current form's owner-supplied synchronous actual FK witness
        // may delay handoff; do not invent readiness from the logical contact.
        if(!witness)handoffReady=true;
        else{
          route.witnessElapsed=(route.witnessElapsed??0)+dt;
          if(route.lastWitness===undefined||route.witnessElapsed-route.lastWitness>=.05){
            route.lastWitness=route.witnessElapsed;
            try{route.witnessReady=witness(frame)===true;}catch{route.phase='failed';route.failure='handoff-witness-error';}
          }
          handoffReady=route.witnessReady===true;
          if(!handoffReady&&route.phase!=='failed'&&route.witnessElapsed>=1.5){route.phase='failed';route.failure='handoff-witness-timeout';}
        }
        if(handoffReady&&route.phase!=='failed'){route.phase='settled';parkYaw=frame.rootYaw;}
      }
      if(route.phase==='settle'&&route.settleElapsed>=4){route.phase='failed';route.failure='support-settle-timeout';}
    }
    const meta={...decision,phase:route.phase,active:route.phase!=='settled',settled:route.phase==='settled',
      failed:route.phase==='failed',failure:route.failure,handoffReady:route.phase==='settled'?true:handoffReady,...(route.restSupport?{restSupport:true}:{})};
    return {...frame,routeSupport:meta};
  }
  return {begin,finish,reset,setArrivalRadius,face,prepareRest,cancelRest,interrupt,setFeet,ownsFacing:()=>route?.facingOnly===true&&!['failed','settled'].includes(route.phase)};
}
