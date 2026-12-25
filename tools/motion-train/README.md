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

## Refit the source-conditioned grounded motion prior

The optional contact-phase prior admits a real footstep against the current target and low-dimensional anatomical residuals fitted from observed motion. Its compact 41-column output covers torso rotation vectors, chest-relative shoulder/arm directions, knee flexion directions and pelvis height/lateral residual. Runtime calibration maps these columns onto the actual Q or Mature skeleton and physical soles; the compact .mjs coefficients are not an animation clip or a motion database.

The local-input-only CPU fitter, fit_contact_phase.py, accepts the Hahne-converted CMU 82_11 normal walk (696 BVH frames) and 82_14 stop sample (908 BVH frames), both at 120Hz, excludes the converter's leading synthetic T-pose, reflects the actual anatomical left/right chart, aligns the measured endpoint, and infers low/slow toe, ankle and virtual-heel support. Five genuine steady swing segments (210 sampled poses at about 60Hz) provide a Fourier contact-phase fit; the measured initial heading progression supplies the turn fit. Constrained monotonic swing path and positive vertical curve are solved from actual measured foot paths. 82_14 contributes a separate measured quiet-decay time scale, not a stitched clip. The fit report also includes the real source Hips/LowerBack/Spine/Spine1/Neck1 trunk-arc fractions for Mature's different topology. Source contact labels are proxies rather than measured forces.

With Python 3.11+ and NumPy 2.4.4 / SciPy 1.17.1 (the actual CPU reconstruction environment), provide your own local copies and choose a new output different from the accepted runtime file (the fitter refuses existing files and creates its result exclusively):

    python -B tools/motion-train/fit_contact_phase.py --walk /path/to/82_11.bvh --stop /path/to/82_14.bvh --out /path/to/rebuilt-contact-phase.mjs --verify-against packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs

The existing synthetic trainer remains NumPy-only; in a standalone environment, install those NumPy/SciPy versions separately if needed. The fitter makes no network requests, rejects malformed or incompatible BVH input before creating output, and writes only the compact coefficient module and emits a JSON fit/provenance/verification summary to stdout; intermediate actor samples remain in memory. The optional reference gate compares the physical arc/stride/stop curves and actual decoded phase/turn directions on 1,001 coordinates. Original accepted coefficients remain frozen until independent revalidation. Direct raw-BVH reconstruction gives identical physical curve constants and neutral arm directions; the historical fit's stored heading chart differed by <0.000485 rad, so direct reconstruction has non-bit-identical higher-order coefficients (max 0.003245). The maximum decoded coordinate differences in the actual reconstruction are 0.000172 for steady swing and 0.001433 for turn (mixed normalized direction/rotation columns). The reference gate rejects decoded differences >=0.002, not arbitrary byte-format changes. This one-actor fit and within-capture leave-swing diagnostics do not establish generalization. Native route/appearance/resource acceptance remains in the existing evaluations.

**Source and acknowledgement.** The CMU Graphics Lab Motion Capture Database, [82_11](https://mocap.cs.cmu.edu/search.php?subjectnumber=82&trinum=11) and [82_14](https://mocap.cs.cmu.edu/search.php?subjectnumber=82&trinum=14), mocap.cs.cmu.edu, was supported by NSF grant EIA-0196217. Use the applicable [CMU data terms](https://mocap.cs.cmu.edu/faqs.php); data can be copied/modified and used in research or products, but may not be sold as motion-capture data. The [Bruce Hahne BVH conversion README](https://github.com/una-dinosauria/cmu-mocap/blob/master/READMEFIRST.txt#L150-L162) records the converter's lack of additional restrictions and the acknowledgement. The two compatible converted inputs are [82_11.bvh](https://github.com/una-dinosauria/cmu-mocap/blob/master/data/082/82_11.bvh) and [82_14.bvh](https://github.com/una-dinosauria/cmu-mocap/blob/master/data/082/82_14.bvh). No raw captures, downloaded source libraries, or source-frame replays are included in this repository.

### Broader motion-source holdout (E1, offline)

The [converted source archive](https://github.com/una-dinosauria/cmu-mocap/tree/09a07f54f3bbb58797325f009282d0b2048a2871/data) supplied 23 local BVH entries from ten session IDs; 91/105 each contain two identical files. Removing those duplicates and each converter calibration pose left 21 takes and 31,113 actual motion frames. The existing low/slow shoe proxy selected 308 swings. Use the original CMU attribution and converter terms above; no source motions are included in this repository. Optional NumPy/SciPy CPU commands:

```sh
python tools/motion-train/review_biped_sources.py --sources SELECTED_FILES... --out NEW-coverage.json
python tools/motion-train/fit_biped_curve_coverage.py --coverage NEW-coverage.json --directory LOCAL_BVH_DIR --baseline packages/aqua-avatar-runtime/src/contact_phase_coefficients.mjs --out NEW-curves.json
node tools/motion-train/evaluate_biped_curve_mature.mjs --curves NEW-curves.json --out NEW-Mature-fk.json
```

The six fitted parameters change the horizontal and vertical swing-foot curves only. Fit 33 eligible swings with source-session balancing; reserve 92 ordinary and 72 baby-style swings from other groups. Another 111 had tiny lift or large turn angles and were excluded from the curve fit. On ordinary held-out trajectories, horizontal/vertical normalized RMSE improved from 0.07187/0.26109 to 0.04412/0.22645. On the independent baby-style subset horizontal improved from 0.05695 to 0.04914 but vertical worsened from 0.20058 to 0.20130. Keep the Q prior unchanged. On the actual Mature r18 rig, injecting only the candidate swing curves produced 7/11/11 steps on straight-stop and two retargeted routes with the same arrival ticks and zero unsupported frames or shoe penetration. Turn-time material slide remains (about 4.3–4.5 mm p95 in double stance). The actual rounded Mature model then replayed the same turn and stop in WebGL2, with the same body, root and arm inputs. Independent review of the 400 px front-oblique and side clips (5.87 s each) found small changes in swing-foot height and phase but no consistently more natural step. Both forms retain the original curves.

## Offline motion acquisition (E0)

Motion observation is an offline data boundary. It does not replace the current continuous controller or the actual GLB retarget/constraint pipeline. The NumPy-only [acquisition adapter](motion_acquisition.py) accepts two types of source and writes a new private observation file:

- **Video:** decoded frame PTS from FFprobe, hand-registered semantic observations and visibility, per-interval event brackets, optional CPU normalized cross-correlation (NCC) patch tracking. Input labels carry dimensions, frame count, character/action, camera and provenance, plus `tracks` with `kind`, `patchTrack` and ordered anchors `{frame, xy: [x,y] | null, confidence}`, and `events` with `{event, frames: [start,end], evidence}`. Coordinates are original-image pixels; unobserved rows remain null, with an explicit `visibility: "occluded" | "out-of-frame"` anchor distinguished from unknown or unannotated frames. Forward/backward patch and two-anchor consistency must both pass; never fill rejected spans. Explicit camera/scale information is not invented. The CPU tracker has a 128 MiB decoded-gray-frame bound; select one short continuous take.
- **Known-rig trace:** the actual review GLB's ordered nodes and parent graph, archived `daily-review-poses.json` / binary world-matrix sweep, its 864×1152 three-panel rendered video and camera receipt. The adapter derives camera height from the GLB position bounds. Form, revision, candidate, event sequence, material-press A/B condition (when present), node order and decoded PTS must agree. A matching timestamp does not prove an arbitrary re-encoded movie came from the named take; retain the original take and receipt together. Export NPZ arrays of original parent-local 4×4 matrices, semantic node IDs and original parent IDs (not a reparented skeleton), hip-relative and model-space point positions, root path/velocity, first-frame normalized tail arc and separate contact proxies. `-1` indicates unknown contact/image visibility. Projected joints are diagnostic points, not automatically visible surface markers. GLB model chart and navigation root chart stay separate so the same root is not translated twice.

Examples (local private paths; use existing Python/NumPy and FFmpeg/FFprobe, no GPU):
```sh
python -B tools/motion-train/motion_acquisition.py video --video INPUT.mp4 --labels ANNOTATIONS.json --out NEW-observations.json
python -B tools/motion-train/motion_acquisition.py rig --glb MATCHED.glb --capture daily-review-poses.json --render capture.json --video MATCHED.mp4 --out NEW-observations.npz --report NEW-report.json
pnpm run motion:test-acquisition
```

### E0a measured import and calibration, E0b tracker diagnostic

Two archived real renderer takes from source `442a97e` (organic-y research rigs, not the current daily package) each contain 461 frames at 60 Hz. Their synchronized video and actual recorded matrices match to 0.334 μs. Parent-local matrix conversion and FK round-trip max element errors are 5.6e-16 / 4.5e-16 (Q/Mature); 29/30 semantic nodes are selected from 329/331 original nodes. Real Q uses six sampled tail nodes; Mature seven; fluke branches are distinct. No foot contact observations were present in these two captures, so no foot force or planted labels are inferred. Both forms also expose an easy pairing error: the ON and OFF takes of the same material press share revision, rig, frame count and event times. The importer accepted the matched pairs and rejected both swapped pairs against their recorded response conditions.

| Offline geometric diagnostic | Q | Mature |
| --- | ---: | ---: |
| 2-view exact projected joint inverse (RMSE, mm) | <1e-8 | <1e-8 |
| Independently injected 1 px std noise, 2-view fit (RMSE / p95, mm) | 3.93 / 6.79 | 7.18 / 12.65 |
| Pixel reprojection RMSE (px) | .69 | .72 |
| Single-view missing depth deliberately rejected | 192 | 216 |

These are projection/triangulation checks on known geometry, not markerless tracking or model quality. Simultaneous calibrated two-view rays are used only for the synthetic calibration case. Actual image occlusions require recorded depth-winning material-triangle/barycentric witnesses from the renderer (see `tools/art-pipeline/direct3d/scripts/evaluated_tail_markers.mjs`); old source logic must match the capture's revision.

Two owner-authorized generated-video samples were read at actual PTS: 540×540, 124 frames (24fps, bed-prone to look-up)—the rise is bounded by 0–0.75 s; a broad mouth reopening follows 1.5–2.0 s. Tail root is occluded, and the camera later pushes in. 1280×720, 121 frames (24fps, upright Q stance shift/bow/return)—visible shoe shifts at 0–0.5 and 1–1.5 s, bow at 3–4 s, return by 4.875 s. The camera scale changes and the tail root is occluded. Neither supports a continuous metric gait or complete arbitrary-rig 3D truth. Strict NCC accepted **0/53** cuff intermediate points and **8/66** chest-jewel intermediate points; the only complete one-way Q-jewel interval had 4.47 px manual endpoint error. Preserve these failures and the sparse manual observations, not an apparently complete fabricated trajectory. No learned weights were changed. Private raw files, annotations and aggregated results remain local; scripts/tests and the aggregate evidence are sufficient here.

The same upright Q take also shows the two sides of the navy hem exchanging height relative to the visible waist seam. In the near-frontal frames at 0 and 0.5 s the screen-right hem join is higher; at 1 and 1.5 s the left is higher. At 2 s the sign is uncertain. At 0 and 1 s the signed difference, normalized by the visible skirt width and corrected for the waist slope, ranges from −0.135 to −0.102 and +0.061 to +0.127 under small shifts of the sampled seam bands. The [five original frames](../../.local/reviews/motion-acquisition/q17-cloth-screen.jpg) and [measurement ranges](../../.local/reviews/motion-acquisition/q17-cloth-screen.json) guide silhouette review; they do not separate cloth inertia from the body's motion or projection.

**Optional tracker and source registry.** Register one original take per row (path, curator-assigned correlation group, split, optional observation). Identical files and related takes cannot cross splits. The local corpus has 37 paths, 36 distinct videos and 10,863 frames; seven takes have sparse observations. Four distinct clips share all 361 original frame times and the same 960×720 frame size. New records bind the original video bytes via `sourceIdentity`; indexing rejects a different video even when all timings match. Unbound historical annotations remain explicitly marked `legacy-unbound`. Registration does not admit a clip to training.

In the seventh take, a crouched Chibi draws her forearms closer after an external hand overlaps her upper sleeve. Manual marks on the headband bow, near wrist ruff and visible shoe buckle give 26 original-image locations across nine frames. Between frames 96 and 126 (4.00–5.25 s), the ruff rises by about 50 px relative to the buckle. This supplies a gesture order, not a metric motion target: the hand is still present in frame 360, its depth is unknown and neither the release nor the ground contact is visible. [Source-bound observations](../../.local/reviews/motion-acquisition/1798006117183-observations.json).

```sh
python -B tools/motion-train/index_motion_sources.py --manifest PRIVATE_MANIFEST.json --out NEW-index.json
python -B tools/motion-train/tapir_observations.py --video INPUT.mp4 --labels LABELS.json --track brooch --code-dir LOCAL_OFFICIAL_TAPNET --checkpoint LOCAL_STANDARD_PANNING.pt --first 0 --last 36 --stride 2 --out NEW-track.json
node tools/motion-train/evaluate_acquisition_cue.mjs --observations PRIVATE-observations.json --event-start 1 --event-end 2 --out NEW-cue.json
```

[TAPIR](https://github.com/google-deepmind/tapnet/tree/ceedd60bb9f6c9f7c74796e4445aff6c6ddf7c9b) is an optional local CPU backend in an existing PyTorch environment; use the official standard panning checkpoint and its declared dependencies (`--vendor-dir` if needed). Only the first visible point seeds tracking. Two or more later reviewed anchors must agree, including available occlusion checks, before candidate pixels are admitted for 2D review. Failed, skipped and explicitly unavailable points stay missing. On two 19-frame windows at 256×256, two CPU threads, the chest jewel passed all three later manual marks (2.55–3.72 original pixels, median 3.32); the moving sleeve passed none of five: only one was predicted visible, and it missed by 18.24 px. Inference took 2.43/2.65 s (jewel/sleeve). No model, media or external runtime ships.

**From a reference event to a rig check.** The private Q reading take supplies a 2–4 s look-up and a 4–6 s return-to-book window. Replaying only that timing through the existing gaze owner on both original r18 rigs against the same no-cue scene (60 Hz) produced head turns of 26.10° / 25.43° (Q/Mature), a 50 ms onset at 1°, and return within 1° after 467 ms. The palms moved at most 1.30 / 2.00 mm relative to the no-cue run; feet, seat, root and activity weights were unchanged. The supplied 3D target is local to the test scene; the video does not establish its direction, angle or force. A separate 0.75 s head-rise reference exercises the shorter timing path.

**Sparse material observations.** For an archived `matched-material-only-press` protocol-2 take, add `--material-picks` to the `rig` command (requires the repository's Node runtime). The JSON report adds a `materialPicks` record for each depth-winning input: actual mesh/face/vertex triplet, barycentric hit, model point, camera, raw 800×800 input pixel, pose frame and event time. These hits were sampled before the step: the stimuli at ticks 48 and 133 saw the poses already captured at frames 47 and 132. Other frames and other cameras have no measured visibility label.

The two real Q/M clips and their response-OFF counterparts yielded eight matching observations across four takes (two distinct near-root/outer-leaf sites on each form, duplicated across ON/OFF). Re-evaluating those points on the actual posed mesh agreed within 0.000035 mm and reprojected to the recorded input-pixel center within 0.000013 px. These are internal geometry/readback agreement, not tracker precision. In both OFF controls the observed point was still visible while no response was applied. No contact force is inferred.

**Marker-free motion across views.** The offline WebGL renderer can pair color with actual camera and deformed material positions at 12 Hz from a 60 Hz simulation. Two viewports are fixed. The third sweeps 180°→60°→180° to test occlusion without changing the animation. It neither draws a target marker nor reads the user's desktop. With the matching local source assets and prior 60 Hz press capture in place:

```sh
node tools/art-pipeline/direct3d/scripts/render_daily_motion_review.mjs . NEW_TAKE_DIR --soft-review=chibi --source=442a97e --asset=organic-y --stimulus=local-press --response=on --output=tracks
node tools/art-pipeline/direct3d/scripts/material_depth_certificate.mjs MATCHED.glb MATCHED/daily-review-poses.json NEW_TAKE_DIR/chibi/material-observations.json NEW-depth.json
```

Use the matching form for Mature. Each 3.5 s take contains 42 decoded frames, two independently chosen barycentric sites on the same leaf, three actual view/projection matrices per frame and the crop from the 800×800 renderer into each recorded panel. A pixel is positive only when the foreground material ray wins the same rendered triangle; a neighboring triangle alone is not a positive. The depth supplement proves self-occlusion only when another front-facing opaque tail surface is measurably nearer on the continuous camera ray. Out of 252 observations per form, Q yielded **18 visible / 10 proven hidden / 224 unknown**; Mature **16 / 26 / 210**. The new draws agreed with the previously recorded 3D skin points within 0.000035 mm. The archived pilot's bottom panel followed the recorded orbit despite the original general fixed-camera footer.

**Tracker counterfactual.** On the actual Q sweep panel (864×328), frozen TAPIR had one frame-0 seed per material point. At the ten later certified visible near-root samples its RMSE was 3.51 px versus 98.29 px for a fixed screen point, but two errors (6.45 and 7.27 px) exceeded the predeclared 4.62 px limit. At the six visible outer-leaf samples it reached 2.39 px versus 21.96 px (all six within tolerance). At ten independently certified occlusions it kept reporting the outer leaf as visible eight times. **Neither whole track qualifies**; unknowns were excluded throughout, and the model was not refit. This failure establishes why visibility needs an independent witness before fitting video-derived secondary motion.

**Carrying a standing, reading character.** The ordinary owned-window drag has a [narrow private replay](../../apps/desktop-3d/src/check_held_drag_response.mjs). Run `python apps/desktop-3d/tests/bubble_geometry_host.py --package .local/deliveries/candidate-preview/Aqua.exe --test-package-editor --with-held-drag-response --system-renderer` using a matching signed package. Its [validated local receipt](../../.local/reviews/runtime/held-drag-response/carrier/actual-native.json) has two forms, each with a body grab and a same-displacement window-only control. The pointer samples are injected into the ordinary owner on a named test desktop; positions and sizes are measured from the real HWND. Each case keeps its submitted joint matrices (little-endian float32), source model identity, active morph weights, view/projection, client scale and real move-request/return times. In the measured run, 96 physical pixels projected at waist depth to 0.217 m in Q and 0.272 m in Mature. Both rendered the book, feet support and no seat. The actual body-grab recordings continue for 714/719 ms after release. The body clock is `bodyTimestampMs`; the draw start uses the WebView performance clock (named `poseTimestampMs` in the original `581b745` capture). Treat the authoring camera-plane displacement as the input to a simulation experiment: intermediate hand motion, garment forces and tail response are not observed labels. The ordinary window-only control must not excite body motion.

**Native sole and toy observations.** The [native contact importer](native_contact_observations.py) reads existing paired `walk-report.json`/`runner-result.json` directories and the `air-ball-packaged.json` receipt without rendering or loading any model. Each material witness is keyed by its original take, reported model SHA, owner model epoch, renderer mesh epoch, logical side/region and registered index. The owner epoch and renderer epoch are separate namespaces. The ordinary RAF takes require the exact draw and matched native client sample; both producer paths preserve sparse capture time, pose time and (when recorded) native QPC. Renderer-space geometry, engine root coordinates and physical client/screen pixels are distinct; projection does not establish image visibility. Only a grounded observation with explicit successful route calibration receives a signed floor distance and a ±3 mm near-floor label. A planted foot remains a separate owner flag; missing points, uncalibrated frames, force and unobserved visibility are unknown. The source capture is not uniform-fps video.

```sh
python -B tools/motion-train/native_contact_observations.py --walk PRIVATE_Q_FORWARD --walk PRIVATE_Q_REVERSE --walk PRIVATE_M_FORWARD --walk PRIVATE_M_REVERSE --air-ball PRIVATE_AIR_BALL.json --out NEW_PRIVATE_CONTACTS.json
python -B -m unittest discover -s tools/motion-train -p test_native_contact_observations.py
```

Distinct takes in the same direction can be registered; a copied report is counted only once (duplicate input is rejected). The four archived routes contribute **357 sparse snapshots, 329 calibrated ground snapshots, and 14,484 registered material observations**: 5,965 within ±3 mm, 7,385 outside, 1,134 unknown, none more than 3 mm below the floor. At settled neutral both directions agree: Q heel/forefoot closest distances about 0.16/1.75 mm; Mature registered forward patch 0.19–0.70 mm and registered rear-third patch 4.40–4.92 mm. The source keys `heel` and `forefoot` denote the bind rank within the >98%-foot-owned witness set; a later direct full-material check showed that the actual Mature heel-support cap partly uses lower-leg skin weights and was excluded. Its lowest points in the standing/reading geometry were instead about 7.68/8.34 mm from the floor. Preserve the original observations and registration labels; the importer now leaves their anatomical region explicitly unknown. See [full shoe-material and author support study](../../evaluations/results/figure-review.md#尾部选型与裙面复核). Even among nonplanted owner observations, 156 Q and 309 Mature material points are near the floor. These are material proximity observations, not measured contact forces. Four owner-placed and two self-play-after-arrival toy events have an admitted same-receipt visible hand crossing (previous distance outside, current distance inside, adequate clearance and native lease lineage). Two owner nudges, two chat cancellations and two expirations do not qualify. Missing material barycentric coordinates, model identity and exact draw in the toy records preclude tracking labels; native receipt or visibility mismatches fail closed. An actual substituted ordinary native sample and an actual toy record with removed visibility proof were rejected. The source screenshots, registration and receipts remain private.

### Next acquisition step

The isolated WebView2 capture in `0540ed8` followed **six** contacts: the two hands of each form responding to an owner-placed toy, plus one self-initiated play after each form actually walked to the toy. For all six, the native receipt, loaded model, owner epoch, submitted color draws, winning triangle and one barycentric material point were bound. In its previous draw that point was outside the sphere; in its current draw it was inside, with a visible nearby hand fragment. The two nudges, two chat interruptions and two expired offers remain noncontacts. No exact triangle-ID visibility, force or tracking labels were inferred. The earlier six receipts remain event-only. [Native source and image](../../.local/reviews/motion-acquisition/air-material-native/ordinary-0540ed8/). Import each new toy capture with `--air-ball SOURCE.json --out OBSERVATIONS.json`; omit `--walk` to avoid duplicating previous sole measurements.

Only the private host-granted `airBallCheck` retains hand-region vertices from the last admitted outside draw. Daily contact selection and physics remain unchanged. The CPU deforming-mesh control catches the old approximation reconstructing a prior triangle with its new morph; both actual r18 GLBs also exercise the snapshot path (706 / 439 eligible hand vertices). Next cover an independent source action and evaluate anchored, masked tracks rather than transferring a model confidence threshold as truth. [MoCapAnything V2](https://github.com/phongdaot/MocapAnything) is an offline comparison for arbitrary-rig video-to-BVH; test the explicit facing, separate tail segments and preserved end nodes on a known rig first. None of these trackers or their weights are bundled.

For E1, use the sparse observed event rhythm first: fit bounded per-form phase coefficients or damping/lag features to supported channels, with A=accepted frozen runtime, B=observation-driven low-dimensional prior, C=B+small residual only if supported by matched, independent held-out clips; compare D (channel ablation). Retarget recorded local orientations and actor height/velocity normalizations through the explicit rig calibration and support-owned root planner, not directly into the existing 104-D synthetic-teacher state or into `PoseFrame.tailAngles[7]`. Distinguish foot heel/forefoot material contact, perceived touch, actual force and unknown. Keep tail root/socket, skirt waist and hair/fin roots attached, fit independent free-leaf/cloth/hair/ear response outside primary pose; use channel ownership, contact/release, speed and unseen interruption tests. The fitted prior/residual remains small and continuous on the existing runtime; no per-frame animation playback, no large video model on Orin.

## Which movement comes from the body network?

Run `node tools/motion-train/evaluate_body_residual.mjs --out NEW_PRIVATE_DIRECTORY` with the local navigation weights and both r18 rigs available. Add `--traces` to save every step. Four fixed scenarios (idle, walk and reverse, read and glance, affect) compare the trained policy with a copy in which only the 22 skeletal acceleration outputs are zero. The original is repeated as a control. Both forms use the same weights, explicit targets, navigation, IK and body constraints.

| Action | Paired result on actual Q / Mature r18 rigs |
| --- | --- |
| Reverse a walking target | Peak head-direction difference: 45.18° / 45.15°. Largest palm displacement relative to the pelvis: 131 / 126 mm. Both variants followed the same root path. |
| Happy reaction | Peak palm difference: 67 / 85 mm. The event-driven tail swing remained identical. |
| Read, glance aside, return | Both variants kept their seated support and produced the side glance. During the glance the head-direction difference was at most 0.74° and the palm differences at most 5.7 / 8.6 mm. |
| Rest after settling | Head-direction differences stayed below 0.5°; palm differences stayed below 2.0 / 3.5 mm. |

The two original-weight runs at `8f61a96` matched on every node matrix in all 4,200 paired steps. Across the ablation, root trajectory, phase, navigation commands, foot nodes and seat anchor remained the same. In a blind comparison of matched 400px clothed renders, the trained version had a clearly turned head and shoulders in both walking examples; the happy examples differed most in hand placement. At the peak of one reversal the trained head pointed about 35° past the current goal, so this test establishes causal influence on posture, not which head movement looks best. Source, full traces, representative matrices and the anonymized stills are in the private study `.local/reviews/runtime/body-policy-ablation.zip`.

### Walking in different directions

The first comparison kept the original walking controller and tested a small input-only change: after the navigation network turns the pelvis, express the walking target and velocity in the pelvis frame before calling the same body network. Across the same forward task rotated to five room headings (−127°, −90°, 0°, +37°, +90°), the original Chibi's mean head angle relative to its aligned hips ranged from −31.8° to +27.8°; the candidate ranged from −6.6° to −6.0°. Mature's averages were within 0.03° of Chibi's at each heading. The candidate still anticipated three genuine turns, with mean head offsets of 20–23° while the new goal was more than 30° from the hips.

Both clothed four-second blind replays favored the original, more clearly on Chibi. After the reversal, its face and shoulders looked more in line with the ongoing walk; the alternative read as looking toward the camera. The fixed camera kept the body centered and did not show travel across the room. At 2.8 s, an independent facing estimate from the two eye-bone positions put the original about 34° off the measured travel vector versus 7° for the candidate; the original looked further left on screen. This explains why the on-screen preference and the world-space criterion can disagree. Root path, foot contacts and activity state matched across all 15 paired scenarios; moving hands differed by up to 75 mm. We kept the candidate as a negative result rather than treating compass invariance as a visual quality score. The patch, measurements, two clips, oblique views and plot are in `heading-observation/` inside the same private archive.

A second test places the existing controller, two ground targets and fixed landmarks in one room reference frame. Both models were run independently for 750 ticks from each of two starts, one translated and rotated 45°. They reached the reversed target within 2 mm at tick 527 in all four runs. Foot positions must be converted from model units before adding the engine's root translation: on consecutive planted ticks the largest motion against the same world anchor was 0.00036 mm. This measures the controller's ankle anchor, not the visible sole or the direction a viewer perceives. The two fixed views show where the original face, chest and shoes actually turn. In the translated B scene both characters looked back toward the observer while their feet and destination were to one side. In the A scene the destination was nearly straight ahead, yet the head turned persistently to the left.

Ground walking now gives the body network the live waypoint and planar velocity in the pelvis frame; navigation still controls travel in room coordinates. Replacing an unexecuted waypoint no longer leaves its earlier horizontal direction in the pose. The 60 Hz engine was rerun on both starts and both clothed rigs, including a separate timed gaze and release. During steady travel after retargeting (speed >0.12 m/s, target >0.10 m away, hips within 12° of its direction), mean face-direction error fell from 35.50–36.43° to 10.76–10.89° and chest error from 10.09–10.36° to 5.83–5.86°. The pelvis-frame change alone accounted for most of that difference. The cancelled-waypoint test separately compared two opposite first instructions erased before the first step: the corrected pair gave identical poses on both rigs; the old pair differed by up to 1.00° of head yaw. Root motion, foot-contact events and phase stayed equal to the original on all four routes. Six separate controls, including a held book, owned tail and elevated destination, matched every pose frame. Free swinging wrists changed by up to 62 mm; held-book poses did not.

Four anonymous 12.27 s WebView2 replays used the same registered goals, floor marks, camera positions, scale and original model materials. In each post-turn straight segment, the reviewer could see the corrected head and shoulders follow the actual destination. That meant a sideward head in both B trials and a more forward-facing head in both A trials. Both versions turned back to rest normally. Turn anticipation timing, pupil fixation and clothing softness did not separate the versions; the short steps and apparent sole slide are tracked separately. The baseline film, matched pairs, source and measurements are in `heading-observation/world-route/` in the existing private archive.

Use [`registerSolePatches`](../../packages/aqua-avatar-runtime/src/sole_probe.mjs) once per shoe, in bind pose, to follow the same heel and forefoot material points through each registered stance. Pass actual shoe-only `footSkinSamples`, the bind ankle-to-toe vector and a 3 mm band converted to model units. Project each returned influence list with `skinSoleWitness` and the same model-to-room transform as the avatar. A patch exists even if its heel stays raised; report its actual height above the floor separately. The [shoe regression](../../packages/aqua-avatar-runtime/src/sole_probe.test.mjs) includes both private r18 rigs when available. Three-channel results, kept separately for requested ankle, pre-IK leg motion and rendered shoe, are in [the figure review](../../evaluations/results/figure-review.md#默认膝脚方向两次落座起身转向和刹步).

### Reading and touch

Touch-triggered reading glances have a different cause. The body network predicts joint accelerations; the touched side is routed separately to the gaze solver. In seated r18 playback, we replayed a real left and right body-hit target at two additional reading phases per form. Keeping navigation and grasp IK live, we let the 22 learned skeletal accelerations run, set them to zero at touch time, or froze them at the last pre-touch value. In all three conditions the head turned toward all eight targets, crossing 1° after 50 ms of pose time and returning within 1° of the matched undisturbed trajectory 350–400 ms after release. With the side-specific tactile pulse alone and no gaze target, no head turn occurred. With the original model, the largest absolute change of either palm versus the untapped run was 1.33 mm (Q) and 0.74 mm (Mature); the seat did not move. The rendered book follows the palms, so the test also records palm motion relative to its spine. The body net can react to the subsequent posture, but it does not select this gaze target. Exact phase, cue, controls and per-side measurements are in `reading-cue/` inside the same private archive; this downstream replay does not measure pointer-to-display latency.

## Jetson Orin Nano: CPU motion loop

The two trained policies ran on an Orin Nano 8 GB using its existing GJS 1.72.4 runtime. The trial followed seven continuous stages: idle, walk, reverse, stop, sit and read, glance aside, return to the book. After 1,380 warm-up frames, 1,380 frames were paced at 60 Hz over 23.00 s. On one CPU core at low priority, the motion step took 0.351 / 0.527 / 0.689 ms (p50 / p95 / p99). Including the Chibi mapping for 41 bones and 56 expression channels, contract validation and per-frame fixture checks, p95 / p99 were 0.908 / 1.200 ms. The process used 1.20 CPU seconds (5.22% of one core) and peaked at 47.88 MiB RSS. This covers motion control and rig output; rendering the mesh and running an Omni model alongside it are separate tests.

The neural loop was measured separately from geometry processing. Using the same packaged character geometry on the same board, a second trial fed recorded input poses through the production caudal limiter, full node transforms, joint matrices and sampled foot/tail checks, with no graphics context. Chibi took 4.72 ms (idle) and 10.90 ms (seated reading) at p95; Mature took 3.82 and 6.49 ms. Over 300 Chibi ticks, two missed the next 60 Hz deadline including scheduling and checks. One pre-skin computation itself exceeded 16.67 ms, reaching 17.669 ms; neither happened on Mature. Process memory peaked at 97.90 / 82.37 MiB. Every measured full world-matrix and skin-palette checkpoint matched the full-asset Node reference. These are separate experiments; their percentiles should not be added to estimate frame rate. The board’s WebKit needs a separate display backend before the current renderer can be tested without using the owner’s desktop.

**Ground-contact cost on Windows.** The Q tail has 630 sampled ground points with 1,939 weighted joint contributions; Mature has 232 points with 698 contributions. The ground solver can evaluate them several times in one frame. It now packs those same samples once per rig in joint order, preserving double precision and the original crossing tests. In eight alternating A/B pairs on a Ryzen 7 5800H (Node 24.15), the full pre-skin path during seated reading fell from 1.106 to 0.727 ms p95 (Q) and from 0.917 to 0.729 ms (Mature); all eight pairs improved on both forms. The airborne control does not call the optimized loop and showed no consistent world-matrix benefit. Across 3,000 poses, 15,840,000 world-matrix values, 10,008,000 skin-palette values, and every sampled sole, tail and support result matched the original exactly. On the Orin Nano, seven of the eight registered runs completed. In both Chibi reading pairs, p95 fell from 9.47 to 6.68 ms and from 9.84 to 8.16 ms. The three completed pairs (two Chibi, one Mature) matched exactly on every recorded pose matrix, skin palette and contact receipt. Before the final Mature control run, CPU0 reached 17.59% busy and the preflight gate stopped the experiment. The overall eight-run comparison was not scored. Raw Windows and board runs, original resource guards and the partial-run manifest are under `binding-optimization/` in the private `orin-motion-core.zip`.

Use the tracked body weights and the local navigation weights described above. The packager copies the eight required modules and changes the JSON import syntax so the board's JavaScript engine can load the same body weights. Pass a **new** staging directory (its parent must exist). On the development machine, compare both module layouts before transferring the staged files:

```sh
node tools/motion-train/edge-portable/prepare.mjs . NEW_STAGING_DIR
node tools/motion-train/edge-portable/node-equivalence.mjs . NEW_STAGING_DIR > node-result.json
```

On the board, use an idle core, at least 1 GiB available RAM, and a private scratch directory. From the **staged** directory, set CPU0 to a different idle core if needed:

```sh
AQUA_CLK_TCK=$(getconf CLK_TCK) timeout 50s nice -n 19 taskset -c 0 gjs -m gjs-bench.mjs > gjs-result.json
```

Copy the result back and run `node tools/motion-train/edge-portable/compare-checkpoints.mjs node-result.json gjs-result.json`. Original and packaged Node output matched exactly on 2,760 paired steps, including internal state and rig output. On the actual board, all seven stage-end checkpoints and the resulting behavior matched Node within 1.12 × 10⁻¹⁶ absolute difference on the recorded numeric fields. Detailed timings, raw samples and preflight records are in the private evaluation archive `.local/reviews/runtime/orin-motion-core.zip`.

To reproduce the separate skeletal-binding trial, point the geometry packager at the **same two GLBs as the desktop build under test**. The Q source and the packaged Q with the face/hand correction have the same skeleton counts but different morph buffers. A report from one must not be compared to the other.

```sh
node tools/motion-train/edge-portable/test-binding-geometry.mjs "$PACKAGED_Q_GLB"
node tools/motion-train/edge-portable/prepare-binding.mjs . "$PACKAGED_Q_GLB" "$PACKAGED_MATURE_GLB" "$NAV_WEIGHTS" "$NEW_PRIVATE_STAGE"
```

Preparation runs both full assets and their geometry-only counterparts for 360 poses each. Only use a newly created stage with a completed `geometry-manifest.json`. It contains the local character geometry, selected runtime modules and recorded poses; keep it private. When an authorised board is idle, run `timeout 45s nice -n 19 taskset -c 0 gjs -m gjs-binding.mjs chibi > chibi-gjs.json` from the stage and repeat for `mature`. Use the board resource check first (at least 1.5 GiB available RAM and the selected core below 10% busy in this study). Back on the development machine, run `node tools/motion-train/edge-portable/compare-binding.mjs "$NEW_PRIVATE_STAGE" chibi chibi-gjs.json` and likewise for `mature`. World matrices and joint palettes at both stage endpoints must match exactly; the comparator allows floating-point rounding only for derived sole, tail and anchor data. Stage endpoints verify agreement; frame timings come from the board run itself.
