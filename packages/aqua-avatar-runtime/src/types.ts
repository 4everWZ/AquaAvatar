// Shared world coordinate convention matching Tuber_Studio/docs/specs/foundation/interactive-home.md
export const UNIT = 'meters' as const;
export const UP = 'Y' as const;
export const FORWARD = 'Z' as const;
export const ANCHOR = 'bottom-center' as const;

export const COORDINATE_SPEC = Object.freeze({
  unit: UNIT,
  up: UP,
  forward: FORWARD,
  anchor: ANCHOR,
  handedness: 'right-handed' as const,
});

export type AvatarMode = 'desktop_cutout' | 'aqua_space';
export type BookLocation = 'hand' | 'sofa' | 'bookshelf' | 'unknown';
export type SpaceCameraPreset = 'wide' | 'eye' | 'closeup';
export type SpaceItemKind =
  | 'rug'
  | 'bookshelf'
  | 'active_book'
  | 'stomach_basket'
  | 'memory_diary_shelf'
  | 'sofa'
  | 'ocean_window'
  | 'bed'
  | 'desk_lamp';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Pure scene item manifest compatible with Tuber_Studio interactive-home.md.
 * Coordinates are in meters, Y-up, Z-forward, anchored at bottom-center.
 */
export interface SpaceItem {
  id: string;
  kind: SpaceItemKind;
  label: string;
  position: Vec3;
  size: Vec3;
  rotationY: number;
  interactive: boolean;
  visible: boolean;
  metadata?: Record<string, string | number | boolean>;
}

export interface DayNightLighting {
  hour: number;
  period: string;
  skyTop: string;
  skyBottom: string;
  ambientColor: string;
  ambientIntensity: number;
  keyColor: string;
  keyIntensity: number;
  keyPosition: Vec3;
  windowGlow: string;
  windowIntensity: number;
  lampIntensity: number;
  fogColor: string;
}

export interface SpaceLayoutManifest {
  version: 1;
  coordinateSpec: typeof COORDINATE_SPEC;
  mode: AvatarMode;
  roomSize: Vec3;
  hour: number;
  lighting: DayNightLighting;
  cameraPreset: SpaceCameraPreset;
  stomachCount: number;
  items: SpaceItem[];
}

export interface StomachQueueItem {
  id: string;
  name: string;
  sizeBytes?: number;
  mimeType?: string;
  ingestedAtMs?: number;
}

export interface ActivitySnapshot {
  posture: string;
  location: string;
  mood: string;
  bookLocation: BookLocation;
  privacyPaused: boolean;
  stomachItems: StomachQueueItem[];
  lastMotionPrompt: string;
}

export const BLENDSHAPE_KEYS = Object.freeze([
  'Mouth_Gulp_Open',
  'Cheek_Puff_Chew',
  'Eye_Peek_Curious',
  'Eye_Happy_Arc',
  'blink',
  'jawOpen',
] as const);

export type BlendShapeKey = (typeof BLENDSHAPE_KEYS)[number];

export interface BlendShapeMap {
  Mouth_Gulp_Open?: number;
  Cheek_Puff_Chew?: number;
  Eye_Peek_Curious?: number;
  Eye_Happy_Arc?: number;
  blink?: number;
  jawOpen?: number;
  eyeYaw?: number;
  eyePitch?: number;
  [name: string]: number | undefined;
}

/**
 * 60Hz output contract matching packages/motion-engine PoseFrame.
 */
export interface PoseFrame {
  /** A measured, empty-handed ground pose; activity, support and toy solvers own their target. */
  emptyHandLayout?: number;
  timestampMs?: number;
  phase?: number;
  rootOffset?: Vec3;
  rootPosition?: readonly [number, number, number];
  rootYaw?: number;
  secondary?: { finEarL?: number; finEarR?: number };
  footContacts?: { L?: { planted: boolean }; R?: { planted: boolean } };
  tailLocalPitch?: readonly number[];
  tailRoll?: readonly number[];
  headYaw?: number;
  headPitch?: number;
  headRoll?: number;
  chestYaw?: number;
  chestPitch?: number;
  spinePitch?: number;
  shoulderYawL?: number;
  shoulderYawR?: number;
  armPitchL?: number;
  armPitchR?: number;
  legSwingL?: number;
  legSwingR?: number;
  kneeBendL?: number;
  kneeBendR?: number;
  tailAngles?: number[];
  flukeRollL?: number;
  flukeRollR?: number;
  /** Optional signed gaze radians from packages/motion-engine (center = 0). */
  gaze?: { yaw: number; pitch: number };
  /** Encoding of blendShapes.eyeYaw/eyePitch ('signed' [-1,1] per contracts/motion.mjs, or 'unit01' [0,1] center 0.5). */
  eyeEncoding?: 'signed' | 'unit01';
  blendShapes?: BlendShapeMap;
}

export interface LipSyncFrame {
  /** Normalized RMS amplitude [0, 1]. */
  volume: number;
  /** Mouth openness target [0, 1]. */
  openness: number;
  /** Optional coarse viseme tag ('sil' | 'aa' | 'ih' | 'ou' | 'ee' | 'oh'). */
  viseme?: string;
  timestampMs?: number;
}

export interface RenderTickResult {
  drawn: boolean;
  reason: 'active' | 'idle_tick' | 'throttled' | 'hidden' | 'disposed' | 'unchanged';
  drawCount: number;
  frameTimeMs: number;
}

/**
 * Host-injected bridge so the runtime stays decoupled from Tauri, Rust, or Tuber_Studio internals.
 */
export interface AvatarHostBridge {
  onModeChange?: (mode: AvatarMode) => void;
  onItemSelect?: (item: SpaceItem) => void;
  onFileDrop?: (items: StomachQueueItem[]) => void;
  onGulpComplete?: () => void;
  onSpitUndo?: () => void;
  onRequestFrame?: () => void;
}

export interface ModelAssetHandle {
  kind: 'glb' | 'vrm' | 'procedural';
  root?: unknown;
  bones?: Record<string, { rotation: { x: number; y: number; z: number } }>;
  morphTargets?: Record<string, number>;
  dispose?: () => void;
}

export type AvatarModelLoader = (
  url: string,
  options?: { signal?: AbortSignal },
) => Promise<ModelAssetHandle>;

export interface ThreeLike {
  Scene: new () => any;
  PerspectiveCamera: new (fov: number, aspect: number, near: number, far: number) => any;
  WebGLRenderer: new (params?: Record<string, unknown>) => any;
  Color: new (color: string | number) => any;
  Fog?: new (color: string | number, near: number, far: number) => any;
  AmbientLight: new (color: string | number, intensity?: number) => any;
  DirectionalLight: new (color: string | number, intensity?: number) => any;
  PointLight?: new (color: string | number, intensity?: number, distance?: number) => any;
  Group: new () => any;
  Mesh: new (geometry: any, material: any) => any;
  BoxGeometry: new (w: number, h: number, d: number) => any;
  SphereGeometry: new (r: number, ws?: number, hs?: number) => any;
  CylinderGeometry: new (rt: number, rb: number, h: number, rs?: number) => any;
  PlaneGeometry: new (w: number, h: number) => any;
  MeshStandardMaterial?: new (params?: Record<string, unknown>) => any;
  MeshBasicMaterial?: new (params?: Record<string, unknown>) => any;
  ShaderMaterial?: new (params?: Record<string, unknown>) => any;
  Vector3?: new (x?: number, y?: number, z?: number) => any;
  BackSide?: number;
  FrontSide?: number;
}

export interface AvatarMountOptions {
  mode?: AvatarMode;
  hour?: number;
  cameraPreset?: SpaceCameraPreset;
  modelUrl?: string;
  modelLoader?: AvatarModelLoader;
  three?: ThreeLike;
  bridge?: AvatarHostBridge;
  activeFps?: number;
  idleFps?: number;
  initialStomachItems?: StomachQueueItem[];
  initialBookLocation?: BookLocation;
  initialPosture?: string;
  initialMood?: string;
  now?: () => number;
}

export function clamp01(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function clampSigned(value: number | undefined, limit: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= -limit) return -limit;
  if (value >= limit) return limit;
  return value;
}

export function clampBlendShapes(input: BlendShapeMap = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of BLENDSHAPE_KEYS) {
    out[key] = clamp01(input[key]);
  }
  out.eyeYaw = clampSigned(input.eyeYaw, 0.55);
  out.eyePitch = clampSigned(input.eyePitch, 0.45);
  for (const [key, value] of Object.entries(input)) {
    if (key in out) continue;
    if (typeof value === 'number') {
      out[key] = clamp01(value);
    }
  }
  return out;
}

export function validateSpaceItem(item: SpaceItem): boolean {
  if (!item || typeof item.id !== 'string' || !item.id) return false;
  if (typeof item.label !== 'string' || !item.label) return false;
  const isVec = (v: Vec3) =>
    v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
  if (!isVec(item.position) || !isVec(item.size)) return false;
  // Bottom-center anchor invariant: ground-resting items sit at y >= 0 and have positive dimensions.
  if (item.position.y < -1e-4) return false;
  if (item.size.x <= 0 || item.size.y <= 0 || item.size.z <= 0) return false;
  if (!Number.isFinite(item.rotationY)) return false;
  return true;
}
