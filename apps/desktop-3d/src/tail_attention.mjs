// Keep the screen sample and the ray intersection local to the host.
// Reach is relative to the selected rig, not the desktop or its DPI.
export function createTailAttention(engine) {
  let target, anchor, entered, settled, revision = 0;
  let request, expires = 0, cue = null, discarded = false, seen = 0, activeId = null, privateGesture = false;
  function release() {
    if (request) engine.setTailIntent(null);
    request = null;activeId=null;privateGesture=false;
  }
  function clear() {
    if (target) revision++;
    target = anchor = cue = null;
    if (request?.pointer) {
      discarded = true;
      release();
    }
  }
  function sample(point, span, now) {
    if (!point || !point.every(Number.isFinite) || !span?.length) return clear();
    const offset = point.map((value, i) => (value - span.origin[i]) / span.length);
    const distance = Math.hypot(...offset);
    if (distance > (target ? 1.1 : 1)) return clear();
    if (!target) entered = now;
    target = point;
    if (!anchor || Math.hypot(...offset.map((v, i) => v - anchor[i])) > .08) {
      anchor = offset;
      settled = now;
    }
    cue = now - entered < 280 ? null : now - settled < 360 ? 'passing'
      : distance < .79 ? 'nearby' : 'at_reach';
    if (request?.pointer) engine.setTailTarget(target);
  }
  function apply(next, observation, now, lease=null) {
    if (!next) {
      discarded = false;
      return release();
    }
    if (lease) {
      if(request && now>=expires)release();
      const remaining=lease.until*1000-lease.wall;
      if(!Number.isSafeInteger(lease.id)||lease.id<=0||!Number.isFinite(remaining)||lease.id<seen)return;
      if (!request && lease.id===seen) return; // spent/revoked/expired in this renderer
      if (lease.id>seen) {seen=lease.id;release();}
      if (remaining<=0 || lease.interrupted) return release();
      if(activeId===null)expires=now+Math.min(next.seconds*1000,remaining);
      activeId=lease.id;privateGesture=lease.private===true;
    }
    // Do not attach a delayed reply to a *new* visit to the same spot.
    if (next.pointer && (discarded || !target || observation !== revision)) {
      discarded = true;
      return release();
    }
    discarded = false;
    const { lift, extension, curl, pointer, seconds } = next;
    if (!lease && (!request || ['lift','extension','curl','pointer','seconds'].some(k => next[k] !== request[k]))) {
      expires = now + seconds * 1000;
    }
    request = next;
    engine.setTailIntent({ lift, extension, curl, ...(pointer && { target, wrapNormal: [0,0,1] }) });
  }
  return {
    sample, clear, apply,
    observe: () => ({ cue: discarded ? null : cue, revision }),
    interruptPrivate: () => {if(privateGesture)release();},
    restore: now => {
      if(request && now<expires)engine.setTailIntent({lift:request.lift,extension:request.extension,curl:request.curl,...(request.pointer&&{target,wrapNormal:[0,0,1]})});
      else if(request)release();
    },
    tick: now => { if (request && now >= expires) release(); },
    reset: () => { clear(); release(); discarded = false; },
  };
}
