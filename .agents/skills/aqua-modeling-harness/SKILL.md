---
name: aqua-modeling-harness
description: High-standard anime-game ("二游") 3D character modeling alignment harness for Aqua Avatar (Chibi & Mature). Enforces reference-sheet alignment, C2 tail-to-fluke curvature continuity (zero kink/flip/dorsal fin), non-destructive milestone checkpoints, Blender QA/rig/export gates, multi-angle + macro + posed deformation renders, and WebGL2 runtime GLB verification.
---

# Aqua Anime-Game Modeling Alignment Harness

Use this skill whenever refining, auditing, or upgrading the 3D Blender assets and GLB exports for **Aqua Chibi** or **Aqua Mature**. Treat every change as an iterative engineering + art-direction loop backed by hard geometric gates, real multi-angle Cycles renders, deformation stress tests, and runtime GLB verification.

## Core Non-Negotiables

1. **Pure local toolchain only.** Run local Blender 5.x (`BLENDER_EXE`), local Python/uv tools, and local skills (`blender-core`, `blender-asset-qa`, `blender-character-rigging`, `blender-export-pipelines`, `blender-stylized-npr`). Never upload private artwork or `.blend` masters to external 3D generation APIs.
2. **Protect immutable source masters.** Never overwrite `.local/source-assets/blender/*`, `.local/sprite-build/q/aqua_q_master.blend`, or `.local/reviews/tail-08/*`. Always script reproducible upgrades into versioned milestones under `.local/models/<form>_milestones/` and promote passing builds to `.local/models/<form>_v1/`.
3. **Current art and poses.** Start with the [owner's artwork manifest](../../../assets/references.json): the current illustrations plus the ten-page construction atlas define the design. Use the registered 0°, 45°, 135° and 180° views for cross-view shape; render a 90° profile from the mesh. Exclude the two rejected standalone side paintings from fitting and evaluation. Use the six original full sheets for their labeled poses, cutaways and garment layers. Older art and earlier mesh receipts remain controls.
4. **Hard veto defects (instant rejection):**
   - Any **kink, concave step, sharp crease, or twin-bun hoof bulge** at the peduncle-to-fluke junction.
   - Any **180° fluke flip**, inverted dorsal/ventral normals, self-intersecting fluke sheets, or fixed rest-pose fluke yaw twist.
   - Any **dorsal fin** on the whale tail.
   - Any **missing textures**, unweighted tail vertices, `> 4` bone influences per vertex on WebGL2-exported skins, or broken AI Care BlendShapes.
   - Any **muddy grey/lilac cast on snowy-white lace/bows**, Cycles noise on `Principled` bow knots mixed into `Emission` toon scenes, or EEVEE black-dot outline artifacts on fingers.
5. **Inspect the actual claim at desktop scale.** Full-character releases include the 11 standard views, tail-junction macros, face close-up, expression sheet and posed deformation stresses. For a local change, use the views and motions that expose it, its real neighbours and an unchanged control. Before promotion, check the whole dressed character and rerun the affected interaction/contact gates.
6. **Review real movement before delivery.** A body can pass clearance tests and still look like a rigid prop. After the artist gate, observe the real ordinary zero-argument package at the owner's size, actual posture and input; an opt-in diagnostic shader or secondary-motion path is not a daily effect. Compare the complete dressed character, then the affected normal user actions. Follow the [matched reference, full-speed/slow-motion and independent review gate](references/milestone-protocol.md#motion-review-author-implementation-and-independent-sign-off) for each movement or deformation change.

## End-to-End Harness Workflow

Execute every iteration through the repository harness (`tools/art-pipeline/harness/run_harness.py`):

```powershell
# 1. Run full harness on a milestone tag (builds, inspects, renders, exports GLB, runs QA + live WebGL2 + runtime tests)
pnpm run art:harness -- --form chibi --milestone m05_polish --gpu --verify-webgl2
pnpm run art:harness -- --form mature --milestone m08_polish --gpu --verify-webgl2

# 2. Inspect generated contact sheets, macro views, AND live WebGL2 renders in `.local/models/<form>_milestones/<milestone>/renders/`
#    Compare side-by-side against the 4K structure & 5-view reference sheets using the rubric.

# 3. Iterate parameters/geometry/materials, save a new milestone (`m0N_...`), and re-run until ALL gates + visual checks pass.

# 4. Promote the verified milestone (with continuous motion clips & live WebGL2 check) to canonical v1 outputs and current review folder
pnpm run art:harness -- --form chibi --milestone m05_final --render-motion --verify-webgl2 --promote --review-rev 11 --gpu --run-runtime-tests
pnpm run art:harness -- --form mature --milestone m08_final --render-motion --verify-webgl2 --promote --review-rev 11 --gpu --run-runtime-tests
```

## Five Alignment Gates

| Gate | Automated Tool / Check | Failure Condition |
|---|---|---|
| **G1. Tail Curvature & Anti-Flip** | `tools/art-pipeline/harness/tail_metrics.py` | Dorsal/ventral junction kink angle exceeds threshold, concave dip above fluke, negative thickness, inverted dorsal/ventral normals, yaw asymmetry `> 4°`, floating or buried floor pads (`min_z`), missing central notch clearance |
| **G2. Mesh, Material & Rig Integrity** | `blender_inspect.py` + `blender-asset-qa` (`qa_check`) + `blender-character-rigging` (`rig_check`) | Missing images, non-manifold tail skin, unweighted tail/bow vertices, `> 4` influences/vertex, missing/zeroed AI Care shape keys (`Mouth_Gulp_Open`, `Cheek_Puff_Chew`, `Eye_Peek_Curious`, `Eye_Happy_Arc`), non-zero Basis mix, or blue tail bleed-through into the white rear waist bow (`g2_bow_clearance`) |
| **G3. Multi-Angle + Macro + Stress + Motion Renders** | Cycles GPU RGBA renders + `alignment_sheet.png` + `motion_sheet.png` | Visual discrepancy vs 4K sheets in silhouette, junction smoothness, rounded crescent fluke shape, bow shape/color, lace purity, shin-ankle seam, finger readability, expression clarity, wag/lift deformation collapse, or continuous walk/look-back motion defects |
| **G4. GLB Round-Trip & Live WebGL2 Runtime** | `blender-export-pipelines` (`check_export --require materials uv skin morphs`) + live headless Chrome/Edge WebGL2 capture (`--verify-webgl2`) + `node --test packages/aqua-avatar-runtime/src/runtime.test.mjs` | Broken GLB structure, black UV bake seams, dropped alpha cutouts, ghost GN-deleted geometry, stray `COLOR_0` tinting, joint clamping (`> MAX_SKIN_JOINTS`), empty WebGL2 render, or `computeSkinMatrices` NaN |
| **G5. 25-Item Figure Audit** | `tools/art-pipeline/blender/art_review.py` & `figure_review.py` | Schema violation or unresolved visual defect in `evaluations/results/figure-<rev>/{chibi,mature}.json` |

## Verify the runtime handoff

For a rig, export, or renderer change, follow the [desktop handoff](../aqua-desktop-continuity/SKILL.md) through the actual shipped GLB. Start from the existing roadmap and the actual reusable upstream/author source; inspect the source working file and generated model rather than grading an older v1 asset. If the shipped mesh is a derivative of that file, reconstruct or import the derivative into an editable same-source author milestone and use the existing harness `--inspect-existing`; an unregistered old file cannot certify it. Geometry, skin/semantic garment layers, material and the ordinary renderer each have their own owner; document the concrete mismatch before choosing a different author method, and do not substitute repeated isolated numeric patches for a coherent sculpt/rig/deformation iteration. Check each form's bind-space axes and mirrored joints with the same nonzero motion inputs. Compare world-space hips, knees and ankles, then inspect the skinned result in the active WebView and sibling renderer. A correct rest pose can hide lateral leg splay during ordinary flexion. If the static asset is sound, isolate retargeting and skinning before changing geometry. Track provisional assets separately from accepted art.

For a dressed seated pose, keep a source key on the real rig with its original shoes, seat and outfit. Register the selected skinned mesh and packed textures after reopening the editable Blender file. Compare the original and the edit without labels at desktop size from the front, three-quarter and side: flag a hand that hovers as if it held a missing prop, even when its palm no longer crosses the apron. Track exposed palm, cuff and garment separately. Carry forearm roll and wrist orientation along with the wrist position and elbow plane when retargeting; the same joint centres can give the sleeve a different shape. Verify the selected pose entering, leaving and yielding to reading in the runtime. The [Q seated garment review](../../../evaluations/results/figure-review.md#把-q-围裙接入任意动作) has a reproducible example.

For the whale tail, trace the pelvis, shaft, fork and both blades in the same sequence. Compare a relaxed standing arc with a horizontal extension, lift, reversal, approach around a reachable point and release. Check the side silhouette during extension for a baked heel, a crease, a pinched belly or a hinge that stays fixed at ankle height. Measure per-segment turning angles, the skinned surface and blade normals. The long bone axis often twists the tail instead of bending it. Compare a small equal-angle probe on the two axes before reweighting. Exercise the actual package with `--verify-poses` and check the canvas edges. Keep failed images local.

## Companion References

- Local open-weight image-to-3D workflow: [actual ComfyUI graph, measured Mature tail retopology and deformation checks](references/image-to-rigged-aqua.md)

- Detailed quantitative thresholds and anime-game ("二游") visual criteria: [references/alignment-rubric.md](references/alignment-rubric.md)
- Non-destructive milestone storage, promotion, and rollback protocol: [references/milestone-protocol.md](references/milestone-protocol.md)
- Repository art specifications: `docs/requirements.md` (A1–A5), `docs/mature-art.md`, `tools/art-pipeline/figure-review.md`
- Upstream Blender specialist skills: `blender-core`, `blender-asset-qa`, `blender-character-rigging`, `blender-export-pipelines`, `blender-stylized-npr`, `lida-avatar-workflow`
