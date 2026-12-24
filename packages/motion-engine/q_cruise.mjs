// Optional Q walking research: actual short leg and broad floor material chord.
// Speeds are physical model metres, never a display-time multiplier.
export function qCruiseCalibration(g){
  const sides=['L','R'],lengths=sides.map(s=>g?.legs?.[s]?.length),leg=Math.min(...lengths),chord=g?.qSoleChordM;
  const vec=x=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite);
  if(!(Number.isInteger(g?.drapeRoots)&&g.drapeRoots>0)||!lengths.every(x=>Number.isFinite(x)&&x>.26&&x<.37)
    ||!sides.every(s=>{const a=g?.legs?.[s];return vec(a?.hip)&&vec(a?.ankle)&&Number.isFinite(a.neutralVertical)&&a.neutralVertical>0&&a.neutralVertical<=a.length;})
    ||!Number.isFinite(chord)||chord<.09||chord>.13||!Number.isFinite(g.scale)||g.scale<=0)return null;
  const modelSpeed=.18*Math.sqrt(9.81*leg),stepModel=chord+.004;
  return {modelSpeed,stepModel,duration:stepModel/modelSpeed,controllerSpeed:modelSpeed/g.scale,shoeChordM:chord};
}

// The existing root owner approaches each commanded axis at 2.6 m/s².
// Integrate that bounded ramp over the proposed swing; a release-time velocity
// times the whole swing predicted a backward first touchdown during acceleration.
export function qTravelWindow(frame,nav,dir,maximumDuration,usable){
  const current=[frame.rootVelocity[0],frame.rootVelocity[2]],command=[nav.rootVelX,nav.rootVelZ];
  const integrate=(v0,vt,t)=>{const a=2.6*Math.sign(vt-v0),r=Math.min(t,Math.abs(vt-v0)/2.6);return vt*t+(v0-vt)*r+.5*a*r*r;};
  const displacement=t=>Math.max(0,current.reduce((s,x,i)=>s+integrate(x,command[i],t)*dir[i],0));
  let duration=maximumDuration;
  if(displacement(duration)>usable){let lo=0,hi=duration;for(let i=0;i<12;i++){const mid=(lo+hi)*.5;if(displacement(mid)>usable)hi=mid;else lo=mid;}duration=lo;}
  return {duration,advance:displacement(duration)};
}
