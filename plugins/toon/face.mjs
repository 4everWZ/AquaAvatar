import { rotate } from './motion.mjs';

// Expression channels live in the moving face, even when looking over the shoulder.
export function articulateFace(pose, pivots, speech = 0) {
  const { bones, gaze: [gx, gy], blink } = pose;
  const rotation = bones.head.slice(3, 6);
  function bind(name, dx, dy, dz, height, width = 1) {
    const local = pivots[name].map((v,i) => v - pivots.head[i] + [dx,dy,dz][i]);
    const origin = rotate(local, rotation);
    const shift = origin.map((v,i) => v + pivots.head[i] + bones.head[i] - pivots[name][i]);
    bones[name] = [...shift, ...rotation, height, width];
  }
  const opening = Math.max(.045, 1 - blink);
  for (const side of ['L','R']) {
    const sign = side === 'L' ? -1 : 1;
    const u = gx * .031 * (1 - .12 * gx * sign);
    bind('eye' + side, 0, 0, -.008 * blink, opening);
    // Slide along the cheek tangent so the outside iris doesn't clip the face.
    bind('iris' + side, u, sign * u * .49 - .002 + .03 * blink ** 4,
      -.014 * gy * opening - .008 * blink, opening, 1 - blink * .5);
  }
  const amount = Math.max(0, Math.min(1, speech));
  bind('mouth', 0, -.006 * amount, -.017 * amount, 1 + 2.3 * amount, 1 - .19 * amount);
  return pose;
}
