import {desktopLifeRoute} from './desktop_motion_route.mjs';
import { toRoot } from './navigation.mjs';
import { EYE_HEIGHT } from '../../../packages/motion-engine/constraints.mjs';

// The desktop grid describes window positions. A point at the same
// height as this window is straight ahead, not underneath its feet.
export function toGaze(point) {
  const [x,y,z] = toRoot(point);
  return [x, y + EYE_HEIGHT, z];
}

/** Apply a new authorized life destination once, preserving current motion state. */
export function followLife(nav, life, previousRevision) {
  if (life?.step !== 'stroll' || !life.motion) return null;
  if (life.revision === previousRevision) return previousRevision;
  const { point, prompt, urgency, gaze, mood } = life.motion;
  nav.move(point, {
    prompt,
    urgency,
    ...(gaze != null ? { gazeTarget: toGaze(gaze) } : {}),
    ...(mood != null ? { mood } : {}),
  },desktopLifeRoute(life));
  return life.revision;
}
