# Anime-Game ("二游") Modeling Alignment Rubric

Every milestone is scored against both **hard machine-measured gates** and **pixel-level visual alignment** against the 4K structure/anatomy and 5-view detail reference sheets.

## 1. Tail Anatomy & Curvature Continuity (Hard Gate G1)

| Metric | Chibi Target | Mature Target | Hard Fail Condition (`tail_metrics.py`) |
|---|---|---|---|
| Dorsal junction max turn angle (`dorsal_junction_max_turn_deg`) | `<= 16°` | `<= 14°` | `> 20°` (indicates kink/bend at peduncle-to-fluke junction) |
| Ventral junction max turn angle (`ventral_junction_max_turn_deg`) | `<= 16°` | `<= 14°` | `> 22°` (indicates step or hoof fold) |
| Dorsal monotonicity along trailing junction (`dorsal_rebound_mm`) | `<= 2.0 mm` | `<= 2.0 mm` | `> 4.0 mm` (silhouette `> 5.6 mm`; indicates concave dent / lump before fluke) |
| Left/Right fluke span asymmetry (`span_asymmetry_ratio`) | `<= 0.03` | `<= 0.03` | `> 0.05` (indicates lopsided or yawed tail) |
| Fluke rest yaw twist (`fluke_yaw_deg`) | `<= 3.0°` | `<= 2.0°` | `> 4.5°` |
| Minimum fluke sheet thickness (`min_fluke_thickness_mm`) | `>= 1.5 mm` (interior) | `>= 1.5 mm` (interior) | `<= 0.5 mm` (inverted/collapsed sheet) |
| Dorsal/ventral anti-flip (`dorsal_flipped_faces`, `ventral_flipped_faces`, per-lobe two-sided cells) | `0` flips, `>= 2` two-sided cells/lobe | `0` flips, `>= 2` two-sided cells/lobe | Any flipped two-sided/stacked column or `< 2` verified two-sided cells on either lobe (180° or one-sided flip veto) |
| Floor contact minimum Z (`min_z_mm`) | `-0.5 .. 2.0 mm` | `-0.5 .. 2.0 mm` | `< -1.5 mm` or `> 5.0 mm` |
| Grounded lobe pads (`grounded_pads_both_sides`) | `true` (`>= 150 mm²`/side) | `true` (`>= 400 mm²`/side) | `false` (one lobe floating or entire fluke flat-chopped) |
| Central notch clearance (`notch_height_mm`) | `16 .. 42 mm` | `25 .. 68 mm` | `< 8 mm` (Chibi) / `< 12 mm` (Mature) |
| Outer tip gentle arch (`tip_left_z_mm`, `tip_right_z_mm`) | `2 .. 48 mm` (warning outside) | `2 .. 55 mm` (warning outside) | Visual review rejection if flat slab or curled vertical hook |
| Total fluke span (`fluke_span_mm`) | `575 .. 645 mm` (skirt-anchored `~610 mm`) | `690 .. 775 mm` (skirt-anchored `~732 mm`) | Outside 4K Rear 180° local-anchor morphological range |
| Ankle heel proximity (`ankle_ventral_y_mm`, `ankle_dorsal_y_mm`) | `58 .. 115 mm` / `120 .. 215 mm` (`z ∈ [0.14, 0.21]`) | `88 .. 148 mm` / `155 .. 248 mm` (`z ∈ [0.20, 0.30]`) | Too far behind calves/heels (diagonal ramp) or clipping legs |
| Compact rearward reach (`max_posterior_y_mm`) | `335 .. 398 mm` (`H`-ratio calibrated) | `410 .. 488 mm` (`H`-ratio calibrated) | Excessive trailing tail length (lizard ramp) |
| Peduncle mid width / depth & oblate `W/D` (`peduncle_mid_width_mm`, `peduncle_mid_depth_mm`, `peduncle_mid_aspect`) | `200 .. 268 mm` / `130 .. 198 mm` / `W/D >= 1.18` | `145 .. 222 mm` / `115 .. 188 mm` / `W/D >= 1.35` | Cylindrical/skinny trunk or non-oblate cross-section |
| Ankle waist width (`ankle_waist_width_mm`) | `135 .. 185 mm` | `84 .. 128 mm` | Pinched or overly thick ankle junction |
| Mid-lobe vertical thickness (`mid_lobe_thickness_mm`) | `26 .. 64 mm` | `28 .. 70 mm` | Paper-thin flat slab or bloated brick fluke |
| Fluke dorsal mid-height (`fluke_dorsal_mid_z_mm`) | `>= 66 mm` | `>= 86 mm` | Flat fluke hidden in rear view |
| Fluke planform & notch (`fluke_chord_over_span`, `fluke_notch_depth_over_chord`) | `0.23 .. 0.44` / `0.24 .. 0.60` | `0.23 .. 0.42` / `0.20 .. 0.40` | Stubby/ribbon fluke, shallow un-notched edge, or over-split V-fork (strictly follows horizontal `Structure-4K` Row 3 planform, NOT lifted-tail view) |
| Dorsal fin protrusion | `0` | `0` | Any dorsal fin (visual G3 veto) |

## 2. Rig, Spatial Integrity, Bloomers & BlendShape Contract (Hard Gate G2)

- **Tail manifoldness:** Tail mesh must have `0` non-manifold edges and `0` loose vertices.
- **Skinning integrity:** `100%` of tail vertices bound to valid deform bones in the armature; every vertex weight sum within `[0.99, 1.01]`; maximum `<= 4` deform influences per vertex (WebGL2 `JOINTS_0`/`WEIGHTS_0` limit).
- **Zero floating / interpenetrating assemblies (`g2_floating_check`):** Graph connectivity from Core body/dress/hair/tail plus direct structural-anchor seating checks on rear hair bows, ear bows, and waist bows (`<= 3.5–4.0 mm` gap limit; bows/ribbons cannot bridge hair chunks).
- **Rear hair protrusion bounds (`g2_hair_bounds`):** Rear hair `max_y <= 268 mm` aligned to 4K Side 90° pixels (prevents protruding rear hair chunks).
- **Under-skirt pumpkin bloomers & ruffled tail-hole collar (`g2_bloomer_check`):** Modeled per `structure-4k` Rows 2 & 4 with `0` loose vertices, valid UVs, `<= 4` normalized C1-blended skin weights, ruffled collar aligned to tail root (`<= 45 mm`), `tail_above_bloomer_top_mm <= 10 mm`, `0` underlying `Body` hip poke-through vertices, and `0` vertices poking through outer skirt pleats at rest OR under combined leg-stride + tail-lift dynamic stress poses.
- **Pelvic continuity:** Tail root embeds smoothly behind the hips/skirt opening with zero visible air gap in `root-side`, `root-angle`, and `root-rear`.
- **AI Care BlendShapes (exact names):**
  - `Mouth_Gulp_Open`: clean rounded open mouth, tongue stays cleanly inside lips.
  - `Cheek_Puff_Chew`: clearly visible plump bilateral cheek puff + tucked closed mouth (zero open mouth gap).
  - `Eye_Peek_Curious`: clearly widened curious gaze + gentle brow lift.
  - `Eye_Happy_Arc`: radiant closed anime crescent smiling eyes (`^ ^`), zero half-shut drowsy irises.
  - All 4 keys must have measurable vertex displacement (`max_delta_mm >= 2.5 mm` hard gate in `blender_inspect.py`, target `>= 3.0 mm`) and rest value `0.0` in saved `.blend` / exported `.glb`.

## 3. Anime-Game ("二游") Lookdev, Natural Lighting & Soft IoU Workbench (Visual Gate G3)

1. **White & Lace Purity:** Apron, headband frills, wrist cuffs, socks frills, petticoat tiers, under-skirt bloomers, and rear waist bow must read as **crisp luminous snow-white / warm ivory** with soft cool sky-periwinkle anime cel shadows — never muddy grey or heavy purple.
2. **Noise-Free Toon Harmony:** Every accessory material (especially waist bow knots and loops) must match the scene's clean anime cel/emission pipeline with zero raw Principled Monte Carlo grain.
3. **Natural Tail Lighting & Pigment Richness:** Deep royal cobalt-sapphire dorsal -> luminous azure mid-tone -> translucent sky-cyan to ice-white swept fluke tips; smooth organic pearlescent ice-white ventral belly transition (zero harsh cuff line, zero dotted spine seam). **Do NOT paint the stylized bright vertical rectangular highlight strip down the tail center seam from the 2D illustration** — rely on normal natural directional toon shading + deep-indigo Fresnel rim.
4. **Interactive HTML Calibration Workbench (Soft Scoring):** Full-body & lower-tail silhouette IoU and Red-Blue Diff maps are surfaced as non-blocking diagnostic scores in `.local/reviews/tail-<rev>/audit/workbench.html` alongside Q1 `%H` & local-anchor tables, SVG blueprints, onion-skin sliders, Structure-4K plates, and 25-part crops.
4. **Silhouette & Framing Cleanliness:**
   - **Chibi:** Zero protruding rear waist bustle wedge; plush anime double-loop waist bow + broad softly curving swallowtail ribbons; arms gently relaxed outward so cute fingers read cleanly against the skirt with zero black outline dots; Cycles RGBA transparent renders.
   - **Mature:** Graceful vertical-draping S/J-curve tail close behind the calves before sweeping horizontally along the floor; seamless warm peach-ivory shin skin right down to the navy patent Mary Jane shoe collar (zero pale ankle halo); glossy dark navy patent shoes with crisp gold round buckles; continuous thickened ahoge curve; smooth rear skirt opening without jagged corners.
5. **Deformation Stress Proof:** Under `pose-wag-L`, `pose-wag-R`, and `pose-lift` (real bone rotations on the tail chain + fluke bones), the tail bends gracefully with zero kinking, zero pinch collapse, zero 180° fluke flip, and zero severe skirt/leg tear.

## 4. Export & Runtime Verification (Hard Gate G4)

- Exported `.glb` passes `blender-export-pipelines` `check_export` re-import check (matching extents, valid materials/UVs/skin).
- Exported `.glb` passes `packages/aqua-avatar-runtime/src/runtime.test.mjs` (`parseGlb` + `computeSkinMatrices` + bounds + joint count + texture presence).
- File size remains practical for desktop/web runtime (textures capped cleanly at `<= 1024px` unless explicitly overridden).
