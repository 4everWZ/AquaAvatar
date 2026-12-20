// Lightweight, zero-Tauri AvatarController binding 60Hz motion-engine PoseFrame
// to either an injected GLB/VRM handle or the articulated procedural Chibi Aqua fallback.

import {
  createAquaSpaceManifest,
  createAquaSpaceState,
  normalizeHour,
  setAquaSpaceMode,
  type AquaSpaceState,
} from './aqua_space.ts';
import { createThreeSceneBridge, type ThreeSceneBridge } from './three_adapter.ts';
import {
  clamp01,
  clampBlendShapes,
  clampSigned,
  COORDINATE_SPEC,
  type ActivitySnapshot,
  type AvatarHostBridge,
  type AvatarMode,
  type AvatarMountOptions,
  type BookLocation,
  type LipSyncFrame,
  type ModelAssetHandle,
  type PoseFrame,
  type RenderTickResult,
  type SpaceCameraPreset,
  type SpaceLayoutManifest,
  type StomachQueueItem,
} from './types.ts';

export const TAIL_SEGMENT_COUNT = 7;
export const MAX_FLUKE_ROLL_RAD = 0.45; // Strict anti-flip axial roll guard.

export interface ChibiFallbackPart {
  name: string;
  parent: string | null;
  material: 'face' | 'hair' | 'body' | 'outline' | 'accent';
  position: [number, number, number];
  size: [number, number, number];
  metadata?: Record<string, string | number | boolean>;
}

/**
 * Articulated Chibi Aqua fallback anatomy (height ~0.85m, bottom-center anchor at y=0,
 * Z-forward, Y-up) with whale ears, gradient hair, maid apron, and 7-segment whale tail + flukes.
 */
export function buildChibiFallbackParts(): ChibiFallbackPart[] {
  const parts: ChibiFallbackPart[] = [
    { name: 'Foot_L', parent: 'Hips', material: 'body', position: [-0.075, 0.03, 0.01], size: [0.068, 0.06, 0.11] },
    { name: 'Foot_R', parent: 'Hips', material: 'body', position: [0.075, 0.03, 0.01], size: [0.068, 0.06, 0.11] },
    { name: 'Hips', parent: null, material: 'body', position: [0.0, 0.24, 0.0], size: [0.21, 0.12, 0.16] },
    { name: 'Skirt_Apron', parent: 'Hips', material: 'accent', position: [0.0, 0.26, 0.045], size: [0.22, 0.17, 0.15], metadata: { emblem: 'spouting_whale', goldTrim: true } },
    { name: 'Spine', parent: 'Hips', material: 'body', position: [0.0, 0.34, 0.0], size: [0.16, 0.11, 0.12] },
    { name: 'Chest', parent: 'Spine', material: 'body', position: [0.0, 0.44, 0.0], size: [0.18, 0.12, 0.13], metadata: { brooch: 'blue_jewel_gold' } },
    { name: 'Arm_L', parent: 'Chest', material: 'body', position: [-0.125, 0.42, 0.0], size: [0.065, 0.15, 0.065] },
    { name: 'Arm_R', parent: 'Chest', material: 'body', position: [0.125, 0.42, 0.0], size: [0.065, 0.15, 0.065] },
    { name: 'Head', parent: 'Chest', material: 'face', position: [0.0, 0.64, 0.01], size: [0.28, 0.26, 0.25], metadata: { faceSdf: true } },
    { name: 'Hair_Back', parent: 'Head', material: 'hair', position: [0.0, 0.62, -0.09], size: [0.33, 0.34, 0.16], metadata: { gradient: 'deep-sea-to-aqua', angelRing: true } },
    { name: 'Hair_Bangs', parent: 'Head', material: 'hair', position: [0.0, 0.72, 0.095], size: [0.26, 0.11, 0.09], metadata: { gradient: 'deep-sea-to-aqua', angelRing: true } },
    { name: 'Headband', parent: 'Head', material: 'accent', position: [0.0, 0.79, 0.01], size: [0.26, 0.055, 0.08], metadata: { frilled: true } },
    { name: 'FinEar_L', parent: 'Head', material: 'hair', position: [-0.165, 0.69, -0.01], size: [0.09, 0.08, 0.04], metadata: { innerFrill: true } },
    { name: 'FinEar_R', parent: 'Head', material: 'hair', position: [0.165, 0.69, -0.01], size: [0.09, 0.08, 0.04], metadata: { innerFrill: true } },
  ];

  // 7-segment anatomically tapering whale tail curving back (-Z) and resting near floor (y >= 0.025).
  for (let i = 0; i < TAIL_SEGMENT_COUNT; i++) {
    const t = i / (TAIL_SEGMENT_COUNT - 1);
    const width = 0.15 * (1 - t * 0.62);
    const height = 0.115 * (1 - t * 0.66);
    const segLen = 0.078;
    const z = -0.09 - i * 0.068;
    const y = Math.max(0.032, 0.21 * (1 - t * 0.82) + Math.sin(t * Math.PI) * 0.02);
    parts.push({
      name: `Tail_0${i + 1}`,
      parent: i === 0 ? 'Hips' : `Tail_0${i}`,
      material: 'hair',
      position: [0.0, Number(y.toFixed(4)), Number(z.toFixed(4))],
      size: [Number(width.toFixed(4)), Number(height.toFixed(4)), segLen],
      metadata: { ventralFade: true, noDorsalFin: true },
    });
  }

  parts.push(
    {
      name: 'Tail_Fluke_L',
      parent: 'Tail_07',
      material: 'hair',
      position: [-0.12, 0.036, -0.56],
      size: [0.18, 0.024, 0.12],
      metadata: { horizontalFluke: true, antiFlipClampRad: MAX_FLUKE_ROLL_RAD },
    },
    {
      name: 'Tail_Fluke_R',
      parent: 'Tail_07',
      material: 'hair',
      position: [0.12, 0.036, -0.56],
      size: [0.18, 0.024, 0.12],
      metadata: { horizontalFluke: true, antiFlipClampRad: MAX_FLUKE_ROLL_RAD },
    },
  );
  return parts;
}

export interface AppliedRigState {
  bones: Record<string, { x: number; y: number; z: number }>;
  blendShapes: Record<string, number>;
  tailAngles: number[];
  flukeRollL: number;
  flukeRollR: number;
  rootOffset: { x: number; y: number; z: number };
}

export class AvatarController {
  private readonly bridge: AvatarHostBridge;
  private readonly now: () => number;
  private readonly activeFps: number;
  private readonly idleFps: number;
  private readonly abort = new AbortController();

  private spaceState: AquaSpaceState;
  private manifest: SpaceLayoutManifest;
  private model: ModelAssetHandle;
  private sceneBridge: ThreeSceneBridge | null = null;
  private fallbackParts: ChibiFallbackPart[];

  private hidden = false;
  private disposed = false;
  private dirty = true;
  private drawCount = 0;
  private lastDrawMs = -Infinity;
  private lastFrameMs = 0;

  private cursorTarget = { x: 0, y: 0 };
  private dragOver = false;
  private gulpTimerSec = 0;
  private spitTimerSec = 0;
  private lipSync: LipSyncFrame = { volume: 0, openness: 0, viseme: 'sil' };
  private currentPose: PoseFrame = {};
  private appliedRig: AppliedRigState;

  constructor(container: any, options: AvatarMountOptions = {}) {
    this.bridge = options.bridge ?? {};
    this.now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.activeFps = Math.max(1, options.activeFps ?? 60);
    this.idleFps = Math.max(1, options.idleFps ?? 15);
    this.spaceState = createAquaSpaceState({
      mode: options.mode ?? 'desktop_cutout',
      hour: options.hour ?? 14,
      cameraPreset: options.cameraPreset ?? 'wide',
      activity: {
        posture: options.initialPosture ?? 'idle',
        location: 'room',
        mood: options.initialMood ?? 'calm',
        bookLocation: options.initialBookLocation ?? 'bookshelf',
        privacyPaused: false,
        stomachItems: options.initialStomachItems ?? [],
        lastMotionPrompt: '',
      },
    });
    this.manifest = createAquaSpaceManifest(this.spaceState);
    this.fallbackParts = buildChibiFallbackParts();
    this.model = { kind: 'procedural' };
    this.appliedRig = this.createEmptyRigState();

    if (options.three) {
      this.sceneBridge = createThreeSceneBridge(options.three, container, this.manifest);
    }
    if (options.modelUrl && options.modelLoader) {
      void this.loadModel(options.modelUrl, options.modelLoader);
    }
  }

  private createEmptyRigState(): AppliedRigState {
    return {
      bones: {},
      blendShapes: clampBlendShapes({}),
      tailAngles: Array(TAIL_SEGMENT_COUNT).fill(0),
      flukeRollL: 0,
      flukeRollR: 0,
      rootOffset: { x: 0, y: 0, z: 0 },
    };
  }

  get coordinateSpec() {
    return COORDINATE_SPEC;
  }

  get mode(): AvatarMode {
    return this.spaceState.mode;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  get totalDraws(): number {
    return this.drawCount;
  }

  get modelKind(): ModelAssetHandle['kind'] {
    return this.model.kind;
  }

  getFallbackParts(): readonly ChibiFallbackPart[] {
    return this.fallbackParts;
  }

  getManifest(): SpaceLayoutManifest {
    return this.manifest;
  }

  getActivityState(): ActivitySnapshot {
    return {
      ...this.spaceState.activity,
      stomachItems: [...this.spaceState.activity.stomachItems],
    };
  }

  getAppliedRigState(): AppliedRigState {
    return {
      bones: { ...this.appliedRig.bones },
      blendShapes: { ...this.appliedRig.blendShapes },
      tailAngles: [...this.appliedRig.tailAngles],
      flukeRollL: this.appliedRig.flukeRollL,
      flukeRollR: this.appliedRig.flukeRollR,
      rootOffset: { ...this.appliedRig.rootOffset },
    };
  }

  async loadModel(url: string, loader: NonNullable<AvatarMountOptions['modelLoader']>): Promise<boolean> {
    if (this.disposed) return false;
    try {
      const next = await loader(url, { signal: this.abort.signal });
      if (this.disposed) {
        next.dispose?.();
        return false;
      }
      this.model.dispose?.();
      this.model = next;
      this.dirty = true;
      return true;
    } catch {
      return false;
    }
  }

  setMode(mode: AvatarMode): SpaceLayoutManifest {
    if (this.disposed) return this.manifest;
    if (this.spaceState.mode !== mode) {
      this.spaceState = setAquaSpaceMode(this.spaceState, mode);
      this.manifest = createAquaSpaceManifest(this.spaceState);
      this.sceneBridge?.syncManifest(this.manifest);
      this.dirty = true;
      this.bridge.onModeChange?.(mode);
    }
    return this.manifest;
  }

  toggleMode(): AvatarMode {
    const next: AvatarMode = this.spaceState.mode === 'desktop_cutout' ? 'aqua_space' : 'desktop_cutout';
    this.setMode(next);
    return next;
  }

  setCameraPreset(preset: SpaceCameraPreset): void {
    if (this.disposed) return;
    this.spaceState = { ...this.spaceState, cameraPreset: preset };
    this.manifest = createAquaSpaceManifest(this.spaceState);
    this.sceneBridge?.syncManifest(this.manifest);
    this.dirty = true;
  }

  setHour(hour: number): void {
    if (this.disposed) return;
    this.spaceState = { ...this.spaceState, hour: normalizeHour(hour) };
    this.manifest = createAquaSpaceManifest(this.spaceState);
    this.sceneBridge?.syncManifest(this.manifest);
    this.dirty = true;
  }

  setBookLocation(bookLocation: BookLocation): void {
    if (this.disposed) return;
    this.spaceState = {
      ...this.spaceState,
      activity: { ...this.spaceState.activity, bookLocation },
    };
    this.manifest = createAquaSpaceManifest(this.spaceState);
    this.sceneBridge?.syncManifest(this.manifest);
    this.dirty = true;
  }

  setActivityPatch(patch: Partial<ActivitySnapshot>): void {
    if (this.disposed) return;
    this.spaceState = {
      ...this.spaceState,
      activity: {
        ...this.spaceState.activity,
        ...patch,
        stomachItems: patch.stomachItems ? [...patch.stomachItems] : [...this.spaceState.activity.stomachItems],
      },
    };
    this.manifest = createAquaSpaceManifest(this.spaceState);
    this.sceneBridge?.syncManifest(this.manifest);
    this.dirty = true;
  }

  setStomachQueue(items: StomachQueueItem[]): void {
    this.setActivityPatch({ stomachItems: items });
  }

  handleFileDrop(items: StomachQueueItem[]): void {
    if (this.disposed || !items.length) return;
    const merged = [...this.spaceState.activity.stomachItems, ...items];
    this.setStomachQueue(merged);
    this.dragOver = false;
    this.triggerGulp();
    this.bridge.onFileDrop?.(items);
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (!hidden) this.dirty = true;
  }

  setCursorTarget(nx: number, ny: number): void {
    if (this.disposed) return;
    this.cursorTarget = {
      x: clampSigned(nx, 1),
      y: clampSigned(ny, 1),
    };
    this.dirty = true;
  }

  setDragOver(active: boolean): void {
    if (this.disposed || this.dragOver === active) return;
    this.dragOver = active;
    this.dirty = true;
  }

  triggerGulp(): void {
    if (this.disposed) return;
    this.gulpTimerSec = 0.85;
    this.spitTimerSec = 0;
    this.dirty = true;
  }

  triggerSpit(): void {
    if (this.disposed) return;
    this.spitTimerSec = 0.7;
    this.gulpTimerSec = 0;
    this.dirty = true;
    this.bridge.onSpitUndo?.();
  }

  setLipSync(frame: LipSyncFrame): void {
    if (this.disposed) return;
    this.lipSync = {
      volume: clamp01(frame.volume),
      openness: clamp01(frame.openness),
      viseme: frame.viseme ?? 'sil',
      timestampMs: frame.timestampMs,
    };
    this.dirty = true;
  }

  applyPoseFrame(pose: PoseFrame, dtSec = 1 / 60): AppliedRigState {
    this.currentPose = pose;
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(dtSec, 0.25) : 1 / 60;
    const prevGulp = this.gulpTimerSec;
    this.gulpTimerSec = Math.max(0, this.gulpTimerSec - dt);
    this.spitTimerSec = Math.max(0, this.spitTimerSec - dt);
    if (prevGulp > 0 && this.gulpTimerSec === 0) {
      this.bridge.onGulpComplete?.();
    }

    const gulpOpen = this.dragOver
      ? 0.78
      : this.gulpTimerSec > 0.45
        ? clamp01((this.gulpTimerSec - 0.45) / 0.4)
        : 0;
    const chewPuff =
      this.gulpTimerSec > 0 && this.gulpTimerSec <= 0.45
        ? clamp01(Math.sin((this.gulpTimerSec / 0.45) * Math.PI * 3) * 0.5 + 0.5)
        : 0;
    const spitOpen = this.spitTimerSec > 0 ? clamp01(Math.sin((this.spitTimerSec / 0.7) * Math.PI)) : 0;

    const headYaw = (pose.headYaw ?? 0) + this.cursorTarget.x * 0.32;
    const headPitch = (pose.headPitch ?? 0) + this.cursorTarget.y * 0.2 + (this.dragOver ? -0.14 : 0);
    const headRoll = pose.headRoll ?? 0;

    const decodeEye = (raw: number | undefined): number => {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
      return pose.eyeEncoding === 'unit01' ? (raw - 0.5) * 2 : raw;
    };
    const baseEyeYaw = pose.gaze ? pose.gaze.yaw : decodeEye(pose.blendShapes?.eyeYaw);
    const baseEyePitch = pose.gaze ? pose.gaze.pitch : decodeEye(pose.blendShapes?.eyePitch);

    const blendShapes = clampBlendShapes({
      ...pose.blendShapes,
      Mouth_Gulp_Open: Math.max(pose.blendShapes?.Mouth_Gulp_Open ?? 0, gulpOpen, spitOpen * 0.75),
      Cheek_Puff_Chew: Math.max(pose.blendShapes?.Cheek_Puff_Chew ?? 0, chewPuff),
      Eye_Peek_Curious: Math.max(pose.blendShapes?.Eye_Peek_Curious ?? 0, this.dragOver ? 0.55 : 0),
      jawOpen: Math.max(pose.blendShapes?.jawOpen ?? 0, this.lipSync.openness, gulpOpen * 0.8, spitOpen),
      eyeYaw: baseEyeYaw + this.cursorTarget.x * 0.45,
      eyePitch: baseEyePitch + this.cursorTarget.y * 0.35,
    });

    const tailAngles = Array.from({ length: TAIL_SEGMENT_COUNT }, (_, i) =>
      clampSigned(pose.tailAngles?.[i] ?? 0, 0.55),
    );
    const flukeRollL = clampSigned(pose.flukeRollL ?? 0, MAX_FLUKE_ROLL_RAD);
    const flukeRollR = clampSigned(pose.flukeRollR ?? 0, MAX_FLUKE_ROLL_RAD);

    const bones: Record<string, { x: number; y: number; z: number }> = {
      Head: { x: headPitch, y: headYaw, z: headRoll },
      Chest: { x: pose.chestPitch ?? 0, y: pose.chestYaw ?? 0, z: 0 },
      Spine: { x: pose.spinePitch ?? 0, y: 0, z: 0 },
      UpperArm_L: { x: pose.armPitchL ?? 0, y: pose.shoulderYawL ?? 0, z: 0 },
      UpperArm_R: { x: pose.armPitchR ?? 0, y: pose.shoulderYawR ?? 0, z: 0 },
      UpperLeg_L: { x: pose.legSwingL ?? 0, y: 0, z: 0 },
      UpperLeg_R: { x: pose.legSwingR ?? 0, y: 0, z: 0 },
      LowerLeg_L: { x: pose.kneeBendL ?? 0, y: 0, z: 0 },
      LowerLeg_R: { x: pose.kneeBendR ?? 0, y: 0, z: 0 },
      Tail_Fluke_L: { x: 0, y: 0, z: flukeRollL },
      Tail_Fluke_R: { x: 0, y: 0, z: flukeRollR },
    };
    for (let i = 0; i < TAIL_SEGMENT_COUNT; i++) {
      bones[`Tail_0${i + 1}`] = { x: 0, y: tailAngles[i], z: 0 };
    }

    if (this.model.bones) {
      for (const [name, rot] of Object.entries(bones)) {
        const bone = this.model.bones[name];
        if (bone?.rotation) {
          bone.rotation.x = rot.x;
          bone.rotation.y = rot.y;
          bone.rotation.z = rot.z;
        }
      }
    }
    if (this.model.morphTargets) {
      Object.assign(this.model.morphTargets, blendShapes);
    }

    this.appliedRig = {
      bones,
      blendShapes,
      tailAngles,
      flukeRollL,
      flukeRollR,
      rootOffset: {
        x: pose.rootOffset?.x ?? 0,
        y: Math.max(0, pose.rootOffset?.y ?? 0),
        z: pose.rootOffset?.z ?? 0,
      },
    };
    this.dirty = true;
    return this.getAppliedRigState();
  }

  private isActiveInteraction(): boolean {
    return (
      this.dragOver ||
      this.gulpTimerSec > 0 ||
      this.spitTimerSec > 0 ||
      this.lipSync.volume > 0.02 ||
      this.lipSync.openness > 0.02
    );
  }

  /** Renders one frame honoring hidden=0-draws and idle auto-throttling rules. */
  renderFrame(nowMs = this.now()): RenderTickResult {
    if (this.disposed) {
      return { drawn: false, reason: 'disposed', drawCount: this.drawCount, frameTimeMs: 0 };
    }
    if (this.hidden) {
      return { drawn: false, reason: 'hidden', drawCount: this.drawCount, frameTimeMs: 0 };
    }

    const active = this.isActiveInteraction() || this.dirty;
    const minIntervalMs = 1000 / (active ? this.activeFps : this.idleFps);
    const elapsed = nowMs - this.lastDrawMs;

    if (Number.isFinite(this.lastDrawMs) && elapsed < minIntervalMs - 0.01) {
      return {
        drawn: false,
        reason: active ? 'throttled' : 'unchanged',
        drawCount: this.drawCount,
        frameTimeMs: this.lastFrameMs,
      };
    }

    const t0 = this.now();
    this.sceneBridge?.render();
    this.bridge.onRequestFrame?.();
    this.lastFrameMs = Math.max(0, this.now() - t0);
    this.lastDrawMs = nowMs;
    this.drawCount += 1;
    const wasDirty = this.dirty;
    this.dirty = false;

    return {
      drawn: true,
      reason: this.isActiveInteraction() || wasDirty ? 'active' : 'idle_tick',
      drawCount: this.drawCount,
      frameTimeMs: this.lastFrameMs,
    };
  }

  resize(width: number, height: number): void {
    if (this.disposed) return;
    this.sceneBridge?.resize(width, height);
    this.dirty = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.model.dispose?.();
    this.sceneBridge?.dispose();
    this.sceneBridge = null;
  }
}

export function mountAquaAvatar(container: any, options: AvatarMountOptions = {}): AvatarController {
  return new AvatarController(container, options);
}
