# Motion Policy Offline Trainer (`tools/motion-train`)

Offline trainer for Aqua's real-time Phase-Conditioned FiLM Residual MLP motion controller consumed by `packages/motion-engine/neural_policy.mjs`.

## Architecture

- **Input (`104-D`)**: current pose `q[30]`, scaled velocity `v[30] * 0.25`, continuous phase features `[sin(φ), cos(φ), sin(2φ), cos(2φ)]`, 36-D bilingual intent embedding `z_intent`, and relative spatial target `[relX, relY, relZ, tanh(dist)]`.
- **Network (`~9.5k` params, `<85 KB` JSON)**:
  - Layer 1: `Linear(104 -> 48) -> tanh`
  - Phase FiLM modulation: `h1 * (tanh(p @ Wg) + bg) + (p @ Wb + bb)`
  - Layer 2 (residual): `tanh(h1_mod @ W2 + b2) + h1`
  - Output head: `Linear(48 -> 33)` producing joint accelerations `accel[30]`, phase rate offset `dPhase`, and horizontal root velocity `(rootVelX, rootVelZ)`.
- **Training**: Synthetic analytical teacher covering all 10 skills (`idle`, `walk`, `sneak_peek`, `look_interrupt`, `anticipate_feed`, `gulp_swallow`, `spit_undo`, `read`, `happy`, `sleep`), smooth multi-skill blends, spatial targets, and random mid-motion interruptions. Uses **DAgger-style scheduled sampling** (policy roll-ins at epochs 16 & 30 with state perturbations) so the controller recovers stably from arbitrary off-manifold states without pose resets.

## Usage

Requires Python 3.10+ with `numpy` (no `torch`/`scipy` needed).

```bash
python tools/motion-train/train_policy.py --epochs 45 --samples 18000
```

Exports weights directly to `packages/motion-engine/weights.json` (pass `--out <path>` to write elsewhere) and prints closed-loop RMSE & step latency compared against a critically damped spring baseline on held-out unseen skill mixes and mid-episode target reversals.

## Latest Benchmark (seed=42, 45 epochs, 18k samples)

| Metric | Phase-FiLM MLP Policy | Critically Damped Spring Baseline |
|---|---|---|
| Held-out Pose RMSE | `0.02306` | `0.06805` |
| Held-out Velocity RMSE | `0.12541` | `0.48231` |
| Weight File Size | `78.0 KB` | — |
| Train Time (CPU) | `7.15 s` | — |
