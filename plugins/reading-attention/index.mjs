// Observe the pose selected by behavior. Only change the eye and brow tiles
// during a brief acknowledgement, without issuing a new behavior trigger.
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

    return {
      contributeFrame({ time, behavior, pose, expression, behaviorTrigger }) {
        const activity = pose?.activity;
        const talking = activity === 'listening' || activity === 'thinking' || activity === 'speaking';
        const face = faces.get(behavior?.clip);
        if (!talking || !face || time < previousTime) until = -Infinity;
        if (talking && !attending && face) until = time + 0.4;
        attending = talking;
        previousTime = time;
        if (!face || time >= until || pose.blink > 0 || behavior.emotion !== 'neutral' ||
            expression?.emotion != null || behaviorTrigger?.opts?.emotion != null) return;
        // The sprite renderer otherwise falls back to an emotion-based mouth.
        // Only change emotion when the original viseme has its own tile.
        if (!Object.hasOwn(face.mouths, behavior.viseme)) return;
        return { behavior: { ...behavior, emotion: 'surprised' } };
      },
      buildFrame() { return []; },
    };
  },
};
