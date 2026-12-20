// AquaSpace cozy ocean loft scene definition & Three.js builder.
// World convention: meters, Y-up, Z-forward, bottom-center anchor (matches Tuber_Studio interactive-home.md).

import {
  COORDINATE_SPEC,
  validateSpaceItem,
  type ActivitySnapshot,
  type AvatarMode,
  type DayNightLighting,
  type SpaceCameraPreset,
  type SpaceItem,
  type SpaceLayoutManifest,
  type ThreeLike,
} from './types.ts';

export const AQUA_SPACE_ROOM_SIZE = Object.freeze({ x: 4.8, y: 2.9, z: 4.0 });

export const AQUA_SPACE_CAMERA_PRESETS: Readonly<
  Record<SpaceCameraPreset, { position: [number, number, number]; target: [number, number, number]; fov: number }>
> = Object.freeze({
  wide: { position: [0.0, 1.55, 3.65], target: [0.0, 0.58, 0.0], fov: 38 },
  eye: { position: [0.0, 0.85, 2.25], target: [0.0, 0.52, 0.0], fov: 34 },
  closeup: { position: [0.18, 0.72, 1.38], target: [0.0, 0.58, 0.02], fov: 30 },
});

export function normalizeHour(hour: number): number {
  if (!Number.isFinite(hour)) return 12;
  return ((Math.floor(hour) % 24) + 24) % 24;
}

/** Matches packages/companion/src/world_state.rs period_from_hour(). */
export function periodFromHour(hour: number): string {
  const h = normalizeHour(hour);
  if (h >= 5 && h <= 6) return '清晨';
  if (h >= 7 && h <= 10) return '上午';
  if (h >= 11 && h <= 12) return '中午';
  if (h >= 13 && h <= 16) return '下午';
  if (h >= 17 && h <= 18) return '傍晚';
  if (h >= 19 && h <= 22) return '晚上';
  return '深夜';
}

export function computeDayNightLighting(hour: number): DayNightLighting {
  const h = normalizeHour(hour);
  const period = periodFromHour(h);
  if (h >= 5 && h <= 6) {
    return {
      hour: h,
      period,
      skyTop: '#244675',
      skyBottom: '#f2b8a2',
      ambientColor: '#a6c1e8',
      ambientIntensity: 0.72,
      keyColor: '#ffd4b8',
      keyIntensity: 0.95,
      keyPosition: { x: 2.2, y: 2.2, z: 1.8 },
      windowGlow: '#f6d2be',
      windowIntensity: 0.75,
      lampIntensity: 0.55,
      fogColor: '#36567e',
    };
  }
  if (h >= 7 && h <= 16) {
    return {
      hour: h,
      period,
      skyTop: '#2c82c9',
      skyBottom: '#9be7f5',
      ambientColor: '#cbeeff',
      ambientIntensity: 0.95,
      keyColor: '#fff8ec',
      keyIntensity: 1.15,
      keyPosition: { x: 1.8, y: 3.1, z: 2.2 },
      windowGlow: '#b9f3ff',
      windowIntensity: 1.0,
      lampIntensity: 0.15,
      fogColor: '#8ad3ec',
    };
  }
  if (h >= 17 && h <= 18) {
    return {
      hour: h,
      period,
      skyTop: '#273a6e',
      skyBottom: '#f4a28a',
      ambientColor: '#9fb4e0',
      ambientIntensity: 0.78,
      keyColor: '#ffc69c',
      keyIntensity: 0.9,
      keyPosition: { x: -2.1, y: 1.9, z: 1.8 },
      windowGlow: '#f7b999',
      windowIntensity: 0.8,
      lampIntensity: 0.75,
      fogColor: '#4c5f8c',
    };
  }
  if (h >= 19 && h <= 22) {
    return {
      hour: h,
      period,
      skyTop: '#10244a',
      skyBottom: '#1f5382',
      ambientColor: '#4f7bb5',
      ambientIntensity: 0.55,
      keyColor: '#9cd6f7',
      keyIntensity: 0.58,
      keyPosition: { x: 1.4, y: 2.4, z: 1.9 },
      windowGlow: '#4ea7d9',
      windowIntensity: 0.55,
      lampIntensity: 1.15,
      fogColor: '#173157',
    };
  }
  return {
    hour: h,
    period,
    skyTop: '#09152d',
    skyBottom: '#123156',
    ambientColor: '#2d4d7c',
    ambientIntensity: 0.42,
    keyColor: '#76b5e0',
    keyIntensity: 0.4,
    keyPosition: { x: 1.0, y: 2.3, z: 1.6 },
    windowGlow: '#2e6ea3',
    windowIntensity: 0.35,
    lampIntensity: 0.95,
    fogColor: '#0e203d',
  };
}

export interface AquaSpaceState {
  mode: AvatarMode;
  hour: number;
  cameraPreset: SpaceCameraPreset;
  activity: ActivitySnapshot;
}

export function createAquaSpaceState(init?: Partial<AquaSpaceState>): AquaSpaceState {
  return {
    mode: init?.mode ?? 'desktop_cutout',
    hour: normalizeHour(init?.hour ?? 14),
    cameraPreset: init?.cameraPreset ?? 'wide',
    activity: {
      posture: init?.activity?.posture ?? 'idle',
      location: init?.activity?.location ?? 'room',
      mood: init?.activity?.mood ?? 'calm',
      bookLocation: init?.activity?.bookLocation ?? 'bookshelf',
      privacyPaused: init?.activity?.privacyPaused ?? false,
      stomachItems: init?.activity?.stomachItems ? [...init.activity.stomachItems] : [],
      lastMotionPrompt: init?.activity?.lastMotionPrompt ?? '',
    },
  };
}

/** Toggles between transparent desktop cutout and cozy AquaSpace while preserving all live state. */
export function setAquaSpaceMode(state: AquaSpaceState, mode: AvatarMode): AquaSpaceState {
  return {
    ...state,
    mode,
    activity: {
      ...state.activity,
      stomachItems: [...state.activity.stomachItems],
    },
  };
}

/** Generates the pure SpaceLayoutManifest compatible with Tuber_Studio interactive-home.md. */
export function createAquaSpaceManifest(state: AquaSpaceState): SpaceLayoutManifest {
  const hour = normalizeHour(state.hour);
  const lighting = computeDayNightLighting(hour);
  const stomachCount = state.activity.stomachItems.length;
  const bookLoc = state.activity.bookLocation;
  const bookPos =
    bookLoc === 'sofa'
      ? { x: -0.78, y: 0.44, z: -0.45 }
      : bookLoc === 'hand'
        ? { x: 0.08, y: 0.42, z: 0.24 }
        : { x: -1.45, y: 0.88, z: -1.42 };

  const items: SpaceItem[] = [
    {
      id: 'floor_rug',
      kind: 'rug',
      label: '潮汐圆毯',
      position: { x: 0.0, y: 0.0, z: 0.05 },
      size: { x: 2.35, y: 0.02, z: 1.95 },
      rotationY: 0,
      interactive: false,
      visible: true,
      metadata: { color: '#2b6da8' },
    },
    {
      id: 'ocean_window',
      kind: 'ocean_window',
      label: '深海观景窗',
      position: { x: 0.0, y: 0.92, z: -1.92 },
      size: { x: 2.1, y: 1.38, z: 0.12 },
      rotationY: 0,
      interactive: true,
      visible: true,
      metadata: { period: lighting.period, glow: lighting.windowGlow },
    },
    {
      id: 'bookshelf',
      kind: 'bookshelf',
      label: '海洋书架',
      position: { x: -1.55, y: 0.0, z: -1.48 },
      size: { x: 0.88, y: 1.65, z: 0.36 },
      rotationY: 0.18,
      interactive: true,
      visible: true,
    },
    {
      id: 'active_book',
      kind: 'active_book',
      label: '正在读的书',
      position: bookPos,
      size: { x: 0.22, y: 0.05, z: 0.28 },
      rotationY: bookLoc === 'sofa' ? -0.35 : 0.0,
      interactive: true,
      visible: bookLoc !== 'unknown',
      metadata: { bookLocation: bookLoc },
    },
    {
      id: 'stomach_basket',
      kind: 'stomach_basket',
      label: '小肚子暂存篮',
      position: { x: 0.92, y: 0.0, z: 0.32 },
      size: { x: 0.56, y: 0.34, z: 0.46 },
      rotationY: -0.22,
      interactive: true,
      visible: true,
      metadata: {
        stomachCount,
        glowing: stomachCount > 0,
        glowIntensity: stomachCount > 0 ? Math.min(1, 0.35 + stomachCount * 0.15) : 0.08,
      },
    },
    {
      id: 'memory_diary_shelf',
      kind: 'memory_diary_shelf',
      label: '回忆日记架',
      position: { x: 1.52, y: 0.0, z: -1.45 },
      size: { x: 0.82, y: 1.32, z: 0.32 },
      rotationY: -0.2,
      interactive: true,
      visible: true,
      metadata: { style: 'layered-diary-ledger' },
    },
    {
      id: 'sofa',
      kind: 'sofa',
      label: '浅海布艺沙发',
      position: { x: -1.05, y: 0.0, z: -0.35 },
      size: { x: 1.28, y: 0.72, z: 0.68 },
      rotationY: 0.52,
      interactive: true,
      visible: true,
    },
    {
      id: 'bed',
      kind: 'bed',
      label: '贝壳小床',
      position: { x: 1.38, y: 0.0, z: -0.2 },
      size: { x: 1.15, y: 0.58, z: 1.52 },
      rotationY: -0.38,
      interactive: true,
      visible: true,
    },
    {
      id: 'desk_lamp',
      kind: 'desk_lamp',
      label: '琥珀台灯',
      position: { x: 1.62, y: 0.58, z: -1.05 },
      size: { x: 0.24, y: 0.38, z: 0.24 },
      rotationY: 0,
      interactive: true,
      visible: true,
      metadata: { intensity: lighting.lampIntensity },
    },
  ];

  for (const item of items) {
    if (!validateSpaceItem(item)) {
      throw new RangeError(`Invalid AquaSpace item manifest: ${item.id}`);
    }
  }

  return {
    version: 1,
    coordinateSpec: COORDINATE_SPEC,
    mode: state.mode,
    roomSize: { ...AQUA_SPACE_ROOM_SIZE },
    hour,
    lighting,
    cameraPreset: state.cameraPreset,
    stomachCount,
    items,
  };
}

/**
 * Builds the procedural AquaSpace loft using an injected Three.js module.
 * Each item mesh uses bottom-center anchoring so y=0 rests squarely on the floor.
 */
export function buildAquaSpaceThreeScene(THREE: ThreeLike, manifest: SpaceLayoutManifest) {
  const group = new THREE.Group();
  group.name = 'AquaSpace';

  const makeMat = (color: string, opts: Record<string, unknown> = {}) => {
    if (THREE.MeshStandardMaterial) {
      return new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.05, ...opts });
    }
    return new THREE.MeshBasicMaterial!({ color, ...opts });
  };

  // Floor & rear/side walls only in aqua_space mode.
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(manifest.roomSize.x, 0.06, manifest.roomSize.z),
    makeMat('#1d3f6b'),
  );
  floor.position.set(0, -0.03, 0);
  floor.name = 'room_floor';
  group.add(floor);

  const backWall = new THREE.Mesh(
    new THREE.BoxGeometry(manifest.roomSize.x, manifest.roomSize.y, 0.08),
    makeMat('#173357'),
  );
  backWall.position.set(0, manifest.roomSize.y / 2, -manifest.roomSize.z / 2);
  backWall.name = 'room_back_wall';
  group.add(backWall);

  const itemMeshes: Record<string, any> = {};
  for (const item of manifest.items) {
    if (!item.visible) continue;
    let mesh: any;
    const isStomach = item.kind === 'stomach_basket';
    const isWindow = item.kind === 'ocean_window';
    const color =
      item.kind === 'rug'
        ? '#2b6da8'
        : isWindow
          ? manifest.lighting.windowGlow
          : isStomach
            ? manifest.stomachCount > 0
              ? '#58e3ff'
              : '#3e88b8'
            : item.kind === 'sofa'
              ? '#3d6ea3'
              : item.kind === 'bed'
                ? '#d7eef7'
                : item.kind === 'active_book'
                  ? '#f2be6b'
                  : item.kind === 'desk_lamp'
                    ? '#ffd98a'
                    : '#2a4c7a';

    const geo = new THREE.BoxGeometry(item.size.x, item.size.y, item.size.z);
    const matOpts: Record<string, unknown> = {};
    if (isStomach && manifest.stomachCount > 0) {
      matOpts.emissive = '#38d7f5';
      matOpts.emissiveIntensity = Number(item.metadata?.glowIntensity ?? 0.6);
    } else if (isWindow) {
      matOpts.emissive = manifest.lighting.windowGlow;
      matOpts.emissiveIntensity = manifest.lighting.windowIntensity;
    } else if (item.kind === 'desk_lamp') {
      matOpts.emissive = '#ffca6b';
      matOpts.emissiveIntensity = manifest.lighting.lampIntensity;
    }
    mesh = new THREE.Mesh(geo, makeMat(color, matOpts));
    // Shift Y by half height so manifest position stays strictly bottom-center anchored.
    mesh.position.set(item.position.x, item.position.y + item.size.y / 2, item.position.z);
    mesh.rotation.y = item.rotationY;
    mesh.name = item.id;
    mesh.userData = { spaceItem: item };
    group.add(mesh);
    itemMeshes[item.id] = mesh;
  }

  return { group, itemMeshes };
}
