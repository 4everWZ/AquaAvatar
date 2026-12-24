// Contact-owned root trajectory for a calibrated short-limbed walker.
// A world pelvis path is minted by each actual support/landing pair; nav
// provides a direction and a desired speed. The normal constraint solver
// remains the sole writer of q[x,z], body/props/window never translate twice.
const clip=(x,a,b)=>Math.max(a,Math.min(b,x)), norm=p=>Math.hypot(...p),add=(a,b)=>[a[0]+b[0],a[1]+b[1]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],mul=(a,s)=>[a[0]*s,a[1]*s],dot=(a,b)=>a[0]*b[0]+a[1]*b[1],unit=p=>mul(p,1/Math.max(.000001,norm(p))),other=s=>s==='L'?'R':'L',sides=['L','R'];
const timeHermite=(x0,x1,v0,v1,t,T)=>(2*t*t*t-3*t*t+1)*x0+(t*t*t-2*t*t+t)*T*v0+(-2*t*t*t+3*t*t)*x1+(t*t*t-t*t)*T*v1;
export function createPriorRoot(cal,{form,soleLength,prior,onStep}={}){
 if(!['chibi','mature'].includes(form)||!cal?.legs||!Number.isFinite(soleLength)||soleLength<.03||!prior)return null;
 const L=Math.min(cal.legs.L.length,cal.legs.R.length),scale=cal.scale,p=cal.pivot,half=cal.half;
 // A captured alternating landing spacing is measured in source leg lengths,
 // then constrained by the real target support envelope. At lower requested
 // velocity the step becomes shorter rather than advancing at a fixed clock.
 const radius=Math.min(...sides.map(s=>{const a=cal.legs[s],h=a.neutralVertical-.073*a.length;return (Math.sqrt(Math.max(0,(a.length-.001)**2-h*h))-.003)/scale;}));
 const strideLimit=Math.min(prior.stepStrideMedianL*L/scale,1.82*radius);
 const sourceSeconds=prior.steadySwingSecondsMedian;
 const arc={horizontal:prior.swingHorizontalResidual.slice(),vertical:prior.swingVerticalPolynomial.slice(),pitch:prior.swingPitchPolynomial.slice()};
 const strideAt=v=>clip(v*sourceSeconds,Math.min(.042,strideLimit),strideLimit);
 let trip=null,step=null,lastSide=null,stopping=null,entries=0,pelvis=0,serial=0;
 function reset(){trip=step=stopping=null;lastSide=null;entries=0;pelvis=0;}
 function rotated(a,yaw){let c=Math.cos(yaw),s=Math.sin(yaw),dx=a[0]-p[0],dz=a[1]-p[1];return [p[0]+c*dx+s*dz,p[1]-s*dx+c*dz];}
 function offset(yaw,side){let a=cal['ankle'+side],b=rotated(a,yaw);return [(side==='L'?-half:half)+(b[0]-a[0])/scale,(b[1]-a[1])/scale];}
 function centerFromFoot(foot,yaw,side){return sub([foot.x,foot.z],offset(yaw,side));}
 // Reachable world root disk for a planted ankle and calibrated hip socket.
 // Keep a finite knee reserve, and allow ordinary compression to solve the
 // resulting actual 3D triangle. The final FK witness still governs release.
 function feasible(point,frame,support){
  const a=cal.legs[support],f=frame.footContacts[support],hip=rotated([a.hip[0],a.hip[2]],frame.rootYaw),sign=support==='L'?-half:half;
  const center=[f.x-sign+(a.ankle[0]-hip[0])/scale,f.z+(a.ankle[2]-hip[1])/scale];
  const h=a.neutralVertical-.073*a.length;
  const radius=(Math.sqrt(Math.max(0,(a.length-.001)**2-h*h))-.003)/scale;
  const q=sub(point,center),r=norm(q);return r>radius?add(center,mul(q,radius/r)):point;
 }
 function command(d,nav,r,target,dt,f,stepPelvis=0,dir=null,terminal=null){
  // Stable navigation/host path; the support-driven *forward* delta is
  // integrated here exactly once. Lateral hip transfer moves real hip
  // sockets relative to the fixed shoes in planLegs, not the OS window.
  const prev=[f.rootVelocity[0],f.rootVelocity[2]];
  let want=mul(sub(target,r),1/dt);
  if(dir&&terminal!==null){
    const remaining=Math.max(0,dot(sub(terminal,r),dir));
    const commanded=Math.hypot(nav.rootVelX,nav.rootVelZ); const effective=Math.min(.82,commanded,Math.sqrt(2*2.4*remaining),remaining/dt);
    want=mul(dir,clip(dot(want,dir),0,effective));
  }
  const mag=norm(want);if(mag>.82)want=mul(want,.82/mag);
  let dv=sub(want,prev),dvMag=norm(dv);if(dvMag>2.6*dt)dv=mul(dv,2.6*dt/dvMag);
  let velocity=add(prev,dv),delta=mul(velocity,dt);
  if(dir&&terminal!==null&&dot(delta,dir)>dot(sub(terminal,r),dir)){
    delta=mul(dir,Math.max(0,dot(sub(terminal,r),dir)));
  }
  d.supportRoot={x:r[0]+delta[0],z:r[1]+delta[1],pelvisLateral:stepPelvis};
  nav.rootVelX=delta[0]/dt;nav.rootVelZ=delta[1]/dt;
 }
 function before(f,d,nav,dt,goal){
  if(!nav||!d||!goal||!f?.footContacts||f.locomotion!=='ground'||f.activityPose?.seated>.01||f.tailSupport||!(dt>0&&dt<.06)){reset();return;}
  const r=[f.rootPosition[0],f.rootPosition[2]],F=f.footContacts,V=[f.rootVelocity[0],f.rootVelocity[2]],both=F.L.planted&&F.R.planted,air=sides.find(s=>!F[s].planted);
  const g=[goal[0],goal[2]],requested=norm([nav.rootVelX,nav.rootVelZ]);
  if(d.phase!=='travel'||d.turnFeet||d.finalFeet||d.replant){
   // Let the ordinary grounded stop owner close the neutral chart; revoke
   // the old footstep immediately. On brake, the existing engine owns the
   // deceleration. A flight or seated transition never consumes this chart.
   if(['brake','settle'].includes(d.phase)&&air&&!d.replant&&!d.finalFeet){
    // Retire the already airborne step. Rebase to actual contact, close
    // toward the current neutral chart and never restart old-route lift.
    if(!stopping||stopping.side!==air){
      stopping={side:air,target:add(r,offset(f.rootYaw,air)),duration:.22,footPathProgress:0,
        phaseArc:{...arc,token:++serial,lift:0,stepLength:0,stepDuration:.22,retiring:true}};
    }
    stopping.footPathProgress=Math.min(1,stopping.footPathProgress+dt/.22);
    d.plannedSwing=stopping;d.holdStep=true;
   }else stopping=null;
   trip=step=null;return;
  }
  stopping=null;
  if(trip&&norm(sub(trip.goal,g))>.008){
    if(air&&step) {d.holdStep=true;d.plannedSwing=step.pub;}
    else {trip=step=null;}
  }
  if(!trip){
   const route=sub(g,r),len=norm(route);if(len<.002)return;
   const dir=unit(route),side=[dir[1],-dir[0]];
   trip={origin:r,goal:g,dir,side,yaw:Math.atan2(dir[0],dir[1]),length:len};
  }
  const T=trip,project=x=>dot(sub(x,T.origin),T.dir),lateral=x=>dot(sub(x,T.origin),T.side),at=(s,l=0)=>add(T.origin,add(mul(T.dir,s),mul(T.side,l)));
  const liveTerminal=project(g)<project(T.goal)?g:T.goal;
  d.holdStep=true;
  // End of a short route: both real shoes already accept the terminal
  // chart. The last millimetres of pelvis center belong to ordinary
  // arrival, within the double-support footprint, not a manufactured
  // extra full-height step. Keep holdStep until the native settle owner
  // reads ARRIVAL; never translate a planted shoe here.
  const terminalGap=norm(sub(g,r));
  const terminalFeetClose=both&&sides.every(side=>norm(sub([F[side].x,F[side].z],add(g,offset(T.yaw,side))))<=.009/scale);
  if(terminalGap<=.009/scale&&terminalFeetClose){
    step=null;entries=0;command(d,nav,r,g,dt,f,0,T.dir,liveTerminal);return;
  }
  if(step&&F[step.side].planted&&step.air){
    lastSide=step.side;step=null;entries=0;
    if(norm(sub(T.goal,g))>.008){trip=null;command(d,nav,r,r,dt,f);return;}
  }
  if(!step){
   const candidates=sides.map(s=>({s,z:project(centerFromFoot(F[s],T.yaw,s))})).sort((a,b)=>a.z-b.z);
   const side=air??(Math.abs(candidates[0].z-candidates[1].z)<.005?other(lastSide??'R'):candidates[0].s);
   const support=other(side);
   if(!F[support].planted){reset();return;}
   const station=project(r),planted=project(centerFromFoot(F[support],T.yaw,support)),stride=strideAt(Math.max(.04,requested));
   const landS=clip(Math.max(planted+stride,station+stride*.68),0,T.length);
   const endS=clip(planted>=T.length-.01?T.length:Math.max(station,(planted+landS)/2),station,T.length);
   const desired=add(at(landS),offset(T.yaw,side));
   if(endS-station<.0005&&norm(sub(desired,[F[side].x,F[side].z]))<.001) {
     // Already centered at both landing charts, allow ordinary settle.
     trip=null;command(d,nav,r,T.goal,dt,f,0,T.dir,liveTerminal);return;
   }
   const advance=endS-station,vIn=dot(V,T.dir);
   const speedWish=clip(requested,.10,.60);
   const duration=clip(advance/Math.max(.10,speedWish),sourceSeconds*.38,sourceSeconds*1.20);
   const final=planted>=T.length-.010;
   const vOut=final?0:Math.min(speedWish,Math.max(0,3*advance/duration-Math.max(0,vIn)));
   // Shift across the actual stance footprint, not the camera x-axis.
   // In double support the starting foot must transfer weight before release;
   // in single support the stance point decides the intermediate lateral arc.
   const footAxis=[F[support].x,F[support].z];
   const shifted=clip(lateral(footAxis)*.56,-half*.65,half*.65);
   const actualFootAdvance=norm(sub(desired,[F[side].x,F[side].z]));
   const liftReference=form==='mature'?prior.stepStrideMedianL*L/scale:stride;
   const lift=prior.swingHeightMedianL*L/scale*Math.sqrt(clip(actualFootAdvance/Math.max(.001,2*liftReference),0,1));
   const phaseArc={...arc,token:++serial,lift,stepLength:stride,stepDuration:duration};
   step={side,support,station,endS,load:lateral(r),shifted,duration,elapsed:0,progress:0,v0:clip(vIn,0,Math.max(0,2.5*advance/duration)),v1:vOut,air:!!air,preload:both&&!lastSide,launched:!!air,started:r,loadElapsed:0,pub:{side,target:desired,duration,footPathProgress:0,phaseArc}};
   onStep?.({side,support,station,endS,landS,planted,duration,shifted,final,alreadyAir:!!air});
  }
  let S=step;nav.footLift=S.pub.phaseArc.lift;
  if(F[S.side].planted&&!S.air){
    if(S.preload&&S.loadElapsed<.10){
      S.loadElapsed+=dt;const u=clip(S.loadElapsed/.10,0,1),v=u*u*(3-2*u);
      command(d,nav,r,r,dt,f,S.shifted*.55*v,T.dir,liveTerminal);
      return;
    }
    d.forceSwing=S.side;d.plannedSwing=S.pub;S.launched=true;
    command(d,nav,r,add(r,mul([f.rootVelocity[0],f.rootVelocity[2]],dt)),dt,f,S.shifted*.42,T.dir,liveTerminal);return;
  }
  S.air=true;S.elapsed+=dt;const u=clip(S.elapsed/S.duration,0,1);
  // Actual longitudinal displacement governs the final part of swing.
  // A capped body must catch the admitted landing; no short step is
  // manufactured simply because the reference clock completed. A finite
  // fallback prevents keeping a foot in the air after the route brakes.
  const advance=S.endS-S.station,travel=advance>.008?clip((project(r)-S.station)/advance,0,1):u;
  const admitted=Math.min(u,.22+.78*travel);
  const watchdog=clip((S.elapsed-S.duration*1.5)/.25,0,1);
  S.progress=Math.max(S.progress,Math.min(1,Math.max(admitted,watchdog)));S.pub.footPathProgress=S.progress;
  d.plannedSwing=S.pub;
  // Carry forward continuously between real transfer events. During the
  // mid-single-support phase the root travels over the stance side; the end
  // is between the two feet so the next stance can accept it. No extra root
  // translation is introduced after solving either leg.
  const fwd=clip(timeHermite(S.station,S.endS,S.v0,S.v1,u,S.duration),S.station,S.endS);
  // Avoid a discontinuity when the first weight transfer ended at the launch.
  const from=S.preload?S.shifted*.55:0;
  const contactPhase=S.progress;const smooth=contactPhase*contactPhase*(3-2*contactPhase);
  const lat=from*(1-smooth)+(S.shifted-from*.45)*Math.sin(Math.PI*contactPhase);

  command(d,nav,r,feasible(at(fwd),f,S.support),dt,f,lat,T.dir,liveTerminal);
 }
 function after(frame,dt){
  if(frame.locomotion!=='ground'||frame.activityPose?.seated>.01||frame.tailSupport){pelvis=0;return frame;}
  const preferred=frame.routeSupport?.supportRoot?.pelvisLateral??frame.groundedGait?.lateral??0;
  if(frame.routeSupport?.supportRoot)pelvis+=(preferred-pelvis)*(-Math.expm1(-dt/.055));
  else pelvis+=(preferred-pelvis)*(-Math.expm1(-dt/.07));
  return Math.abs(pelvis-preferred)>1e-5||frame.routeSupport?.supportRoot?{...frame,stanceTransfer:pelvis}:frame;
 }
 return {before,after,reset};
}
