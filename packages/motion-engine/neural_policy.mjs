// Compact Phase-Conditioned FiLM Residual MLP autoregressive motion controller.
// Pure Float32Array math, zero external ML deps, zero per-step heap allocations.
// Supports arbitrary mid-motion intent/target switching with NO pose reset or clip lookup.

import defaultWeights from './weights.json' with { type: 'json' };

export const POSE_NAMES = Object.freeze([
  'rootX', 'rootZ', 'rootY', 'pelvisYaw',
  'headYaw', 'headPitch', 'headRoll',
  'chestYaw', 'chestPitch', 'spinePitch',
  'shoulderYawL', 'shoulderYawR', 'armPitchL', 'armPitchR',
  'legSwingL', 'legSwingR', 'kneeBendL', 'kneeBendR',
  'tailBaseYaw', 'tailBasePitch', 'tailWaveAmp', 'flukeTrimPitch',
  'Mouth_Gulp_Open', 'Cheek_Puff_Chew', 'Eye_Peek_Curious', 'Eye_Happy_Arc',
  'blink', 'jawOpen', 'eyeYawNorm', 'eyePitchNorm',
]);

export const POSE_DIM = POSE_NAMES.length; // 30
export const BLENDSHAPE_START = 22;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function toF32(arr, expectedLen, name) {
  if (!arr || arr.length !== expectedLen) {
    throw new TypeError(`Invalid weight tensor "${name}": expected length ${expectedLen}, got ${arr?.length}`);
  }
  const out = new Float32Array(expectedLen);
  for (let i = 0; i < expectedLen; i++) {
    const val = arr[i];
    if (!Number.isFinite(val)) {
      throw new RangeError(`Non-finite weight in "${name}" at index ${i}`);
    }
    out[i] = val;
  }
  return out;
}

/**
 * Create a pre-allocated zero-GC Phase-Conditioned FiLM Residual MLP policy runner.
 * @param {object} [weights] Optional custom JSON weights matching weights.json schema.
 */
export function createNeuralPolicy(weights = defaultWeights) {
  const inputDim = weights.inputDim;
  const hiddenDim = weights.hiddenDim;
  const outputDim = weights.outputDim;
  const poseDim = weights.poseDim;
  const intentDim = weights.intentDim;
  const phaseFeatDim = weights.phaseFeatDim;
  const baseOmega = weights.baseOmega ?? (2 * Math.PI * 0.85);

  if (poseDim !== POSE_DIM || inputDim < POSE_DIM * 2 + phaseFeatDim + intentDim + 4) {
    throw new TypeError('Incompatible motion policy weights dimensions.');
  }

  const W1 = toF32(weights.W1, inputDim * hiddenDim, 'W1');
  const b1 = toF32(weights.b1, hiddenDim, 'b1');
  const Wg = toF32(weights.Wg, phaseFeatDim * hiddenDim, 'Wg');
  const bg = toF32(weights.bg, hiddenDim, 'bg');
  const Wb = toF32(weights.Wb, phaseFeatDim * hiddenDim, 'Wb');
  const bb = toF32(weights.bb, hiddenDim, 'bb');
  const W2 = toF32(weights.W2, hiddenDim * hiddenDim, 'W2');
  const b2 = toF32(weights.b2, hiddenDim, 'b2');
  const W3 = toF32(weights.W3, hiddenDim * outputDim, 'W3');
  const b3 = toF32(weights.b3, outputDim, 'b3');
  const outScale = toF32(weights.outScale, outputDim, 'outScale');

  // Pre-allocated scratch buffers (zero GC per tick).
  const x = new Float32Array(inputDim);
  const pFeat = new Float32Array(phaseFeatDim);
  const h1 = new Float32Array(hiddenDim);
  const h1Mod = new Float32Array(hiddenDim);
  const h2 = new Float32Array(hiddenDim);
  const rawOut = new Float32Array(outputDim);
  const accelOut = new Float32Array(poseDim);

  const phaseOffset = poseDim * 2;
  const intentOffset = phaseOffset + phaseFeatDim;
  const targetOffset = intentOffset + intentDim;

  /**
   * Evaluate one autoregressive policy step from current continuous state.
   * No frame lookup, no clip index, no pose reset.
   *
   * @param {Float32Array} q Current pose (length 30)
   * @param {Float32Array} v Current pose velocity (length 30)
   * @param {number} phase Continuous phase in radians
   * @param {Float32Array} intentVec 36-D intent embedding
   * @param {number} relX Target X relative to rootX (meters)
   * @param {number} relY Target Y relative to base height (meters)
   * @param {number} relZ Target Z relative to rootZ (meters)
   * @returns {{ accel: Float32Array, dPhase: number, omega: number, rootVelX: number, rootVelZ: number }}
   */
  function forward(q, v, phase, intentVec, relX, relY, relZ) {
    // 1. Assemble input feature vector in place.
    for (let i = 0; i < poseDim; i++) {
      x[i] = q[i];
      x[poseDim + i] = v[i] * 0.25;
    }

    const sp = Math.sin(phase);
    const cp = Math.cos(phase);
    const s2p = Math.sin(2.0 * phase);
    const c2p = Math.cos(2.0 * phase);
    pFeat[0] = sp;
    pFeat[1] = cp;
    pFeat[2] = s2p;
    pFeat[3] = c2p;
    x[phaseOffset] = sp;
    x[phaseOffset + 1] = cp;
    x[phaseOffset + 2] = s2p;
    x[phaseOffset + 3] = c2p;

    for (let i = 0; i < intentDim; i++) {
      x[intentOffset + i] = intentVec[i];
    }

    const dist = Math.hypot(relX, relZ);
    x[targetOffset] = clamp(relX, -1.5, 1.5);
    x[targetOffset + 1] = clamp(relY, -1.0, 1.0);
    x[targetOffset + 2] = clamp(relZ, -1.5, 1.5);
    x[targetOffset + 3] = Math.tanh(dist);

    // 2. Layer 1: h1 = tanh(x @ W1 + b1)
    for (let j = 0; j < hiddenDim; j++) {
      h1[j] = b1[j];
    }
    for (let i = 0; i < inputDim; i++) {
      const xi = x[i];
      if (xi === 0) continue;
      const row = i * hiddenDim;
      for (let j = 0; j < hiddenDim; j++) {
        h1[j] += xi * W1[row + j];
      }
    }
    for (let j = 0; j < hiddenDim; j++) {
      h1[j] = Math.tanh(h1[j]);
    }

    // 3. FiLM phase modulation: h1Mod = h1 * (tanh(p @ Wg) + bg) + (p @ Wb + bb)
    for (let j = 0; j < hiddenDim; j++) {
      let gSum = 0;
      let bSum = bb[j];
      for (let k = 0; k < phaseFeatDim; k++) {
        const pk = pFeat[k];
        const idx = k * hiddenDim + j;
        gSum += pk * Wg[idx];
        bSum += pk * Wb[idx];
      }
      const gamma = Math.tanh(gSum) + bg[j];
      h1Mod[j] = h1[j] * gamma + bSum;
    }

    // 4. Layer 2 (residual): h2 = tanh(h1Mod @ W2 + b2) + h1
    for (let j = 0; j < hiddenDim; j++) {
      h2[j] = b2[j];
    }
    for (let i = 0; i < hiddenDim; i++) {
      const hi = h1Mod[i];
      const row = i * hiddenDim;
      for (let j = 0; j < hiddenDim; j++) {
        h2[j] += hi * W2[row + j];
      }
    }
    for (let j = 0; j < hiddenDim; j++) {
      h2[j] = Math.tanh(h2[j]) + h1[j];
    }

    // 5. Output head: rawOut = (h2 @ W3 + b3) * outScale
    for (let j = 0; j < outputDim; j++) {
      rawOut[j] = b3[j];
    }
    for (let i = 0; i < hiddenDim; i++) {
      const hi = h2[i];
      const row = i * outputDim;
      for (let j = 0; j < outputDim; j++) {
        rawOut[j] += hi * W3[row + j];
      }
    }

    for (let i = 0; i < poseDim; i++) {
      const a = rawOut[i] * outScale[i];
      accelOut[i] = Number.isFinite(a) ? clamp(a, -45, 45) : 0;
    }
    accelOut[0] = 0;
    accelOut[1] = 0;

    const dPhase = Number.isFinite(rawOut[poseDim]) ? clamp(rawOut[poseDim] * outScale[poseDim], -4.5, 6.5) : 0;
    const rootVelX = Number.isFinite(rawOut[poseDim + 1]) ? clamp(rawOut[poseDim + 1] * outScale[poseDim + 1], -0.85, 0.85) : 0;
    const rootVelZ = Number.isFinite(rawOut[poseDim + 2]) ? clamp(rawOut[poseDim + 2] * outScale[poseDim + 2], -0.85, 0.85) : 0;

    return {
      accel: accelOut,
      dPhase,
      omega: clamp(baseOmega + dPhase, 1.2, 12.5),
      rootVelX,
      rootVelZ,
    };
  }

  return Object.freeze({
    forward,
    metadata: Object.freeze({
      arch: weights.arch ?? 'phase_film_resmlp',
      version: weights.version ?? 1,
      inputDim,
      hiddenDim,
      outputDim,
      poseDim,
      intentDim,
      baseOmega,
      trainingMetrics: weights.metrics ?? null,
    }),
  });
}
