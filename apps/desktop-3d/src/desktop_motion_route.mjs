// Activity intent is independent of the desktop's normalized Y coordinate.
// A supported horizontal route keeps one measured screen line. Only a true
// travel request that changes height uses the existing workspace air chart.
const valid=p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&n>=0&&n<=1);
const same=(a,b)=>Math.abs(a-b)<=1e-9;
export const desktopLifeRoute=life=>life?.motion_source==='manual'?'walk':'travel';
// A ground-requiring life request owns the current measured support line.
// An ordinary flight may still idle in the air until an explicit stand or
// an actual activity (read/eat/rest) asks for physical support.
export const desktopGroundActivity=(activity,explicit=false)=>['read','eat','sit','nap'].includes(activity)||(explicit&&['idle','stroll'].includes(activity));

export class DesktopSupportLineChanged extends Error {}

// This object owns only the vertical coordinate mapping. It neither moves
// the native window nor produces a body step, permission or arrival.
export function createDesktopSupportPlane(localGround=false){
  let floor=1,anchored=false,seeded=false;
  function sync(point,anchorGround=false,grounded=true){
    if(!valid(point))throw RangeError('实际桌面位置无效。');
    const before=floor;
    if(localGround&&(!seeded||anchorGround||anchored&&grounded)){
      floor=point[1];anchored=true;
    }else if(localGround&&!grounded){anchored=false;}
    seeded=true;
    return before!==floor;
  }
  function route(point,kind,measured){
    const before=floor;
    if(localGround&&kind==='walk'){
      // The explicit menu uses the native-measured start line. A stale
      // goal after a drag/monitor change must not move the body vertically.
      if(!valid(measured)||!same(point[1],measured[1]))throw new DesktopSupportLineChanged('散步支撑线已改变，请重新选择散步。');
      floor=measured[1];anchored=true;
    }else if(localGround&&!same(point[1],floor)){
      // Genuine upward travel can leave its current local support;
      // a destination below the support uses the original workspace
      // chart. Both preserve the physical window position when rebased.
      if(point[1]>floor)floor=1;
      anchored=false;
    }
    if(localGround&&same(point[1],floor))anchored=true;
    return before!==floor;
  }
  return {sync,route,rootY:y=>floor-y,windowY:y=>floor-y,gazeY:y=>y+floor-1,
    line:()=>floor,anchored:()=>anchored,atLine:p=>valid(p)&&same(p[1],floor),
    changedLine:p=>anchored&&valid(p)&&!same(p[1],floor)};
}
