import {createDesktopSupportPlane,DesktopSupportLineChanged} from './desktop_motion_route.mjs';

// Normalized host coordinates grow down. The shared policy uses Y-up meters.
export const toRoot = ([x, y]) => [x * 2 - 1, 1 - y, 0];
export const toWindow = ([x, y]) => [Math.max(0, Math.min(1, (x + 1) / 2)), Math.max(0, Math.min(1, 1 - y))];

export function createNavigation(engine, locate, report, arrivalTolerance = 0.02, {localGround=false}={}) {
  const plane=createDesktopSupportPlane(localGround);
  let pending = null;
  let goal = null;
  let arrived = false;
  let revision = 0;
  let last = null;
  let span=2, offset=-1, request=null, physicalTravelPx=null;
  const rootPoint=([x,y])=>[offset+x*span,plane.rootY(y),0];
  const windowPoint=([x,y])=>[Math.max(0,Math.min(1,(x-offset)/span)),Math.max(0,Math.min(1,plane.windowY(y)))];
  // Body root Y can include a genuine stance compression/bob. It is
  // not a native window placement while the actor owns this support.
  const presentedWindowPoint=frame=>{const p=windowPoint(frame.rootPosition);if(localGround&&plane.anchored()&&frame.locomotion==='ground')p[1]=plane.line();return p;};
  const physicalGround=()=>localGround&&plane.anchored()&&Number.isInteger(physicalTravelPx)&&physicalTravelPx>0;
  const pixel=x=>Math.round(x*physicalTravelPx);
  function issue(){
    const {point,intent,kind}=request;
    // Rebase the logical height once without moving the actual owner HWND.
    // Horizontal stance and its existing physical distance scale stay intact.
    const frame=engine.getState().frame,old=frame.rootPosition,screenY=presentedWindowPoint(frame)[1];
    if(plane.route(point,kind,last))engine.relocate([old[0],plane.rootY(kind==='walk'?last[1]:screenY),old[2]]);
    // Keep the domain request unchanged; resolve it to an actually reachable
    // native X cell and give the contact owner a *stricter* half-cell radius.
    const bound=physicalGround()&&plane.rootY(point[1])===0;
    goal=rootPoint(bound?[pixel(point[0])/physicalTravelPx,point[1]]:point);
    engine.setGroundRouteArrivalTolerance?.(bound?Math.min(.002,.49*span/physicalTravelPx):undefined);
    // FollowLife's gaze coordinates are in the public normalized host chart,
    // not in the current local simulation origin.
    const gaze=intent.gazeTarget;
    engine.setIntent({...intent,...(gaze&&{gazeTarget:[offset+(gaze[0]+1)*.5*span,plane.gazeY(gaze[1]),gaze[2]]}),spatialTarget:goal});
  }
  function setGroundSpan(next,measured,measuredTravelPx){
    const priorTravel=physicalTravelPx;
    if(measuredTravelPx!==undefined)physicalTravelPx=Number.isInteger(measuredTravelPx)&&measuredTravelPx>=1?measuredTravelPx:null;
    if(!(Number.isFinite(next)&&next>0&&next<=64))return false;
    const valid=measured?.length===2&&measured.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
    const changedLine=valid&&engine.getState().frame.locomotion==='ground'&&plane.changedLine(measured);
    if(changedLine&&goal){
      // A monitor/scale/clamp moved the real support, not a planned step.
      // Retire the route; the existing blocked receipt will drain the
      // previous native write and read the actual new location.
      revision++;goal=request=null;arrived=false;report('散步支撑线已改变，已停止移动。');
    }else if(changedLine){
      const old=engine.getState().frame.rootPosition;plane.sync(measured);
      engine.relocate([old[0],0,old[2]]);
    }
    if(Math.abs(next-span)<1e-7){
      if(valid&&!goal)last=[...measured];
      if(goal&&request&&priorTravel!==physicalTravelPx)issue();
      return changedLine;
    }
    // Re-anchor at the same rendered position. Zooming/changing rig must not
    // teleport the body, reset its leg phase, or manufacture a native receipt.
    const x=engine.getState().frame.rootPosition[0],u=valid?measured[0]:(x-offset)/span;
    if(valid)last=[...measured];
    span=next;offset=x-u*next;
    if(goal&&request)issue();
    return true;
  }

  async function sync({finishGroundSupport=false,anchorGround=false}={}) {
    const token = ++revision;
    goal = request = null;
    arrived = false;
    await pending;
    if (token !== revision) return;
    const measured = await locate(null);
    if (token !== revision) return;
    last = measured;
    plane.sync(measured,anchorGround,engine.getState().frame.locomotion==='ground');
    offset=-span/2;
    engine.setGroundRouteArrivalTolerance?.();
    const p=rootPoint(measured);
    if(!(finishGroundSupport&&engine.interruptGroundRoute?.(p)))engine.relocate(p);
  }

  function move(point, intent, kind='travel') {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
      throw new RangeError('目标超出工作区');
    }
    revision++;
    request={point:[...point],intent:{...intent},kind};
    try{issue();}catch(error){goal=request=null;arrived=false;if(error instanceof DesktopSupportLineChanged){report(error.message);return false;}throw error;}
    arrived = false;
  }

  // At most one native write may be outstanding. No backlog of stale frames.
  function follow(frame,strictGround=false) {
    if (!goal || pending) return;
    const strict=strictGround&&goal[1]===0;
    if(strict&&!physicalTravelPx)throw Error('actual physical ground-chart width unavailable');
    const physical=physicalGround()&&goal[1]===0&&frame.locomotion==='ground';
    const quantizedTolerance=strict ? .75/physicalTravelPx : physical?1/physicalTravelPx:arrivalTolerance;
    if(frame.routeSupport?.failed){
      revision++;goal=request=null;arrived=false;
      report('实际支撑未确认，已停止移动。');return;
    }
    const token = revision;
    const settled = Math.hypot(...frame.rootPosition.map((n, i) => n - goal[i])) < 0.002
      && (goal[1] > 0 || frame.locomotion === 'ground')
      && (goal[1] > 0 || !frame.routeSupport || frame.routeSupport.settled===true);
    const next = settled?windowPoint(goal):presentedWindowPoint(frame);
    if(!settled&&last){
      // A subpixel move cannot change the real native cell. Conversely do
      // not lose a cell crossing to a fixed normalized epsilon.
      if(physical&&plane.atLine(last)&&pixel(next[0])===pixel(last[0]))return;
      if(!physical&&Math.hypot(next[0]-last[0],next[1]-last[1])<(strict?quantizedTolerance:.0005))return;
    }
    pending = locate(next).then(actual => {
      if (token !== revision) return {accepted:false,stale:true,actual};
      last = actual;
      const groundedPlacement=localGround&&goal[1]===0&&frame.locomotion==='ground';
      const withinDomain=!physical||!settled||Math.abs(actual[0]-request.point[0])*physicalTravelPx<=1+1e-8;
      const accepted = Math.hypot(next[0] - actual[0], next[1] - actual[1]) <= quantizedTolerance+1e-12 && withinDomain && (!groundedPlacement||plane.atLine(actual));
      if (settled || !accepted) {
        goal = request = null;
        arrived = settled && accepted;
        if (!accepted) {
          if(groundedPlacement&&plane.changedLine(actual))plane.sync(actual,true);
          engine.relocate(rootPoint(actual));
          report('窗口位置受限，已停止移动。');
        }
      }
      return {accepted,stale:false,actual,settled};
    }).catch(() => {
      if (token !== revision) return {accepted:false,stale:true};
      goal = request = null;
      report('窗口移动未确认。');
      return {accepted:false,stale:false};
    }).finally(() => { pending = null; });
    return pending;
  }
  // Do not accumulate invisible steps when an OS placement is delayed. The
  // renderer holds its last submitted pose rather than replaying a burst later.
  const waitForGroundPlacement=frame=>!!(pending&&goal&&goal[1]===0&&frame?.locomotion==='ground');
  return { sync, move, follow, setGroundSpan, windowPoint, waitForGroundPlacement, revision:()=>revision, groundRoute:()=>goal?.[1]===0, supportLine:plane.line, atSupportLine:()=>plane.atLine(last), presentedWindowPoint, physicalTravelPx:()=>physicalTravelPx, measured:()=>last&&[...last], arrived: () => arrived, moving: () => goal !== null };
}
