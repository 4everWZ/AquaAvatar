/**
 * Reconstruct the original lower apron over the current navy skirt.
 * All positions/arc lengths use the same gravity-aligned, pelvis-local millimetres.
 * This authoring/runtime study never samples an animation sequence. It leaves the
 * upper garment, the original UV seam, fine design offsets and the outer layers intact.
 */
const BOX_MM = 1_100;       // Q's calibrated panel is within this span.
const SOURCE_BIN_MM = 1.5;  // Keep the actual leading point in each material band.
const HULL_BIN_MM = 0.5;
const CLEARANCE_MM = 2.5;
const KERNEL = [1, 2, 3, 4, 3, 2, 1];
const sorted = a => a?.length >= 2 && a.every((v, i) => Number.isFinite(v) && (!i || v > a[i - 1]));
const regular = a => {
  if (!sorted(a)) return false;
  const d = (a[a.length - 1] - a[0]) / (a.length - 1), eps = 1e-6 * Math.max(1, Math.abs(a[0]), Math.abs(a[a.length - 1]));
  return a.every((v, i) => Math.abs(v - a[0] - i * d) <= eps);
};
const finite = a => a?.every(Number.isFinite);
const HORIZONTAL_BIN_MM = 4;


function seamLookup(u, knots) {
  let j = 0;
  while (j < knots.length - 2 && knots[j + 1] < u) j++;
  return [j, Math.max(0, Math.min(1, (u - knots[j]) / (knots[j + 1] - knots[j])))];
}

function gridCoordinate(v, knots) {
  const max = knots.length - 1, p = Math.max(0, Math.min(max, (v - knots[0]) * max / (knots[max] - knots[0])));
  const lo = Math.min(Math.floor(p), max - 1);
  return [lo, p - lo];
}

// For a given column each offset angle admits a different highest support point
// below the waist. Don't discard lower, valid points when an offset crosses the seam.
function supportHull(navy, sx, sy, sz, xmin, xmax, work) {
  const {top, topZ, fineTop, fineZ, zHull, yHull, sin, cos, bins, heads, next, xOrigin} = work;
  top.fill(-Infinity, 0, work.topEnd);
  work.topEnd = 0;
  let maxBin = -1;
  const first = Math.max(0, Math.floor((sx + xmin - xOrigin) / HORIZONTAL_BIN_MM));
  const last = Math.min(heads.length-1, Math.floor((sx + xmax - xOrigin) / HORIZONTAL_BIN_MM));
  for (let b0 = first; b0 <= last; b0++) for (let i = heads[b0]; i >= 0; i = next[i]) {
    const q = i * 3, nx = navy[q] - sx, y = navy[q + 1] - sy, z = navy[q + 2] - sz;
    if (nx < xmin || nx > xmax || z <= .2 || y > .01) continue;
    const b = Math.floor(z / SOURCE_BIN_MM);
    if (b >= bins - 3) throw new RangeError('Skirt outside calibrated apron scale');
    let k = 10;
    if (y > .01 - CLEARANCE_MM) {
      let lo = 0, hi = 10;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (sin[mid] <= .01 - y) lo = mid; else hi = mid - 1;
      }
      k = lo;
    }
    if (b > maxBin) { maxBin = b; work.topEnd = (b + 1) * 11; }
    const id = b * 11 + k;
    if (y > top[id] || (y === top[id] && z > topZ[id])) { top[id] = y; topZ[id] = z; }
  }
  fineTop.fill(-Infinity, 0, work.fineEnd);
  let maxFine = 0;
  for (let b = 0; b <= maxBin; b++) {
    let y = -Infinity, z = 0;
    for (let k = 10; k >= 0; k--) {
      const id = b * 11 + k;
      if (top[id] > y) { y = top[id]; z = topZ[id]; }
      if (y === -Infinity) continue;
      const zz = z + cos[k], yy = y + sin[k], f = Math.floor(zz / HULL_BIN_MM);
      if (yy > fineTop[f] || (yy === fineTop[f] && zz > fineZ[f])) {
        fineTop[f] = yy; fineZ[f] = zz;
      }
      maxFine = Math.max(maxFine, f);
    }
  }
  work.fineEnd = maxFine + 1;
  let count = 1;
  zHull[0] = 0; yHull[0] = 0;
  for (let f = 0; f <= maxFine; f++) {
    const zz = fineZ[f], yy = fineTop[f];
    if (yy === -Infinity) continue;
    while (count > 1) {
      const a = count - 2, b = count - 1;
      if ((zHull[b] - zHull[a]) * (yy - yHull[b]) - (yHull[b] - yHull[a]) * (zz - zHull[b]) < 0) break;
      count--;
    }
    zHull[count] = zz; yHull[count++] = yy;
  }
  zHull[count] = zHull[count - 1]; yHull[count] = yHull[count - 1] - 260; // Free edge under gravity.
  return count + 1;
}

// Sample, round the bend over the underlying skirt, then re-parameterize by the
// panel's original sagittal arc length. Transverse material strain is evaluated separately.
function sampleGuide(count, maxSag, work) {
  const {zHull, yHull, cumulative, rawZ, rawY, z, y, arc} = work;
  cumulative[0] = 0;
  for (let i = 1; i < count; i++) cumulative[i] = cumulative[i - 1] + Math.hypot(zHull[i] - zHull[i - 1], yHull[i] - yHull[i - 1]);
  const length = cumulative[count - 1], n = Math.floor(length / 1.2) + 1;
  if (n >= arc.length) throw new RangeError('Apron guide outside calibrated scale');
  let j = 0;
  for (let a = 0; a < n; a++) {
    const s = length * a / (n - 1);
    while (j < count - 2 && cumulative[j + 1] < s) j++;
    const t = (s - cumulative[j]) / (cumulative[j + 1] - cumulative[j] || 1);
    rawZ[a] = (1 - t) * zHull[j] + t * zHull[j + 1];
    rawY[a] = (1 - t) * yHull[j] + t * yHull[j + 1];
  }
  for (let a = 0; a < n; a++) {
    if (!a || a === n - 1) { z[a] = rawZ[a]; y[a] = rawY[a]; }
    else {
      let zz = 0, yy = 0;
      for (let j = -3; j <= 3; j++) {
        const k = Math.min(n - 1, Math.max(0, a + j)), w = KERNEL[j + 3];
        zz += rawZ[k] * w; yy += rawY[k] * w;
      }
      z[a] = zz / 16; y[a] = yy / 16;
    }
    arc[a] = a ? arc[a - 1] + Math.hypot(z[a] - z[a - 1], y[a] - y[a - 1]) : 0;
    // Keep both interpolation endpoints; raw samples still include the original seven-point neighborhood.
    if (a && arc[a] >= maxSag) return a + 1;
  }
  return n;
}

/**
 * Calibration comes from one real, independently cut lower panel: regular u/v
 * rails, per-rail rest x and sagittal arc lengths, native UV plus per-vertex
 * detail, and ordered upper-seam vertex indices. Coordinates are *not* RGBs.
 * The returned output is a reusable buffer; copy it if keeping a past frame.
 */
export function createApronMaterialGuide({us, vs, U, UI, uv, x, sag, seam, detail}) {
  if (![us, vs].every(regular) || !sorted(U) || U.length > 256 || us.length > 256 || vs.length > 512 || UI?.length !== U.length ||
      !UI.every(i => Number.isInteger(i) && i >= 0) || !uv?.length || uv.length % 2 ||
      uv.length > 400_000 || ![uv, x, sag, detail].every(finite)) throw new TypeError('Invalid apron calibration');
  const nu = us.length, nv = vs.length, n = uv.length / 2;
  if (x.length !== nu * nv || sag.length !== x.length || detail.length !== 3 * n ||
      !seam?.length || !seam.every(i => Number.isInteger(i) && i >= 0 && i < n)) throw new TypeError('Invalid apron material topology');
  const carrierSize = 3 * (1 + Math.max(...UI)), xlo = new Float64Array(nu), xhi = new Float64Array(nu);
  const ua = new Float64Array(n), va = new Float64Array(n), ulo = new Uint16Array(n), vlo = new Uint16Array(n);
  const anchor = new Float64Array(nu * 3), lookup = Array.from(us, u => seamLookup(u, U));
  const seamMap = Array.from(seam, i => seamLookup(uv[2 * i], U));
  for (let i = 0; i < nu; i++) {
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < nv; j++) {
      const k = i * nv + j, d = x[k] - x[i * nv];
      if (sag[k] < 0 || (j && sag[k] < sag[k - 1])) throw new TypeError('Reversed apron material column');
      lo = Math.min(lo, d); hi = Math.max(hi, d);
    }
    xlo[i] = lo - 7; xhi[i] = hi + 7;
  }
  for (let i = 0; i < n; i++) {
    [ulo[i], ua[i]] = gridCoordinate(uv[2 * i], us);
    [vlo[i], va[i]] = gridCoordinate(uv[2 * i + 1], vs);
  }
  const bins = Math.ceil(BOX_MM / SOURCE_BIN_MM), fine = Math.ceil(BOX_MM / HULL_BIN_MM);
  const work = {bins, heads: new Int32Array(Math.ceil(BOX_MM * 2 / HORIZONTAL_BIN_MM) + 1), next: null, xOrigin: 0,
    top: new Float64Array(bins * 11).fill(-Infinity), topZ: new Float64Array(bins * 11), topEnd: 0,
    fineTop: new Float64Array(fine).fill(-Infinity), fineZ: new Float64Array(fine), fineEnd: 0,
    sin: Array.from({length: 11}, (_, k) => CLEARANCE_MM * Math.sin(Math.PI * k / 20)),
    cos: Array.from({length: 11}, (_, k) => CLEARANCE_MM * Math.cos(Math.PI * k / 20))};
  for (const key of ['zHull', 'yHull', 'cumulative', 'rawZ', 'rawY', 'z', 'y', 'arc']) work[key] = new Float64Array(fine + 2);
  const grid = new Float32Array(nu * nv * 3), out = new Float32Array(n * 3);
  function pin(carrier, [j, t], target, k) {
    const lo = 3 * UI[j], hi = 3 * UI[j + 1];
    for (let a = 0; a < 3; a++) {
      const v = carrier[lo + a] + t * (carrier[hi + a] - carrier[lo + a]);
      if (!Number.isFinite(v)) throw new RangeError('Invalid current waist seam');
      target[k + a] = v;
    }
  }
  return {
    solve(navy, carrier) {
      if (!navy?.length || navy.length % 3 || !(carrier?.length >= carrierSize)) throw new TypeError('Missing current skirt or waist');
      let left = Infinity, right = -Infinity, minZ = Infinity, maxY = -Infinity;
      for (let i = 0; i < nu; i++) {
        pin(carrier, lookup[i], anchor, 3 * i);
        left = Math.min(left, anchor[3*i] + xlo[i]); right = Math.max(right, anchor[3*i] + xhi[i]);
        minZ = Math.min(minZ, anchor[3*i+2] + .2); maxY = Math.max(maxY, anchor[3*i+1] + .01);
      }
      if (right - left > BOX_MM*2) throw new RangeError('Apron waist outside calibrated scale');
      work.xOrigin = left; work.heads.fill(-1);
      const vertices = navy.length / 3;
      if (!work.next || work.next.length !== vertices) work.next = new Int32Array(vertices);
      // Index only this pose's underlying surface. The underlying geometry may be
      // arbitrarily reordered; exact per-column conditions still decide acceptance.
      for (let j = 0; j < vertices; j++) {
        const q = j*3, nx = navy[q], ny = navy[q+1], nz = navy[q+2];
        if (!Number.isFinite(nx + ny + nz)) throw new RangeError('Non-finite current skirt');
        if (nx < left || nx > right || ny > maxY || nz <= minZ) continue;
        const b = Math.floor((nx - left) / HORIZONTAL_BIN_MM);
        work.next[j] = work.heads[b]; work.heads[b] = j;
      }
      for (let i = 0; i < nu; i++) {
        const k0 = i * nv, sx = anchor[3 * i], sy = anchor[3 * i + 1], sz = anchor[3 * i + 2];
        const count = supportHull(navy, sx, sy, sz, xlo[i], xhi[i], work), m = sampleGuide(count, sag[k0 + nv - 1], work);
        let j = 0;
        for (let v = 0; v < nv; v++) {
          const k = k0 + v, d = Math.min(sag[k], work.arc[m - 1]);
          while (j < m - 2 && work.arc[j + 1] < d) j++;
          const t = (d - work.arc[j]) / (work.arc[j + 1] - work.arc[j] || 1);
          grid[3*k] = sx + x[k] - x[k0];
          grid[3*k+1] = sy + (1-t)*work.y[j] + t*work.y[j+1];
          grid[3*k+2] = sz + (1-t)*work.z[j] + t*work.z[j+1];
        }
        grid.set(anchor.subarray(3*i, 3*i+3), 3*k0);
      }
      for (let i = 0; i < n; i++) {
        const k = 3 * (ulo[i] * nv + vlo[i]), nx = 3 * nv, u = ua[i], v = va[i];
        for (let c = 0; c < 3; c++) {
          const a = k + c;
          out[3*i+c] = detail[3*i+c] + ((1-u)*grid[a]+u*grid[a+nx])*(1-v) + ((1-u)*grid[a+3]+u*grid[a+nx+3])*v;
        }
      }
      for (let k = 0; k < seam.length; k++) pin(carrier, seamMap[k], out, 3 * seam[k]);
      return out;
    }
  };
}
