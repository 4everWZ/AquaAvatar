// A response to movement acknowledged by the current physical grab, never to
// absolute desktop position, ordinary navigation or compositor notifications.
const pair=a=>Array.isArray(a)&&a.length===2&&a.every(Number.isSafeInteger);
const rect=a=>Array.isArray(a)&&a.length===4&&a.every(Number.isSafeInteger)&&a[2]>0&&a[3]>0;
const same=(a,b)=>!!a&&!!b&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));

export function createDragLoad(){
  let token=null,previous=null,sampled=null,driver=0,x=0,v=0,last=0,stopAt=null;
  const frequency=13,damping=.77,k=damping*frequency,h=frequency*Math.sqrt(1-damping*damping);
  function zero(t){driver=x=v=0;last=t;stopAt=null;}
  function reset(){token=previous=sampled=null;zero(0);}
  function integrate(t){
    if(t<=last)return;
    const dt=(t-last)/1000; last=t;
    if(dt>.95){x=v=0;return;}
    const c=Math.cos(h*dt),s=Math.sin(h*dt),f=Math.exp(-k*dt);
    const a=x,b=(v+k*x)/h;
    x=f*(a*c+b*s);v=f*((b*h-k*a)*c-(a*h+k*b)*s);
  }
  // Horizontal acceleration changes the velocity of the carried material;
  // constant-speed transport stops exciting it. The angular response is
  // continuous even at a quick reversal/release.
  function velocity(next){v=clamp(v+22*(next-driver),-42,42);driver=next;}
  function advance(t){
    if(!Number.isFinite(t)||t<last)return;
    if(stopAt!==null&&t>=stopAt){integrate(stopAt);velocity(0);stopAt=null;}
    integrate(t);
    if(!driver&&Math.abs(x)<.0015&&Math.abs(v)<.025){x=v=0;}
  }
  function start(r,t){
    reset();
    if(!Number.isSafeInteger(r?.token)||!pair(r.position)||!pair(r.size)||!r.size.every(n=>n>0)||
       !Number.isFinite(r.scaleFactor)||r.scaleFactor<=0||!Number.isFinite(t))return false;
    token=r.token;previous={p:r.position.slice(),s:r.size.slice(),dpi:r.scaleFactor,w:null};
    last=t;return true;
  }
  function observe(r,t){
    if(token===null||r?.token!==token)return false;
    if(!Number.isFinite(t)||t<last||!pair(r.beforePosition)||!pair(r.position)||!pair(r.size)||!r.size.every(n=>n>0)||
       !(r.scaleFactor>0)||!Number.isFinite(r.scaleFactor)||!rect(r.work)){reset();return false;}
    const continuous=same(previous.p,r.beforePosition)&&same(previous.s,r.size)&&r.scaleFactor===previous.dpi&&same(previous.w,r.work)&&
      !!sampled&&t-sampled.t<=220;
    previous={p:r.position.slice(),s:r.size.slice(),dpi:r.scaleFactor,w:r.work.slice()};
    if(!continuous){zero(t);sampled={x:r.position[0],t};return false;}
    const ms=t-sampled.t;
    if(ms<8)return false; // Coalesce; do not count pointer events or divide by a near-zero interval.
    advance(t);
    const next=clamp((r.position[0]-sampled.x)*1000/(ms*r.size[1]),-1.6,1.6);
    velocity(next);stopAt=next?t+100:null;sampled={x:r.position[0],t};
    return true;
  }
  function end(id,t){if(token!==id)return false;advance(t);velocity(0);token=previous=sampled=null;stopAt=null;return true;}
  function load(t){advance(t);return clamp(x,-1,1);}
  const moving=()=>!!(x||v||driver);
  return {start,observe,end,reset,load,moving};
}

export function createDragPresentation({capture,now=()=>performance.now(),request=fn=>requestAnimationFrame(fn),cancel=id=>cancelAnimationFrame(id)}){
  const force=createDragLoad();let source=null,phase='idle',ticket=null,raf=null,drawAt=-Infinity,shown=0,watch=null;
  function unschedule(){if(raf!==null){cancel(raf);raf=null;}}
  function clear(){unschedule();source=null;phase='idle';ticket=null;shown=0;drawAt=-Infinity;force.reset();}
  function prepare(part){
    clear();
    if(part==='body'||part==='head'||part==='tail')source=capture(part);
  }
  function started(r){
    if(!source?.valid()||!force.start(r,now())){clear();return;}
    phase='held';ticket=r.token;
  }
  function schedule(){if(raf===null&&phase==='held')raf=request(tick);}
  function tick(){
    raf=null;
    if(phase!=='held'||!source?.valid()){clear();return;}
    const t=now(),l=force.load(t);
    if(t-drawAt>=1000/30-.5&&(Math.abs(l-shown)>.001||(!force.moving()&&shown!==0))){
      const base=source.pose,p=source.limiter.applyHeldDrag(base,l);
      if(!source.draw(p)){clear();return;}
      drawAt=t;shown=l;watch?.(p,source.view,source.canvas,{phase,load:l,base,form:source.form});
    }
    if(force.moving()||shown!==0)schedule();
  }
  function moved(r){
    if(phase!=='held'||ticket!==r?.token)return;
    if(!source.valid()){clear();return;}
    force.observe(r,now());
    if(force.moving()||shown!==0)schedule();
  }
  function ended(id,ok){
    if(phase!=='held'||id!==ticket)return;
    if(!ok||!source?.valid()){clear();return;}
    force.end(id,now());unschedule();
    phase='return';ticket=null;
  }
  function returnLoad(){
    if(phase!=='return')return 0;
    if(!source?.valid()){clear();return 0;}
    shown=force.load(now());return shown;
  }
  function normalDraw(p,view,canvas,form=null){
    if(phase==='idle'){watch?.(p,view,canvas,{phase,load:0,base:null,form});return;}
    if(phase!=='return'||view!==source?.view)return;
    // The baseline for a held frame is exact; resumed body frames are live and
    // must not claim the earlier frozen breath/blink as a same-tick control.
    watch?.(p,view,canvas,{phase,load:shown,base:null,form:source.form});
    if(!force.moving())clear();
  }
  return {prepare,started,moved,ended,clear,returnLoad,normalDraw,
    observe:fn=>{watch=typeof fn==='function'?fn:null;},
    state:()=>({phase,load:shown})};
}

export function captureStationaryDrag(read,part){
  const o=read();
  if(!['head','body','tail'].includes(part)||!o.ready||!o.view||!o.limiter||!o.canvas?.isConnected||
    !['idle','read'].includes(o.posture)||o.life!==o.posture||o.pose?.locomotion!=='ground'||
    !o.pose?.cranialKinematic||o.pose?.activityPlan?.status!=='selected'||o.pose.activityPlan.support!=='feet')return null;
  const receipt=o.view.activityDrawReceipt(o.pose);
  if(!receipt||receipt.plan!==o.pose.activityPlan||receipt.plan.activity!==o.posture||
    (o.posture==='read'&&receipt.object!=='book'))return null;
  const {pose,view,limiter,canvas,form,epoch,posture}=o;
  return {pose,view,limiter,canvas,form,
    valid(){const n=read();return n.ready&&n.view===view&&n.limiter===limiter&&n.epoch===epoch&&n.form===form&&n.posture===posture&&n.life===posture&&canvas.isConnected;},
    // No new body tick, life receipt, position write, toy or navigation action.
    draw:p=>view.render(p)===true};
}

export function createOwnedDrag({allowed,before,gestureCheck,begin,resume,interrupt,invoke,presentation,privateAllowed=()=>false}) {
  return async(part=null,privateInvoker=null)=>{
    if(!allowed())return;
    before();
    // This isolated synthetic DOM fixture proves the normal drag route was
    // selected, not an OS drag on the user's active input desktop.
    if(gestureCheck){gestureCheck.dragRequests++;return;}
    const call=privateInvoker&&privateAllowed()?privateInvoker:invoke;
    presentation?.prepare(part);
    begin();
    try {
      // Cancel the original navigation generation and wait for its pending
      // position write before taking the physical pointer anchor.
      await interrupt();
      const started=await call('desktop_drag',{action:'begin',token:null,probePoint:null});
      if(!Number.isSafeInteger(started?.token))throw Error('拖动未确认。');
      const token=started.token;presentation?.started(started);let failed=false;
      return {
        move:async()=>{try{const r=await call('desktop_drag',{action:'move',token,probePoint:null});presentation?.moved(r);return r;}catch(error){failed=true;presentation?.ended(token,false);throw error;}},
        end:async()=>{let ok=false;try{const r=await call('desktop_drag',{action:'end',token,probePoint:null});ok=!failed&&r?.ended===true&&r.released===true;return r;}finally{presentation?.ended(token,ok);await resume(ok);}}
      };
    }catch(error){presentation?.clear();await resume(false);throw error;}
  };
}

export const createDesktopDragStage=read=>createDragPresentation({capture:part=>captureStationaryDrag(read,part)});
