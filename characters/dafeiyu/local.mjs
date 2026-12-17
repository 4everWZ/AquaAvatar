// Local hosts may have a registered standing portrait beside the six PNGs.
// Keep the portable rig API independent of the desktop's asset layout.
import { dafeiyuCharacter, mountDafeiyu, sourcePlan } from './index.mjs';
import { mountAvatar } from '../../packages/engine/index.mjs';
import { fetchJsonOptional, resourceLoader } from '../../packages/engine/assets.mjs';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';
import { bodyPlugin } from '../../plugins/body/index.mjs';
import { headPlugin } from '../../plugins/head/index.mjs';
import { standingHead, standingPortraitPlugin, standingSourcePlan, uprightStandingHead } from '../../plugins/reading-portrait/standing.mjs';

export { dafeiyuCharacter };

// A marked pack must never fall through to the incompatible six-layer head binder.
export function standingMarker(marker) {
  if (marker == null) return null;
  if (marker.format !== 'aqua-standing-portrait' || marker.apiVersion !== 1) {
    throw new TypeError('Unsupported standing portrait marker.');
  }
  const { format, apiVersion, pose } = marker;
  if (pose === undefined) return { format, apiVersion };
  if (pose !== 'upright') throw new TypeError('Unsupported standing portrait pose.');
  return { format, apiVersion, pose };
}

const { width, height, bounds, layers, spritePack } = dafeiyuCharacter.forms.mature;

export function localPlugins({ form, spriteManifest }) {
  if (spriteManifest) return [behaviorPlugin, spritePetPlugin];
  return form === 'mature' ? [standingPortraitPlugin] : [bodyPlugin, headPlugin];
}

export async function mountLocalDafeiyu(canvas, options) {
  const resource = resourceLoader(options.assetBase, null, canvas.ownerDocument.baseURI);
  const marker = standingMarker(await fetchJsonOptional(await resource('mature', 'png/01.reading.json'), options.fetch));
  if (!marker) return mountDafeiyu(canvas, options);
  const head = marker.pose === 'upright' ? uprightStandingHead : standingHead;
  const mature = { width, height, bounds, layers, spritePack, head };
  return mountAvatar(canvas, {
    ...options,
    character: { ...dafeiyuCharacter, forms: { ...dafeiyuCharacter.forms, mature } },
    selectPlugins: localPlugins,
    sourcePlan: rig => rig === mature ? standingSourcePlan : sourcePlan(rig),
  });
}
