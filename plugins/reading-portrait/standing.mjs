import { clamp, makeGridMesh, smoothstep } from '../../packages/engine/mesh.mjs';
import { response } from '../body/contact.mjs';

const irisCenters = [[169, 124], [206, 112]];
export const foldedStandingHead = {
  irisCenters,
  camera: { pivot: [187.5, 118] },
  eyes: irisCenters.map(([x, y]) => ({ iris: [x - 9, y - 7, 18, 14] })),
};

// The original transparent portrait owns the entire silhouette. Only the
// interior of each iris moves. All other vertices stay at their painted UVs.
function gazeMesh(width, height) {
  const ticks = (axis, extent) => [0, ...new Set(irisCenters.flatMap(center =>
    Array.from({ length: 11 }, (_, i) => center[axis] - 10 + 2 * i)).sort((a, b) => a - b)), extent];
  const xs = ticks(0, width), ys = ticks(1, height);
  const mesh = makeGridMesh({
    x: 0, y: 0, width, height, imageWidth: width, imageHeight: height,
    columns: xs.length - 1, rows: ys.length - 1,
  });
  const pupils = [];
  let k = 0;
  for (const y of ys) {
    for (const x of xs) {
      mesh.positions[k] = x;
      mesh.positions[k + 1] = y;
      mesh.uvs[k] = x / width;
      mesh.uvs[k + 1] = y / height;
      for (const [cx, cy] of irisCenters) {
        const radius = Math.hypot((x - cx) / 9, (y - cy) / 7);
        if (radius < 1) pupils.push({ k, x, y, weight: 1 - smoothstep(0.3, 1, radius) });
      }
      k += 2;
    }
  }
  return { mesh, pupils };
}

export const standingPortraitPlugin = {
  id: 'standing-portrait',
  domain: 'rig',
  apiVersion: 1,
  layerIds: ['figure'],
  create({ form, rig, images }) {
    if (form !== 'mature' || !images.figure) throw new TypeError('Missing Mature portrait.');
    const { mesh, pupils } = gazeMesh(rig.width, rig.height);
    const figure = { mesh, source: images.figure, layer: 'figure', topologyId: 'figure', order: 10 };
    return {
      buildFrame(frame) {
        const pose = response(frame.pose, frame.time, frame.touch);
        const dx = 1.15 * clamp(pose.gazeX ?? 0, -1, 1);
        const dy = 0.6 * clamp(pose.gazeY ?? 0, -1, 1);
        for (const p of pupils) {
          mesh.positions[p.k] = p.x + p.weight * dx;
          mesh.positions[p.k + 1] = p.y + p.weight * dy;
        }
        if (frame.contact) {
          const { x, y } = frame.contact;
          const tail = y > 642 && x > 230 - Math.max(0, y - 815) * 0.25;
          frame.contact.type = y < 190 ? 'pet' : tail ? 'tail' : 'poke';
          frame.contact.side = x < foldedStandingHead.camera.pivot[0] ? -1 : 1;
        }
        return [figure];
      },
    };
  },
};
