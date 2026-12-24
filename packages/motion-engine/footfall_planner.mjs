// Each accepted landing belongs to one swing in the existing floor chart. The
// hips and actual neutral ankles come from the loaded rig, not screen pixels.
import {qTravelWindow} from './q_cruise.mjs';
const sides=['L','R'];
const other=s=>s==='L'?'R':'L';
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const separation=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

export function createFootfallPlanner(cal,{qCruise=null}={}){
  const g=cal,legs=cal?.legs;
  const vec=x=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite);
  if(!g||!Array.isArray(g.pivot)||g.pivot.length!==2||!g.pivot.every(Number.isFinite)
    ||!Number.isFinite(g.half)||!(g.half>0)||!Number.isFinite(g.scale)||!(g.scale>0)
    ||!sides.every(s=>vec(legs?.[s]?.hip)&&vec(legs[s].ankle)&&Number.isFinite(legs[s].length)
      &&Number.isFinite(legs[s].neutralVertical)&&legs[s].neutralVertical>0
      &&legs[s].length>=legs[s].neutralVertical&&legs[s].length<3))return null;
  let swing=null,previous=null,inherited=null;
  function reset(){swing=previous=inherited=null;}
  function anchor(root,yaw,side,travelling){
    const {ankle:a,hip:h}=legs[side],p=g.pivot,c=Math.cos(yaw),s=Math.sin(yaw);
    // A travelling ankle passes below its own hip. The final plant returns
    // to the true neutral ankle, including the authored fore/aft asymmetry.
    const x=a[0]-p[0],z=(travelling?h[2]:a[2])-p[1];
    return [root[0]+(side==='L'?-g.half:g.half)+(p[0]+c*x+s*z-a[0])/g.scale,
      root[2]+(p[1]-s*x+c*z-a[2])/g.scale];
  }
  function plan({frame,heading,target,nav,distance}){
    const feet=frame.footContacts,root=frame.rootPosition,dir=[Math.sin(heading),Math.cos(heading)];
    const speed=Math.hypot(frame.rootVelocity[0],frame.rootVelocity[2]),asked=Math.hypot(nav.rootVelX,nav.rootVelZ);
    const v=qCruise?Math.min(asked,Math.max(.04,speed+.045)):Math.min(speed,asked+.06);
    const airborne=sides.find(s=>!feet[s].planted);
    if(swing&&!airborne){previous=swing.side;swing=null;}
    if(airborne&&!swing){inherited=airborne;return {holdStep:true};}
    // A turn-only Q swing did not advance the root. On the first travelling
    // release, unload the actual trailing ankle instead of the leading ankle.
    if(!airborne&&inherited){if(!qCruise)previous=inherited;inherited=null;}
    if(swing)return {holdStep:true,plannedSwing:swing};
    const progress=side=>{const n=anchor(root,heading,side,true),f=feet[side];return dot([f.x-n[0],f.z-n[1]],dir);};
    const side=previous?other(previous):(progress('L')<progress('R')?'L':'R');
    if(v<.035||distance<.002)return {holdStep:true};
    const stance=other(side),leg=legs[stance];
    // planLegs transfers 55% of actual root drop; reserve 8 mm of model
    // travel for the support-side transition. No foot releases on a clock.
    const drop=Math.min(leg.length*.065,Math.max(0,-root[1]*g.scale*.55));
    const lateral=qCruise?leg.ankle[0]-leg.hip[0]:0;
    const radius=Math.sqrt(Math.max(0,(leg.length-.001)**2-(leg.neutralVertical-drop)**2-lateral*lateral))-.008;
    const available=Math.max(0,radius/g.scale+progress(stance));
    const qWindow=qCruise?qTravelWindow(frame,nav,dir,qCruise.duration,available):null;
    const duration=qWindow?.duration??Math.min(clamp(.36*Math.sqrt(leg.length/.776),.20,.40),available/Math.max(.04,v));
    if(duration<(qCruise ? .18 : .12))return {holdStep:false}; // existing bounded stance handles an unreachable step
    const advance=Math.min(distance,qWindow?.advance??v*duration),lead=Math.min(advance*.50,Math.max(0,distance-advance),radius/g.scale*.60);
    const closing=distance<=advance+lead+.035;
    const goal=closing?anchor(target,heading,side,false):
      anchor([root[0]+dir[0]*(advance+lead),0,root[2]+dir[1]*(advance+lead)],heading,side,true);
    if(separation(goal,[feet[side].x,feet[side].z])<.018)return {holdStep:true};
    swing={side,target:goal,duration,closing};
    return {holdStep:true,forceSwing:side,plannedSwing:swing};
  }
  return {plan,reset};
}
