// Model-space transforms shared by skinning and limb IK.
export const finite = value => Number.isFinite(value) ? value : 0;
export const soften = (value, maximum) => maximum * Math.tanh(finite(value) / maximum);
export function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function quatEuler(x, y, z) {
  const cx = Math.cos(x / 2), sx = Math.sin(x / 2);
  const cy = Math.cos(y / 2), sy = Math.sin(y / 2);
  const cz = Math.cos(z / 2), sz = Math.sin(z / 2);
  return [sx*cy*cz + cx*sy*sz, cx*sy*cz - sx*cy*sz, cx*cy*sz + sx*sy*cz, cx*cy*cz - sx*sy*sz];
}

export function quatInverse(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatAxisAngle(axis, angle) {
  if (Math.hypot(...axis) < 1e-8) return [0, 0, 0, 1];
  const half = angle / 2;
  return [...axis.map(value => value * Math.sin(half)), Math.cos(half)];
}

export function rotateVector(q, v) {
  return quatMul(quatMul(q, [...v, 0]), quatInverse(q)).slice(0, 3);
}

export function rotationBetween(from, to) {
  const alignment = Math.max(-1, Math.min(1, dot(from, to)));
  if (alignment < -.9999) {
    const axis = unit(cross(from, Math.abs(from[0]) < .8 ? [1, 0, 0] : [0, 1, 0]));
    return quatAxisAngle(axis, Math.PI);
  }
  return unit([...cross(from, to), 1 + alignment]);
}

export const add = (a, b) => a.map((value, i) => value + b[i]);
export const subtract = (a, b) => a.map((value, i) => value - b[i]);
export const multiply = (v, scale) => v.map(value => value * scale);
export const positionOf = matrix => Array.from(matrix.slice(12, 15));
export const mix = (a, b, t) => a.map((value, i) => value + (b[i]-value)*t);
export const progress = (value, start, end) => {
  const t = Math.max(0, Math.min(1, (value-start)/(end-start)));
  return t*t*(3-2*t);
};
export const transformPoint = (m, point) => [0, 1, 2].map(i => m[i]*point[0]+m[4+i]*point[1]+m[8+i]*point[2]+m[12+i]);

export function matrixMultiply(out, a, b) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  }
}

export function matrixTRS(out, t, q, s) {
  const [x, y, z, w] = q, x2 = x+x, y2 = y+y, z2 = z+z;
  const xx = x*x2, xy = x*y2, xz = x*z2, yy = y*y2, yz = y*z2, zz = z*z2;
  const wx = w*x2, wy = w*y2, wz = w*z2;
  out[0]=(1-yy-zz)*s[0]; out[1]=(xy+wz)*s[0]; out[2]=(xz-wy)*s[0]; out[3]=0;
  out[4]=(xy-wz)*s[1]; out[5]=(1-xx-zz)*s[1]; out[6]=(yz+wx)*s[1]; out[7]=0;
  out[8]=(xz+wy)*s[2]; out[9]=(yz-wx)*s[2]; out[10]=(1-xx-yy)*s[2]; out[11]=0;
  out[12]=t[0]; out[13]=t[1]; out[14]=t[2]; out[15]=1;
}

export const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
export const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
export const unit = a => a.map(value => value / (Math.hypot(...a) || 1));

export function bindRotation(m) {
  // Extract an orthonormal proper rotation from the bind transform, including
  // uniform model scaling. glTF matrix nodes may include a reflected scale.
  const a = [m[0], m[1], m[2]], b = [m[4], m[5], m[6]], c = [m[8], m[9], m[10]];
  const scales = [Math.hypot(...a), Math.hypot(...b), Math.hypot(...c)];
  if (scales.some(s => s < 1e-8)) return { q: [0, 0, 0, 1], scales };
  if (dot(cross(a, b), c) < 0) scales[0] *= -1;
  const x = a.map(value => value / scales[0]);
  const z = unit(cross(x, b));
  const y = cross(z, x);
  const trace = x[0] + y[1] + z[2];
  let q;
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    q = [(y[2]-z[1])/s, (z[0]-x[2])/s, (x[1]-y[0])/s, s/4];
  } else if (x[0] >= y[1] && x[0] >= z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]);
    q = [s/4, (y[0]+x[1])/s, (z[0]+x[2])/s, (y[2]-z[1])/s];
  } else if (y[1] >= z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]);
    q = [(y[0]+x[1])/s, s/4, (z[1]+y[2])/s, (z[0]-x[2])/s];
  } else {
    const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]);
    q = [(z[0]+x[2])/s, (z[1]+y[2])/s, s/4, (x[1]-y[0])/s];
  }
  return { q: unit(q), scales };
}

export function rejectAlong(vector, axis) {
  const projection = dot(vector, axis);
  return vector.map((value, i) => value - projection * axis[i]);
}
