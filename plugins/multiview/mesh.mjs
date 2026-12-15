import { clamp, mix, smoothstep } from '../../packages/engine/mesh.mjs';

export function interval(keys, yaw) {
  let i = 1;
  while (i + 1 < keys.length && keys[i].yaw < yaw) i++;
  const a = keys[i-1], b = keys[i];
  return { a, b, t: clamp((yaw-a.yaw) / (b.yaw-a.yaw)) };
}

export function topology(key) {
  const cols = key.rows[0].length - 1;
  const faces = [];
  for (let j = 1; j < key.rows.length; j++) {
    for (let i = 1; i < cols; i++) {
      const k = (j-1)*cols+i-1;
      faces.push(k,k+1,k+cols,k+1,k+cols+1,k+cols);
    }
  }
  return new Uint16Array(faces);
}

// Each cross-section carries correspondences for both temples, lids, bangs,
// jaw, neck and garments. Do not infer side-view pixels from the front view.
export function bindMesh(keys) {
  const count = keys[0].rows.length * (keys[0].rows[0].length-1);
  const data = new Float32Array(count * 4);
  const indices = topology(keys[0]);
  const mirrored = new Map(keys.map(key => [key, key.rows.map(([y, ...xs], i) => {
    if (i < 4) return [y, ...xs];
    return [y, ...xs.reverse().map(x => 500-x)];
  })]));
  return function sample({ yaw, turn, pitch, sway, time }, part) {
    if (part === 'torso') {
      yaw = turn;
      pitch = sway = 0;
    }
    const {a,b,t} = interval(keys, yaw);
    const aRows = a.yaw === 0 && yaw >= 0 ? mirrored.get(a) : a.rows;
    const chooseB = t >= .5;
    const key = chooseB ? b : a;
    const source = chooseB ? b.rows : aRows;
    const target = chooseB ? aRows : b.rows;
    const delta = (j,i) => target[j][i] - source[j][i];
    const distance = chooseB ? 1-t : t;
    const lag = clamp(turn-yaw,-.6,.6);
    const nod = pitch * 10;
    const inhale = 1.8 * Math.sin(time*2.25);
    const roll = .038*yaw + .011*Math.sin(time*1.31);
    let k = 0;
    for (let j = 0; j < a.rows.length; j++) {
      const ra = aRows[j], rb = b.rows[j];
      const y = mix(ra[0], rb[0], t);
      const body = smoothstep(392,520,y);
      const crown = 1-smoothstep(72,126,y);
      for (let i=1;i<ra.length;i++) {
        // Bound local strain. Distribute motion over neighbouring rings of
        // the skull instead of stretching an eyelash or bending a hairline.
        const lo = Math.max(0,j-1), hi = Math.min(source.length-1,j+1);
        const prev = Math.max(1,i-1), next = Math.min(ra.length-1,i+1);
        const center = delta(j,i);
        const smoothed = (center*2 + delta(lo,i)*2 + delta(hi,i)*2 + delta(j,prev)+delta(j,next))/8;
        const face = smoothstep(191,268,y)*(1-smoothstep(377,452,y));
        const x = source[j][i] + distance * clamp(smoothed, -72, 72) *
          (.78 + face*.22 + .16*body);
        const rim = smoothstep(78,170,Math.abs(x-250));
        const weight = part === 'fringe' ? Math.max(crown, smoothstep(342,554,y),rim*.4) : rim*.24;
        const line = x-250;
        const neck = 1-smoothstep(345,480,y);
        // The neck base travels with the sternum. The face leads. Long locks
        // and the cowlick trail the reversal with their own spring.
        data[k++] = 20+x + 11*turn - (y-387)*roll*neck + 32*lag*body + sway*weight;
        data[k++] = y + (inhale + nod*neck + roll*line*neck)
          - smoothstep(380,665,y)*Math.abs(yaw)*13 + body*turn*line*.023;
        data[k++] = source[j][i]/500;
        data[k++] = source[j][0]/key.height;
      }
    }
    return { key, data, indices };
  };
}
