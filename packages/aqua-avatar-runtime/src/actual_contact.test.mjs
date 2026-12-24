import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {createAirBallProbe} from './air_ball_probe.mjs';
import { evaluatePoseWorldMatrices, prepareTailFloorSamples, getAirBallArmBindings } from './pose_rotations.mjs';
import { parseGlbBrowser } from './preview_gl.mjs';
import { createMotionEngine } from '../../motion-engine/index.mjs';

const position = (world, index) => Array.from(world[index].slice(12, 15));
const distance = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));
const soleHeight = (samples, world) => {
  let minimum = Infinity;
  for (const sample of samples) {
    let y = 0;
    for (const [index, x, localY, z, weight] of sample) {
      const m = world[index];
      y += m[1]*x + m[5]*localY + m[9]*z + m[13]*weight;
    }
    minimum = Math.min(minimum, y);
  }
  return minimum;
};

import { footSkinSamples } from './sole_probe.mjs';

const neutral = {
  rootPosition: [0, 0, 0], rootYaw: 0, footReferenceHalfWidth: .062, locomotion: 'ground',
  footContacts: {
    L: { planted: true, x: -.062, y: 0, z: 0 },
    R: { planted: true, x: .062, y: 0, z: 0 },
  },
  // The virtual controller's resting absolute flexion must never be added
  // to the imported neutral legs when their feet are already grounded.
  legSwingL: .263, legSwingR: .263, kneeBendL: .526, kneeBendR: .526,
};

test('two planted contacts recover real bind stance and anchor under a body turn', () => {
  const node = (name, parent, t) => ({ name, parent, t, r: [0, 0, 0, 1], s: [1, 1, 1] });
  const nodes = [
    node('Hips', -1, [0, .9, 0]),
    node('UpperLeg_L', 0, [-.09, -.02, 0]),
    node('LowerLeg_L', 1, [0, -.39, .015]),
    node('Foot_L', 2, [0, -.40, -.02]),
    node('UpperLeg_R', 0, [.09, -.02, 0]),
    node('LowerLeg_R', 4, [0, -.39, .015]),
    node('Foot_R', 5, [0, -.40, -.02]),
  ];
  const rest = evaluatePoseWorldMatrices(nodes, {});
  const idle = evaluatePoseWorldMatrices(nodes, neutral);
  for (const i of [3, 6]) assert.ok(distance(position(rest, i), position(idle, i)) < 1e-5);
  const turned = evaluatePoseWorldMatrices(nodes, { ...neutral, rootYaw: .7 });
  for (const i of [3, 6]) {
    assert.ok(distance(position(rest, i), position(turned, i)) < 1e-4);
    for (const axis of [1, 5, 9]) assert.ok(Math.abs(turned[i][axis] - rest[i][axis]) < 1e-5);
  }
  assert.ok(turned.every(matrix => matrix.every(Number.isFinite)));
});

const localModels = ['chibi', 'mature'].map(form => {
  const preferred = new URL(`../../../.local/models/${form}_milestones/r18_flow/aqua_${form}_r18_flow.glb`, import.meta.url);
  const previous = new URL(`../../../.local/models/${form}_milestones/r17_current/aqua_${form}_r17_current.glb`, import.meta.url);
  return { form, path: fs.existsSync(preferred) ? preferred : previous };
}).filter(model => fs.existsSync(model.path));

test('both actual hands retain a clear reachable toy region when a stationary r18 body turns', {
  skip: !process.env.AQUA_VERIFY_AIR_BALL_RIG && 'opt in to full skinned r18 contact checks',
}, () => {
  assert.equal(localModels.filter(m=>m.path.pathname.includes('/r18_flow/')).length,2);
  const cases=[...localModels];
  if(process.env.AQUA_REVIEW_MODELS)cases.push({form:'ordinary Q free wrist',path:join(process.env.AQUA_REVIEW_MODELS,'chibi.glb'),emptyHandLayout:1});
  for(const {form,path,emptyHandLayout} of cases){
    const asset=parseGlbBrowser(fs.readFileSync(path)),arms=getAirBallArmBindings(asset.nodes),prims=[];
    for(const [mi,mesh] of asset.meshes.entries()){
      const owner=asset.nodes.findIndex(n=>n.mesh===mi);
      for(const [pi,src] of mesh.primitives.entries())prims.push({mi,pi,src,mat:src.mat,owner,skin:!!(src.joints&&src.weights),blendedPos:src.pos});
    }
    const evaluate=p=>evaluatePoseWorldMatrices(asset.nodes,p),p=createAirBallProbe(asset,prims,arms,evaluate),engine=createMotionEngine({restYaw:0});
    engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});let pose;for(let i=0;i<180;i++)pose=engine.step(1/60);
    for(const deg of [0,45,90,-90,135,180])for(const side of ['L','R']){
      const f={...pose,emptyHandLayout,rootYaw:deg*Math.PI/180},world=evaluate(f),target=p.proposal(world,f,side);
      assert.ok(target,`${form} ${side} ${deg}°`);
      const w=evaluate({...f,toyReach:{side,target:target.target,weight:target.contactWeight}});
      assert.ok(p.hand(world,target.center,side).distance>target.radius);
      assert.ok(p.hand(w,target.center,side).distance<=target.radius && p.clearance(w,target.center,target.radius,side)>target.radius);
    }
  }
});

function loadRig(model) {
  const asset = parseGlbBrowser(fs.readFileSync(model.path));
  prepareTailFloorSamples(asset);
  const rest = evaluatePoseWorldMatrices(asset.nodes, {});
  const kinds = {
    leg: ['UpperLeg', 'LowerLeg', 'Foot'],
    arm: ['UpperArm', 'LowerArm', 'Hand'],
  };
  const matureNames = {
    UpperLeg: 'upper_leg', LowerLeg: 'lower_leg', Foot: 'foot',
    UpperArm: 'upper_arm', LowerArm: 'lower_arm', Hand: 'hand',
  };
  const index = (kind, side) => asset.nodes.findIndex(node => node.name === (model.form === 'chibi'
    ? 'J_Bip_' + side + '_' + kind : matureNames[kind] + '.' + side));
  const limbs = {};
  for (const [name, kindsForLimb] of Object.entries(kinds)) {
    const authored = ['L', 'R'].map(side => kindsForLimb.map(kind => index(kind, side)));
    assert.ok(authored.flat().every(i => i >= 0));
    authored.sort((a, b) => rest[a[0]][12] - rest[b[0]][12]);
    limbs[name] = { L: authored[0], R: authored[1] };
  }
  const feet = Object.fromEntries(['L', 'R'].map(side => [side, limbs.leg[side][2]]));
  const samples = footSkinSamples(asset, feet);
  assert.ok(samples.L.length > 100 && samples.R.length > 100);
  const soleRest = Object.fromEntries(['L', 'R'].map(side => [side, soleHeight(samples[side], rest)]));
  return { ...model, asset, rest, limbs, feet, samples, soleRest, measured: {
    maxSoleDrift: 0, maxGroundPlaneError: 0, maxArmLengthError: 0, maxSwingLift: 0,
    maxHoverFootVariation: 0, hoverFrames: 0,
  }, hover: null };
}

test('actual r18 shoes stay level on measured supports and the hand/arm chains remain coordinated', {
  skip: !localModels.length && 'requires a local Aqua GLB',
}, () => {
  const path = new URL('../../../.local/models/navigation-policy.json', import.meta.url);
  const navigationWeights = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, 'utf8')) : undefined;
  const rigs = localModels.map(loadRig);
  const motion = createMotionEngine({ navigationWeights, autoBlink: false });
  const stages = new Map([
    [0, ['idle', [0, 0, 0]]], [180, ['walk', [.65, 0, .3]]],
    [360, ['swim', [.65, .5, .3]]], [760, ['move', [-.5, .55, .2]]],
    [1130, ['walk', [-.5, 0, .2]]], [1450, ['walk', [.3, 0, .15]]],
    [1800, ['idle', [.3, 0, .15]]],
  ]);
  for (const rig of rigs) {
    const { asset, rest, limbs } = rig;
    const base = evaluatePoseWorldMatrices(asset.nodes, neutral);
    const moved = evaluatePoseWorldMatrices(asset.nodes, { ...neutral, armPitchL: -.60, shoulderYawL: .15 });
    assert.ok(distance(position(base, limbs.arm.L[2]), position(moved, limbs.arm.L[2])) > .015,
      'arm movement must not be frozen');
    // The ordinary Mature stance intentionally centers two different source ankle depths.
    // Keeping its authored 92 mm split resurrects the apparent uneven feet in the front camera.
    const centered=rig.form==='mature'&&asset.nodes.some(n=>n.name==='Aqua Mature | Pelvis-to-flukes');
    const centerZ=(rest[limbs.leg.L[2]][14]+rest[limbs.leg.R[2]][14])/2;
    if(centered)assert.ok(Math.abs(rest[limbs.leg.L[2]][14]-rest[limbs.leg.R[2]][14])>.075);
    for (const side of ['L', 'R']) {
      const ankle=limbs.leg[side][2], expected=position(rest,ankle);
      if(centered)expected[2]=centerZ;
      assert.ok(distance(position(base,ankle),expected)<.001,rig.form+' planted neutral ankle differs from its ground chart');
    }
  }
  for (let tick = 0; tick < 2100; tick++) {
    if (stages.has(tick)) {
      const [prompt, spatialTarget] = stages.get(tick);
      motion.setIntent({ prompt, spatialTarget, urgency: .8 });
    }
    const frame = motion.step(1/60);
    if (tick % 6 !== 0) continue;
    for (const rig of rigs) {
      const { form, asset, rest, limbs, feet, samples, soleRest, measured } = rig;
      const world = evaluatePoseWorldMatrices(asset.nodes, frame);
      assert.ok(world.every(matrix => matrix.every(Number.isFinite)));
      for (const side of ['L', 'R']) {
        const foot = frame.footContacts[side];
        const sole = soleHeight(samples[side], world);
        if (foot.planted) {
          measured.maxSoleDrift = Math.max(measured.maxSoleDrift, Math.abs(sole-soleRest[side]));
          for (const axis of [1, 5, 9]) {
            measured.maxGroundPlaneError = Math.max(measured.maxGroundPlaneError, Math.abs(world[feet[side]][axis]-rest[feet[side]][axis]));
          }
        } else measured.maxSwingLift = Math.max(measured.maxSwingLift, sole-soleRest[side]);
        const arm = limbs.arm[side];
        for (let i = 0; i < 2; i++) {
          measured.maxArmLengthError = Math.max(measured.maxArmLengthError,
            Math.abs(distance(position(world, arm[i]), position(world, arm[i+1]))
              - distance(position(rest, arm[i]), position(rest, arm[i+1]))));
        }
      }
      if (tick > 540 && tick < 760 && frame.locomotion === 'swim' && Math.hypot(...frame.rootVelocity) < .012) {
        const y = ['L', 'R'].map(side => position(world, feet[side])[1]);
        rig.hover ??= y;
        measured.hoverFrames++;
        measured.maxHoverFootVariation = Math.max(measured.maxHoverFootVariation,
          Math.abs(y[0]-rig.hover[0]), Math.abs(y[1]-rig.hover[1]));
      }
      assert.ok(measured.maxSoleDrift < .002, form + ' planted shoe left its rest contact plane');
      assert.ok(measured.maxGroundPlaneError < .001, form + ' planted shoe tipped');
      assert.ok(measured.maxArmLengthError < .001, form + ' arm bone length changed');
    }
  }
  for (const { form, measured } of rigs) {
    assert.ok(measured.maxSwingLift > .015, form + ' feet were frozen');
    assert.ok(measured.hoverFrames > 5, form + ' never settled into a hover');
    assert.ok(measured.maxHoverFootVariation < .015, form + ' feet continued fluttering at hover');
    console.log('[actual contact]', form, measured);
  }
});
