import { mountAvatar } from '../../packages/engine/index.mjs';
import { bodyPlugin } from '../../plugins/body/index.mjs';
import { headPlugin } from '../../plugins/head/index.mjs';
import { matureBodyRig, qBodyRig } from './body.mjs';
import { matureHeadRig } from './head-mature.mjs';
import { qHeadRig } from './head-q.mjs';

const layers = Object.freeze({
  '01': '01.png', '02': '02.png', '03': '03.png', '04': '04.png', '05': '05.png', '06': '06.png',
});

function box([left, top, right, bottom]) {
  return [left, top, right - left, bottom - top];
}

function enclosingRect(rectangles, padding = 0) {
  const left = Math.min(...rectangles.map(([x]) => x)) - padding;
  const top = Math.min(...rectangles.map(([, y]) => y)) - padding;
  const right = Math.max(...rectangles.map(([x, , width]) => x + width)) + padding;
  const bottom = Math.max(...rectangles.map(([, y, , height]) => y + height)) + padding;
  return box([left, top, right, bottom]);
}

function sourcePlan(rig) {
  const head = rig.head;
  return {
    // A baked tail uses the region during binding. An unpatched tail needs its source layer.
    '01': rig.body.tail.occlusion ? { rect: box(rig.textureRegions['01']) } : undefined,
    '02': { rect: head.back.rect },
    '03': { rect: box(rig.textureRegions['03']) },
    '04': { rect: enclosingRect([head.face.rect, ...head.ears.map(ear => ear.rect)]) },
    // The gaze render is fractional. Keep the neighboring texels for the same filtering.
    '05': { rect: enclosingRect(head.eyes.map(eye => eye.iris), 2), retain: true },
    '06': { rect: head.fore.rect },
  };
}

export const dafeiyuCharacter = {
  id: 'dafeiyu',
  defaultForm: 'q',
  forms: {
    q: {
      width: 1752, height: 2336, bounds: [9, 35, 1629, 2235], layers,
      textureRegions: { '01': [748, 1230, 1652, 2142], '03': [305, 925, 1328, 2187] },
      body: qBodyRig,
      head: qHeadRig,
    },
    mature: {
      width: 1664, height: 2496, bounds: [140, -70, 1660, 2493], layers,
      textureRegions: { '01': [612, 1193, 1580, 2380], '03': [203, 425, 1205, 2443] },
      body: matureBodyRig,
      head: matureHeadRig,
    },
  },
};

export function mountDafeiyu(canvas, options = {}) {
  return mountAvatar(canvas, {
    ...options,
    character: dafeiyuCharacter,
    plugins: [bodyPlugin, headPlugin],
    sourcePlan,
  });
}
