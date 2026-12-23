/** Avoidance-only model-space enclosure of one freshly authorized straight own-bubble edge.
 * The trusted native host establishes identity/freshness. This code never grants permission.
 * Matrix is the CURRENT, actual rendered pinhole VP (column-major), not an inferred camera.
 * The model has a virtual fixed depth; the OS window does not.
 */
export function clearanceShelf({sample,now,stamp,expectedGeneration,authorized,scale,viewport,canvas,dpr,depth,bounds,vp,project}){
 const no=reason=>({status:'unknown',reason,table:null});
 const arr=(a,n)=>a?.length===n&&Array.from(a).every(Number.isFinite);
 const finite=(...a)=>a.every(Number.isFinite);
 if(!authorized||!sample||!Number.isSafeInteger(expectedGeneration)||sample.generation!==expectedGeneration||
    !finite(now,stamp,sample.validForMs)||sample.validForMs<=0||sample.validForMs>250||now<stamp||now-stamp>=sample.validForMs)return no('unauthorized/stale');
 if(!arr(sample.topDip,3)||!arr(sample.ownerDip,2)||!arr(viewport,2)||!arr(canvas,4)||!finite(scale,dpr,sample.dpi)||scale<=0||
    Math.abs(dpr-scale)>1e-6||Math.abs(sample.dpi/96-scale)>1e-6)return no('different DPI/geometry');
 const [lo,hi,top]=sample.topDip,[ow,oh]=sample.ownerDip,[vx,vy]=viewport,[cx,cy,cw,ch]=canvas;
 if(ow<=0||oh<=0||cw<=0||ch<=0||Math.abs(ow-vx)*scale>1||Math.abs(oh-vy)*scale>1||cx<0||cy<0||
    (cx+cw-ow)*scale>1||(cy+ch-oh)*scale>1||hi-lo<16||top<cy||top>=cy+ch)return no('outside validated owner/canvas');
 if(!depth||!bounds||!finite(depth.zMin,depth.zMax,depth.thickness,bounds.xMin,bounds.xMax,bounds.yMin,bounds.yMax)||
    depth.zMax<=depth.zMin||depth.thickness<=0||bounds.xMax<=bounds.xMin||bounds.yMax<=bounds.yMin||
    !arr(vp,16)||typeof project!=='function')return no('missing calibrated depth/camera bounds');
 // Only a fixed front camera is supported: no roll, yaw or x-dependent vertical perspective.
 // This deliberately excludes arbitrary spherical/orbit projection and nonplanar screen distortion.
 const row=(i,p)=>vp[i]*p[0]+vp[i+4]*p[1]+vp[i+8]*p[2]+vp[i+12];
 const uv=p=>{const w=row(3,p);return w>1e-6?[.5+.5*row(0,p)/w,.5-.5*row(1,p)/w]:null;};
 const eps=1e-8*Math.max(1,...Array.from(vp,Math.abs));
 if(vp[1]!==0||vp[3]!==0||vp[4]!==0||vp[8]!==0)return no('not fixed front projection');
 // Match the actual current render callback and require positive homogeneous W throughout the
 // calibrated cuboid. W is affine; checking all eight corners certifies the interior.
 for(const x of [bounds.xMin,bounds.xMax])for(const y of [bounds.yMin,bounds.yMax])for(const z of [depth.zMin,depth.zMax]){
  const p=[x,y,z],a=uv(p);let b;
  try{b=project(p);}catch{return no('camera unavailable');}
  if(!a||!arr(b,2)||Math.max(Math.abs(a[0]-b[0])*cw,Math.abs(a[1]-b[1])*ch)*scale>.01)return no('camera not current/in front');
 }
 const v=1-2*(top-cy)/ch,den=vp[5]-v*vp[7];
 if(Math.abs(den)<=eps)return no('height singular');
 const y=-(vp[9]*depth.zMin+vp[13]-v*(vp[11]*depth.zMin+vp[15]))/den;
 const bottom=y-depth.thickness;
 if(!finite(y,bottom)||bottom<bounds.yMin||y>bounds.yMax)return no('height outside calibration');
 // Need top to be monotonic upward at both depth faces. Under front perspective the
 // derivative sign is constant in y; endpoint comparison is sufficient.
 for(const z of [depth.zMin,depth.zMax]){
  const a=uv([0,bounds.yMin,z]),b=uv([0,bounds.yMax,z]);
  if(!a||!b||a[1]-b[1]<1/(ch*scale))return no('vertical projection not monotonic');
 }
 // Include full un-clipped interval, with 1 physical pixel horizontal rounding guard.
 // A fixed-Z intersection is rational affine in y,z; original pinhole W affine, fixed
 // x coefficient. Extrema over y/z rectangle therefore occur on its four corners.
 // y is exact calibrated top from the admitted row (not an OS physical-height claim).
 const xValues=[];
 for(const u of [2*(lo-cx-1/scale)/cw-1,2*(hi-cx+1/scale)/cw-1])
  for(const yy of [bottom,y])for(const z of [depth.zMin,depth.zMax]){
   const d=vp[0]-u*vp[3];
   if(d<=eps)return no('horizontal projection not monotonic');
   const x=-(vp[4]*yy+vp[8]*z+vp[12]-u*(vp[7]*yy+vp[11]*z+vp[15]))/d;
   if(!Number.isFinite(x)||x<bounds.xMin||x>bounds.xMax)return no('unclipped edge outside calibration');
   xValues.push(x);
 }
 const xMin=Math.min(...xValues),xMax=Math.max(...xValues);
 if(xMax<=xMin)return no('empty or reversed edge');
 return{status:'bounded',reason:null,table:{xMin,xMax,y,zMin:depth.zMin,zMax:depth.zMax,thickness:depth.thickness},
   generation:sample.generation,stamp};
}
