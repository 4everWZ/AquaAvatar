// Local hosts may have a registered standing plate beside the six PNGs.
// Keep the portable rig API independent of the desktop's asset layout.
import { mountDafeiyu } from './index.mjs';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';
import { bodyPlugin } from '../../plugins/body/index.mjs';
import { headPlugin } from '../../plugins/head/index.mjs';
import { standingBodyPlugin } from '../../plugins/reading-portrait/standing.mjs';

export { dafeiyuCharacter } from './index.mjs';

export function isStandingTail(marker) {
  return marker?.format === 'aqua-standing-tail' && marker.apiVersion === 1;
}

export function localPlugins({ form, spriteManifest }) {
  if (spriteManifest) return [behaviorPlugin, spritePetPlugin];
  return [form === 'mature' ? standingBodyPlugin : bodyPlugin, headPlugin];
}

export async function mountLocalDafeiyu(canvas, options) {
  const base = new URL(options.assetBase, document.baseURI);
  const marker = await fetch(new URL('mature/png/01.reading.json', base))
    .then(res => res.ok ? res.json() : null).catch(() => null);
  return mountDafeiyu(canvas, isStandingTail(marker) ? { ...options, selectPlugins: localPlugins } : options);
}
