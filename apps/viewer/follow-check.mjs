import { dafeiyuCharacter, mountLocalDafeiyu } from '../../characters/dafeiyu/local.mjs';
import { letterbox } from '../../packages/engine/renderer.mjs';

// Match the default desktop window at 100% scale. The eye regions come from
// each rig. Head and torso rectangles use that same source canvas.
const width = 320, height = 420;
const regions = {
  q: { head: [655, 410, 310, 180], torso: [709, 1150, 210, 120] },
  mature: { head: [116, 52, 144, 125], torso: [130, 215, 120, 120] },
};

export function samplingPlan(form) {
  const rig = dafeiyuCharacter.forms[form];
  const fit = letterbox(rig.bounds, width, height);
  const [cx, cy] = rig.head.camera.pivot;
  const neutral = { x: (fit.x + cx * fit.scale) / width, y: (fit.y + cy * fit.scale) / height };
  const masks = { eyes: rig.head.eyes.map(eye => eye.iris), head: [regions[form].head], torso: [regions[form].torso] };
  const offsets = {};
  for (const [name, rectangles] of Object.entries(masks)) {
    const pixels = [];
    for (const [x, y, w, h] of rectangles) {
      const top = Math.round(fit.y + y * fit.scale), left = Math.round(fit.x + x * fit.scale);
      for (let row = top; row < top + Math.round(h * fit.scale); row++) {
        for (let col = left; col < left + Math.round(w * fit.scale); col++) {
          // WebGL uses a bottom-left origin.
          pixels.push(((height - row - 1) * width + col) * 4);
        }
      }
    }
    offsets[name] = pixels;
  }
  // The folded portrait's head rectangle contains the moving eyes. Measure
  // the rest of the face separately so gaze alone cannot count as head motion.
  if (form === 'mature') {
    const eyes = new Set(offsets.eyes);
    offsets.head = offsets.head.filter(pixel => !eyes.has(pixel));
  }
  return { neutral, offsets };
}

// Keep the synthetic clock confined to this track. Every replay starts from
// a fresh rig with the same warm-up, including physics and idle animation.
async function capture(form, rate, { neutral, offsets }, direction) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-1000px;top:0;width:340px;height:440px;border:0';
  frame.inert = true;
  document.body.append(frame);
  let avatar;
  try {
    const scope = frame.contentWindow;
    let next;
    scope.requestAnimationFrame = callback => { next = callback; return 1; };
    scope.cancelAnimationFrame = () => { next = undefined; };
    const canvas = scope.document.createElement('canvas');
    canvas.style.cssText = 'width:' + width + 'px;height:' + height + 'px';
    scope.document.body.append(canvas);
    avatar = await mountLocalDafeiyu(canvas, {
      form, assetBase: new URL('/rig-assets/', location.href), pointer: false, externalLook: true,
      pixelRatio: 1, maxTextureExtent: 1024, cpuMaterials: true, reuseBoundForms: false,
      onError(error) { throw error; },
    });
    const gl = canvas.getContext('webgl2');
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw new Error('Unexpected render size');
    const rgba = new Uint8Array(width * height * 4);
    const samples = { eyes: [], head: [], torso: [] };
    avatar.setLookTarget(neutral);
    const warmup = Math.round(rate * 0.1);
    // First natural blink occurs after this one-second test.
    for (let i = -warmup; i <= rate; i++) {
      if (i === 1) avatar.setLookTarget({ x: neutral.x + direction * 1.5, y: neutral.y });
      next((i + warmup) * 1000 / rate);
      if (i < 0) continue;
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      for (const [name, pixels] of Object.entries(offsets)) {
        const rgb = new Uint8Array(pixels.length * 3);
        let n = 0;
        for (const p of pixels) {
          rgb[n++] = rgba[p];
          rgb[n++] = rgba[p + 1];
          rgb[n++] = rgba[p + 2];
        }
        samples[name].push(rgb);
      }
    }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || avatar.health().some(p => p.state !== 'healthy')) {
      throw new Error('Invalid WebGL replay for ' + form);
    }
    return samples;
  } finally {
    avatar?.dispose();
    frame.remove();
  }
}

const round = n => Number(n.toFixed(2));

function compare(control, frames, rate) {
  const signal = [], steps = [];
  const previous = new Int16Array(frames[0].length);
  for (const [i, frame] of frames.entries()) {
    let mean = 0, step = 0;
    for (let j = 0; j < frame.length; j++) {
      const delta = frame[j] - control[i][j];
      mean += Math.abs(delta);
      step += Math.abs(delta - previous[j]);
      previous[j] = delta;
    }
    signal.push(mean / frame.length);
    steps.push(step / frame.length);
  }
  if (signal[0] >= 0.5) throw new Error('Neutral frames differ before the step');
  const peak = Math.max(...signal);
  // Two consecutive frames above the noise floor and 3% of the peak.
  const threshold = Math.max(0.5, peak * 0.03);
  const first = signal.findIndex((value, i) => value >= threshold && signal[i + 1] >= threshold);
  const ms = i => i < 0 ? null : round(1000 * i / rate);
  // Flag both abrupt transitions and one-frame flashes (out and back).
  // Ignore the intended first-frame saccade. This cannot certify anatomy.
  const spikesMs = [];
  for (let i = 2; i + 1 < steps.length; i++) {
    const isolated = steps[i] > Math.max(3, 2.5 * Math.max(steps[i - 1], steps[i + 1]));
    const flash = i + 2 < steps.length &&
      Math.min(steps[i], steps[i + 1]) > Math.max(3, 2.5 * Math.max(steps[i - 1], steps[i + 2]));
    if (isolated || flash) spikesMs.push(ms(i));
  }
  return { onsetMs: ms(first), peak: round(peak), threshold: round(threshold), maxStep: round(Math.max(...steps)), spikesMs };
}

// Q follows in three stages. The folded-hands portrait follows only with
// her eyes. Reject even a single-frame head or torso excursion above noise.
export function followsRegistration(run) {
  if (run.form === 'mature') {
    return Number.isFinite(run.eyes.onsetMs) && run.head.peak < 0.5 && run.torso.peak < 0.5;
  }
  return run.ordered;
}

/** Real WebGL pixels on a controlled animation clock, not wall-clock latency. */
export async function checkFollow(rate = 60) {
  if (![30, 60, 120].includes(rate)) throw new RangeError('Expected 30, 60 or 120 Hz');
  const runs = [];
  for (const form of Object.keys(regions)) {
    const plan = samplingPlan(form);
    const control = await capture(form, rate, plan, 0);
    for (const direction of [-1, 1]) {
      const frames = await capture(form, rate, plan, direction);
      const run = { form, side: direction < 0 ? 'left' : 'right' };
      for (const name of Object.keys(control)) run[name] = compare(control[name], frames[name], rate);
      const times = [run.eyes, run.head, run.torso].map(value => value.onsetMs);
      run.ordered = times.every(Number.isFinite) && times[0] < times[1] && times[1] < times[2];
      run.followsRegistration = followsRegistration(run);
      runs.push(run);
    }
  }
  const ordered = runs.every(run => run.ordered);
  const spikes = runs.some(run => [run.eyes, run.head, run.torso].some(region => region.spikesMs.length));
  return { width, height, rate, ordered, spikes, runs, passed: !spikes && runs.every(run => run.followsRegistration) };
}
