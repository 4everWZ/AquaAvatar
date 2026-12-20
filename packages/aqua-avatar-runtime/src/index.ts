// Clean barrel export for @aqua-avatar/runtime (zero Tauri, Rust, or desktop OS dependencies).
export {
  ANCHOR,
  BLENDSHAPE_KEYS,
  COORDINATE_SPEC,
  FORWARD,
  UNIT,
  UP,
  clamp01,
  clampBlendShapes,
  clampSigned,
  validateSpaceItem,
  type ActivitySnapshot,
  type AvatarHostBridge,
  type AvatarMode,
  type AvatarModelLoader,
  type AvatarMountOptions,
  type BlendShapeKey,
  type BlendShapeMap,
  type BookLocation,
  type DayNightLighting,
  type LipSyncFrame,
  type ModelAssetHandle,
  type PoseFrame,
  type RenderTickResult,
  type SpaceCameraPreset,
  type SpaceItem,
  type SpaceItemKind,
  type SpaceLayoutManifest,
  type StomachQueueItem,
  type ThreeLike,
  type Vec3,
} from './types.ts';

export {
  DEFAULT_AQUA_PALETTE,
  NPR_CEL_FRAGMENT_SHADER,
  NPR_CEL_VERTEX_SHADER,
  NPR_FACE_FRAGMENT_SHADER,
  NPR_FACE_VERTEX_SHADER,
  NPR_OUTLINE_FRAGMENT_SHADER,
  NPR_OUTLINE_VERTEX_SHADER,
  compileShaderProgram,
  createNprMaterialDescriptors,
  hexToRgbTuple,
  type AquaNprPalette,
  type NprMaterialDescriptor,
} from './npr_shader.ts';

export {
  AQUA_SPACE_CAMERA_PRESETS,
  AQUA_SPACE_ROOM_SIZE,
  buildAquaSpaceThreeScene,
  computeDayNightLighting,
  createAquaSpaceManifest,
  createAquaSpaceState,
  normalizeHour,
  periodFromHour,
  setAquaSpaceMode,
  type AquaSpaceState,
} from './aqua_space.ts';

export {
  createThreeNprMaterials,
  createThreeSceneBridge,
  tryLoadThree,
  type ThreeSceneBridge,
} from './three_adapter.ts';

export {
  AvatarController,
  MAX_FLUKE_ROLL_RAD,
  TAIL_SEGMENT_COUNT,
  buildChibiFallbackParts,
  mountAquaAvatar,
  type AppliedRigState,
  type ChibiFallbackPart,
} from './avatar_controller.ts';

export {
  loadGlbFromUrl,
  parseGlb,
  type GlbImage,
  type GlbMaterial,
  type GlbMesh,
  type GlbMorphTarget,
  type GlbNode,
  type GlbPrimitive,
  type GlbSkin,
  type GlbTexture,
  type ParsedGlbAsset,
} from './glb_loader.ts';

export {
  MAX_SKIN_JOINTS,
  computeSkinMatrices,
  createWebGl2AvatarRenderer,
  resolveMorphWeight,
  type WebGl2AvatarRenderer,
} from './webgl2_renderer.ts';
