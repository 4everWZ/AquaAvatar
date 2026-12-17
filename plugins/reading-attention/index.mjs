// Observe the pose selected by behavior. Leave clip selection, the book,
// timing, blinks and lip sync to their existing owners.
function attentionFace(pack, name) {
  if (pack?.form !== 'q' || pack.profile !== 'full') return;
  const clip = pack.clips?.[name];
  if (clip?.faceOverlay !== 'full' || !clip.frames?.length || !clip.frames.every(frame => frame.head)) return;
  const face = pack.face?.[clip.faceView];
  if (face?.iris && face.eyes?.neutral && face.eyes.surprised &&
      face.brows?.neutral && face.brows.surprised && face.mouths?.closed) return face;
}

const postures = ['sit', 'read'];

export function supportsReadingAttention(pack) {
  return postures.some(name => attentionFace(pack, name));
}

export const readingAttentionPlugin = {
  id: 'reading-attention',
  domain: 'rig',
  apiVersion: 1,
  create({ spriteManifest }) {
    const faces = new Map(postures.map(name => [name, attentionFace(spriteManifest, name)]));
    let attending = false;
    let until = -Infinity;
    let previousTime = -Infinity;
    let lift = 0;
    let wasReading = false;

    return {
      contributeFrame({ time, behavior, pose, expression, behaviorTrigger, gazeControlled }) {
        const activity = pose?.activity;
        const face = faces.get(behavior?.clip);
        const reading = behavior?.clip === 'read' && face?.irisRange?.[1] > 0;
        const talking = activity === 'listening' || activity === 'thinking' || activity === 'speaking' ||
          (reading && pose?.speech >= 0.08);
        const elapsed = time - previousTime;
        if (!reading || !wasReading || elapsed < 0) lift = 0;
        else lift = Math.max(0, Math.min(1, lift + elapsed / (talking ? 0.18 : -0.32)));
        wasReading = reading;
        if (!talking || !face || time < previousTime) until = -Infinity;
        if (talking && !attending && face) until = time + 0.4;
        attending = talking;
        previousTime = time;
        if (!face) return;
        const changes = {};
        if (reading && !gazeControlled) {
          // The book lies below and left of this three-quarter camera.
          const t = lift * lift * (3 - 2 * lift);
          changes.pose = { ...pose, gazeX: -0.48 + 0.77 * t, gazeY: 0.88 - 1.32 * t };
        }
        // The sprite renderer otherwise falls back to an emotion-based mouth.
        // Only change emotion when the original viseme has its own tile.
        if (time < until && !pose.blink && behavior.emotion === 'neutral' &&
            expression?.emotion == null && behaviorTrigger?.opts?.emotion == null &&
            Object.hasOwn(face.mouths, behavior.viseme)) {
          changes.behavior = { ...behavior, emotion: 'surprised' };
        }
        return changes;
      },
      buildFrame() { return []; },
    };
  },
};
