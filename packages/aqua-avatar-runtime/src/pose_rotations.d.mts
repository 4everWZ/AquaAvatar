import type { PoseFrame } from './types.ts';
type Rotations = Record<string, [number, number, number]>;
export function poseRotations(pose: PoseFrame): Rotations;
export function buildPoseRotMap(pose: PoseFrame): Rotations;
