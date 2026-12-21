import { toRoot } from './navigation.mjs';

/** Apply a new authorized life destination once, preserving current motion state. */
export function followLife(nav, life, previousRevision) {
  if (life?.step !== 'stroll' || !life.motion) return null;
  if (life.revision === previousRevision) return previousRevision;
  const { point, prompt, urgency, gaze, mood } = life.motion;
  nav.move(point, {
    prompt,
    urgency,
    ...(gaze != null ? { gazeTarget: toRoot(gaze) } : {}),
    ...(mood != null ? { mood } : {}),
  });
  return life.revision;
}
