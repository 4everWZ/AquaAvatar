// A planted foot cancels the position of the native window in *physical* pixels.
// Both measurements are fractions of that same window, so the DPI, render
// buffer size and native window size need no guessed conversion.
export function groundWorkspaceSpan(travelWidthInWindows, referenceHalfWidth, rig, project) {
  if (!(travelWidthInWindows>0 && Number.isFinite(travelWidthInWindows)) ||
      !(referenceHalfWidth>0 && Number.isFinite(referenceHalfWidth)) ||
      !rig || !(rig.ankleWidth>0) || !Number.isFinite(rig.floorZ)) return null;
  const l=project([-rig.ankleWidth/2,0,rig.floorZ]), r=project([rig.ankleWidth/2,0,rig.floorZ]);
  const width=l&&r?Math.abs(r[0]-l[0]):0;
  if(!(Number.isFinite(width)&&width>1e-6))return null;
  const span=travelWidthInWindows*(2*referenceHalfWidth)/width;
  return span>0 && span<=64 ? span : null;
}

// Reuse one measurement after an asset is drawn. Ignore late monitor or old
// form results. Resizing may clamp the *actual* window origin independently
// from the body; always read the owner window, never enumerate desktop peers.
export function createGroundCalibration(state,measure) {
  let rig=null,epoch=0,verified=false;
  const refresh=async()=>{
    const token=++epoch,{view,nav,halfWidth,physicalWidth}=state(),selected=rig;verified=false;
    if(!view||!selected||!nav)return false;
    try{
      const [ratios,point,travelPx]=await measure();
      if(token!==epoch||view!==state().view||selected!==rig)return false;
      const span=groundWorkspaceSpan(ratios?.[0],halfWidth,selected,p=>view.projectPoint(p));
      // Native physical travel is authoritative; the old CSS-width estimate
      // is not an exact output lattice (a fractional DPI can shift it).
      const measuredTravelPx=Number.isInteger(travelPx)&&travelPx>0?travelPx:null;
      const changed=nav.setGroundSpan(span,point,measuredTravelPx);
      verified=span!==null&&Array.isArray(point)&&point.length===2&&point.every(n=>Number.isFinite(n)&&n>=0&&n<=1);
      return changed;
    }catch{return false;}
  };
  return {refresh,verified:()=>verified,setRig:next=>{rig=next;return refresh();}};
}

// A missing physical scale denies new native travel, not the committed canvas.
export const desktopGroundTravelReady=(ordinary,modelReady,chartReady)=>!ordinary||(modelReady===true&&chartReady===true);
