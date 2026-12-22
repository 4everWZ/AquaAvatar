export const MOTION_CONTRACT_VERSION = 1;

export const WORLD_COORDINATES = Object.freeze({
  unit: 'meters',
  up: 'Y',
  forward: 'Z',
  anchor: 'bottom-center',
});

export const CANONICAL_HUMANOID_BONES = Object.freeze([
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'Eye_L',
  'Eye_R',
  'Shoulder_L',
  'UpperArm_L',
  'LowerArm_L',
  'Hand_L',
  'Shoulder_R',
  'UpperArm_R',
  'LowerArm_R',
  'Hand_R',
  'UpperLeg_L',
  'LowerLeg_L',
  'Foot_L',
  'Toes_L',
  'UpperLeg_R',
  'LowerLeg_R',
  'Foot_R',
  'Toes_R',
]);

export const CANONICAL_TAIL_BONES = Object.freeze([
  'Tail_01',
  'Tail_02',
  'Tail_03',
  'Tail_04',
  'Tail_05',
  'Tail_06',
  'Tail_07',
  'Tail_Fluke_L',
  'Tail_Fluke_R',
]);

export const CANONICAL_SECONDARY_BONES = Object.freeze([
  'FinEar_L',
  'FinEar_R',
  'Hair_L',
  'Hair_R',
  'Hair_Back',
  'Skirt_F',
  'Skirt_B',
  'Skirt_L',
  'Skirt_R',
]);

export const CANONICAL_CARE_BLENDSHAPES = Object.freeze([
  'Mouth_Gulp_Open',
  'Cheek_Puff_Chew',
  'Eye_Peek_Curious',
  'Eye_Happy_Arc',
  'blink',
  'jawOpen',
  'eyeYaw',
  'eyePitch',
]);

export const MOTION_MODES = Object.freeze(['continuous', 'interrupt', 'blend']);
export const CONTACT_STATES = Object.freeze(['planted', 'swing', 'floating']);
export const LOCOMOTION_STATES = Object.freeze(['ground', 'run', 'takeoff', 'swim', 'landing']);

function isFiniteVec3(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function requireFinite(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${field} must be a finite number.`);
  }
  return value;
}

function freezeVec3(value, field) {
  if (!isFiniteVec3(value)) {
    throw new TypeError(`${field} must be a [x, y, z] tuple of finite numbers.`);
  }
  return Object.freeze([value[0], value[1], value[2]]);
}

export function validateMotionIntent(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('MotionIntent must be an object.');
  }
  const version = input.version ?? MOTION_CONTRACT_VERSION;
  if (version !== MOTION_CONTRACT_VERSION) {
    throw new TypeError(`Unsupported MotionIntent version: ${version}.`);
  }
  const prompt = requireNonEmptyString(input.prompt, 'MotionIntent.prompt');
  const mode = input.mode ?? 'continuous';
  if (!MOTION_MODES.includes(mode)) {
    throw new TypeError(`Unsupported MotionIntent mode: ${mode}.`);
  }
  const urgency = input.urgency === undefined ? 0.5 : requireFinite(input.urgency, 'MotionIntent.urgency');
  if (urgency < 0 || urgency > 1) {
    throw new RangeError('MotionIntent.urgency must be within [0, 1].');
  }
  const skillHint = input.skillHint === undefined ? undefined : requireNonEmptyString(input.skillHint, 'MotionIntent.skillHint');
  const mood = input.mood === undefined ? undefined : requireNonEmptyString(input.mood, 'MotionIntent.mood');
  const spatialTarget = input.spatialTarget === undefined ? undefined : freezeVec3(input.spatialTarget, 'MotionIntent.spatialTarget');
  const gazeTarget = input.gazeTarget === undefined ? undefined : freezeVec3(input.gazeTarget, 'MotionIntent.gazeTarget');
  let tail;
  if (input.tail !== undefined) {
    if (!isPlainObject(input.tail)) throw new TypeError('MotionIntent.tail must be an object.');
    tail = {};
    for (const [key, raw] of Object.entries(input.tail)) {
      if (key === 'target') tail.target = freezeVec3(raw, 'MotionIntent.tail.target');
      else if (key === 'wrapNormal') {
        const normal = freezeVec3(raw, 'MotionIntent.tail.wrapNormal');
        const magnitude = Math.hypot(...normal);
        if (!Number.isFinite(magnitude) || magnitude < 1e-8) throw new RangeError('MotionIntent.tail.wrapNormal');
        tail.wrapNormal = Object.freeze(normal.map(coordinate => coordinate / magnitude));
      }
      else if (['lift', 'extension', 'curl'].includes(key)) {
        const value = requireFinite(raw, 'MotionIntent.tail.' + key);
        if (value < (key === 'curl' ? -1 : 0) || value > 1) throw new RangeError('MotionIntent.tail.' + key);
        tail[key] = value;
      } else throw new TypeError('Unknown MotionIntent.tail field ' + key);
    }
    Object.freeze(tail);
  }
  let finEar;
  if (input.finEar !== undefined) {
    if (!isPlainObject(input.finEar)) throw new TypeError('MotionIntent.finEar must be an object.');
    finEar = {};
    for (const side of ['left', 'right']) {
      if (input.finEar[side] === undefined) continue;
      const value = requireFinite(input.finEar[side], `MotionIntent.finEar.${side}`);
      if (Math.abs(value) > 1) throw new RangeError(`MotionIntent.finEar.${side} must be within [-1, 1].`);
      finEar[side] = value;
    }
    Object.freeze(finEar);
  }
  const durationHintMs = input.durationHintMs === undefined
    ? undefined
    : requireFinite(input.durationHintMs, 'MotionIntent.durationHintMs');
  if (durationHintMs !== undefined && durationHintMs < 0) {
    throw new RangeError('MotionIntent.durationHintMs must be >= 0.');
  }

  return Object.freeze({
    version: MOTION_CONTRACT_VERSION,
    prompt,
    mode,
    urgency,
    ...(skillHint !== undefined ? { skillHint } : {}),
    ...(mood !== undefined ? { mood } : {}),
    ...(spatialTarget !== undefined ? { spatialTarget } : {}),
    ...(gazeTarget !== undefined ? { gazeTarget } : {}),
    ...(finEar !== undefined ? { finEar } : {}),
    ...(tail !== undefined ? { tail } : {}),
    ...(durationHintMs !== undefined ? { durationHintMs } : {}),
  });
}

export function validatePoseFrame(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('PoseFrame must be an object.');
  }
  const version = input.version ?? MOTION_CONTRACT_VERSION;
  if (version !== MOTION_CONTRACT_VERSION) {
    throw new TypeError(`Unsupported PoseFrame version: ${version}.`);
  }
  const timestampMs = requireFinite(input.timestampMs, 'PoseFrame.timestampMs');
  const dtMs = requireFinite(input.dtMs, 'PoseFrame.dtMs');
  if (dtMs <= 0) {
    throw new RangeError('PoseFrame.dtMs must be > 0.');
  }
  const phase = requireFinite(input.phase, 'PoseFrame.phase');
  const rootPosition = freezeVec3(input.rootPosition, 'PoseFrame.rootPosition');
  const rootVelocity = freezeVec3(input.rootVelocity, 'PoseFrame.rootVelocity');

  if (!isPlainObject(input.joints)) {
    throw new TypeError('PoseFrame.joints must be an object.');
  }
  const joints = {};
  for (const [name, value] of Object.entries(input.joints)) {
    requireNonEmptyString(name, 'PoseFrame.joints key');
    joints[name] = requireFinite(value, `PoseFrame.joints.${name}`);
  }

  if (!Array.isArray(input.tailAngles) || input.tailAngles.length !== 7 || !input.tailAngles.every(Number.isFinite)) {
    throw new TypeError('PoseFrame.tailAngles must be a 7-element array of finite numbers.');
  }
  const tailAngles = Object.freeze([...input.tailAngles]);
  const tailFields = {};
  for (const key of ['tailLocalPitch', 'tailPitch', 'tailRoll']) {
    if (input[key] === undefined) continue;
    if (!Array.isArray(input[key]) || input[key].length !== 7 || !input[key].every(Number.isFinite)) {
      throw new TypeError('PoseFrame.' + key + ' must be a 7-element array of finite numbers.');
    }
    tailFields[key] = Object.freeze([...input[key]]);
  }
  if (input.tailShapeBlend !== undefined) {
    const blend = requireFinite(input.tailShapeBlend, 'PoseFrame.tailShapeBlend');
    if (blend < 0 || blend > 1) throw new RangeError('PoseFrame.tailShapeBlend');
    tailFields.tailShapeBlend = blend;
  }
  let activityPose;
  if (input.activityPose !== undefined) {
    if (!isPlainObject(input.activityPose)) throw new TypeError('PoseFrame.activityPose');
    activityPose = {};
    for (const key of ['seated', 'read', 'nap', 'eat', 'bite']) {
      const value = requireFinite(input.activityPose[key], 'PoseFrame.activityPose.' + key);
      if (value < 0 || value > 1) throw new RangeError('PoseFrame.activityPose.' + key);
      activityPose[key] = value;
    }
    Object.freeze(activityPose);
  }
  let secondary;
  if (input.secondary !== undefined) {
    if (!isPlainObject(input.secondary)) throw new TypeError('PoseFrame.secondary must be an object.');
    secondary = {};
    for (const [name, value] of Object.entries(input.secondary)) {
      secondary[name] = requireFinite(value, `PoseFrame.secondary.${name}`);
    }
    Object.freeze(secondary);
  }
  let gaze;
  if (input.gaze !== undefined) {
    if (!isPlainObject(input.gaze)) throw new TypeError('PoseFrame.gaze must be an object.');
    gaze = Object.freeze({
      yaw: requireFinite(input.gaze.yaw, 'PoseFrame.gaze.yaw'),
      pitch: requireFinite(input.gaze.pitch, 'PoseFrame.gaze.pitch'),
    });
  }
  const locomotion = input.locomotion;
  if (locomotion !== undefined && !LOCOMOTION_STATES.includes(locomotion)) {
    throw new TypeError(`Unsupported locomotion state: ${locomotion}.`);
  }

  const flukeRollL = requireFinite(input.flukeRollL, 'PoseFrame.flukeRollL');
  const flukeRollR = requireFinite(input.flukeRollR, 'PoseFrame.flukeRollR');

  if (!isPlainObject(input.blendShapes)) {
    throw new TypeError('PoseFrame.blendShapes must be an object.');
  }
  const blendShapes = {};
  for (const [name, value] of Object.entries(input.blendShapes)) {
    requireNonEmptyString(name, 'PoseFrame.blendShapes key');
    const num = requireFinite(value, `PoseFrame.blendShapes.${name}`);
    const isSignedGaze = name === 'eyeYaw' || name === 'eyePitch';
    if (isSignedGaze) {
      if (num < -1 || num > 1) {
        throw new RangeError(`PoseFrame.blendShapes.${name} must be within [-1, 1].`);
      }
    } else if (num < 0 || num > 1) {
      throw new RangeError(`PoseFrame.blendShapes.${name} must be within [0, 1].`);
    }
    blendShapes[name] = num;
  }

  const contacts = {};
  if (input.contacts !== undefined) {
    if (!isPlainObject(input.contacts)) {
      throw new TypeError('PoseFrame.contacts must be an object.');
    }
    for (const [name, state] of Object.entries(input.contacts)) {
      if (!CONTACT_STATES.includes(state)) {
        throw new TypeError(`Invalid contact state for ${name}: ${state}.`);
      }
      contacts[name] = state;
    }
  }

  return Object.freeze({
    version: MOTION_CONTRACT_VERSION,
    timestampMs,
    dtMs,
    phase,
    rootPosition,
    rootVelocity,
    joints: Object.freeze(joints),
    tailAngles,
    ...tailFields,
    ...(activityPose && { activityPose }),
    ...(secondary !== undefined ? { secondary } : {}),
    ...(gaze !== undefined ? { gaze } : {}),
    ...(locomotion !== undefined ? { locomotion } : {}),
    flukeRollL,
    flukeRollR,
    blendShapes: Object.freeze(blendShapes),
    contacts: Object.freeze(contacts),
  });
}

export function validateCharacterRigContract(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('CharacterRigContract must be an object.');
  }
  const version = input.version ?? MOTION_CONTRACT_VERSION;
  if (version !== MOTION_CONTRACT_VERSION) {
    throw new TypeError(`Unsupported CharacterRigContract version: ${version}.`);
  }
  const rigId = requireNonEmptyString(input.rigId, 'CharacterRigContract.rigId');
  const form = requireNonEmptyString(input.form, 'CharacterRigContract.form');
  const heightMeters = requireFinite(input.heightMeters, 'CharacterRigContract.heightMeters');
  if (heightMeters <= 0) {
    throw new RangeError('CharacterRigContract.heightMeters must be > 0.');
  }
  const coords = input.coordinates ?? WORLD_COORDINATES;
  if (!isPlainObject(coords) ||
      coords.unit !== WORLD_COORDINATES.unit ||
      coords.up !== WORLD_COORDINATES.up ||
      coords.forward !== WORLD_COORDINATES.forward ||
      coords.anchor !== WORLD_COORDINATES.anchor) {
    throw new TypeError('CharacterRigContract.coordinates must match meters / Y-up / Z-forward / bottom-center.');
  }

  if (!Array.isArray(input.bones) || input.bones.length === 0) {
    throw new TypeError('CharacterRigContract.bones must be a non-empty array.');
  }
  const bones = input.bones.map((bone, idx) => requireNonEmptyString(bone, `CharacterRigContract.bones[${idx}]`));
  const boneSet = new Set(bones);
  for (const required of ['Hips', 'Head', ...CANONICAL_TAIL_BONES]) {
    if (!boneSet.has(required)) {
      throw new TypeError(`CharacterRigContract.bones missing required bone: ${required}.`);
    }
  }

  const blendShapes = Array.isArray(input.blendShapes)
    ? input.blendShapes.map((k, idx) => requireNonEmptyString(k, `CharacterRigContract.blendShapes[${idx}]`))
    : [...CANONICAL_CARE_BLENDSHAPES];

  const tailGroundY = input.tailGroundY === undefined ? 0 : requireFinite(input.tailGroundY, 'CharacterRigContract.tailGroundY');
  const maxFlukeRollRad = input.maxFlukeRollRad === undefined
    ? Math.PI / 4
    : requireFinite(input.maxFlukeRollRad, 'CharacterRigContract.maxFlukeRollRad');
  if (maxFlukeRollRad <= 0 || maxFlukeRollRad >= Math.PI / 2) {
    throw new RangeError('CharacterRigContract.maxFlukeRollRad must be within (0, pi/2) to prevent fluke flips.');
  }

  return Object.freeze({
    version: MOTION_CONTRACT_VERSION,
    rigId,
    form,
    heightMeters,
    coordinates: WORLD_COORDINATES,
    bones: Object.freeze(bones),
    blendShapes: Object.freeze(blendShapes),
    tailGroundY,
    maxFlukeRollRad,
    allowDorsalFin: false,
  });
}
