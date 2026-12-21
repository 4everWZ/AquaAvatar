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

Run with the locked tool environment (NumPy only).

```bash
uv run --project tools/motion-train --locked python -B tools/motion-train/train_policy.py --epochs 45 --samples 18000
```

Exports generated body weights to `.local/models/body-policy.json` (pass `--out <path>` to write elsewhere) and prints closed-loop RMSE & step latency compared against a critically damped spring baseline on held-out unseen skill mixes and mid-episode target reversals.

## Latest Benchmark (seed=42, 45 epochs, 18k samples)

| Metric | Phase-FiLM MLP Policy | Critically Damped Spring Baseline |
|---|---|---|
| Held-out Pose RMSE | `0.02306` | `0.06805` |
| Held-out Velocity RMSE | `0.12541` | `0.48231` |
| Weight File Size | `78.0 KB` | — |
| Train Time (CPU) | `7.15 s` | — |

## Locomotion network

Train and validate the local navigation policy separately.

```powershell
$env:OPENBLAS_NUM_THREADS = '1'
uv run --project tools/motion-train --locked python -B tools/motion-train/train_navigation.py
node tools/motion-train/evaluate_navigation.mjs
```

The trainer learns a 18→32→32→10 MLP using randomized relative positions, orientations, velocities, contact states, phase and intent descriptors. Its predictions drive horizontal progress and steering, vertical locomotion, yaw rate, phase rate, stride threshold, swing time, swing lift, swim tuck and running flight overlap. Acceleration limits, a distance-dependent braking envelope, stance locking, foot IK, gravity during running flight and tail physics constrain these predictions. Goal updates preserve the current pose and velocity.

The trained artifact is `.local/models/navigation-policy.json`. Keep generated weights local and inject its parsed contents using `createMotionEngine({ navigationWeights })`. A clean checkout preserves the existing destination controller, identified by `engine.metadata.navigation.source === 'fallback'`. With local weights the source is `'neural'`. Navigation frames expose commands and their source through `frame.navigation`. The evaluator also exercises `navigationPolicyEnabled: false` to ablate navigation predictions while retaining the body policy and constraints.

### Recorded navigation check

Seed 519, 32,000 synthetic training observations, 8,192 independent held-out observations, 65 epochs. Held-out RMSE measured 0.01024 m/s progress, 0.00212 m/s lateral speed, 0.00495 m/s vertical speed, 0.05740 rad/s yaw rate, 0.27319 rad/s phase rate and 0.00433 s running flight overlap.

On the independent closed-loop evaluator (seed 27191):

| Measurement | Result |
|---|---:|
| Random goal episodes with two retargets each | 42/42 settled |
| Simulated ticks | 17,241 |
| Worst terminal distance / speed | 1.699 mm / 8.246 mm/s |
| Worst time to settle after retarget | 8.1 s |
| Maximum frame displacement | 16.756 mm |
| Maximum planted foot slide | 0 m |
| Maximum hip-to-planted-foot reach | 0.28926 m |
| Ground run peak speed / double-flight frames | 0.818 m/s / 22 |
| Ground walk peak speed / double-flight frames | 0.369 m/s / 0 |
| Same unseen swim target final distance, trained / ablated | 0.00000104 m / 1.09046 m |

These measurements use the simulated feet and Chibi reference proportions. They verify seeded continuous navigation, contact-state transitions and network dependence. Actual skinning, rendered contact and motion quality in both forms remain separate desktop and art acceptance work.
