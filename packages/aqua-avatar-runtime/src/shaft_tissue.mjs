// Secondary transverse skin response inside the free shaft. Both ends use the
// actual joint chain; this does not issue gestures or move the clothing socket, flukes, or floor.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const magnitude=(a,b)=>Math.hypot(a,b);
export const shaftWeight=(u,[start,end])=>{const t=clamp((u-start)/(end-start),0,1);return 16*t*t*(1-t)*(1-t);};
export function createShaftTissue({length,thickness,segments}){
 if(![length,thickness].every(x=>Number.isFinite(x)&&x>0)||segments<4)throw Error('Tissue requires an actual caudal chain');
 // The posterior skirt clearance on these two outfits differs. Keep the tighter
 // compact model pinned for the upper half; the leaf shoulders are fixed as well.
 const range=length<.55?[.50,.93]:[.40,.93];let q=[0,0],v=[0,0],pressureRest=null;
 const reset=()=>{q=[0,0];v=[0,0];pressureRest=null;};
 return {range,reset,step({dt,shaftCenters,leafCenters,acceleration,floorMix,contactVerified}){
  const tip=leafCenters[0].map((x,i)=>.5*(x+leafCenters[1][i]));
  const origin=shaftCenters[0],delta=tip.map((x,i)=>x-origin[i]),horizontal=Math.hypot(delta[0],delta[2]);
  const pts=[...shaftCenters,tip],arc=pts.slice(1).reduce((a,p,i)=>a+Math.hypot(...p.map((x,k)=>x-pts[i][k])),0);
  const activeLength=arc*(range[1]-range[0]),slack=Math.max(0,arc-Math.hypot(...delta));
  // The chosen bound limits the analytic free-region bend slope and consumes only
  // part of the measured arc slack. A straight taut chain has zero compliance.
  const cap=Math.min(Math.tan(13*Math.PI/180)*activeLength/3.08,.42*Math.sqrt(slack*activeLength),.24*thickness);
  const pressure=contactVerified ? .5*(floorMix[0]+floorMix[1]) : null;
  if(pressure!=null&&pressureRest==null)pressureRest=pressure;
  const loaded=pressure==null||pressureRest==null?0:clamp(pressure-pressureRest,-1,1);
  const a=acceleration??pts.map(()=>[0,0,0]), hold=Math.min(segments-1,Math.round((segments-1)*range[0]));
  const omega=clamp(1.85*Math.sqrt(9.81/Math.max(.05,activeLength)),7,19),damping=.89;
  let goal=[0,2].map((k,i)=>{
   // The support pushes out in the horizontal direction already established by the
   // character. Inertia opposes the acceleration of the actual two attachments.
   const g=.68*(a[hold]?.[k]??0)+.32*((a[segments]?.[k]??0)+(a[segments+1]?.[k]??0))*.5;
   const dead=.035,h=horizontal>.015?delta[k]/horizontal:0;
   return h*.58*cap*loaded-Math.sign(g)*Math.max(0,Math.abs(g)-dead)/(omega*omega);
  });
  const m=magnitude(...goal);if(m>cap&&m>0)goal=goal.map(x=>x*cap/m);
  const h=Math.max(0,Math.min(.05,dt)),steps=Math.max(1,Math.ceil(h*240)),step=h/steps;
  for(let k=0;k<steps;k++){for(let j=0;j<2;j++){v[j]+=step*(omega*omega*(goal[j]-q[j])-2*damping*omega*v[j]);q[j]+=step*v[j];}
    const hq=magnitude(...q);if(hq>cap&&hq>0){const n=q.map(x=>x/hq),rad=Math.max(0,v[0]*n[0]+v[1]*n[1]);q=n.map(x=>x*cap);v=v.map((x,j)=>x-rad*n[j]);}}
  if(magnitude(...goal)===0&&magnitude(...q)<.000004&&magnitude(...v)<.000025){q=[0,0];v=[0,0];}
  return {offset:q.slice(),range,limit:cap,slack};
 }};
}
