import { mountKeyforms } from '../../plugins/multiview/index.mjs';
import { bindKey, readAtlas } from '../../plugins/multiview/plates.mjs';
import { matureExpressions } from './mature-expressions.mjs';
import { matureKeys } from './mature-keys.mjs';

export const studyViews = matureKeys.map(({id,yaw})=>({id,yaw}));

export async function mountStudy(canvas, { resolve = name => '/turn-assets/'+name, onHealth } = {}) {
  const keys = new Map();
  for (const sheet of ['views','mid','profile']) {
    const parts = sheet==='views' ? 'layers' : sheet+'-layers';
    const master = await readAtlas(resolve,sheet+'-01/01.png');
    // Bound peak decoder allocations when the browser has no disk cache.
    const plates = [];
    for (const i of [1,2,3,4,6]) plates.push(await readAtlas(resolve,parts+'-01/0'+i+'.png'));
    for (const key of matureKeys.filter(k=>k.sheet===sheet)) {
      keys.set(key.id,bindKey(key,master,plates,matureExpressions[key.id]));
    }
  }
  return mountKeyforms(canvas,matureKeys.map(k=>keys.get(k.id)),onHealth);
}
