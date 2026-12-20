#!/usr/bin/env python3
"""Offline teacher-trajectory generator & DAgger-style scheduled-sampling trainer
for Aqua's lightweight Phase-Conditioned FiLM Residual MLP motion policy.

Uses numpy if available (default in this repo's Python 3.13 env), with clean
pure-Python JSON export compatible with `packages/motion-engine/neural_policy.mjs`.
No torch/scipy/external installs required.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from pathlib import Path
from typing import Any

try:
    import numpy as np  # type: ignore
    HAS_NUMPY = True
except ImportError:
    np = None  # type: ignore
    HAS_NUMPY = False

POSE_NAMES = [
    "rootX", "rootZ", "rootY", "pelvisYaw",
    "headYaw", "headPitch", "headRoll",
    "chestYaw", "chestPitch", "spinePitch",
    "shoulderYawL", "shoulderYawR", "armPitchL", "armPitchR",
    "legSwingL", "legSwingR", "kneeBendL", "kneeBendR",
    "tailBaseYaw", "tailBasePitch", "tailWaveAmp", "flukeTrimPitch",
    "Mouth_Gulp_Open", "Cheek_Puff_Chew", "Eye_Peek_Curious", "Eye_Happy_Arc",
    "blink", "jawOpen", "eyeYawNorm", "eyePitchNorm",
]

SKILL_NAMES = [
    "idle", "walk", "sneak_peek", "look_interrupt", "anticipate_feed",
    "gulp_swallow", "spit_undo", "read", "happy", "sleep",
]

POSE_DIM = len(POSE_NAMES)       # 30
INTENT_DIM = 36                  # 10 skill + 6 kin + 6 expr + 4 spatial + 10 ngram
PHASE_FEAT_DIM = 4               # sin(p), cos(p), sin(2p), cos(2p)
TARGET_DIM = 4                   # relX, relY, relZ, tanh(dist)
INPUT_DIM = POSE_DIM * 2 + PHASE_FEAT_DIM + INTENT_DIM + TARGET_DIM  # 104
OUTPUT_DIM = POSE_DIM + 3        # accel[30], dPhase, rootVelX, rootVelZ = 33
HIDDEN_DIM = 48

DT = 1.0 / 60.0
BASE_OMEGA = 2.0 * math.pi * 0.85  # ~0.85 Hz base cycle

# Mirror of packages/motion-engine/intent_encoder.mjs prototypes
SKILL_PROTOTYPES: dict[str, dict[str, list[float]]] = {
    "idle":            {"k": [0.15, 0.00, 0.00, 0.00, 0.05, 0.20], "e": [0.00, 0.00, 0.05, 0.10, 0.00, 0.20]},
    "walk":            {"k": [0.65, 0.85, 0.00, 0.18, 0.00, 0.55], "e": [0.00, 0.00, 0.10, 0.20, 0.00, 0.30]},
    "sneak_peek":      {"k": [0.42, 0.35, 0.45, 0.65, 0.85, 0.38], "e": [0.08, 0.00, 0.95, 0.15, 0.00, 0.45]},
    "look_interrupt":  {"k": [0.58, 0.10, 0.05, 0.15, 0.35, 0.45], "e": [0.12, 0.00, 0.65, 0.10, 0.00, 0.10]},
    "anticipate_feed": {"k": [0.72, 0.22, 0.22, 0.55, 0.20, 0.85], "e": [0.92, 0.05, 0.40, 0.55, 0.00, 0.80]},
    "gulp_swallow":    {"k": [0.52, 0.00, 0.15, 0.20, -0.10, 0.48], "e": [0.22, 0.92, 0.05, 0.45, 0.32, 0.65]},
    "spit_undo":       {"k": [0.85, 0.15, 0.35, 0.72, -0.25, 0.62], "e": [0.75, 0.35, 0.00, 0.00, 0.68, -0.55]},
    "read":            {"k": [0.12, 0.00, 0.18, 0.38, 0.12, 0.14], "e": [0.00, 0.00, 0.38, 0.12, 0.08, 0.25]},
    "happy":           {"k": [0.90, 0.25, -0.08, 0.08, 0.32, 1.00], "e": [0.35, 0.15, 0.15, 1.00, 0.10, 1.00]},
    "sleep":           {"k": [0.04, 0.00, 0.68, 0.28, 0.42, 0.05], "e": [0.14, 0.05, 0.00, 0.18, 0.95, 0.35]},
}

# PD stiffness/damping gains for converting desired target pose into stable accelerations
KP = np.array([
    0.0, 0.0, 120.0, 64.0,
    90.0, 90.0, 85.0,
    68.0, 68.0, 64.0,
    70.0, 70.0, 72.0, 72.0,
    80.0, 80.0, 95.0, 95.0,
    68.0, 68.0, 56.0, 60.0,
    120.0, 110.0, 100.0, 100.0,
    135.0, 125.0, 100.0, 100.0,
], dtype=np.float32) if HAS_NUMPY else []

KD = np.array([
    0.0, 0.0, 20.0, 14.0,
    16.0, 16.0, 15.0,
    14.0, 14.0, 14.0,
    14.0, 14.0, 14.0, 14.0,
    15.0, 15.0, 17.0, 17.0,
    13.0, 13.0, 12.0, 12.0,
    18.0, 17.0, 16.0, 16.0,
    19.0, 18.0, 16.0, 16.0,
], dtype=np.float32) if HAS_NUMPY else []


def make_intent_vector(weights: np.ndarray, dx: float = 0.0, dy: float = 0.0, dz: float = 0.0,
                       rng: np.random.Generator | None = None) -> np.ndarray:
    z = np.zeros(INTENT_DIM, dtype=np.float32)
    w = weights / max(float(np.sum(weights)), 1e-6)
    z[:10] = w
    for i, name in enumerate(SKILL_NAMES):
        proto = SKILL_PROTOTYPES[name]
        z[10:16] += np.array(proto["k"], dtype=np.float32) * w[i]
        z[16:22] += np.array(proto["e"], dtype=np.float32) * w[i]
    z[22] = max(-1.0, min(1.0, dx))
    z[23] = max(-1.0, min(1.0, dy))
    z[24] = max(-1.0, min(1.0, dz))
    z[25] = min(1.0, math.hypot(dx, dz))
    if rng is not None:
        # Simulate hashed n-gram residuals from unseen phrasing so the policy ignores noise smoothly.
        ng = rng.normal(0.0, 0.16, size=10).astype(np.float32)
        nrm = float(np.linalg.norm(ng))
        if nrm > 1e-6:
            z[26:] = ng * (0.45 / nrm)
    return z


def teacher_target_pose(z: np.ndarray, phase: float, rel_x: float, rel_y: float, rel_z: float) -> tuple[np.ndarray, float, float, float]:
    """Analytical stylized teacher target pose + (dPhase, rootVelX, rootVelZ)."""
    w = z[:10]
    w_idle, w_walk, w_sneak, w_look, w_feed, w_gulp, w_spit, w_read, w_happy, w_sleep = [float(x) for x in w]

    energy = float(z[10])
    speed = float(z[11])
    crouch = float(z[12])
    lean_fwd = float(z[13])
    tilt = float(z[14])
    tail_act = float(z[15])

    sp = math.sin(phase)
    cp = math.cos(phase)
    s2p = math.sin(2.0 * phase)
    c2p = math.cos(2.0 * phase)

    dist = math.hypot(rel_x, rel_z)
    dist_gate = math.tanh(dist * 1.4)
    yaw_to_target = math.atan2(rel_x, rel_z + 1e-4) if dist > 0.08 else float(z[22]) * 0.55
    yaw_to_target = max(-1.2, min(1.2, yaw_to_target))

    # Desired horizontal velocity toward target for mobile skills
    move_gain = (w_walk * 0.58 + w_sneak * 0.28 + w_happy * 0.16 + w_feed * 0.18 + w_spit * 0.08) * dist_gate
    if dist > 0.06:
        rvx = (rel_x / dist) * move_gain
        rvz = (rel_z / dist) * move_gain
    else:
        rvx = 0.0
        rvz = 0.0

    # Natural gait amplitude proportional to actual movement or walking intent
    gait_amp = min(1.0, math.hypot(rvx, rvz) * 1.85 + w_walk * 0.22 + w_sneak * 0.12)
    stride_scale = 0.52 * gait_amp * (1.0 - 0.35 * w_sneak)

    q = np.zeros(POSE_DIM, dtype=np.float32)
    # rootY crouch / happy bounce / breathing
    q[2] = (
        -0.065 * crouch
        + 0.014 * abs(s2p) * gait_amp
        + 0.022 * max(0.0, s2p) * w_happy
        - 0.018 * max(0.0, sp) * w_spit
        + 0.004 * sp * (1.0 - w_sleep)
    )
    # pelvisYaw follows movement direction gently with counter-sway
    q[3] = yaw_to_target * (0.45 * w_walk + 0.32 * w_sneak + 0.42 * w_look + 0.25 * w_feed) + 0.08 * sp * gait_amp

    # Head: expressive curiosity tilt, interrupt whip, reading bow, coughing bob, happy nod
    q[4] = max(-0.85, min(0.85,
        yaw_to_target * (0.55 + 0.35 * w_look + 0.30 * w_sneak)
        + 0.16 * s2p * w_happy
        + 0.09 * sp * w_read
        - 0.08 * sp * w_spit
    ))
    q[5] = max(-0.55, min(0.65,
        0.10 * lean_fwd
        + 0.32 * w_read
        + 0.26 * w_sleep
        - 0.22 * w_feed
        + 0.28 * max(0.0, sp) * w_spit
        + 0.10 * math.sin(2.0 * phase) * w_gulp
        - 0.14 * rel_y
        + 0.04 * cp
    ))
    q[6] = max(-0.48, min(0.48,
        0.34 * w_sneak * (1.0 if rel_x >= 0 else -1.0)
        + 0.18 * tilt * (1.0 if rel_x >= 0 else -1.0)
        + 0.14 * sp * w_happy
        + 0.16 * w_sleep
        - 0.10 * s2p * w_spit
    ))

    # Chest & spine
    q[7] = yaw_to_target * (0.32 * w_look + 0.28 * w_sneak + 0.20 * w_walk) - 0.10 * sp * gait_amp
    q[8] = max(-0.35, min(0.55,
        0.24 * lean_fwd
        + 0.22 * w_sleep
        + 0.18 * w_read
        + 0.24 * max(0.0, sp) * w_spit
        - 0.10 * w_feed
        + 0.03 * sp
    ))
    q[9] = max(-0.28, min(0.45,
        0.22 * lean_fwd
        + 0.20 * w_sneak
        + 0.22 * w_sleep
        + 0.14 * w_read
        + 0.16 * max(0.0, sp) * w_spit
        + 0.025 * cp
    ))

    # Shoulders & arms
    q[10] = -0.12 * w_walk * sp + 0.26 * w_read + 0.30 * w_feed + 0.22 * w_spit - 0.14 * w_sleep
    q[11] =  0.12 * w_walk * sp - 0.26 * w_read - 0.30 * w_feed - 0.22 * w_spit + 0.14 * w_sleep
    q[12] = -stride_scale * 0.72 * sp - 0.62 * w_read - 0.45 * w_feed - 0.22 * w_sneak - 0.36 * w_happy * (0.5 + 0.5 * s2p) - 0.52 * w_spit * max(0.0, sp)
    q[13] =  stride_scale * 0.72 * sp - 0.62 * w_read - 0.45 * w_feed - 0.22 * w_sneak - 0.36 * w_happy * (0.5 - 0.5 * s2p) - 0.52 * w_spit * max(0.0, sp)

    # Legs & knees (baseline suggestion; Foot IK locks stance foot in constraints.mjs)
    q[14] = stride_scale * sp
    q[15] = -stride_scale * sp
    q[16] = 0.06 + 0.42 * crouch + 0.38 * max(0.0, cp) * gait_amp + 0.18 * w_happy * max(0.0, s2p)
    q[17] = 0.06 + 0.42 * crouch + 0.38 * max(0.0, -cp) * gait_amp + 0.18 * w_happy * max(0.0, s2p)

    # Whale tail root commands (physics layer integrates 7-bone chain + floor contact + anti-flip)
    tail_freq_wave = math.sin(phase * (1.0 + 0.8 * w_happy))
    q[18] = (0.14 + 0.42 * tail_act) * tail_freq_wave * (1.0 - 0.7 * w_sleep) - 0.12 * yaw_to_target
    q[19] = 0.06 * w_happy * s2p + 0.10 * w_feed - 0.08 * w_sleep + 0.06 * c2p * w_spit
    q[20] = 0.08 + 0.36 * tail_act + 0.12 * speed + 0.18 * w_happy
    q[21] = 0.06 * s2p * tail_act

    # BlendShapes (all strictly in [0, 1])
    gulp_pulse = 0.5 + 0.5 * math.sin(phase * 2.0)
    chew_pulse = 0.5 + 0.5 * math.cos(phase * 2.0)
    spit_pulse = max(0.0, math.sin(phase * 2.2))

    q[22] = min(1.0, w_feed * 0.92 + w_gulp * 0.25 * gulp_pulse + w_spit * 0.45 * spit_pulse)
    q[23] = min(1.0, w_gulp * (0.45 + 0.52 * chew_pulse) + w_spit * 0.28 * (1.0 - spit_pulse))
    q[24] = min(1.0, w_sneak * 0.92 + w_look * 0.62 + w_read * 0.34 + w_feed * 0.25)
    q[25] = min(1.0, w_happy * 0.96 + w_feed * 0.48 + w_gulp * 0.38)
    # Periodic soft blink encoded subtly in phase tail + sleepy/spit eye squeeze
    blink_wave = 1.0 if math.sin(phase * 0.5) > 0.975 else 0.0
    q[26] = min(1.0, max(w_sleep * 0.92, w_spit * 0.68 * spit_pulse, w_gulp * 0.28 * gulp_pulse, blink_wave * 0.85))
    q[27] = min(1.0, w_feed * 0.86 + w_spit * 0.78 * spit_pulse + w_happy * 0.22 * (0.5 + 0.5 * sp) + w_sleep * 0.12 * (0.5 + 0.5 * cp))
    q[28] = max(0.0, min(1.0, 0.5 + 0.38 * (yaw_to_target / 1.2) + 0.08 * w_read * sp))
    q[29] = max(0.0, min(1.0, 0.5 - 0.28 * w_read + 0.20 * w_feed - 0.22 * w_spit * spit_pulse + 0.16 * rel_y))

    d_phase = (0.35 + 0.95 * energy + 0.85 * speed + 0.90 * w_happy + 0.75 * w_spit + 0.45 * w_gulp - 0.45 * w_sleep) * math.pi * 0.65
    return q, d_phase, rvx, rvz


def build_input(q: np.ndarray, v: np.ndarray, phase: float, z: np.ndarray,
                rel_x: float, rel_y: float, rel_z: float) -> np.ndarray:
    x = np.empty(INPUT_DIM, dtype=np.float32)
    x[:POSE_DIM] = q
    x[POSE_DIM:POSE_DIM * 2] = v * 0.25  # scale velocity into O(1)
    p0 = POSE_DIM * 2
    x[p0] = math.sin(phase)
    x[p0 + 1] = math.cos(phase)
    x[p0 + 2] = math.sin(2.0 * phase)
    x[p0 + 3] = math.cos(2.0 * phase)
    x[p0 + 4:p0 + 4 + INTENT_DIM] = z
    t0 = p0 + 4 + INTENT_DIM
    dist = math.hypot(rel_x, rel_z)
    x[t0] = max(-1.5, min(1.5, rel_x))
    x[t0 + 1] = max(-1.0, min(1.0, rel_y))
    x[t0 + 2] = max(-1.5, min(1.5, rel_z))
    x[t0 + 3] = math.tanh(dist)
    return x


def teacher_output(q: np.ndarray, v: np.ndarray, phase: float, z: np.ndarray,
                   rel_x: float, rel_y: float, rel_z: float) -> np.ndarray:
    q_star, d_phase, rvx, rvz = teacher_target_pose(z, phase, rel_x, rel_y, rel_z)
    accel = KP * (q_star - q) - KD * v
    accel = np.clip(accel, -40.0, 40.0)
    accel[0] = 0.0
    accel[1] = 0.0
    out = np.empty(OUTPUT_DIM, dtype=np.float32)
    out[:POSE_DIM] = accel
    out[POSE_DIM] = d_phase
    out[POSE_DIM + 1] = rvx
    out[POSE_DIM + 2] = rvz
    return out


class FilmMLP:
    """Compact Phase-Conditioned FiLM Residual MLP (104 -> 48 -> 48 -> 33)."""

    def __init__(self, seed: int = 42):
        rng = np.random.default_rng(seed)
        self.W1 = rng.normal(0, math.sqrt(2.0 / (INPUT_DIM + HIDDEN_DIM)), (INPUT_DIM, HIDDEN_DIM)).astype(np.float32)
        self.b1 = np.zeros(HIDDEN_DIM, dtype=np.float32)
        # FiLM gate conditioned on [sin(p), cos(p), sin(2p), cos(2p)]
        self.Wg = rng.normal(0, 0.08, (PHASE_FEAT_DIM, HIDDEN_DIM)).astype(np.float32)
        self.bg = np.ones(HIDDEN_DIM, dtype=np.float32)
        self.Wb = rng.normal(0, 0.05, (PHASE_FEAT_DIM, HIDDEN_DIM)).astype(np.float32)
        self.bb = np.zeros(HIDDEN_DIM, dtype=np.float32)
        self.W2 = rng.normal(0, math.sqrt(2.0 / (HIDDEN_DIM * 2)), (HIDDEN_DIM, HIDDEN_DIM)).astype(np.float32)
        self.b2 = np.zeros(HIDDEN_DIM, dtype=np.float32)
        self.W3 = rng.normal(0, math.sqrt(1.0 / (HIDDEN_DIM + OUTPUT_DIM)) * 0.5, (HIDDEN_DIM, OUTPUT_DIM)).astype(np.float32)
        self.b3 = np.zeros(OUTPUT_DIM, dtype=np.float32)
        # Output normalization scales for well-conditioned MSE loss
        self.out_scale = np.ones(OUTPUT_DIM, dtype=np.float32)
        self.out_scale[:POSE_DIM] = 10.0  # accel ~[-40, 40] -> ~[-4, 4]
        self.out_scale[POSE_DIM] = 2.0    # dPhase
        self.out_scale[POSE_DIM + 1:] = 0.5

    def params(self) -> list[np.ndarray]:
        return [self.W1, self.b1, self.Wg, self.bg, self.Wb, self.bb, self.W2, self.b2, self.W3, self.b3]

    def forward(self, X: np.ndarray) -> tuple[np.ndarray, dict[str, np.ndarray]]:
        # X: (N, 104)
        p_feat = X[:, POSE_DIM * 2:POSE_DIM * 2 + PHASE_FEAT_DIM]
        z1 = X @ self.W1 + self.b1
        h1 = np.tanh(z1)
        gamma = np.tanh(p_feat @ self.Wg) + self.bg  # centered around 1
        beta = p_feat @ self.Wb + self.bb
        h1_mod = h1 * gamma + beta
        z2 = h1_mod @ self.W2 + self.b2
        h2 = np.tanh(z2) + h1  # residual skip
        y_norm = h2 @ self.W3 + self.b3
        cache = {"X": X, "p_feat": p_feat, "h1": h1, "gamma": gamma, "h1_mod": h1_mod, "h2": h2, "z2": z2}
        return y_norm, cache

    def predict(self, X: np.ndarray) -> np.ndarray:
        y_norm, _ = self.forward(X)
        return y_norm * self.out_scale

    def backward(self, dY_norm: np.ndarray, cache: dict[str, np.ndarray]) -> list[np.ndarray]:
        N = dY_norm.shape[0]
        invN = 1.0 / max(N, 1)
        dW3 = (cache["h2"].T @ dY_norm) * invN
        db3 = np.mean(dY_norm, axis=0)
        dh2 = dY_norm @ self.W3.T
        dz2 = dh2 * (1.0 - np.tanh(cache["z2"]) ** 2)
        dW2 = (cache["h1_mod"].T @ dz2) * invN
        db2 = np.mean(dz2, axis=0)
        dh1_mod = dz2 @ self.W2.T
        d_gamma = dh1_mod * cache["h1"]
        d_beta = dh1_mod
        dWg = (cache["p_feat"].T @ (d_gamma * (1.0 - (cache["gamma"] - self.bg) ** 2))) * invN
        dbg = np.mean(d_gamma, axis=0)
        dWb = (cache["p_feat"].T @ d_beta) * invN
        dbb = np.mean(d_beta, axis=0)
        dh1 = dh1_mod * cache["gamma"] + dh2
        dz1 = dh1 * (1.0 - cache["h1"] ** 2)
        dW1 = (cache["X"].T @ dz1) * invN
        db1 = np.mean(dz1, axis=0)
        return [dW1, db1, dWg, dbg, dWb, dbb, dW2, db2, dW3, db3]

    def export_json(self) -> dict[str, Any]:
        def enc(arr: np.ndarray) -> list[float]:
            return [round(float(v), 5) for v in arr.reshape(-1)]
        return {
            "version": 1,
            "arch": "phase_film_resmlp",
            "inputDim": INPUT_DIM,
            "hiddenDim": HIDDEN_DIM,
            "outputDim": OUTPUT_DIM,
            "poseDim": POSE_DIM,
            "intentDim": INTENT_DIM,
            "phaseFeatDim": PHASE_FEAT_DIM,
            "targetDim": TARGET_DIM,
            "baseOmega": round(BASE_OMEGA, 5),
            "W1": enc(self.W1),
            "b1": enc(self.b1),
            "Wg": enc(self.Wg),
            "bg": enc(self.bg),
            "Wb": enc(self.Wb),
            "bb": enc(self.bb),
            "W2": enc(self.W2),
            "b2": enc(self.b2),
            "W3": enc(self.W3),
            "b3": enc(self.b3),
            "outScale": enc(self.out_scale),
        }


def sample_random_intent(rng: np.random.Generator) -> np.ndarray:
    w = np.zeros(len(SKILL_NAMES), dtype=np.float32)
    mode = rng.random()
    if mode < 0.55:
        # Pure single skill
        idx = int(rng.integers(0, len(SKILL_NAMES)))
        w[idx] = 1.0
    elif mode < 0.88:
        # Smooth blend of 2 skills
        i1, i2 = rng.choice(len(SKILL_NAMES), size=2, replace=False)
        a = float(rng.uniform(0.25, 0.75))
        w[i1] = a
        w[i2] = 1.0 - a
    else:
        # Blend of 3 skills
        idxs = rng.choice(len(SKILL_NAMES), size=3, replace=False)
        raw = rng.uniform(0.1, 1.0, size=3).astype(np.float32)
        raw /= raw.sum()
        w[idxs] = raw
    dx = float(rng.uniform(-1.0, 1.0))
    dy = float(rng.uniform(-0.5, 0.5))
    dz = float(rng.uniform(-0.8, 0.9))
    return make_intent_vector(w, dx, dy, dz, rng=rng)


def generate_dataset(n_samples: int, seed: int = 123, model: FilmMLP | None = None,
                     dagger_prob: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """Generate DAgger-style state/action pairs including perturbed off-manifold states."""
    rng = np.random.default_rng(seed)
    X = np.empty((n_samples, INPUT_DIM), dtype=np.float32)
    Y = np.empty((n_samples, OUTPUT_DIM), dtype=np.float32)

    q = np.zeros(POSE_DIM, dtype=np.float32)
    v = np.zeros(POSE_DIM, dtype=np.float32)
    phase = 0.0
    z = sample_random_intent(rng)
    rel_x, rel_y, rel_z = float(rng.uniform(-1.0, 1.0)), 0.0, float(rng.uniform(-0.6, 0.8))

    for i in range(n_samples):
        # Reset or switch intent mid-motion to simulate arbitrary interruption
        if i % 90 == 0:
            q[:] = rng.normal(0.0, 0.14, size=POSE_DIM).astype(np.float32)
            q[22:30] = np.clip(0.25 + q[22:30], 0.0, 1.0)
            v[:] = rng.normal(0.0, 0.28, size=POSE_DIM).astype(np.float32)
            phase = float(rng.uniform(0.0, 2.0 * math.pi))
        if i % 35 == 0:
            z = sample_random_intent(rng)
            rel_x = float(rng.uniform(-1.1, 1.1))
            rel_y = float(rng.uniform(-0.45, 0.45))
            rel_z = float(rng.uniform(-0.85, 0.95))

        # Scheduled-sampling perturbation so the policy recovers cleanly from any drift
        q_obs = q + rng.normal(0.0, 0.04, size=POSE_DIM).astype(np.float32)
        v_obs = v + rng.normal(0.0, 0.08, size=POSE_DIM).astype(np.float32)
        q_obs[22:30] = np.clip(q_obs[22:30], 0.0, 1.0)

        xi = build_input(q_obs, v_obs, phase, z, rel_x, rel_y, rel_z)
        yi = teacher_output(q_obs, v_obs, phase, z, rel_x, rel_y, rel_z)
        X[i] = xi
        Y[i] = yi

        # Step simulator forward using teacher or policy (DAgger roll-in)
        if model is not None and dagger_prob > 0.0 and rng.random() < dagger_prob:
            pred = model.predict(xi[None, :])[0]
            accel, d_phase, rvx, rvz = pred[:POSE_DIM], float(pred[POSE_DIM]), float(pred[POSE_DIM + 1]), float(pred[POSE_DIM + 2])
        else:
            accel, d_phase, rvx, rvz = yi[:POSE_DIM], float(yi[POSE_DIM]), float(yi[POSE_DIM + 1]), float(yi[POSE_DIM + 2])

        v = np.clip(v + accel * DT, -6.0, 6.0)
        q = q + v * DT
        q[22:30] = np.clip(q[22:30], 0.0, 1.0)
        q[0] = 0.0
        q[1] = 0.0
        phase = (phase + (BASE_OMEGA + d_phase) * DT) % (2.0 * math.pi)
        rel_x -= rvx * DT
        rel_z -= rvz * DT

    return X, Y


def evaluate_vs_spring_baseline(model: FilmMLP) -> dict[str, float]:
    """Compare closed-loop rollout RMSE against a critically damped spring baseline
    on held-out unseen bilingual skill mixes and aggressive mid-motion reversals."""
    rng = np.random.default_rng(9999)
    n_episodes = 16
    ep_len = 180  # 3 seconds each at 60Hz

    nn_sq_err = 0.0
    sp_sq_err = 0.0
    nn_vel_sq_err = 0.0
    sp_vel_sq_err = 0.0
    count = 0

    # Critically damped spring toward static (phase=0) target pose
    wn = 8.0
    spring_k = wn * wn
    spring_d = 2.0 * wn

    nn_times = []
    sp_times = []

    for ep in range(n_episodes):
        q_t = np.zeros(POSE_DIM, dtype=np.float32)
        v_t = np.zeros(POSE_DIM, dtype=np.float32)
        q_n = np.zeros(POSE_DIM, dtype=np.float32)
        v_n = np.zeros(POSE_DIM, dtype=np.float32)
        q_s = np.zeros(POSE_DIM, dtype=np.float32)
        v_s = np.zeros(POSE_DIM, dtype=np.float32)
        phase_t = float(rng.uniform(0.0, 2.0 * math.pi))
        phase_n = phase_t

        # Unseen random 2-skill blend switching mid-episode with reversed target
        z_a = sample_random_intent(rng)
        z_b = sample_random_intent(rng)
        rel_a = (float(rng.uniform(-0.9, 0.9)), 0.0, float(rng.uniform(-0.6, 0.7)))
        rel_b = (-rel_a[0], 0.0, -rel_a[2])

        for t in range(ep_len):
            z = z_a if t < 90 else z_b
            rx, ry, rz = rel_a if t < 90 else rel_b
            q_star_t, dp_t, _, _ = teacher_target_pose(z, phase_t, rx, ry, rz)
            a_t = np.clip(KP * (q_star_t - q_t) - KD * v_t, -40.0, 40.0)
            v_t = np.clip(v_t + a_t * DT, -6.0, 6.0)
            q_t = q_t + v_t * DT
            q_t[22:30] = np.clip(q_t[22:30], 0.0, 1.0)
            phase_t = (phase_t + (BASE_OMEGA + dp_t) * DT) % (2.0 * math.pi)

            t0 = time.perf_counter()
            x_n = build_input(q_n, v_n, phase_n, z, rx, ry, rz)
            pred = model.predict(x_n[None, :])[0]
            t1 = time.perf_counter()
            nn_times.append((t1 - t0) * 1000.0)

            v_n = np.clip(v_n + pred[:POSE_DIM] * DT, -6.0, 6.0)
            q_n = q_n + v_n * DT
            q_n[22:30] = np.clip(q_n[22:30], 0.0, 1.0)
            phase_n = (phase_n + (BASE_OMEGA + float(pred[POSE_DIM])) * DT) % (2.0 * math.pi)

            t2 = time.perf_counter()
            q_static, _, _, _ = teacher_target_pose(z, 0.0, rx, ry, rz)
            a_s = np.clip(spring_k * (q_static - q_s) - spring_d * v_s, -40.0, 40.0)
            v_s = np.clip(v_s + a_s * DT, -6.0, 6.0)
            q_s = q_s + v_s * DT
            q_s[22:30] = np.clip(q_s[22:30], 0.0, 1.0)
            t3 = time.perf_counter()
            sp_times.append((t3 - t2) * 1000.0)

            # Compare dynamic joints [2..29]
            nn_sq_err += float(np.mean((q_n[2:] - q_t[2:]) ** 2))
            sp_sq_err += float(np.mean((q_s[2:] - q_t[2:]) ** 2))
            nn_vel_sq_err += float(np.mean((v_n[2:] - v_t[2:]) ** 2))
            sp_vel_sq_err += float(np.mean((v_s[2:] - v_t[2:]) ** 2))
            count += 1

    return {
        "policy_pose_rmse": round(math.sqrt(nn_sq_err / count), 5),
        "spring_baseline_pose_rmse": round(math.sqrt(sp_sq_err / count), 5),
        "policy_vel_rmse": round(math.sqrt(nn_vel_sq_err / count), 5),
        "spring_baseline_vel_rmse": round(math.sqrt(sp_vel_sq_err / count), 5),
        "python_policy_step_ms": round(float(np.mean(nn_times)), 4),
        "python_spring_step_ms": round(float(np.mean(sp_times)), 4),
    }


def train(out_path: Path, epochs: int = 45, samples: int = 18000, batch_size: int = 256, seed: int = 42) -> dict[str, Any]:
    if not HAS_NUMPY:
        print("Error: numpy is required for offline training (not installed).", file=sys.stderr)
        sys.exit(2)

    t_start = time.perf_counter()
    model = FilmMLP(seed=seed)
    params = model.params()
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    step = 0
    rng = np.random.default_rng(seed)

    # Round 0: pure teacher + perturbed states
    X, Y = generate_dataset(samples, seed=seed + 1, model=None, dagger_prob=0.0)
    Y_norm = Y / model.out_scale

    for epoch in range(1, epochs + 1):
        # DAgger rounds refresh part of the dataset using policy roll-ins
        if epoch in (16, 30):
            dagger_prob = 0.45 if epoch == 16 else 0.75
            X_d, Y_d = generate_dataset(samples // 2, seed=seed + epoch * 17, model=model, dagger_prob=dagger_prob)
            X = np.concatenate([X[samples // 2:], X_d], axis=0)
            Y = np.concatenate([Y[samples // 2:], Y_d], axis=0)
            Y_norm = Y / model.out_scale

        lr = 4e-3 * (0.5 * (1.0 + math.cos(math.pi * (epoch - 1) / epochs))) + 2e-4
        perm = rng.permutation(len(X))
        epoch_loss = 0.0
        n_batches = 0

        for start in range(0, len(X), batch_size):
            idx = perm[start:start + batch_size]
            xb = X[idx]
            yb = Y_norm[idx]
            pred, cache = model.forward(xb)
            diff = pred - yb
            epoch_loss += float(np.mean(diff * diff))
            n_batches += 1
            grads = model.backward(2.0 * diff, cache)
            step += 1
            b1_corr = 1.0 - beta1 ** step
            b2_corr = 1.0 - beta2 ** step
            for j, (p, g) in enumerate(zip(params, grads)):
                g = np.clip(g, -5.0, 5.0)
                m[j] = beta1 * m[j] + (1.0 - beta1) * g
                v[j] = beta2 * v[j] + (1.0 - beta2) * (g * g)
                m_hat = m[j] / b1_corr
                v_hat = v[j] / b2_corr
                p -= lr * m_hat / (np.sqrt(v_hat) + eps)

        if epoch == 1 or epoch % 10 == 0 or epoch == epochs:
            print(f"[epoch {epoch:02d}/{epochs}] lr={lr:.5f} train_mse={epoch_loss / n_batches:.5f}")

    metrics = evaluate_vs_spring_baseline(model)
    elapsed = time.perf_counter() - t_start
    metrics["train_seconds"] = round(elapsed, 2)
    metrics["samples"] = samples
    metrics["epochs"] = epochs

    payload = model.export_json()
    payload["metrics"] = metrics
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"Exported {out_path} ({size_kb:.1f} KB)")
    print(json.dumps(metrics, indent=2))
    return metrics


def main() -> None:
    default_out = Path(__file__).resolve().parents[2] / "packages" / "motion-engine" / "weights.json"
    parser = argparse.ArgumentParser(description="Train Aqua's lightweight Phase-Conditioned FiLM motion policy.")
    parser.add_argument("--out", type=Path, default=default_out, help="Output JSON weights path")
    parser.add_argument("--epochs", type=int, default=45, help="Training epochs")
    parser.add_argument("--samples", type=int, default=18000, help="Dataset samples")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    args = parser.parse_args()
    train(args.out, epochs=args.epochs, samples=args.samples, seed=args.seed)


if __name__ == "__main__":
    main()
