// Local deltas in radians relative to the imported bind pose. The motion
// controller's world pitch includes the sculpted rest bend; never apply it twice.
const finite = value => Number.isFinite(value) ? value : 0;
const limit = (value, max) => Math.max(-max, Math.min(max, finite(value)));

export function poseRotations(pose) {
  const result = Object.create(null);
  const put = (name, x, y, z) => { result[name] = [finite(x), finite(y), finite(z)]; };
  put('Hips', 0, pose.rootYaw, 0);
  put('Head', pose.headPitch, pose.headYaw, pose.headRoll);
  put('Chest', pose.chestPitch, pose.chestYaw, 0);
  put('Spine', pose.spinePitch, 0, 0);
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    const ear = limit(pose.secondary?.['finEar' + side], 0.55);
    put('FinEar_' + side, 0, ear * 0.45, ear * sign);
    put('Eye_' + side, limit(pose.gaze?.pitch, 0.42), limit(pose.gaze?.yaw, 0.55), 0);
    put('UpperArm_' + side, pose['armPitch' + side], pose['shoulderYaw' + side], 0);
    const hip = finite(pose['legSwing' + side]);
    const knee = finite(pose['kneeBend' + side]);
    put('UpperLeg_' + side, hip, 0, 0);
    put('LowerLeg_' + side, -knee, 0, 0);
    put('Foot_' + side, pose.footContacts?.[side]?.planted ? knee - hip : -hip * 0.3, 0, 0);
    put('Tail_Fluke_' + side, 0, 0, limit(pose['flukeRoll' + side], 0.45));
  }
  for (let i = 0; i < 7; i++) {
    put('Tail_0' + (i + 1), limit(pose.tailLocalPitch?.[i], 0.45),
      limit(pose.tailAngles?.[i], 0.55), limit(pose.tailRoll?.[i], 0.09));
  }
  return result;
}

// Actual weighted joint names of the local v1 exports. A missing joint is
// left unbound; it must not commandeer another channel.
const aliases = {
  Hips: ['J_Bip_C_Hips', 'hips'],
  Head: ['J_Bip_C_Head', 'head'],
  Chest: ['J_Bip_C_Chest', 'chest'],
  Spine: ['J_Bip_C_Spine', 'spine'],
  FinEar_L: ['J_Opt_L_CatEar1_02', 'J_Opt_L_CatEar1_04'],
  FinEar_R: ['J_Opt_R_CatEar1_01', 'J_Opt_R_CatEar1_03'],
};
for (const side of ['L', 'R']) {
  aliases['Eye_' + side] = ['J_Adj_' + side + '_FaceEye', 'eye.' + side];
  aliases['Tail_Fluke_' + side] = ['Q fluke.' + side, 'Aqua_fluke.' + side];
  for (const [bone, mature] of Object.entries({
    UpperArm: 'upper_arm', UpperLeg: 'upper_leg', LowerLeg: 'lower_leg', Foot: 'foot',
  })) {
    aliases[bone + '_' + side] = ['J_Bip_' + side + '_' + bone, mature + '.' + side];
  }
}
for (let i = 1; i <= 7; i++) {
  const names = ['Aqua_caudal_0' + i];
  if (i < 6) names.push('J_Opt_C_FoxTail' + i + '_01');
  if (i === 6) names.push('J_Opt_C_FoxTail5_end_01');
  aliases['Tail_0' + i] = names;
}

export function buildPoseRotMap(pose) {
  const map = poseRotations(pose);
  for (const [name, names] of Object.entries(aliases)) {
    for (const alias of names) map[alias] = map[name];
  }
  return map;
}
