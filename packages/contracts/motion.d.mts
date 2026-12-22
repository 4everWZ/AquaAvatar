export const MOTION_CONTRACT_VERSION: 1;

export type Vec3 = readonly [number, number, number];
export type MotionMode = 'continuous' | 'interrupt' | 'blend';
export type ContactState = 'planted' | 'swing' | 'floating';
export type LocomotionState = 'ground' | 'run' | 'takeoff' | 'swim' | 'landing';

export interface WorldCoordinates {
  readonly unit: 'meters';
  readonly up: 'Y';
  readonly forward: 'Z';
  readonly anchor: 'bottom-center';
}

export const WORLD_COORDINATES: WorldCoordinates;
export const CANONICAL_HUMANOID_BONES: readonly string[];
export const CANONICAL_TAIL_BONES: readonly string[];
export const CANONICAL_SECONDARY_BONES: readonly string[];
export const CANONICAL_CARE_BLENDSHAPES: readonly string[];
export const MOTION_MODES: readonly MotionMode[];
export const CONTACT_STATES: readonly ContactState[];
export const LOCOMOTION_STATES: readonly LocomotionState[];

export interface MotionIntentInput {
  readonly version?: 1;
  readonly prompt: string;
  readonly mode?: MotionMode;
  readonly urgency?: number;
  readonly skillHint?: string;
  readonly mood?: string;
  /** Absolute bottom-center destination, in world meters. */
  readonly spatialTarget?: Vec3;
  /** Independent absolute point of attention, in world meters. */
  readonly gazeTarget?: Vec3;
  /** Active fin-ear lift per side, each within [-1, 1]; optional sides default to zero. */
  readonly finEar?: Readonly<{ left?: number; right?: number }>;
  /** World-space aim in meters, optional nonzero wrap-plane normal, lift and extension in [0,1], signed curl in [-1,1]. */
  readonly tail?: Readonly<{ target?: Vec3; wrapNormal?: Vec3; lift?: number; extension?: number; curl?: number }>;
  readonly durationHintMs?: number;
}

export interface MotionIntent extends MotionIntentInput {
  readonly version: 1;
  readonly mode: MotionMode;
  readonly urgency: number;
}

export interface PoseFrameInput {
  readonly version?: 1;
  readonly timestampMs: number;
  readonly dtMs: number;
  readonly phase: number;
  readonly rootPosition: Vec3;
  readonly rootVelocity: Vec3;
  readonly joints: Readonly<Record<string, number>>;
  readonly tailAngles: readonly number[];
  /** Local pitch offsets from the seven tail bones' rest pose (radians). */
  readonly tailLocalPitch?: readonly number[];
  /** Absolute segment elevations, local twists (radians) and strength of the requested shape. */
  readonly tailPitch?: readonly number[];
  readonly tailRoll?: readonly number[];
  readonly tailShapeBlend?: number;
  readonly activityPose?: Readonly<{ seated: number; read: number; nap: number; eat: number; bite: number }>;
  readonly secondary?: Readonly<Record<string, number>>;
  readonly gaze?: Readonly<{ yaw: number; pitch: number }>;
  readonly locomotion?: LocomotionState;
  readonly flukeRollL: number;
  readonly flukeRollR: number;
  readonly blendShapes: Readonly<Record<string, number>>;
  readonly contacts?: Readonly<Record<string, ContactState>>;
}

export interface PoseFrame extends PoseFrameInput {
  readonly version: 1;
  readonly contacts: Readonly<Record<string, ContactState>>;
}

export interface CharacterRigContractInput {
  readonly version?: 1;
  readonly rigId: string;
  readonly form: string;
  readonly heightMeters: number;
  readonly coordinates?: WorldCoordinates;
  readonly bones: readonly string[];
  readonly blendShapes?: readonly string[];
  readonly tailGroundY?: number;
  readonly maxFlukeRollRad?: number;
}

export interface CharacterRigContract {
  readonly version: 1;
  readonly rigId: string;
  readonly form: string;
  readonly heightMeters: number;
  readonly coordinates: WorldCoordinates;
  readonly bones: readonly string[];
  readonly blendShapes: readonly string[];
  readonly tailGroundY: number;
  readonly maxFlukeRollRad: number;
  readonly allowDorsalFin: false;
}

export function validateMotionIntent(input: MotionIntentInput): Readonly<MotionIntent>;
export function validatePoseFrame(input: PoseFrameInput): Readonly<PoseFrame>;
export function validateCharacterRigContract(input: CharacterRigContractInput): Readonly<CharacterRigContract>;
