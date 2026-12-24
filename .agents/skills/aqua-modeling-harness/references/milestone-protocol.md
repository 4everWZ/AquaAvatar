# Non-Destructive Milestone & Promotion Protocol

## Directory Layout (All Untracked under `.local/`)

```text
.local/
├── source-assets/blender/          # READ-ONLY immutable sculpted masters (NEVER overwrite)
├── reviews/tail-08/                # READ-ONLY historical rejection baseline (NEVER overwrite)
├── models/
│   ├── chibi_milestones/
│   │   ├── m00_baseline/           # Baseline diagnostic snapshot before fixes
│   │   ├── m01_<tag>/              # Iteration 1: .blend, .glb, metrics.json, qa_report.json, renders/
│   │   └── m02_<tag>/              # Iteration 2: ...
│   ├── chibi_v1/
│   │   ├── aqua_chibi_v1.blend     # Promoted canonical Blender project
│   │   ├── aqua_chibi_v1.glb       # Promoted canonical WebGL2 runtime GLB
│   │   └── milestone_manifest.json # Traceability record of promoted milestone + gate summary
│   ├── mature_milestones/
│   │   ├── m00_baseline/
│   │   └── m01_<tag>/
│   └── mature_v1/
│       ├── aqua_mature_v1.blend
│       ├── aqua_mature_v1.glb
│       └── milestone_manifest.json
└── reviews/
    └── tail-<rev>/
        ├── chibi/                  # Promoted RGBA standard views + macros + stress poses + alignment_sheet.png
        └── mature/
```

## Motion review: author, implementation and independent sign-off

- **Anchor the intended movement.** The implementation owner opens the current approved art manifest and the runnable reference workflow. Record the upstream source and actual solver, rig, example or procedural step exercised. Identify what transfers to a thick whale tail and to a gathered or layered garment. Use the still atlas for proportions and construction; use an animated or physical reference for timing, trailing motion, contact and settling.
- **Reproduce the relevant reference step.** With Lida Avatar Workflow available, inspect `references/en/secondary-motion.md`, `cloth-simulation.md` and `mechanical-visual-review.md`. In the shipped scripts, `lida_spring_build.py` blends a protected root into an axis or radial grid; `lida_cloth_fit.py` fits seams and layers in a static pose; `lida_spring_check.py:chain_metrics` measures a moving tip against a point fixed to its parent. Exercise the applicable step on Aqua’s actual geometry. A loose skirt uses a pinned waist, a continuous lower proxy or radial chains with interpolated weights, and layer-relative offsets; a thick fluke needs local chord/span bending in addition to shaft travel.
- **Use an actual prior asset as a control when useful.** The [Lida r35 reference release](https://github.com/Lida-V/3DCharaMakeSkills-Lida/releases/tag/model-reference-r35) separates front/back skirt chains, sides, inner hem and collision groups. Compare this division of labor with the bones and weights that move Aqua’s exported layers. Record useful mechanisms and preserve Aqua’s own character construction and calibration.
- **Reproduce the defect before editing.** Keep one matched input for both baseline and candidate: identical mesh/art basis unless the mesh change is itself tested, camera, time step, contact, intent and amplitude. Include prolonged quiet, an asymmetric disturbance, a low-amplitude landing or release, and a turn/settle. Preserve the initial failed clip and choose a local feature on the surface that will disprove a fix.
- **Match the observation to the claim.** For a hand, compare the approved drawing and true hand/ruff at the same palm angle and apparent cuff size before assessing the normal dressed pose. Separate foreshortening, clothing occlusion and actual finger shape. Flex one real joint without moving its parent and inspect the skinned cross-section. For a suspected contact, name the two real surfaces and check the source alpha mask: a retired transparent shell can block a geometric probe without being a valid contact surface. Keep intentional physical proxies distinct. For a repeating linear/trilinear MASK texture, [the sampled-alpha auditor](../../../../tools/art-pipeline/direct3d/scripts/mask_alpha_proof.py) bounds the full triangle across all captured mip levels; keep every unresolved face.
- **Measure the posed material itself.** For a garment with corrective morphs, use `RuntimeSkin.primitive_surface` in `tools/art-pipeline/direct3d/scripts/runtime_review_skin.py` with its effective per-primitive target weights and the palette that rendered this layer. The matrices-only `project` result is a bind-shape control. Keep overlays, transient shader warps, and actual props separate unless the capture reconstructs them.
- **Inspect the actual exported, dressed avatar in motion.** The author watches uninterrupted normal speed, then side, rear-oblique and front-oblique close-ups at quarter/half speed. Use a visible floor and a body-fixed comparison where appropriate. Check that the thick shaft transmits a bend along its length, left/right flukes and their trailing edges react locally, landing compresses and releases without a tip snap, and the hem trails the pinned waist then settles. Look for hair or bows concealing the defect, camera movement imitating deformation, wrong material, clothing-to-body intersections and false support. Record exact failing times and crop/location, including any obvious failure outside the preselected metrics.
- **Pair the picture with surface measurements.** Sample centerline curvature, cross-section area/thickness, relative fluke chord/edge deflection, and hem-to-pelvis trajectories at front, rear and sides. Distinguish rotation or translation of a rigid piece from change of local shape; count contact and clipping separately. Report control inputs, reference units, frame rate and the comparison against the old output. Measure the actual render path (including any surface correctives).
- **Keep roles distinct.** The implementer is the sole integrator. A second reviewer who did not author the change watches the playable outputs plus slow-motion crops against the accepted references and records which visual defects remain. A failed author or independent check returns to the implementer for a targeted correction; re-render the same sequence and recheck the revised clip. Keep the evidence and short decision with the existing figure review. Share the result as a milestone only after the independent check has passed; changing the installed pet remains a separate owner decision.

A review row should identify: **form and clip/time → intended behavior/reference → visible observation → pass / revise / not visible → owner and next check**. An ambiguous close-up or tiny on-screen response stays unverified. The reviewer watches both forms at intended desktop scale before using magnification to diagnose them.

## Milestone Rules

1. **Always snapshot baseline (`m00_baseline`) first** when tackling a new defect class so quantitative improvements (e.g., junction kink angle `52° -> 9°`, fluke yaw `23° -> 0°`) are objectively documented.
2. **Every milestone is self-contained:** Each milestone directory preserves:
   - `aqua_<form>_<milestone>.blend` (reopenable engineering source file)
   - `aqua_<form>_<milestone>.glb` (runtime export for that milestone)
   - `metrics.json` (tail curvature, anti-flip, grounding, rig/weight, BlendShape, and GLB metrics)
   - `qa_report.json` (`blender-asset-qa` / `blender-character-rigging` / `blender-export-pipelines` results)
   - `renders/` (11 standard views + `fluke-side`, `fluke-top`, `fluke-rear-3q`, `face-closeup`, `pose-wag-L`, `pose-wag-R`, `pose-lift`, and `alignment_sheet.png`)
3. **Promotion requires visual and functional sign-off.** Run G1/G2/G4, then obtain G3 and the independent moving-image review below. Record the decision and unresolved defects in the existing figure review. Keep the candidate private while any blocking defect remains. A passing parser or collision test cannot authorize promotion.
For a color claim, freeze the GLB, pose, camera, and material path; compare the app’s actual display pixels with the selected drawing before changing pigment. Standard glTF color data stays linear. When a particular project vertex-color node is known to contain display-encoded RGB, use the registered CPU reviewer’s explicit `--display-color0-node <exact source node>` only for that node. Confirm the alpha, other objects sharing the material, and held-out views are unchanged. Keep this inspection correction separate from edits to the asset.

4. **Rollback safety:** If a later iteration regresses silhouette or deformation, revert cleanly by promoting an earlier verified milestone `.blend`/`.glb` and restoring the corresponding tracked generator commit.
5. **Git hygiene:** Keep `.local/` strictly untracked. Only commit clean source scripts, specs, `.agents/` skills, tests, and sanitized Chinese review records under `evaluations/results/`. Never commit personal absolute paths or private renders.
