import { dafeiyuCharacter as portable, sourcePlan } from './index.mjs';
import { mountAvatar } from '../../packages/engine/index.mjs';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { readingAttentionPlugin, supportsReadingAttention } from '../../plugins/reading-attention/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';
import { bodyPlugin } from '../../plugins/body/index.mjs';
import { headPlugin } from '../../plugins/head/index.mjs';
import { standingPortraitPlugin, foldedStandingHead } from '../../plugins/reading-portrait/standing.mjs';

const mature = {
  width: 424, height: 956, bounds: [0, -16, 424, 982],
  layers: { figure: 'folded.png' },
  spritePack: portable.forms.mature.spritePack,
  head: foldedStandingHead,
};
export const dafeiyuCharacter = { ...portable, forms: { ...portable.forms, mature } };

export function localPlugins({ form, spriteManifest }) {
  if (spriteManifest) return supportsReadingAttention(spriteManifest)
    ? [behaviorPlugin, readingAttentionPlugin, spritePetPlugin]
    : [behaviorPlugin, spritePetPlugin];
  return form === 'mature' ? [standingPortraitPlugin] : [bodyPlugin, headPlugin];
}

export async function mountLocalDafeiyu(canvas, options = {}) {
  return mountAvatar(canvas, {
    ...options,
    character: dafeiyuCharacter,
    selectPlugins: localPlugins,
    sourcePlan: rig => rig === mature ? undefined : sourcePlan(rig),
  });
}
