// Local hosts share the upright standing registration and its gaze coordinates.
import { dafeiyuCharacter as portable, sourcePlan } from './index.mjs';
import { mountAvatar } from '../../packages/engine/index.mjs';
import { fetchJsonOptional, resourceLoader } from '../../packages/engine/assets.mjs';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';
import { bodyPlugin } from '../../plugins/body/index.mjs';
import { headPlugin } from '../../plugins/head/index.mjs';
import { standingPortraitPlugin, standingSourcePlan, uprightStandingHead } from '../../plugins/reading-portrait/standing.mjs';

const { width, height, bounds, layers, spritePack } = portable.forms.mature;
const mature = { width, height, bounds, layers, spritePack, head: uprightStandingHead };
export const dafeiyuCharacter = { ...portable, forms: { ...portable.forms, mature } };

export const standingRegistration = 'png/standing.json';
export function standingMarker(marker) {
  if (marker?.format !== 'aqua-standing-portrait' || marker.apiVersion !== 1) {
    throw new TypeError('Unsupported standing portrait marker.');
  }
  const { format, apiVersion, pose } = marker;
  if (pose !== 'upright') throw new TypeError('Unsupported standing portrait pose.');
  return { format, apiVersion, pose };
}

export function localPlugins({ form, spriteManifest }) {
  if (spriteManifest) return [behaviorPlugin, spritePetPlugin];
  return form === 'mature' ? [standingPortraitPlugin] : [bodyPlugin, headPlugin];
}

export async function mountLocalDafeiyu(canvas, options = {}) {
  const resource = resourceLoader(options.assetBase, options.resolveResource, canvas.ownerDocument.baseURI);
  const layer = options.resolveAsset ?? ((form, file) => resource(form, 'png/' + file));
  let registration;
  return mountAvatar(canvas, {
    ...options,
    character: dafeiyuCharacter,
    // Only the standing PNGs require registration. Validate before any of the
    // six parallel image requests. Recheck when the pose is mounted again.
    async resolveAsset(form, file) {
      if (form === 'mature') {
        registration ??= resource(form, standingRegistration)
          .then(url => fetchJsonOptional(url, options.fetch))
          .then(standingMarker)
          .finally(() => { registration = undefined; });
        await registration;
      }
      return layer(form, file);
    },
    selectPlugins: localPlugins,
    sourcePlan: rig => rig === mature ? standingSourcePlan : sourcePlan(rig),
  });
}
