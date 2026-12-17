import { clamp, makeGridMesh, smoothstep } from '../../packages/engine/mesh.mjs';
import { contactType, response } from '../body/contact.mjs';
import { portraitExpression } from './index.mjs';

// In the registered full-size plates the front view is at (100 + 2.7x, 2.7y - 120).
// Crop once in the engine, preserving the common origin and the original ink.
const face = [464, 224, 336, 248];
export const standingSourcePlan = {
  '01': { rect: [528, 1440, 752, 992], retain: true },
  '02': { rect: face, retain: true },
  '03': { rect: [176, 0, 960, 2448], retain: true },
  '04': { rect: face, retain: true },
  '05': { rect: face, retain: true },
  '06': { rect: face, retain: true },
};
const patches = { eyes_closed: '02', eyes_half: '06', mouth_small: '04', mouth_open: '05' };
const expressions = new Set(Object.keys(patches));
function headFromIrises(irisCenters) {
  const [[lx, ly], [rx, ry]] = irisCenters;
  return {
    irisCenters,
    camera: { pivot: [Math.round((lx + rx) / 2), Math.round((ly + ry) / 2)] },
    eyes: irisCenters.map(([x, y]) => ({ iris: [x - 18, y - 16, 36, 32] })),
  };
}
export const standingHead = headFromIrises([[583, 341], [685, 310]]);
export const uprightStandingHead = headFromIrises([[583, 329], [687, 329]]);
const body = { pivotX: 666, pivotY: 466, dy: 0 };
const shape = { tail: { pelvis: [728, 1540] } };

function range(start, end, step) {
  return Array.from({ length: Math.floor((end - start) / step) + 1 }, (_, i) => start + i * step);
}

// Concentrate vertices at the two irises and the loose outer curls. The rest
// of the painted figure needs no bend, including the legs in front of the tail.
function plate(layer, source, order, columns = [], rows = []) {
  const [x, y, width, height] = standingSourcePlan[layer].rect;
  if (source?.width !== width || source.height !== height) {
    throw new RangeError('Invalid registered standing region ' + layer);
  }
  const xs = [x, ...columns, x + width], ys = [y, ...rows, y + height];
  const mesh = makeGridMesh({
    x: 0, y: 0, width, height, imageWidth: width, imageHeight: height,
    columns: xs.length - 1, rows: ys.length - 1,
  });
  let k = 0;
  for (const py of ys) {
    for (const px of xs) {
      mesh.positions[k] = px;
      mesh.positions[k + 1] = py;
      mesh.uvs[k] = (px - x) / width;
      mesh.uvs[k + 1] = (py - y) / height;
      k += 2;
    }
  }
  return { mesh, source, topologyId: layer, layer, order };
}

function bindFigure({ positions }, irises) {
  const pupils = [], curls = [];
  for (let k = 0; k < positions.length; k += 2) {
    const x = positions[k], y = positions[k + 1];
    for (const [cx, cy] of irises) {
      const radius = Math.hypot((x - cx) / 24, (y - cy) / 17);
      if (radius < 1) pupils.push({ k, x, y, weight: 1 - smoothstep(0.3, 1, radius) });
    }
    const edge = x < 634 ? 1 - smoothstep(344, 414, x) : smoothstep(891, 958, x);
    const weight = edge * smoothstep(590, 823, y) * (1 - smoothstep(912, 990, y));
    if (weight) curls.push({ k, x, weight, phase: y * 0.005 + (x < 634 ? 0 : 0.8) });
  }
  return (time, pose, covered) => {
    const dx = covered ? 0 : 3.1 * clamp(pose.gazeX ?? 0, -1, 1);
    const dy = covered ? 0 : 1.5 * clamp(pose.gazeY ?? 0, -1, 1);
    for (const p of pupils) {
      positions[p.k] = p.x + p.weight * dx;
      positions[p.k + 1] = p.y + p.weight * dy;
    }
    for (const p of curls) {
      positions[p.k] = p.x + (pose.still ? 0 : 4.5 * p.weight * Math.sin(1.48 * time - p.phase));
    }
  };
}

function bindShaft({ positions }) {
  // Only the short free span between the back calf and the start of the
  // flukes can shift. Both edges of the shaft travel together at every row.
  const rest = positions.slice();
  return (time, pose) => {
    for (let k = 0; k < rest.length; k += 4) {
      const y = rest[k + 1];
      const weight = smoothstep(1910, 1975, y) * (1 - smoothstep(1990, 2050, y));
      const dx = pose.still ? 0 : weight * (2.3 * Math.sin(time * 1.17) + clamp(pose.tail ?? 0, -1, 1));
      positions[k] = rest[k] + dx;
      positions[k + 2] = rest[k + 2] + dx;
    }
  };
}

export const standingPortraitPlugin = {
  id: 'standing-portrait',
  domain: 'rig',
  apiVersion: 1,
  layerIds: Object.keys(standingSourcePlan),
  create({ form, rig, images }) {
    if (form !== 'mature' || rig.width !== 1664 || rig.height !== 2496) {
      throw new TypeError('The standing portrait requires the Mature rig.');
    }
    const tail = plate('01', images['01'], 10, [], range(1910, 2050, 10));
    const figure = plate('03', images['03'], 20,
      [...range(230, 446, 18), ...range(555, 611, 4), ...range(657, 713, 4), ...range(858, 1056, 18)],
      [...range(290, 362, 4), ...range(580, 1000, 20)]);
    const overlays = Object.fromEntries(Object.entries(patches).map(([id, layer]) =>
      [id, plate(layer, images[layer], id.startsWith('eyes') ? 30 : 40)]));
    const moveTail = bindShaft(tail.mesh);
    const moveFigure = bindFigure(figure.mesh, rig.head?.irisCenters ?? standingHead.irisCenters);
    return {
      buildFrame(frame) {
        const pose = response(frame.pose, frame.time, frame.touch);
        const { eyes, mouth } = portraitExpression(expressions, frame.time, pose, frame.expression?.viseme);
        moveFigure(frame.time, pose, eyes);
        moveTail(frame.time, pose);
        if (frame.contact) {
          frame.contact.type = contactType(frame.contact, body, shape, figure, tail);
          frame.contact.side = frame.contact.x < body.pivotX ? -1 : 1;
        }
        const draws = [tail, figure];
        if (eyes) draws.push(overlays[eyes]);
        if (mouth) draws.push(overlays[mouth]);
        return draws;
      },
    };
  },
};
