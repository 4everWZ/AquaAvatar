// A local, opt-in affordance. Geometry comes from one scoped source in physical desktop
// pixels; neither window names nor content nor cursor streams are part of this contract.
const near = 28, leave = 46, jitter = 2, moved = 8; // DIP
const dwell = 500, freshness = 250, glance = 900; // milliseconds
const finite = Number.isFinite;
const box = r => Array.isArray(r) && r.length === 4 && r.every(finite) && r[2] > r[0] && r[3] > r[1];
const delta = (a,b) => Math.max(...a.map((v,i) => Math.abs(v-b[i])));
const resized = (a,b) => Math.max(Math.abs((a[2]-a[0])-(b[2]-b[0])), Math.abs((a[3]-a[1])-(b[3]-b[1])));
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));

function nearestEdge(b,w,k) {
  const [l,t,r,d] = w, x=(b[0]+b[2])/2, y=(b[1]+b[3])/2;
  const spanX = Math.min(r,b[2])-Math.max(l,b[0]), spanY = Math.min(d,b[3])-Math.max(t,b[1]);
  const sharedX = spanX >= Math.min(18*k,(r-l)/3,(b[2]-b[0])/3);
  const sharedY = spanY >= Math.min(18*k,(d-t)/3,(b[3]-b[1])/3);
  // Edge naming belongs to the window. A left-edge encounter is on Aqua's right.
  // Require a shared strip, not merely touching diagonally at two corners.
  if (sharedY && l >= b[2]-jitter*k) return {edge:'left',i:0,sign:1,dist:(l-b[2])/k,anchor:[l,clamp(y,t,d)]};
  if (sharedY && r <= b[0]+jitter*k) return {edge:'right',i:2,sign:-1,dist:(b[0]-r)/k,anchor:[r,clamp(y,t,d)]};
  if (sharedX && t >= b[3]-jitter*k) return {edge:'top',i:1,sign:1,dist:(t-b[3])/k,anchor:[clamp(x,l,r),t]};
  if (sharedX && d <= b[1]+jitter*k) return {edge:'bottom',i:3,sign:-1,dist:(b[1]-d)/k,anchor:[clamp(x,l,r),d]};
  return null;
}

export function createWindowEncounter() {
  let last, far, pending, live, spent = false, serial = 0;
  function clear() { last = far = pending = live = null; spent = false; }
  function at(now) {
    if (!finite(now) || !live || now < last.at || now >= live.expiresAt) { live = null; return null; }
    return {...live, direction:[...live.direction]};
  }
  function observe(s) {
    if (s?.eligible !== true || !finite(s.at) || !s.scope || !s.space || !finite(s.pxPerDip) ||
        s.pxPerDip <= 0 || !box(s.body) || !box(s.rect)) { clear(); return null; }
    const k = s.pxPerDip, current = {at:s.at,scope:s.scope,space:s.space,k};
    if (last && (last.scope !== s.scope || last.space !== s.space || last.k !== k ||
        s.at < last.at || s.at-last.at > freshness)) clear();
    last = current;
    const b=s.body, w=s.rect, e=nearestEdge(b,w,k);
    if (!e || s.visible?.[e.edge] !== true) {
      far=pending=live=null; spent=false; return null;
    }
    if (e.dist > leave) {
      // Start measuring travel from the last far sample, on this particular edge.
      far={b:[...b], w:[...w], edge:e.edge}; pending=live=null; spent=false; return null;
    }
    if (!far || far.edge !== e.edge || delta(far.b,b)>jitter*k || resized(far.w,w)>jitter*k) {
      far=pending=live=null; spent=true; return null;
    }
    if (live) {
      if (delta(pending.w,w)>jitter*k || s.at>=live.until) { live=null; return null; }
      live.expiresAt=Math.min(live.until,s.at+freshness);
      return at(s.at);
    }
    if (spent) return null;
    if (e.dist>near || (far.w[e.i]-w[e.i])*e.sign < moved*k) { pending=null; return null; }
    if (!pending || delta(pending.w,w)>jitter*k) pending={since:s.at,w:[...w]};
    if (s.at-pending.since<dwell) return null;
    const dx=(e.anchor[0]-(b[0]+b[2])/2)/k, dy=(e.anchor[1]-(b[1]+b[3])/2)/k;
    const len=Math.hypot(dx,dy);
    if (!len) return null;
    spent=true;
    live={id:++serial,edge:e.edge,direction:[dx/len||0,-dy/len||0],issuedAt:s.at,stableMs:s.at-pending.since,until:s.at+glance,expiresAt:s.at+freshness};
    return at(s.at);
  }
  return {observe,at,clear};
}

// The caller grants a bounded independent attention lease for an observed encounter ID.
// This owner releases its slot once; no body intent, route, window or task is changed.
// supply a scoped setter if another transient gaze owner shares the host.
export function createWindowEdgeAttention(setTarget) {
  let owned = false;
  function clear() { if (owned) { owned=false; setTarget(null); } }
  function apply(cue,grant,root,now,eyeHeight) {
    if (!cue || grant?.id !== cue.id || !finite(now) || !finite(grant.until) || now<cue.issuedAt ||
        now>=Math.min(grant.until,cue.expiresAt) || !Array.isArray(root) || root.length!==3 ||
        !root.every(finite) || !finite(eyeHeight)) { clear(); return false; }
    // A direction, not a claim about where physical hand/elbow contact occurs.
    setTarget([root[0]+.48*cue.direction[0],root[1]+eyeHeight+.36*cue.direction[1],root[2]+.62]);
    owned=true; return true;
  }
  return {apply,clear};
}

// One explicitly opened source. Native samples establish dwell on their own monotonic
// clock; a slow IPC or expired sample cannot buy extra time. An offer isn't a grant.
export function createScopedEdgeSession({invoke,setTarget,now,eyeHeight,onOffer}) {
  const detector=createWindowEncounter(), eyes=createWindowEdgeAttention(setTarget);
  let epoch=0,token=null,lease=null,sync=null,revokedThrough=0;
  function reset() {epoch++;token=lease=sync=null;detector.clear();eyes.clear();}
  const nativeNow=()=>sync ? sync.at+Math.max(0,now()-sync.start) : NaN;
  function ingest(result,start,opening) {
    if(!result?.sample || (token!==null&&result.token!==token))return null;
    if(opening)token=result.token;
    if(now()-start>=250){sync=lease=null;detector.clear();eyes.clear();return null;}
    sync={at:result.sample.at,start};
    const cue=detector.observe({...result.sample,scope:String(token)});
    if(!cue){lease=null;eyes.clear();}else if(onOffer)onOffer(cue);
    return cue;
  }
  async function close() {
    const old=token;reset();
    if(old!==null)await invoke({op:'close',token:old});
  }
  async function open(mode,extent) {
    await close();const request=epoch,start=now();
    const result=await invoke({op:mode,extent});
    if(epoch!==request || result.token<=revokedThrough){await invoke({op:'close',token:result.token});return null;}
    return ingest(result,start,true);
  }
  async function pull(op='sample') {
    if(token===null)return null;
    const request=epoch,original=token,start=now();
    try {
      const result=await invoke({op,token:original});
      return epoch===request?ingest(result,start,false):null;
    } catch(e){if(epoch!==request)return null;reset();throw e;}
  }
  const offer=()=>detector.at(nativeNow());
  function accept(id){
    const c=offer();if(!c||c.id!==id)return false;
    lease={id,until:c.until};return true;
  }
  function advance(root){
    return eyes.apply(offer(),lease,root,nativeNow(),eyeHeight);
  }
  function nativeRevoked(id){if(Number.isSafeInteger(id))revokedThrough=Math.max(revokedThrough,id);if(id===token)reset();}
  return {open,pull,close,offer,accept,advance,nativeRevoked,current:()=>token};
}

// Each encounter gets one review, whether the model ignores it, fails or answers too late.
export function createWindowEdgeReview({source,revision,decide,now}){
  let key=null,count=0,pending=null,last=null;
  function offer(cue){
    const token=source.current();if(!cue||token===null)return null;
    const next=token+':'+cue.id;
    if(key===next)return pending;
    key=next;count++;last=null;
    const rev=revision(),start=now();
    pending=(async()=>{
      let reply;
      try{reply=await decide({token,encounter:cue.id,side:cue.edge,revision:rev});}
      catch{reply={status:'unavailable',decision:null,nativeCurrent:false};}
      const alive=source.current()===token&&source.offer()?.id===cue.id;
      const current=reply.nativeCurrent===true&&revision()===rev;
      const decision=reply.status==='model'&&['ignore','glance'].includes(reply.decision)?reply.decision:null;
      const applied=Boolean(decision==='glance'&&alive&&current&&source.accept(cue.id));
      const result={token,id:cue.id,status:reply.status,decision,applied,
        disposition:!decision?reply.status:!current?'superseded':!alive?'expired':applied?'accepted':'ignored',
        modelMs:reply.modelMs??null,replyMs:Math.round(now()-start),...(Object.hasOwn(reply,'touchAgeMs')?{touchAgeMs:reply.touchAgeMs}:{})};
      if(key===next)last=result;
      return result;
    })();
    return pending;
  }
  return {offer,latest:()=>last,attempts:()=>count};
}
