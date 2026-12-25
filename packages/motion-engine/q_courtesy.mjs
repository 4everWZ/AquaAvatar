const DURATION = 2.56, RETURN = .48;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
function ramp(t, start, end) {
  const x = clamp((t - start) / (end - start), 0, 1);
  return x * x * (3 - 2 * x);
}

function grounded(f) {
  return f?.locomotion === 'ground' && !f.phaseMotion && !f.routeSupport?.active &&
    !f.strideProgression && !f.tailSupport && !f.floorSquatReview && !f.matureFloorRest &&
    !f.toyReach && !f.ownedForearmSupport && !f.ownedForearmEgress && !f.tactile?.foot &&
    ['L', 'R'].every(side => {
      const foot = f.footContacts?.[side];
      return foot?.planted === true && Number.isFinite(foot.y) && Math.abs(foot.y) < .001;
    });
}
function ready(f) {
  return grounded(f) && !f.tactile && !f.qAffection && !f.cheekPhrase &&
    Math.hypot(...(f.rootVelocity ?? [Infinity])) < .008 && Math.abs(f.navigation?.yawRate ?? 0) < .035 &&
    ['read', 'eat', 'nap', 'seated', 'bite'].every(key => (f.activityPose?.[key] ?? 0) < .001);
}
function directedVisit(e) {
  return e?.kind === 'visit' && e.source === 'passive-visit' && e.gesture === 'hover' &&
    ['L', 'R'].includes(e.side) && ['shoulder', 'sleeve', 'torso'].includes(e.region) &&
    Number.isSafeInteger(e.serial) && Number.isFinite(e.dwellMs) && e.dwellMs >= 1200;
}
function phrase(t) {
  return [
    ramp(t, 0, .92) * (1 - ramp(t, 1.66, DURATION)),
    ramp(t, .48, 1.42) * (1 - ramp(t, 1.68, DURATION)),
  ];
}
// Continue each channel from its current position and velocity to zero velocity at rest.
function returning(release, t) {
  const position = 2*t**3 - 3*t*t + 1, tangent = t**3 - 2*t*t + t;
  return release.from.map((x, i) => clamp(position*x + RETURN*tangent*release.vel[i], 0, 1));
}
function channels(session, [turn, bow], [turnV, bowV]) {
  const s = session.side === 'L' ? -1 : 1;
  return {
    offsets: {headYaw:s*.17*turn, headPitch:.08*bow, headRoll:-s*.025*bow,
      chestYaw:s*.18*turn, chestPitch:.16*bow, spinePitch:.09*bow},
    secondary: {q:{5:.28*bow, 8:.16*bow}, v:{4:s*.52*turnV, 6:-s*.025*bowV}},
    tail: [-s*.022*turnV, -.013*bowV],
    hip: {yaw:s*.17*turn, pitch:.065*bow, roll:s*.018*bow, shiftX:s*.014*turn,
      shiftZ:-.019*bow, drop:-.013*bow, arm:.048*bow, side:session.side, serial:session.serial,
      phase:session.release?'release':'phrase', turn, bow, policy:session.permit.id,
      policyGeneration:session.permit.grant.generation},
  };
}

/** Local full-body response to an accepted visit. It shares the body clock and never records touch. */
export function createQCourtesy() {
  let acquire = null, pending = null, session = null, seen = 0, waiters = [];
  let prev = [0, 0], vel = [0, 0];
  function finish(ok = true) {
    pending = session = null; prev = [0, 0]; vel = [0, 0];
    const resolving = waiters; waiters = [];
    for (const resolve of resolving) resolve(ok);
  }
  function enable(enabled, grant) {
    finish(false); seen = 0;
    acquire = enabled && typeof grant === 'function' ? grant : null;
  }
  function offer(event, frame, valid) {
    if (!acquire || session || pending || !ready(frame) || !directedVisit(event) ||
        event.serial <= seen || typeof valid !== 'function' || !valid()) return false;
    seen = event.serial;
    const permit = acquire();
    const {kind, gesture, region, side, dwellMs, mood} = event;
    if (!permit?.valid() || permit.decide(Object.freeze({kind, gesture, region, side, dwellMs, mood})) !== 'courtesy' ||
        !permit.valid() || !valid()) return false;
    pending = {side, serial:event.serial, permit, valid};
    return true;
  }
  function cancel() {
    if (!session && !pending) return;
    pending = null;
    if (!session) finish();
    else if (!session.release) session.release = {time:0, from:prev.slice(), vel:vel.slice()};
  }
  function release() {
    cancel();
    return session ? new Promise(resolve => waiters.push(resolve)) : Promise.resolve(true);
  }
  function step(f, dt, {held = false, activity = false, gaze = false} = {}) {
    if (!(dt > 0)) return null;
    if (pending) {
      if (ready(f) && !held && !activity && !gaze && pending.valid() && pending.permit.valid())
        session = {...pending, t:0, release:null};
      pending = null;
    }
    if (!session) return null;
    if (!grounded(f) || held) { finish(false); return null; }
    if (activity || gaze || f.tactile || !session.valid() || !session.permit.valid()) cancel();
    let next;
    if (session.release) {
      const r = session.release, t = clamp((r.time += dt) / RETURN, 0, 1);
      if (t >= 1) { finish(); return null; }
      next = returning(r, t);
    } else {
      session.t += dt;
      if (session.t >= DURATION) { finish(); return null; }
      next = phrase(session.t);
    }
    vel = next.map((x, i) => (x - prev[i]) / dt);
    prev = next;
    return channels(session, next, vel);
  }
  function apply(frame, cue) {
    if (!cue) return frame;
    const pose = {...frame, qCourtesy:cue.hip};
    for (const [key, offset] of Object.entries(cue.offsets))
      pose[key] = (Number.isFinite(pose[key]) ? pose[key] : 0) + offset;
    return pose;
  }
  return {enable, offer, cancel, release, step, apply, reset:() => finish(false), active:() => !!(session || pending)};
}
