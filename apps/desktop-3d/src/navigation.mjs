// Normalized host coordinates grow down. The shared policy uses Y-up meters.
export const toRoot = ([x, y]) => [x * 2 - 1, 1 - y, 0];
export const toWindow = ([x, y]) => [Math.max(0, Math.min(1, (x + 1) / 2)), Math.max(0, Math.min(1, 1 - y))];

export function createNavigation(engine, locate, report, arrivalTolerance = 0.02) {
  let pending = null;
  let goal = null;
  let arrived = false;
  let revision = 0;
  let last = null;
  let span=2, offset=-1, request=null, physicalTravelPx=null;
  const rootPoint=([x,y])=>[offset+x*span,1-y,0];
  const windowPoint=([x,y])=>[Math.max(0,Math.min(1,(x-offset)/span)),Math.max(0,Math.min(1,1-y))];
  function issue(){
    const {point,intent}=request;
    goal=rootPoint(point);
    // FollowLife's gaze coordinates are in the public normalized host chart,
    // not in the current local simulation origin.
    const gaze=intent.gazeTarget;
    engine.setIntent({...intent,...(gaze&&{gazeTarget:[offset+(gaze[0]+1)*.5*span,gaze[1],gaze[2]]}),spatialTarget:goal});
  }
  function setGroundSpan(next,measured,measuredTravelPx){
    if(measuredTravelPx!==undefined)physicalTravelPx=Number.isFinite(measuredTravelPx)&&measuredTravelPx>=1?measuredTravelPx:null;
    if(!(Number.isFinite(next)&&next>0&&next<=64)||Math.abs(next-span)<1e-7)return false;
    // Re-anchor at the same rendered position. Zooming/changing rig must not
    // teleport the body, reset its leg phase, or manufacture a native receipt.
    const valid=measured?.length===2&&measured.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
    const x=engine.getState().frame.rootPosition[0],u=valid?measured[0]:(x-offset)/span;
    if(valid)last=[...measured];
    span=next;offset=x-u*next;
    if(goal&&request)issue();
    return true;
  }

  async function sync({finishGroundSupport=false}={}) {
    const token = ++revision;
    goal = request = null;
    arrived = false;
    await pending;
    if (token !== revision) return;
    const measured = await locate(null);
    if (token !== revision) return;
    last = measured;
    offset=-span/2;
    const p=rootPoint(measured);
    if(!(finishGroundSupport&&engine.interruptGroundRoute?.(p)))engine.relocate(p);
  }

  function move(point, intent) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
      throw new RangeError('目标超出工作区');
    }
    revision++;
    request={point:[...point],intent:{...intent}};
    issue();
    arrived = false;
  }

  // At most one native write may be outstanding. No backlog of stale frames.
  function follow(frame,strictGround=false) {
    if (!goal || pending) return;
    const strict=strictGround&&goal[1]===0;
    if(strict&&!physicalTravelPx)throw Error('actual physical ground-chart width unavailable');
    const quantizedTolerance=strict ? .75/physicalTravelPx : arrivalTolerance;
    if(frame.routeSupport?.failed){
      revision++;goal=request=null;arrived=false;
      report('实际支撑未确认，已停止移动。');return;
    }
    const token = revision;
    const settled = Math.hypot(...frame.rootPosition.map((n, i) => n - goal[i])) < 0.002
      && (goal[1] > 0 || frame.locomotion === 'ground')
      && (goal[1] > 0 || !frame.routeSupport || frame.routeSupport.settled===true);
    const next = windowPoint(settled ? goal : frame.rootPosition);
    if (!settled && last && Math.hypot(next[0] - last[0], next[1] - last[1]) < (strict?quantizedTolerance:0.0005)) return;
    pending = locate(next).then(actual => {
      if (token !== revision) return {accepted:false,stale:true,actual};
      last = actual;
      const accepted = Math.hypot(next[0] - actual[0], next[1] - actual[1]) <= quantizedTolerance;
      if (settled || !accepted) {
        goal = request = null;
        arrived = settled && accepted;
        if (!accepted) {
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
  return { sync, move, follow, setGroundSpan, windowPoint, waitForGroundPlacement, revision:()=>revision, groundRoute:()=>goal?.[1]===0, physicalTravelPx:()=>physicalTravelPx, measured:()=>last&&[...last], arrived: () => arrived, moving: () => goal !== null };
}
