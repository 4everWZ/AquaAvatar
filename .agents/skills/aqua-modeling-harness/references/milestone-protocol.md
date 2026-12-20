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

## Milestone Rules

1. **Always snapshot baseline (`m00_baseline`) first** when tackling a new defect class so quantitative improvements (e.g., junction kink angle `52° -> 9°`, fluke yaw `23° -> 0°`) are objectively documented.
2. **Every milestone is self-contained:** Each milestone directory preserves:
   - `aqua_<form>_<milestone>.blend` (reopenable engineering source file)
   - `aqua_<form>_<milestone>.glb` (runtime export for that milestone)
   - `metrics.json` (tail curvature, anti-flip, grounding, rig/weight, BlendShape, and GLB metrics)
   - `qa_report.json` (`blender-asset-qa` / `blender-character-rigging` / `blender-export-pipelines` results)
   - `renders/` (11 standard views + `fluke-side`, `fluke-top`, `fluke-rear-3q`, `face-closeup`, `pose-wag-L`, `pose-wag-R`, `pose-lift`, and `alignment_sheet.png`)
3. **Never promote a failing milestone.** Promotion (`--promote`) is blocked unless Gates G1, G2, and G4 pass cleanly. Visual sign-off (G3) is then recorded honestly in `evaluations/results/figure-<rev>/{chibi,mature}.json` (validated via `art_review.validate()`).
4. **Rollback safety:** If a later iteration regresses silhouette or deformation, revert cleanly by promoting an earlier verified milestone `.blend`/`.glb` and restoring the corresponding tracked generator commit.
5. **Git hygiene:** Keep `.local/` strictly untracked. Only commit clean source scripts, specs, `.agents/` skills, tests, and sanitized Chinese review records under `evaluations/results/`. Never commit personal absolute paths or private renders.
