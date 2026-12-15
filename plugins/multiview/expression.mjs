// The source artwork stays immutable. Only small eye sockets are sampled,
// in master-image pixels, regardless of the host's scale or crop.
const cache = new WeakMap();
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

function socket(master, eye) {
  let views = cache.get(master);
  if (!views) cache.set(master, views = new WeakMap());
  if (views.has(eye)) return views.get(eye);

  const { columns } = eye;
  const x = columns[0][0], y = Math.min(...columns.map(c => c[1])) - 11;
  const w = columns.at(-1)[0] - x + 1, h = Math.max(...columns.map(c => c[4])) - y + 6;
  const canvas = typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(w, h) : document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(master, x, y, w, h, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h).data;
  const out = ctx.createImageData(w, h);
  const rows = [];
  for (let u = 0, j = 1; u < w; ++u) {
    while (x + u > columns[j][0]) ++j;
    const a = columns[j - 1], b = columns[j];
    const t = (x + u - a[0]) / (b[0] - a[0]);
    rows.push(a.slice(1).map((p, k) => mix(p, b[k + 1], t) - y));
  }
  const left = rows.findIndex(c => c[2] > c[1]);
  const right = rows.findLastIndex(c => c[2] > c[1]);
  const skin = new Uint8ClampedArray(src.length);
  // Reconstruct a warm skin gradient under the blink. At the wing the lash
  // can cross a lock of hair. Continue that lock from the nearest clean edge.
  for (let u = 0; u < w; ++u) {
    const [top, upper, lower, bottom] = rows[u];
    const outer = eye.outer < 0 ? left - u : u - right;
    const tint = clamp(1 + outer / (right - left));
    const cheek = [0, 0, 0];
    let count = 0;
    for (let d = Math.max(0, u-6); d <= Math.min(u+6, w-1); d++) {
      const i = (Math.round(rows[d][3] + 4) * w + d) * 4;
      if (src[i] < 211 || src[i+1] < 163 || src[i+2] > src[i]-7) continue;
      for (let c = 0; c < 3; ++c) cheek[c] += src[i+c];
      ++count;
    }
    for (let v = Math.floor(top-8); v <= bottom+3; ++v) {
      const k = 4 * (v * w + u);
      const wing = outer > -3 || v < upper - 4 || v > lower + 3;
      const blue = src[k+2] > src[k] + 7 && src[k+2] > src[k+1] + 6;
      const warm = src[k] > 185 && src[k] > src[k+1] + 7 && src[k+1] > src[k+2] - 5;
      const fringe = outer > -5 || v < top+2 || v > bottom;
      if (wing && fringe && blue && src[k+2] > 80 && outer < 10) continue;
      if (v < top - 3 && src[k] > 100 && src[k] > src[k+2] + 12) continue;
      const depth = clamp((v - top) / (bottom - top));
      const blush = tint * (.53 + .55 * depth);
      const color = [255, 237 - 23 * blush, 225 - 23 * blush];
      if (count) {
        for (let c = 0; c < 3; ++c) color[c] = mix(color[c],cheek[c]/count,depth ** 2);
      }
      if (outer > 8) {
        // Where the eyeliner extends past the hairline, sample vertically
        // from the same strand, never paint a triangular skin-coloured tab.
        const lo = 4 * (Math.floor(top-8)*w+u), hi = 4 * (Math.ceil(bottom+4)*w+u);
        const first = src[lo+2] > src[lo], last = src[hi+2] > src[hi];
        if (first || last) {
          for (let c=0; c<3; c++) color[c] = mix(src[lo+c],src[hi+c],first && last ? depth : last ? 1 : 0);
        }
      }
      for (let c = 0; c < 3; ++c) skin[k+c] = color[c];
      const feather = clamp(Math.min(v-top+8, bottom+4-v) / 9);
      skin[k+3] = 255 * (warm && (v < upper || v > bottom) ? feather : 1);
    }
  }
  const value = { canvas, ctx, src, out, rows, x, y, w, skin, left, right };
  views.set(eye, value);
  return value;
}

function drawEye(context, master, eye, gx, gy, blink, smile) {
  const { ctx, canvas, src, out, rows, x, y, w, skin, left, right } = socket(master, eye);
  const [cx, cy] = eye.iris;
  const d = mix(-3, 13, blink);
  const rise = mix(-27, -11 * smile + 5, blink);
  const dst = out.data;
  // Leave every unmodified pixel transparent. In the host a separate
  // fringe can already have been lifted off this plate for hair physics.
  dst.fill(0);
  for (let u = 0; u < w; ++u) {
    const [top, upper, lower, bottom] = rows[u];
    const slide = clamp(Math.min((u - left) / (cx - x - left), (right - u) / (right - cx + x)));
    const sx = clamp(u - gx * eye.travel[0] * ease(slide), 0, w - 1.001);
    const i = Math.floor(sx), f = sx - i;
    const start = mix(rows[i][1], rows[i+1][1], f);
    const end = mix(rows[i][2], rows[i+1][2], f);
    // Use the same cubic as the lower edge of the moving lash. Keep a
    // two-pixel overlap so filtering cannot open a seam above the iris.
    const progress = clamp((eye.outer < 0 ? right-u : u-left) / (right-left));
    const q = progress + .2 * progress * (1-progress);
    const lid = cy - y + (d + 3*q*(1-q)*(rise-4) + 2*q**3 - 3.6) * w/140;
    const lowerLid = mix(lower, lid, ease(clamp((blink - .41) / .57)));
    for (let v = Math.floor(top - 8); v <= bottom + 3; ++v) {
      const k = 4 * (v * w + u);
      if (v > upper && v < lower) {
        const t = (v - upper) / (lower - upper);
        const sy = mix(start, end, t) - gy * Math.min(eye.travel[1], (end-start) * .18) *
          4 * t * (1 - t) * ease(slide);
        const j = Math.floor(sy), g = sy - j, a = 4 * (j * w + i), b = a + 4 * w;
        for (let c = 0; c < 3; ++c) {
          dst[k+c] = mix(mix(src[a+c], src[a+c+4], f), mix(src[b+c], src[b+c+4], f), g);
        }
        dst[k+3] = src[k+3];
      }
      if (blink > 0) {
        const cover = blink >= .98 ? 1 : Math.max(
          clamp((lid - v) / 2 + .5) * clamp(blink * 6),
          clamp((v - lowerLid) / 2 + .5) * clamp((blink - .41) * 6),
        );
        const alpha = cover * skin[k+3] / 255;
        if (alpha && dst[k+3]) {
          for (let c = 0; c < 3; ++c) dst[k+c] = mix(dst[k+c], skin[k+c], alpha);
        } else if (alpha) {
          for (let c = 0; c < 3; ++c) dst[k+c] = skin[k+c];
          dst[k+3] = alpha * src[k+3];
        }
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  context.drawImage(canvas, x, y);

  if (!blink) return;
  // The lid moves over the iris, leaving the pupil round until occluded.
  context.save();
  context.globalAlpha *= clamp(blink * 6);
  context.translate(x + (eye.outer < 0 ? right : left), cy);
  context.scale(eye.outer * (right - left) / 100, w / 140);
  const paint = context.createLinearGradient(0, 0, 100, 0);
  paint.addColorStop(0, '#9c4c50');
  paint.addColorStop(.44, '#272036');
  paint.addColorStop(1, '#562228');
  context.fillStyle = paint;
  context.beginPath();
  context.moveTo(-4, d);
  context.bezierCurveTo(18,d+rise-12,65,d+rise-16,99,d-7);
  context.quadraticCurveTo(106,d-3,122,d-7);
  context.quadraticCurveTo(114,d+1,96,d+2);
  context.bezierCurveTo(59,d+rise-4,20,d+rise-4,-4,d);
  context.fill();
  for (const p of [81, 94]) {
    const q = d + rise * (100 - p) / 52 - 8;
    context.beginPath();
    context.moveTo(p - 9,q);
    context.quadraticCurveTo(p + 1,q-1,p+9,q-10);
    context.quadraticCurveTo(p+5,q+3,p-2,q+5);
    context.fill();
  }
  context.restore();
}

function drawMouth(ctx, image, [x,y,w,h,profile = 0], speech, smile) {
  if (speech === 1) return;
  ctx.save();
  ctx.translate(x + w / 2, y);
  ctx.scale(w, h);
  const offset = -.055 * profile;
  function outline() {
    ctx.beginPath();
    if (profile) {
      const side = -profile;
      ctx.moveTo(-.545*side,.085);
      ctx.bezierCurveTo(-.38*side,-.062,.45*side,-.04,.528*side,.037);
      ctx.bezierCurveTo(.552*side,.42,.39*side,1.04,.062*side,1.04);
      ctx.bezierCurveTo(-.13*side,1.04,-.225*side,.58,-.545*side,.085);
    } else {
      ctx.moveTo(-.531,.052);
      ctx.bezierCurveTo(-.42,-.07,.41,-.07,.531,.052);
      ctx.bezierCurveTo(.54,.54,.3,1.04,0,1.04);
      ctx.bezierCurveTo(-.30,1.04,-.53,.53,-.531,.052);
    }
    ctx.closePath();
  }
  const base = ctx.createLinearGradient(0,0,0,1);
  base.addColorStop(0,'#ffefe5');
  base.addColorStop(.38,'#ffebdf');
  base.addColorStop(1,'#ffeee3');
  ctx.fillStyle = base;
  ctx.save();
  ctx.translate(0,-.014);
  ctx.scale(profile ? 1.036 : 1.08,1.1);
  outline();
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(offset,1.065,.24,.14,0,0,Math.PI*2);
  ctx.fill();
  const height = speech;
  const width = mix(.68 + smile * .18, 1, speech);
  const line = .32 * (1 - speech) + .08;
  if (speech > .08) {
    ctx.save();
    ctx.translate(0,line - .08*height);
    ctx.scale(width, height);
    outline();
    ctx.clip();
    ctx.drawImage(image,x-4,y-4,w+8,h+8,-.5-4/w,-4/h,1+8/w,1+8/h);
    ctx.restore();
  }
  if (speech < .16) {
    const bend = smile * (1 - ease(clamp(speech / .14)));
    ctx.globalAlpha *= 1 - clamp((speech-.08) / .08);
    ctx.strokeStyle = '#843c41';
    ctx.lineCap = 'round';
    ctx.lineWidth = .046;
    ctx.beginPath();
    ctx.moveTo(-width / 2,line - bend * .11);
    ctx.quadraticCurveTo(0, line + bend * .22, width / 2, line - bend * .11);
    ctx.stroke();
  }
  ctx.restore();
}

export function paintExpression(ctx, masterImage, spec, {
  gazeX = 0, gazeY = 0, blink = 0, speech = 1, smile = 0,
} = {}) {
  if (!spec) return;
  if (gazeX || gazeY || blink) {
    for (const eye of spec.eyes) {
      drawEye(ctx, masterImage, eye, clamp(gazeX,-1), clamp(gazeY,-1), clamp(blink), clamp(smile));
    }
  }
  drawMouth(ctx, masterImage, spec.mouth, clamp(speech), clamp(smile));
}
