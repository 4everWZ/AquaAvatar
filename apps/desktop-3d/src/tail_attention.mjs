// Keep the screen sample and the ray intersection local to the host.
// Reach is relative to the selected rig, not the desktop or its DPI.
export function createTailAttention(engine) {
  let target, anchor, entered, settled, revision = 0;
  let request, expires = 0, cue = null, discarded = false;
  function release() {
    if (request) engine.setTailIntent(null);
    request = null;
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
  function apply(next, observation, now) {
    if (!next) {
      discarded = false;
      return release();
    }
    // Do not attach a delayed reply to a *new* visit to the same spot.
    if (next.pointer && (discarded || !target || observation !== revision)) {
      discarded = true;
      return release();
    }
    discarded = false;
    const { lift, extension, curl, pointer, seconds } = next;
    if (!request || ['lift','extension','curl','pointer','seconds'].some(k => next[k] !== request[k])) {
      expires = now + seconds * 1000;
    }
    request = next;
    engine.setTailIntent({ lift, extension, curl, ...(pointer && { target, wrapNormal: [0,0,1] }) });
  }
  return {
    sample, clear, apply,
    observe: () => ({ cue: discarded ? null : cue, revision }),
    restore: now => { if (request) apply(request, revision, now); },
    tick: now => { if (request && now >= expires) release(); },
    reset: () => { clear(); release(); discarded = false; },
  };
}
