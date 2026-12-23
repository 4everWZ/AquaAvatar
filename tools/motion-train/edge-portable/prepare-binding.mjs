import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { glbParts, stripGeometry } from './geometry-model.mjs';
const [repoArg, qArg, mArg, navArg, stageArg] = process.argv.slice(2);
if (process.argv.length !== 7 || ![repoArg, qArg, mArg, navArg, stageArg].every(Boolean))
    throw Error('usage: node prepare-binding.mjs REPO Q_GLB M_GLB NAV_JSON NEW_TEMP_STAGE');
const repo = fs.realpathSync(repoArg), parent = fs.realpathSync(path.dirname(path.resolve(stageArg))), stage = path.join(parent, path.basename(stageArg));
const inside = (root, p) => {
    const rel = path.relative(root, p);
    return !rel || !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
};
assert(!inside(repo, stage), 'Stage must be outside the original repository');
assert(!fs.existsSync(stage), 'Output already exists');
const q = fs.realpathSync(qArg), m = fs.realpathSync(mArg), nav = fs.realpathSync(navArg);
assert(new Set([q, m, nav]).size === 3 && [q, m, nav].every(x => fs.statSync(x).isFile() && !inside(stage, x)), 'Distinct local input files required');
const inputs = { chibi: fs.readFileSync(q), mature: fs.readFileSync(m) };
// Reject wrong/swapped model shapes before any output exists. The actual
// runtime parser independently verifies its decoded counts during equivalence.
const expected = {
    chibi: { nodes: 329, primitives: 191, joints: 177, feet: ['J_Bip_L_Foot', 'J_Bip_R_Foot'] },
    mature: { nodes: 331, primitives: 107, joints: 240, feet: ['foot.L', 'foot.R'] },
};
for (const [form, bytes] of Object.entries(inputs)) {
    const [model] = glbParts(bytes);
    const counts = expected[form];
    assert(model.nodes?.length === counts.nodes, form + ': unexpected node count');
    assert(model.meshes?.flatMap(m => m.primitives).length === counts.primitives, form + ': unexpected primitive count');
    assert(model.skins?.length === 1 && model.skins[0].joints?.length === counts.joints, form + ': unexpected joint count');
    const names = new Set(model.nodes.map(n => n.name));
    assert(counts.feet.every(name => names.has(name)), form + ': wrong foot identity');
}
const stripped = Object.fromEntries(Object.entries(inputs).map(([form, b]) => [form, stripGeometry(b)]));
// Explicit reviewed production module list, never scan/copy user data or private runtime dependencies.
const runtime = path.join(repo, 'packages/aqua-avatar-runtime/src');
const modules = [
    'preview_gl', 'caudal_elastic', 'leaf_indentation', 'leaf_material', 'shaft_tissue',
    'air_ball_probe', 'fluke_contact', 'air_ball_bounds', 'pose_math', 'seated_rear',
    'pose_rotations', 'limb_ik', 'cloth_dynamics', 'caudal_kinematics', 'activity_props',
    'own_desk', 'sole_probe', 'contact_surface',
];
const navWeights = JSON.parse(fs.readFileSync(nav, 'utf8'));
const { createMotionEngine } = await import(pathToFileURL(path.join(repo, 'packages/motion-engine/index.mjs')));
const e = createMotionEngine({ navigationWeights: navWeights, restYaw: 0 });
e.relocate([0, 0, 0]);
e.setIntent({ prompt: 'idle', spatialTarget: [0, 0, 0], mood: 'calm', urgency: .3 });
const stages = [{ name: 'warm', frames: [] }, { name: 'idle', frames: [] }, { name: 'read', frames: [] }];
for (let i = 0; i < 360; i++) {
    if (i === 180)
        e.setIntent({ prompt: 'read', spatialTarget: [0, 0, 0], mood: 'calm', urgency: .3 });
    const f = e.step(1 / 60);
    assert.equal(f.navigation.source, 'neural');
    stages[i < 60 ? 0 : i < 180 ? 1 : 2].frames.push(f);
}
assert(stages[2].frames.at(-1).activityPose.read > .95, 'Expected stable actual reading motion');
// All writes are exclusive. Failed preparation may leave partial files in this
// new directory; only exit 0 and the final complete manifest permit transfer.
fs.mkdirSync(stage, { recursive: false });
const write = (p, b) => fs.writeFileSync(path.join(stage, p), b, { flag: 'wx' });
for (const name of modules) {
    const rel = name + '.mjs', p = fs.realpathSync(path.join(runtime, rel));
    assert(inside(runtime, p), 'Runtime module escaped root');
    write(rel, fs.readFileSync(p));
}
for (const name of ['binding-harness.mjs', 'gjs-binding.mjs'])
    write(name, fs.readFileSync(new URL(name, import.meta.url)));
for (const [form, g] of Object.entries(stripped))
    write(form + '.glb', g.bytes);
write('poses.json', JSON.stringify(stages));
const h = await import(pathToFileURL(path.join(stage, 'binding-harness.mjs')));
const n = () => performance.now() * 1000;
const output = {};
for (const [form, original] of Object.entries(inputs)) {
    const a = h.parse(original, form, false), b = h.parse(stripped[form].bytes, form, true);
    for (const k of ['nodes', 'skins', 'height', 'seatedRear'])
        assert.deepEqual(a[k], b[k]);
    assert.deepEqual(a.materials.map(({ tex, ...x }) => x), b.materials.map(({ tex, ...x }) => x));
    assert.equal(a.meshes.length, b.meshes.length);
    let primitives = 0;
    for (let j = 0; j < a.meshes.length; j++) {
        assert.equal(a.meshes[j].name, b.meshes[j].name);
        assert.deepEqual(a.meshes[j].defaultWeights, b.meshes[j].defaultWeights);
        assert.equal(a.meshes[j].primitives.length, b.meshes[j].primitives.length);
        for (let k = 0; k < a.meshes[j].primitives.length; k++) {
            primitives++;
            const p = a.meshes[j].primitives[k], q = b.meshes[j].primitives[k];
            for (const key of ['mat', 'pos', 'idx', 'joints', 'weights', 'targets'])
                assert.deepEqual(p[key], q[key]);
        }
    }
    const A = h.prepare(a, n), B = h.prepare(b, n);
    assert.deepEqual(A.soles, B.soles);
    const checkpoints = {};
    let frameCount = 0;
    for (const stage of stages) {
        let r, s, raw;
        for (raw of stage.frames) {
            r = h.tick(A, raw, n);
            s = h.tick(B, raw, n);
            assert.deepEqual(h.witness(r, raw), h.witness(s, raw));
            frameCount++;
        }
        if (stage.name !== 'warm')
            checkpoints[stage.name] = h.witness(s, raw);
    }
    output[form] = {
        primitives,
        framesCompared: frameCount,
        allRelevantDecodedBuffersExact: true,
        shoeSamples: { L: B.soles.L.length, R: B.soles.R.length },
        geometryTypedArrayBytes: h.arrays(b),
        originalTypedArrayBytes: h.arrays(a),
        checkpoints,
    };
}
const sourceHead = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const modulePaths = modules.map(n => 'packages/aqua-avatar-runtime/src/' + n + '.mjs');
const modifiedModules = execFileSync(
    'git', ['-C', repo, 'diff', '--name-only', 'HEAD', '--', ...modulePaths],
    { encoding: 'utf8' },
).trim().split(/\r?\n/).filter(Boolean).map(x => path.basename(x));
const manifest = {
    complete: true,
    sourceHead,
    modifiedRuntimeModules: modifiedModules,
    runtimeModuleCount: modules.length,
    scope: 'CPU pre-skin: actual imported positions, bind, skeletal evaluation, palette and sampled shoe/tail/anchor geometry. No raster, full per-vertex skinning or display timing.',
    forms: Object.fromEntries(Object.entries(stripped).map(([form, g]) => [form, g.manifest])),
    schedule: stages.map(s => ({ name: s.name, ticks: s.frames.length })),
    sampleDefinition: 'shoe material selector and >.98 weight in source foot subtree; pose, tail and limiter from actual runtime; unchanged rig constants',
    localOnly: true,
};
write('node-binding-equivalence.json', JSON.stringify(output));
// Completion manifest is the final write, after both complete comparisons.
write('geometry-manifest.json', JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ manifest, equivalent: Object.fromEntries(Object.entries(output).map(([k, v]) => [k, { frames: v.framesCompared, samples: v.shoeSamples, bytes: v.geometryTypedArrayBytes }])) }));
