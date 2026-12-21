#!/usr/bin/env python3
"""Train the desktop navigation network on randomized physical observations.

Synthetic proprioception and destination samples only. The teacher supplies
locomotor commands, never a route, action clip, or target-specific trajectory.
The runtime holds its own contact and world state.
"""
from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path

import numpy as np

# Feature order must agree with navigation inference in neural_policy.mjs.
FEATURES = (
    "distance", "heading_error", "heading_cos", "local_lateral_velocity",
    "local_forward_velocity", "vertical_velocity", "yaw_velocity",
    "height", "height_error", "destination_height", "urgency",
    "energy", "speed_intent", "tail_intent", "phase_sin", "phase_cos",
    "left_planted", "right_planted",
)
OUTPUTS = (
    "progress_speed", "lateral_speed", "vertical_speed", "yaw_rate",
    "omega", "stride_trigger", "swing_duration", "step_lift", "swim_tuck",
    "flight_overlap",
)
SCALES = np.array([.8, .15, .8, 3., 12., .1, .3, .08, .08, .07], dtype=np.float32)


def dataset(n: int, seed: int) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    angle = rng.uniform(-math.pi, math.pi, n)
    distance = rng.uniform(0, 2.5, n)
    distance[:n // 4] = rng.uniform(0, .16, n // 4)
    vx, vz = rng.uniform(-.8, .8, (2, n))
    vy, yaw_v = rng.uniform(-.7, .7, n), rng.uniform(-3, 3, n)
    height, destination = rng.uniform(0, 1, (2, n))
    height[rng.random(n) < .45] = 0
    destination[rng.random(n) < .45] = 0
    urgency, energy, speed_intent, tail_intent = rng.uniform(0, 1, (4, n))
    phase = rng.uniform(-math.pi, math.pi, n)
    planted = rng.integers(0, 2, (2, n))
    x = np.column_stack((
        np.tanh(distance), angle / math.pi, np.cos(angle), vx, vz, vy,
        yaw_v / 3, height, destination - height, destination, urgency,
        energy, speed_intent, tail_intent, np.sin(phase), np.cos(phase),
        planted[0], planted[1],
    )).astype(np.float32)

    # Learn intent-conditioned acceleration toward an arbitrary goal. Distance
    # braking is enforced by the runtime's kinematic envelope; the learned
    # outputs describe available speed and foot placement demands.
    air = np.clip(np.maximum(height, destination) / .14, 0, 1)
    alignment = .18 + .82 * (1 + np.cos(angle)) / 2
    speed = (.23 + .51 * urgency + .04 * energy + .045 * speed_intent)
    swim_speed = .36 + .32 * urgency + .08 * tail_intent
    cruise = ((1 - air) * speed + air * swim_speed) * alignment
    progress = cruise * (1 - .075 * air * (1 - np.cos(phase)))
    # Steering allows a small tangent component while a turn is in progress.
    lateral = -.11 * np.sin(angle) * alignment * (1 - .55 * air) - .035 * vx
    vertical = (.38 + .31 * urgency + .03 * energy) * (1 - .055 * np.sin(phase) * air)
    yaw_rate = np.clip(angle * 4.4 - .17 * yaw_v, -3, 3)
    # Cadence and stance placement depend on actual pace, smoothly changing
    # from walking to a quick, high-knee gait. Tuck and stroke remain adaptive
    # while hovering and landing.
    actual_speed = np.minimum(.85, np.hypot(vx, vz))
    moving = np.clip(distance * 5 + actual_speed * 1.6, 0, 1)
    effort = np.clip((actual_speed - .24) / .55, 0, 1)
    omega_ground = 2.8 + moving * (2.3 + 6.1 * effort)
    omega_air = 4.0 + 3.2 * urgency + tail_intent
    omega = (1 - air) * omega_ground + air * omega_air
    stride = .055 + .015 * effort
    duration = .23 - .12 * effort
    lift = .028 + .037 * effort
    tuck = .017 + .034 * air * (.5 + .5 * np.sin(phase)) + .013 * urgency
    # Fast grounded travel can release the next foot shortly before the
    # previous swing lands. Slow walking retains at least one support.
    flight = .07 * np.clip((actual_speed - .66) / .13, 0, 1) * np.clip((urgency - .78) / .20, 0, 1) * (1 - air)
    y = np.column_stack((progress, lateral, vertical, yaw_rate, omega, stride,
                         duration, lift, tuck, flight)).astype(np.float32)
    return x, y / SCALES


def train(seed: int, epochs: int, samples: int) -> dict:
    start = time.perf_counter()
    rng = np.random.default_rng(seed)
    x, y = dataset(samples, seed + 1)
    xt, yt = dataset(8192, seed + 1001)
    h = 32
    params = [
        rng.normal(0, .23, (len(FEATURES), h)).astype(np.float32),
        np.zeros(h, dtype=np.float32),
        rng.normal(0, .19, (h, h)).astype(np.float32),
        np.zeros(h, dtype=np.float32),
        rng.normal(0, .12, (h, len(OUTPUTS))).astype(np.float32),
        np.zeros(len(OUTPUTS), dtype=np.float32),
    ]
    w1, b1, w2, b2, w3, b3 = params
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    step = 0

    for epoch in range(epochs):
        perm = rng.permutation(len(x))
        lr = .003 * (.2 + .8 * (1 + math.cos(math.pi * epoch / epochs)) / 2)
        for i in range(0, len(x), 256):
            indexes = perm[i:i + 256]
            xb, yb = x[indexes], y[indexes]
            a = np.tanh(xb @ w1 + b1)
            b = np.tanh(a @ w2 + b2)
            err = (b @ w3 + b3 - yb) * (2 / len(xb))
            dz2 = (err @ w3.T) * (1 - b * b)
            dz1 = (dz2 @ w2.T) * (1 - a * a)
            grads = [xb.T @ dz1, dz1.sum(0), a.T @ dz2, dz2.sum(0),
                     b.T @ err, err.sum(0)]
            step += 1
            for j, (p, g) in enumerate(zip(params, grads)):
                m[j] = .9 * m[j] + .1 * g
                v[j] = .999 * v[j] + .001 * g * g
                p -= lr * (m[j] / (1 - .9 ** step)) / (np.sqrt(v[j] / (1 - .999 ** step)) + 1e-8)
    predicted = np.tanh(np.tanh(xt @ w1 + b1) @ w2 + b2) @ w3 + b3
    rmse = np.sqrt(np.mean(((predicted - yt) * SCALES) ** 2, axis=0))
    metrics = {
        "seed": seed, "samples": samples, "held_out_samples": len(xt), "epochs": epochs,
        "held_out_rmse": dict(zip(OUTPUTS, [round(float(r), 6) for r in rmse])),
        "seconds": round(time.perf_counter() - start, 2),
    }
    print(json.dumps(metrics, indent=2))
    return {
        "version": 1, "architecture": "navigation_mlp", "features": FEATURES,
        "outputs": OUTPUTS, "hiddenDim": h, "outScale": SCALES.tolist(),
        **{name: [round(float(a), 6) for a in p.reshape(-1)]
           for name, p in zip(("W1", "b1", "W2", "b2", "W3", "b3"), params)},
        "metrics": metrics,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    default_out = Path(__file__).resolve().parents[2] / ".local/models/navigation-policy.json"
    parser.add_argument("--out", type=Path, default=default_out, help="Output navigation weights")
    parser.add_argument("--seed", type=int, default=519)
    parser.add_argument("--epochs", type=int, default=65)
    parser.add_argument("--samples", type=int, default=32000)
    args = parser.parse_args()
    weights = train(args.seed, args.epochs, args.samples)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(weights, separators=(",", ":")), encoding="utf-8")
