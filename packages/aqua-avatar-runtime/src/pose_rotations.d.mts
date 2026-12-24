import type { PoseFrame } from './types.ts';
export function faceWeights(targets: readonly {name:string}[], bs?: Record<string,number>): Record<string,number> | undefined;
type Rotations = Record<string, [number, number, number]>;
export function poseRotations(pose: PoseFrame): Rotations;
export function buildPoseRotMap(pose: PoseFrame): Rotations;
interface BindNode {
  name: string;
  parent: number;
  translation?: readonly number[];
  rotation?: readonly number[];
  scale?: readonly number[];
  matrix?: Float32Array | null;
  t?: readonly number[];
  r?: readonly number[];
  s?: readonly number[];
  m?: Float32Array | null;
}
export function evaluatePoseWorldMatrices(nodes: readonly BindNode[], pose: PoseFrame): Float32Array[];
export function getTailSpan(nodes: readonly BindNode[], world: readonly Float32Array[]): { origin: [number, number, number]; length: number; pelvis: [number, number, number] | null } | null;
export function getFloorSquatReadiness(nodes: readonly BindNode[], pose: PoseFrame): boolean;
export function getActivityAnchors(nodes: readonly BindNode[], world: readonly Float32Array[], pose: PoseFrame): {
  seat: [number, number, number];
  seatRadius: [number, number];
  hands: [[number, number, number], [number, number, number]];
  mouth: [number, number, number];
  forward: [number, number, number];
  scale: number;
  floorSquat?: boolean;
} | null;
export function prepareTailFloorSamples(asset: {
  nodes: readonly BindNode[];
  skins: readonly { joints: readonly number[]; inverseBindMatrices?: readonly Float32Array[]; ibms?: readonly Float32Array[] }[];
  meshes: readonly { primitives: readonly {
    positions?: Float32Array; pos?: Float32Array;
    joints: Uint16Array | null; weights: Float32Array | null;
  }[] }[];
}): void;
