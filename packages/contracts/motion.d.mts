export const MOTION_CONTRACT_VERSION: 1;

export type Vec3 = readonly [number, number, number];
export type MotionMode = 'continuous' | 'interrupt' | 'blend';
export type ContactState = 'planted' | 'swing' | 'floating';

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

export interface MotionIntentInput {
  readonly version?: 1;
  readonly prompt: string;
  readonly mode?: MotionMode;
  readonly urgency?: number;
  readonly skillHint?: string;
  readonly mood?: string;
  readonly spatialTarget?: Vec3;
  readonly gazeTarget?: Vec3;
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
