import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { mountAquaAvatar } from './index.ts';
import { buildPoseRotMap, evaluatePoseWorldMatrices, getTailSpan, prepareTailFloorSamples, getGroundNeutralFootCalibration } from './pose_rotations.mjs';
import { bindSoleRocker } from './sole_rocker_binding.mjs';
import { footSkinSamples, skinSoleWitness } from './sole_probe.mjs';
import { makeRockerProfile } from '../../motion-engine/stride_progression.mjs';
import { parseGlbBrowser } from './preview_gl.mjs';
import { createMotionEngine } from '../../motion-engine/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

test('host, GLB and preview share eye, fin, relative tail and root channels', () => {
  const avatar = mountAquaAvatar(null);
  const pose = {
    rootPosition: [1.2, 0.3, -0.1], gaze: { yaw: -0.22, pitch: 0.12 },
    tailPitch: [-0.72], tailLocalPitch: [0.04], tailRoll: [-0.02],
    secondary: { finEarL: 0.1, finEarR: 0.27 },
  };
  const rig = avatar.applyPoseFrame(pose);
  const map = buildPoseRotMap(pose);
  assert.deepEqual(rig.rootOffset, { x: 1.2, y: 0.3, z: -0.1 });
  assert.deepEqual(map['eye.L'], [0.12, -0.22, 0]);
  assert.equal(rig.bones.Eye_L.y, map.J_Adj_L_FaceEye[1]);
  assert.equal(rig.bones.FinEar_R.z, -0.27);
  assert.equal(map.J_Opt_R_CatEar1_01[2], rig.bones.FinEar_R.z);
  assert.deepEqual(map.Aqua_caudal_01, [0.04, 0, -0.02]);
  assert.deepEqual(map.J_Opt_C_FoxTail1_01, map.Aqua_caudal_01);
  assert.equal(rig.bones.Tail_01.x, 0.04);
  avatar.dispose();
});

const vecDistance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));

test('bind-basis retarget turns the body upright and flexes either leg in the sagittal plane', () => {
  // Deliberately author tilted hips and opposite rolls around the vertical leg
  // axes, with the model's L/R names reversed relative to support coordinates.
  const qx = a => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
  const qy = a => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
  const qmul = (a, b) => [
    a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
    a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
    a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
    a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2],
  ];
  const node = (name, parent, t, r) => ({ name, parent, t, r, s: [1, 1, 1] });
  const nodes = [
    node('hips', -1, [0, .8, 0], qx(.7)),
    node('upper_leg.L', 0, [.1, 0, 0], qmul(qx(-.7), qy(2.3))),
    node('lower_leg.L', 1, [0, -.36, 0], qy(-3.5)),
    node('foot.L', 2, [0, -.4, 0], qy(1.2)),
    node('upper_leg.R', 0, [-.1, 0, 0], qmul(qx(-.7), qy(-2.3))),
    node('lower_leg.R', 4, [0, -.36, 0], qy(3.5)),
    node('foot.R', 5, [0, -.4, 0], qy(-1.2)),
  ];
  const position = (matrices, index) => Array.from(matrices[index].slice(12, 15));
  const rest = evaluatePoseWorldMatrices(nodes, {});
  const bent = evaluatePoseWorldMatrices(nodes, { legSwingL: .5, kneeBendL: .8 });
  // The engine's negative-X support is this model's R-named leg.
  assert.ok(position(bent, 5)[2] > position(rest, 5)[2] + .15);
  assert.ok(vecDistance(position(bent, 3), position(rest, 3)) < 1e-6);
  for (let i = 1; i < nodes.length; i++) {
    assert.ok(Math.abs(position(bent, i)[0] - position(rest, i)[0]) < 1e-6);
  }
  const yaw = .9;
  const turned = evaluatePoseWorldMatrices(nodes, { rootYaw: yaw });
  const hip = position(rest, 0);
  for (let i = 0; i < nodes.length; i++) {
    const [x, y, z] = position(rest, i).map((v, axis) => v - hip[axis]);
    const expected = [hip[0]+x*Math.cos(yaw)+z*Math.sin(yaw), hip[1]+y, hip[2]-x*Math.sin(yaw)+z*Math.cos(yaw)];
    assert.ok(vecDistance(position(turned, i), expected) < 2e-6);
  }
});

const modelBindings = [
  {
    form: 'chibi', bones: ['J_Bip_C_Hips', 'J_Bip_L_UpperLeg', 'J_Bip_L_LowerLeg', 'J_Bip_L_Foot',
      'J_Bip_R_UpperLeg', 'J_Bip_R_LowerLeg', 'J_Bip_R_Foot'],
  },
  {
    form: 'mature', bones: ['hips', 'upper_leg.L', 'lower_leg.L', 'foot.L',
      'upper_leg.R', 'lower_leg.R', 'foot.R'],
  },
];
const localRigModels = ['r18_flow', 'r17_current'].flatMap(version => modelBindings.map(model => ({
  ...model, version, path: path.resolve(pkgRoot, `../../.local/models/${model.form}_milestones/${version}/aqua_${model.form}_${version}.glb`),
}))).filter(model => fs.existsSync(model.path));

function checkTailArc(asset, form) {
  const nodes = asset.nodes;
  const shaft = nodes.filter(node => form === 'mature' ? /^Aqua_caudal_0[1-7]$/.test(node.name)
    : /^J_Opt_C_FoxTail[1-5]_01$|^J_Opt_C_FoxTail5_end_01$/.test(node.name)).sort((a, b) => a.name.localeCompare(b.name));
  const leaf = nodes.filter(node => /^(Q fluke|Aqua_fluke)\.[LR]$/.test(node.name));
  const zero = Array(7).fill(0);
  const bind = evaluatePoseWorldMatrices(nodes, {});
  const span = getTailSpan(nodes, bind);
  assert.ok(span?.length > .35);
  const tip = world => Array.from(world[shaft.at(-1).i].slice(12, 15));
  const extension = { tailPitch: zero, tailAngles: zero, tailShapeBlend: 1 };
  const stretched = evaluatePoseWorldMatrices(nodes, extension);
  assert.ok(Math.abs(vecDistance(span.origin, tip(stretched)) - span.length) < .001);
  assert.ok(Math.abs(tip(stretched)[1] - span.origin[1]) < .001);
  const lifted = evaluatePoseWorldMatrices(nodes, { ...extension, tailPitch: [.12,.23,.34,.45,.56,.68,.78] });
  assert.ok(tip(lifted)[1] > span.origin[1] + span.length * .25);
  const curled = evaluatePoseWorldMatrices(nodes, { ...extension, tailAngles: [0,.25,.25,.25,.25,.25,.25],
    tailPitch: [-.25,-.20,-.10,0,.05,.20,.30] });
  assert.ok(tip(curled)[0] < span.origin[0] - span.length * .35);
  for (const world of [stretched, lifted, curled]) {
    assert.ok(world.every(matrix => matrix.every(Number.isFinite)));
    assert.ok(Math.abs(getTailSpan(nodes, world).length - span.length) < .001);
    for (const fin of leaf) {
      const m = world[fin.i];
      assert.ok(m[9] / Math.hypot(m[8], m[9], m[10]) > .5, 'leaf face flipped');
    }
  }
}

function minimumTailSkinY(asset, world) {
  const skin = asset.skins[0];
  const mesh = asset.meshes.find(m => /C2 (smooth whale tail|S-curve twin flukes)/.test(m.name));
  assert.ok(mesh);
  let min = Infinity;
  for (const p of mesh.primitives) for (let i = 0; i < p.pos.length / 3; i++) {
    const [x, y, z] = p.pos.subarray(i*3, i*3+3);
    let height = 0, total = 0;
    for (let channel = 0; channel < 4; channel++) {
      const j = p.joints[i*4+channel], weight = p.weights[i*4+channel];
      if (!weight) continue;
      const ib = skin.ibms[j], m = world[skin.joints[j]];
      const lx = ib[0]*x+ib[4]*y+ib[8]*z+ib[12], ly = ib[1]*x+ib[5]*y+ib[9]*z+ib[13], lz = ib[2]*x+ib[6]*y+ib[10]*z+ib[14];
      height += weight * (m[1]*lx+m[5]*ly+m[9]*lz+m[13]);
      total += weight;
    }
    if (total > 1e-6) min = Math.min(min, height / total);
  }
  return min;
}

function checkLegSkinning(asset, indexes) {
  // Recompute exactly the browser skin shader's normalized weighted joint
  // transforms on leg-dominated vertices, including the imported inverse
  // bind matrices. This catches distortion beyond joint-center measurements.
  const skin = asset.skins[0];
  const upperLegs = new Set([indexes[1], indexes[4]]);
  const legMask = skin.joints.map(index => {
    while (index >= 0) {
      if (upperLegs.has(index)) return true;
      index = asset.nodes[index].parent;
    }
    return false;
  });
  const rest = evaluatePoseWorldMatrices(asset.nodes, {});
  const flexed = evaluatePoseWorldMatrices(asset.nodes, {
    legSwingL: .95, legSwingR: .95, kneeBendL: 1.65, kneeBendR: 1.65,
  });
  let vertices = 0;
  let maxLateralError = 0;
  for (const mesh of asset.meshes) for (const prim of mesh.primitives) {
    if (!prim.joints || !prim.weights) continue;
    for (let i = 0; i < prim.pos.length / 3; i++) {
      let total = 0, legWeight = 0;
      for (let channel = 0; channel < 4; channel++) {
        const j = prim.joints[i*4+channel];
        const w = prim.weights[i*4+channel];
        total += w;
        if (legMask[j]) legWeight += w;
      }
      if (total < 1e-6 || legWeight / total < .98) continue;
      const [x, y, z] = prim.pos.subarray(i*3, i*3+3);
      const skinnedX = world => {
        let result = 0;
        for (let channel = 0; channel < 4; channel++) {
          const j = prim.joints[i*4+channel];
          const w = prim.weights[i*4+channel] / total;
          if (w === 0) continue;
          const inverse = skin.ibms[j];
          const matrix = world[skin.joints[j]];
          const px = inverse[0]*x + inverse[4]*y + inverse[8]*z + inverse[12];
          const py = inverse[1]*x + inverse[5]*y + inverse[9]*z + inverse[13];
          const pz = inverse[2]*x + inverse[6]*y + inverse[10]*z + inverse[14];
          result += (matrix[0]*px + matrix[4]*py + matrix[8]*pz + matrix[12]) * w;
        }
        return result;
      };
      maxLateralError = Math.max(maxLateralError, Math.abs(skinnedX(rest) - skinnedX(flexed)));
      vertices++;
    }
  }
  assert.ok(vertices > 100, 'leg skinning must verify a meaningful set of weighted vertices');
  assert.ok(maxLateralError < .001, 'leg-dominated skin vertices spread sideways under extreme sagittal flexion');
  return { vertices, maxLateralError };
}

test('actual r18/r17 GLB rigs maintain finite retargeted geometry, articulated tail and ground clearance', {
  skip: !localRigModels.length && 'requires local r18 or r17 GLBs',
}, () => {
  const navigationPath = path.resolve(pkgRoot, '../../.local/models/navigation-policy.json');
  const navigationWeights = fs.existsSync(navigationPath) ? JSON.parse(fs.readFileSync(navigationPath, 'utf8')) : undefined;
  const motion = createMotionEngine({ navigationWeights, autoBlink: false });
  const stages = new Map([
    [0, [.85, 0, .45]], [100, [1.8, .6, 1.1]], [180, [-.9, .65, -.25]],
    [700, [-.8, 0, .3]], [1000, [.3, 0, .15]],
  ]);
  const assets = localRigModels.map(model => {
    const asset = parseGlbBrowser(fs.readFileSync(model.path));
    const indexes = model.bones.map(name => asset.nodes.findIndex(node => node.name === name));
    assert.ok(indexes.every(index => index >= 0));
    const getPositions = world => indexes.map(index => Array.from(world[index].slice(12, 15)));
    const rest = getPositions(evaluatePoseWorldMatrices(asset.nodes, {}));
    const cal = getGroundNeutralFootCalibration(asset.nodes);
    assert.ok(cal, model.form+' missing neutral foot calibration');
    // The imported bind pose can have mismatched fore-aft ankle positions
    // (the Mature models do). The authored neutral foot chart aligns them.
    assert.ok(Math.abs(cal.legs.L.ankle[2]-cal.legs.R.ankle[2]) < .002,
      model.form+' neutral ankle depth is asymmetric');
    const leftIndex = rest[3][0] < rest[6][0] ? 3 : 6;
    const feet = { L: indexes[leftIndex], R: indexes[leftIndex === 3 ? 6 : 3] };
    const soles = footSkinSamples(asset, feet, m => /patent shoes|Shoes_01_CLOTH/i.test(m?.name ?? ''));
    assert.ok(soles.L.length > 0 && soles.R.length > 0, model.form+' missing actual shoe witnesses');
    assert.ok(bindSoleRocker(asset, makeRockerProfile), model.form+' measured rocker binding unavailable');
    const measured = { maxPlantedError: 0, maxPlantedSoleError: 0, maxKneeWidth: 0, maxLengthError: 0, minAnkleBelowHip: Infinity, minTailSkinY: Infinity };
    const skinning = checkLegSkinning(asset, indexes);
    prepareTailFloorSamples(asset);
    checkTailArc(asset, model.form);
    return { ...model, asset, getPositions, rest, measured, skinning, cal, soles };
  });
  const modes = new Set();
  for (let tick = 0; tick < 1320; tick++) {
    if (stages.has(tick)) motion.setIntent({ prompt: 'move with tail', spatialTarget: stages.get(tick), urgency: .8 });
    const frame = motion.step(1 / 60);
    modes.add(frame.locomotion);
    for (const { form, asset, getPositions, rest, measured, cal, soles } of assets) {
      const world = evaluatePoseWorldMatrices(asset.nodes, frame);
      assert.ok(world.every(matrix => matrix.every(Number.isFinite)), `${form} nonfinite bone matrix`);
      const posed = getPositions(world);
      if (frame.locomotion === 'ground' && tick % 12 === 0) {
        measured.minTailSkinY = Math.min(measured.minTailSkinY, minimumTailSkinY(asset, world));
        assert.ok(measured.minTailSkinY > -.002, `${form} tail skin penetrated the floor`);
      }
      // Map the controller's planted coordinates to the measured neutral
      // ankle chart, including its calibrated fore-aft position; then
      // independently check the actual indexed shoe surface at ground contact.
      const halfWidth = frame.footReferenceHalfWidth ?? .062;
      const scale = cal.scale * cal.half / halfWidth;
      const leftIndex = rest[3][0] < rest[6][0] ? 3 : 6;
      for (const [side, index] of [['L', leftIndex], ['R', leftIndex === 3 ? 6 : 3]]) {
        const foot = frame.footContacts[side];
        if (!foot.planted) continue;
        const neutral = side === 'L' ? -halfWidth : halfWidth;
        const root = frame.rootPosition;
        const anchor = cal.legs[side].ankle;
        const floor = (foot.y-Math.max(0, root[1]))*scale;
        const target = [anchor[0]+(foot.x-root[0]-neutral)*scale, anchor[1]+floor, anchor[2]+(foot.z-root[2])*scale];
        measured.maxPlantedError = Math.max(measured.maxPlantedError, vecDistance(posed[index], target));
        if (frame.locomotion === 'ground' && tick % 12 === 0) {
          const sole = Math.min(...soles[side].map(terms => skinSoleWitness(terms, world)[1]));
          measured.maxPlantedSoleError = Math.max(measured.maxPlantedSoleError, Math.abs(sole-floor));
          assert.ok(measured.maxPlantedSoleError < .002, form+' planted shoe surface misses ground support');
        }
      }
      const width = (a, b) => Math.hypot(a[0]-b[0], a[2]-b[2]);
      measured.maxKneeWidth = Math.max(measured.maxKneeWidth, width(posed[2], posed[5]));
      for (const [parent, child] of [[1, 2], [2, 3], [4, 5], [5, 6]]) {
        measured.maxLengthError = Math.max(measured.maxLengthError,
          Math.abs(vecDistance(posed[parent], posed[child]) - vecDistance(rest[parent], rest[child])));
      }
      measured.minAnkleBelowHip = Math.min(measured.minAnkleBelowHip, posed[1][1] - posed[3][1], posed[4][1] - posed[6][1]);
      assert.ok(measured.maxPlantedError < .002, `${form} planted foot does not reach its measured support`);
      assert.ok(measured.maxKneeWidth < width(rest[2], rest[5]) * 1.8 + .02, `${form} knees move into lateral split`);
      assert.ok(measured.maxLengthError < .001, `${form} leg bone length changed`);
      assert.ok(measured.minAnkleBelowHip > .05, `${form} ankle rose unnaturally to hip level`);
    }
  }
  assert.deepEqual([...modes], ['ground', 'takeoff', 'swim', 'landing']);
  for (const { form, version, measured, skinning } of assets) console.log(`[${version} FK] ${form}`, { ...measured, skinning });
});
