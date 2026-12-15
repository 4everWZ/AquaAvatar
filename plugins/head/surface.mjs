const radians = Math.PI / 180;
const identity = (x, y) => [x, y];

export function smoothstep(from, to, value) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

// The artwork is the camera's front projection. Lift its UVs onto a curved
// surface by first undoing the front perspective at each authored depth.
export function makeProjection({ pivot, focalLength, yawDegrees }, yaw, headPoint = identity) {
  const angle = yaw * yawDegrees * radians;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const [originX, originY] = pivot;

  return (x, y, depth, follow = 1) => {
    const lift = 1 - depth / focalLength;
    const localX = (x - originX) * lift;
    const localY = (y - originY) * lift;
    const rotatedX = localX * cosine + depth * sine;
    const rotatedZ = depth * cosine - localX * sine;
    const lens = focalLength / (focalLength - rotatedZ);
    return headPoint(
      x + (originX + rotatedX * lens - x) * follow,
      y + (originY + localY * lens - y) * follow,
    );
  };
}

export function depthAt({ center, radius, foundation, rise }, x, y) {
  const longitude = (x - center[0]) / radius[0];
  const latitude = (y - center[1]) / radius[1];
  const dome = Math.exp(-1.44 * (longitude * longitude + latitude * latitude));
  return foundation + rise * dome;
}

export function surfaceMesh(rect, step = 26, surface = {}) {
  const [x, y, width, height] = rect;
  const columns = Math.max(3, Math.ceil(width / step));
  const rows = Math.max(3, Math.ceil(height / step));
  const stride = columns + 1;
  const count = stride * (rows + 1);
  const positions = new Float32Array(count * 2);
  const uvs = new Float32Array(count * 2);
  const indices = new Uint16Array(columns * rows * 6);
  // Bind depth to the original drawing. Only yaw, body and tuft motion vary
  // per frame. Use the same rounded UVs as the texture sampler.
  const { depth = 0, tuft } = surface;
  const depths = new Float64Array(count);
  const follow = new Float64Array(rows + 1);
  const tuftWeights = new Float64Array(rows + 1);

  for (let row = 0; row <= rows; row++) {
    const py = y + Math.fround(row / rows) * height;
    follow[row] = surface.strandRoot != null ? followHair(surface, py)
      : surface.floor != null ? 1 - smoothstep(y, surface.floor, py) : 1;
    if (tuft) tuftWeights[row] = 1 - smoothstep(tuft.tipY, tuft.rootY, py);
    for (let column = 0; column <= columns; column++) {
      const vertex = (row * stride + column) * 2;
      uvs[vertex] = column / columns;
      uvs[vertex + 1] = row / rows;
      const px = x + uvs[vertex] * width;
      const base = typeof depth === 'number' ? depth : depthAt(depth, px, py);
      depths[vertex / 2] = tuft ? base + tuft.depth * tuftWeights[row] : base;
    }
  }

  let offset = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const top = row * stride + column;
      const bottom = top + stride;
      indices.set([top, top + 1, bottom, top + 1, bottom + 1, bottom], offset);
      offset += 6;
    }
  }

  return {
    positions,
    uvs,
    indices,
    update(project, time = 0) {
      const wave = tuft ? Math.sin(time * 3.4) : 0;
      let index = 0;
      for (let row = 0; row <= rows; row++) {
        const py = y + uvs[index + 1] * height;
        const weight = tuftWeights[row];
        const bend = tuft ? wave * weight * weight * tuft.sway : 0;
        for (let column = 0; column <= columns; column++, index += 2) {
          const px = x + uvs[index] * width + bend;
          const [screenX, screenY] = project(px, py, depths[index / 2], follow[row]);
          positions[index] = screenX;
          positions[index + 1] = screenY;
        }
      }
    },
  };
}

export function followHair({ strandRoot, strandTip, tipFollow }, y) {
  return 1 - (1 - tipFollow) * smoothstep(strandRoot, strandTip, y);
}
