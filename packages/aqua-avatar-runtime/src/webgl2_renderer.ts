// Pure zero-dependency WebGL2 SkinnedMesh + MorphTarget + Anime NPR renderer.
// Renders GLB 2.0 assets (Chibi 177-bone & Mature 240-bone rigs) with RGBA32F GPU skinning
// (up to 256 joints), Face SDF spherical-normal bias, 2-step cel ramp, angel-ring & Fresnel rim,
// proper alpha/blend sorting, and alpha-aware inverted-hull outline.

import { computeDayNightLighting } from './aqua_space.ts';
import type { ParsedGlbAsset, GlbPrimitive } from './glb_loader.ts';
import { compileShaderProgram, DEFAULT_AQUA_PALETTE, hexToRgbTuple } from './npr_shader.ts';
import { clamp01, type AvatarMode, type PoseFrame } from './types.ts';

export const MAX_SKIN_JOINTS = 256;

const SKIN_NPR_VS = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in uvec4 aJoints;
layout(location = 4) in vec4 aWeights;
layout(location = 5) in vec4 aColor;

uniform mat4 uViewProj;
uniform mat4 uModelMat;
uniform sampler2D uJointTex;
uniform int uJointCount;
uniform int uUseSkinning;
uniform int uHasColor;
uniform float uOutlineWidth;
uniform vec3 uHeadCenter;
uniform float uIsFace;

out vec3 vWorldNormal;
out vec3 vWorldPos;
out vec2 vUv;
out vec4 vColor;

mat4 fetchJoint(uint idx) {
  int j = int(min(idx, uint(max(0, uJointCount - 1))));
  return mat4(
    texelFetch(uJointTex, ivec2(0, j), 0),
    texelFetch(uJointTex, ivec2(1, j), 0),
    texelFetch(uJointTex, ivec2(2, j), 0),
    texelFetch(uJointTex, ivec2(3, j), 0)
  );
}

void main() {
  mat4 xform = uModelMat;
  if (uUseSkinning > 0 && uJointCount > 0) {
    float wSum = aWeights.x + aWeights.y + aWeights.z + aWeights.w;
    if (wSum > 0.0001) {
      vec4 w = aWeights / wSum;
      xform =
        fetchJoint(aJoints.x) * w.x +
        fetchJoint(aJoints.y) * w.y +
        fetchJoint(aJoints.z) * w.z +
        fetchJoint(aJoints.w) * w.w;
    }
  }

  vec4 worldPos = xform * vec4(aPosition, 1.0);
  vec3 rawN = mat3(xform) * aNormal;
  vec3 worldN = length(rawN) > 1e-6 ? normalize(rawN) : vec3(0.0, 1.0, 0.0);
  if (uOutlineWidth > 0.0) {
    worldPos.xyz += worldN * uOutlineWidth;
  }
  vWorldPos = worldPos.xyz;
  vec3 faceDir = worldPos.xyz - uHeadCenter;
  vec3 faceSphN = length(faceDir) > 1e-6 ? normalize(faceDir) : worldN;
  vWorldNormal = uIsFace > 0.5
    ? normalize(mix(worldN, faceSphN, 0.72))
    : worldN;
  vUv = aUv;
  vColor = uHasColor > 0 ? aColor : vec4(1.0);
  gl_Position = uViewProj * worldPos;
}
`;

const SKIN_NPR_FS = /* glsl */ `#version 300 es
precision highp float;

in vec3 vWorldNormal;
in vec3 vWorldPos;
in vec2 vUv;
in vec4 vColor;

uniform vec4 uBaseColor;
uniform sampler2D uBaseTex;
uniform int uHasTex;
uniform int uAlphaMode;
uniform float uAlphaCutoff;
uniform vec3 uLightDir;
uniform vec3 uShadowTint;
uniform vec3 uRimColor;
uniform vec3 uOutlineColor;
uniform float uIsOutline;
uniform float uIsHair;
uniform vec3 uCameraPos;

out vec4 fragColor;

void main() {
  vec4 texColor = uHasTex > 0 ? texture(uBaseTex, vUv) : vec4(1.0);
  float alpha = texColor.a * uBaseColor.a * vColor.a;
  if (uAlphaMode == 1) {
    if (alpha < uAlphaCutoff) discard;
    alpha = 1.0;
  } else if (uAlphaMode == 2) {
    if (alpha < 0.02) discard;
  } else {
    alpha = 1.0;
  }
  if (uIsOutline > 0.5) {
    fragColor = vec4(uOutlineColor, 1.0);
    return;
  }
  vec3 albedo = texColor.rgb * uBaseColor.rgb * vColor.rgb;

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  float ndl = dot(N, L) * 0.5 + 0.5;
  float cel = smoothstep(0.46, 0.52, ndl);
  vec3 color = mix(albedo * uShadowTint, albedo, cel);

  if (uIsHair > 0.5) {
    float band = abs(fract(vUv.y) - 0.62);
    float ring = 1.0 - smoothstep(0.03, 0.085, band);
    color += vec3(0.85, 0.96, 0.99) * ring * 0.25 * cel;
  }

  float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.0);
  color += uRimColor * smoothstep(0.5, 0.85, rim) * 0.24;

  fragColor = vec4(color, alpha);
}
`;

function mat4Identity(out: Float32Array): Float32Array {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

function mat4Multiply(out: Float32Array, a: Float32Array, b: Float32Array): Float32Array {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function quatFromEulerXYZ(x: number, y: number, z: number): [number, number, number, number] {
  const cx = Math.cos(x * 0.5);
  const sx = Math.sin(x * 0.5);
  const cy = Math.cos(y * 0.5);
  const sy = Math.sin(y * 0.5);
  const cz = Math.cos(z * 0.5);
  const sz = Math.sin(z * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function quatMul(
  a: [number, number, number, number],
  b: [number, number, number, number],
): [number, number, number, number] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function mat4FromTRS(
  out: Float32Array,
  t: [number, number, number],
  q: [number, number, number, number],
  s: [number, number, number],
): Float32Array {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = (1 - (yy + zz)) * s[0];
  out[1] = (xy + wz) * s[0];
  out[2] = (xz - wy) * s[0];
  out[3] = 0;
  out[4] = (xy - wz) * s[1];
  out[5] = (1 - (xx + zz)) * s[1];
  out[6] = (yz + wx) * s[1];
  out[7] = 0;
  out[8] = (xz + wy) * s[2];
  out[9] = (yz - wx) * s[2];
  out[10] = (1 - (xx + yy)) * s[2];
  out[11] = 0;
  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  out[15] = 1;
  return out;
}

function mat4Perspective(out: Float32Array, fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovRad * 0.5);
  out.fill(0);
  out[0] = f / Math.max(0.01, aspect);
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

function mat4LookAt(
  out: Float32Array,
  eye: [number, number, number],
  target: [number, number, number],
  up: [number, number, number],
): Float32Array {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function buildPoseRotMap(pose: PoseFrame): Record<string, [number, number, number]> {
  const head: [number, number, number] = [pose.headPitch ?? 0, pose.headYaw ?? 0, pose.headRoll ?? 0];
  const chest: [number, number, number] = [pose.chestPitch ?? 0, pose.chestYaw ?? 0, 0];
  const spine: [number, number, number] = [pose.spinePitch ?? 0, 0, 0];
  const armL: [number, number, number] = [pose.armPitchL ?? 0, pose.shoulderYawL ?? 0, 0];
  const armR: [number, number, number] = [pose.armPitchR ?? 0, pose.shoulderYawR ?? 0, 0];
  const legL: [number, number, number] = [pose.legSwingL ?? 0, 0, 0];
  const legR: [number, number, number] = [pose.legSwingR ?? 0, 0, 0];
  const kneeL: [number, number, number] = [pose.kneeBendL ?? 0, 0, 0];
  const kneeR: [number, number, number] = [pose.kneeBendR ?? 0, 0, 0];
  const flukeL: [number, number, number] = [0, 0, pose.flukeRollL ?? 0];
  const flukeR: [number, number, number] = [0, 0, pose.flukeRollR ?? 0];

  const map: Record<string, [number, number, number]> = {
    Head: head, J_Bip_C_Head: head, head,
    Chest: chest, J_Bip_C_Chest: chest, chest,
    Spine: spine, J_Bip_C_Spine: spine, spine,
    UpperArm_L: armL, J_Bip_L_UpperArm: armL, 'upper_arm.L': armL,
    UpperArm_R: armR, J_Bip_R_UpperArm: armR, 'upper_arm.R': armR,
    UpperLeg_L: legL, J_Bip_L_UpperLeg: legL, 'upper_leg.L': legL,
    UpperLeg_R: legR, J_Bip_R_UpperLeg: legR, 'upper_leg.R': legR,
    LowerLeg_L: kneeL, J_Bip_L_LowerLeg: kneeL, 'lower_leg.L': kneeL,
    LowerLeg_R: kneeR, J_Bip_R_LowerLeg: kneeR, 'lower_leg.R': kneeR,
    Tail_Fluke_L: flukeL, 'Q fluke.L': flukeL, 'Aqua_fluke.L': flukeL,
    Tail_Fluke_R: flukeR, 'Q fluke.R': flukeR, 'Aqua_fluke.R': flukeR,
  };
  if (pose.tailAngles) {
    const chibiTail = [
      'J_Opt_C_FoxTail1_01',
      'J_Opt_C_FoxTail2_01',
      'J_Opt_C_FoxTail3_01',
      'J_Opt_C_FoxTail4_01',
      'J_Opt_C_FoxTail5_01',
      'J_Opt_C_FoxTail5_end_01',
    ];
    for (let i = 0; i < Math.min(7, pose.tailAngles.length); i++) {
      const rot: [number, number, number] = [0, pose.tailAngles[i] ?? 0, 0];
      map[`Tail_0${i + 1}`] = rot;
      map[`Aqua_caudal_0${i + 1}`] = rot;
      if (i < chibiTail.length) map[chibiTail[i]] = rot;
    }
  }
  return map;
}

const MORPH_ALIAS_FALLBACKS: Record<string, readonly string[]> = {
  eyeBlinkLeft: ['blink'],
  eyeBlinkRight: ['blink'],
  EA_blink: ['blink'],
  EA_blink_L: ['eyeBlinkLeft', 'blink'],
  EA_blink_R: ['eyeBlinkRight', 'blink'],
  EA_aa: ['jawOpen'],
};

/** Resolves a GLB morph target weight from PoseFrame blendShapes, honoring Chibi/Mature aliases. */
export function resolveMorphWeight(
  targetName: string,
  blendShapes: Record<string, number> | undefined,
  defaultWeight = 0,
): number {
  if (blendShapes) {
    const direct = blendShapes[targetName];
    if (direct !== undefined) return clamp01(direct);
    const aliases = MORPH_ALIAS_FALLBACKS[targetName];
    if (aliases) {
      for (const alias of aliases) {
        if (blendShapes[alias] !== undefined) return clamp01(blendShapes[alias]);
      }
    }
  }
  return clamp01(defaultWeight);
}

function evalNodeHierarchy(asset: ParsedGlbAsset, pose: PoseFrame): Float32Array[] {
  const n = asset.nodes.length;
  const worldMats: Float32Array[] = Array.from({ length: n }, () => mat4Identity(new Float32Array(16)));
  const local = new Float32Array(16);
  const extraRotMat = new Float32Array(16);
  const poseRot = buildPoseRotMap(pose);

  const visited = new Uint8Array(n);
  const evalNode = (idx: number) => {
    if (visited[idx]) return;
    visited[idx] = 1;
    const node = asset.nodes[idx];
    if (node.parent >= 0) evalNode(node.parent);

    const extra = poseRot[node.name];
    const hasExtra = extra && (Math.abs(extra[0]) > 1e-6 || Math.abs(extra[1]) > 1e-6 || Math.abs(extra[2]) > 1e-6);
    if (node.matrix) {
      if (hasExtra) {
        mat4FromTRS(extraRotMat, [0, 0, 0], quatFromEulerXYZ(extra[0], extra[1], extra[2]), [1, 1, 1]);
        mat4Multiply(local, node.matrix, extraRotMat);
      } else {
        local.set(node.matrix);
      }
    } else {
      const q = hasExtra
        ? quatMul(node.rotation, quatFromEulerXYZ(extra[0], extra[1], extra[2]))
        : node.rotation;
      mat4FromTRS(local, node.translation, q, node.scale);
    }
    if (node.parent >= 0) {
      mat4Multiply(worldMats[idx], worldMats[node.parent], local);
    } else {
      worldMats[idx].set(local);
    }
  };
  for (let i = 0; i < n; i++) evalNode(i);
  return worldMats;
}

/** Pure CPU FK solver mapping PoseFrame bone rotations onto flat skin joint matrices (supports up to MAX_SKIN_JOINTS=256). */
export function computeSkinMatrices(asset: ParsedGlbAsset, pose: PoseFrame, outJoints: Float32Array): void {
  const worldMats = evalNodeHierarchy(asset, pose);
  const maxOut = Math.min(Math.floor(outJoints.length / 16), MAX_SKIN_JOINTS);
  const skin = asset.skins[0];
  if (!skin) {
    for (let j = 0; j < maxOut; j++) {
      mat4Identity(outJoints.subarray(j * 16, (j + 1) * 16));
    }
    return;
  }
  const tmp = new Float32Array(16);
  const limit = Math.min(skin.joints.length, maxOut);
  for (let j = 0; j < limit; j++) {
    mat4Multiply(tmp, worldMats[skin.joints[j]], skin.inverseBindMatrices[j]);
    outJoints.set(tmp, j * 16);
  }
  for (let j = limit; j < maxOut; j++) {
    mat4Identity(outJoints.subarray(j * 16, (j + 1) * 16));
  }
}

interface GpuPrimitive {
  vao: WebGLVertexArrayObject;
  posBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer | null;
  indexCount: number;
  indexType: number;
  vertexCount: number;
  hasSkin: boolean;
  hasColor: boolean;
  ownerNodeIndex: number;
  materialIndex: number | null;
  isFace: boolean;
  isHair: boolean;
  defaultWeights: number[];
  src: GlbPrimitive;
  blendedPos: Float32Array;
  lastMorphHash: string;
}

export interface WebGl2AvatarRenderer {
  setAsset(asset: ParsedGlbAsset): void;
  whenTexturesReady(): Promise<void>;
  setMode(mode: AvatarMode): void;
  setHour(hour: number): void;
  setHidden(hidden: boolean): void;
  resize(width: number, height: number): void;
  render(pose: PoseFrame, orbitYaw?: number): boolean;
  dispose(): void;
}

export function createWebGl2AvatarRenderer(canvas: HTMLCanvasElement): WebGl2AvatarRenderer | null {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false });
  if (!gl) return null;

  const program = compileShaderProgram(gl, SKIN_NPR_VS, SKIN_NPR_FS);
  if (!program) return null;

  const loc = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    viewProj: loc('uViewProj'),
    modelMat: loc('uModelMat'),
    jointTex: loc('uJointTex'),
    jointCount: loc('uJointCount'),
    useSkin: loc('uUseSkinning'),
    hasColor: loc('uHasColor'),
    outlineWidth: loc('uOutlineWidth'),
    headCenter: loc('uHeadCenter'),
    isFace: loc('uIsFace'),
    baseColor: loc('uBaseColor'),
    baseTex: loc('uBaseTex'),
    hasTex: loc('uHasTex'),
    alphaMode: loc('uAlphaMode'),
    alphaCutoff: loc('uAlphaCutoff'),
    lightDir: loc('uLightDir'),
    shadowTint: loc('uShadowTint'),
    rimColor: loc('uRimColor'),
    outlineColor: loc('uOutlineColor'),
    isOutline: loc('uIsOutline'),
    isHair: loc('uIsHair'),
    cameraPos: loc('uCameraPos'),
  };

  let asset: ParsedGlbAsset | null = null;
  let mode: AvatarMode = 'desktop_cutout';
  let hour = 14;
  let hidden = false;
  let disposed = false;
  let assetGen = 0;
  let texturesReady: Promise<void> = Promise.resolve();
  let primitives: GpuPrimitive[] = [];
  let textures: (WebGLTexture | null)[] = [];
  let ownedBuffers: WebGLBuffer[] = [];
  const jointMats = new Float32Array(MAX_SKIN_JOINTS * 16);
  const identityMat = mat4Identity(new Float32Array(16));
  const proj = new Float32Array(16);
  const view = new Float32Array(16);
  const viewProj = new Float32Array(16);
  const outlineRgb = hexToRgbTuple(DEFAULT_AQUA_PALETTE.outlineColor);

  // RGBA32F joint-matrix texture: width=4 (4 columns of mat4), height=MAX_SKIN_JOINTS
  const jointTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, jointTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  for (let j = 0; j < MAX_SKIN_JOINTS; j++) mat4Identity(jointMats.subarray(j * 16, (j + 1) * 16));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, MAX_SKIN_JOINTS, 0, gl.RGBA, gl.FLOAT, jointMats);

  const clearGpuAssets = () => {
    for (const p of primitives) gl.deleteVertexArray(p.vao);
    for (const b of ownedBuffers) gl.deleteBuffer(b);
    for (const t of textures) if (t) gl.deleteTexture(t);
    primitives = [];
    ownedBuffers = [];
    textures = [];
  };

  const makeBuffer = (target: number, data: ArrayBufferView, usage: number) => {
    const buf = gl.createBuffer()!;
    gl.bindBuffer(target, buf);
    gl.bufferData(target, data, usage);
    ownedBuffers.push(buf);
    return buf;
  };

  const uploadTextures = (next: ParsedGlbAsset, gen: number) => {
    const pending: Promise<void>[] = [];
    gl.activeTexture(gl.TEXTURE0);
    textures = next.textures.map((t) => {
      if (t.sourceIndex === null || !next.images[t.sourceIndex]) return null;
      const img = next.images[t.sourceIndex];
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (typeof createImageBitmap === 'function' && typeof Blob === 'function') {
        const blob = new Blob([img.bytes.slice()], { type: img.mimeType });
        const p = createImageBitmap(blob).then((bmp) => {
          if (disposed || gen !== assetGen) {
            bmp.close?.();
            return;
          }
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          bmp.close?.();
        }).catch(() => {});
        pending.push(p);
      }
      return tex;
    });
    texturesReady = Promise.all(pending).then(() => {});
  };

  const setAsset = (next: ParsedGlbAsset) => {
    const gen = ++assetGen;
    clearGpuAssets();
    asset = next;
    uploadTextures(next, gen);

    const meshOwner = new Map<number, number>();
    for (const node of next.nodes) {
      if (node.meshIndex !== null && !meshOwner.has(node.meshIndex)) {
        meshOwner.set(node.meshIndex, node.index);
      }
    }

    for (let mi = 0; mi < next.meshes.length; mi++) {
      const mesh = next.meshes[mi];
      const ownerNodeIndex = meshOwner.get(mi) ?? -1;
      const lower = mesh.name.toLowerCase();
      const isFace = lower.includes('face') || (lower.includes('head') && !lower.includes('headband'));
      const isHair = lower.includes('hair') || lower.includes('bang') || lower.includes('ahoge') || lower.includes('curl');
      for (const src of mesh.primitives) {
        const vao = gl.createVertexArray()!;
        gl.bindVertexArray(vao);

        const blendedPos = new Float32Array(src.positions);
        const posBuffer = makeBuffer(gl.ARRAY_BUFFER, blendedPos, src.morphTargets.length ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

        const nrm = src.normals ?? new Float32Array(src.positions.length);
        makeBuffer(gl.ARRAY_BUFFER, nrm, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

        const uvs = src.uvs ?? new Float32Array((src.positions.length / 3) * 2);
        makeBuffer(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

        const joints = src.joints ?? new Uint16Array((src.positions.length / 3) * 4);
        makeBuffer(gl.ARRAY_BUFFER, joints, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_SHORT, 0, 0);

        const weights = src.weights ?? new Float32Array((src.positions.length / 3) * 4);
        makeBuffer(gl.ARRAY_BUFFER, weights, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);

        const hasColor = Boolean(src.colors && src.colors.length === (src.positions.length / 3) * 4);
        if (hasColor && src.colors) {
          makeBuffer(gl.ARRAY_BUFFER, src.colors, gl.STATIC_DRAW);
          gl.enableVertexAttribArray(5);
          gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0);
        } else {
          gl.disableVertexAttribArray(5);
          gl.vertexAttrib4f(5, 1, 1, 1, 1);
        }

        let indexBuffer: WebGLBuffer | null = null;
        let indexCount = 0;
        let indexType: number = gl.UNSIGNED_SHORT;
        if (src.indices) {
          indexBuffer = makeBuffer(gl.ELEMENT_ARRAY_BUFFER, src.indices, gl.STATIC_DRAW);
          indexCount = src.indices.length;
          indexType = src.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        }
        gl.bindVertexArray(null);
        primitives.push({
          vao,
          posBuffer,
          indexBuffer,
          indexCount,
          indexType,
          vertexCount: src.positions.length / 3,
          hasSkin: Boolean(src.joints && src.weights && next.skins.length),
          hasColor,
          ownerNodeIndex,
          materialIndex: src.materialIndex,
          isFace,
          isHair,
          defaultWeights: mesh.defaultWeights,
          src,
          blendedPos,
          lastMorphHash: '',
        });
      }
    }
  };

  const applyMorphs = (prim: GpuPrimitive, pose: PoseFrame) => {
    if (!prim.src.morphTargets.length) return;
    const bs = pose.blendShapes;
    let hash = '';
    for (let ti = 0; ti < prim.src.morphTargets.length; ti++) {
      const mt = prim.src.morphTargets[ti];
      const w = resolveMorphWeight(mt.name, bs, prim.defaultWeights[ti] ?? 0);
      hash += `${w.toFixed(2)},`;
    }
    if (hash === prim.lastMorphHash) return;
    prim.lastMorphHash = hash;
    prim.blendedPos.set(prim.src.positions);
    for (let ti = 0; ti < prim.src.morphTargets.length; ti++) {
      const mt = prim.src.morphTargets[ti];
      const w = resolveMorphWeight(mt.name, bs, prim.defaultWeights[ti] ?? 0);
      if (w < 0.001 || !mt.positionDeltas) continue;
      for (let i = 0; i < prim.blendedPos.length; i++) {
        prim.blendedPos[i] += mt.positionDeltas[i] * w;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, prim.posBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, prim.blendedPos);
  };

  return {
    setAsset,
    whenTexturesReady() {
      return texturesReady;
    },
    setMode(next) {
      mode = next;
    },
    setHour(next) {
      hour = next;
    },
    setHidden(next) {
      hidden = next;
    },
    resize(width, height) {
      canvas.width = Math.max(1, Math.floor(width));
      canvas.height = Math.max(1, Math.floor(height));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    render(pose, orbitYaw = 0) {
      if (disposed || hidden || !asset || !primitives.length) return false;
      const light = computeDayNightLighting(hour);
      gl.viewport(0, 0, canvas.width, canvas.height);
      if (mode === 'aqua_space') {
        const bg = hexToRgbTuple(light.skyTop);
        gl.clearColor(bg[0], bg[1], bg[2], 1.0);
      } else {
        gl.clearColor(0, 0, 0, 0);
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);

      const h = Math.max(0.4, asset.bounds.heightMeters || 0.85);
      const dist = h * 2.55;
      const eye: [number, number, number] = [Math.sin(orbitYaw) * dist, h * 0.62, Math.cos(orbitYaw) * dist];
      const target: [number, number, number] = [0, h * 0.48, 0];
      mat4Perspective(proj, (34 * Math.PI) / 180, canvas.width / Math.max(1, canvas.height), 0.05, 30);
      mat4LookAt(view, eye, target, [0, 1, 0]);
      mat4Multiply(viewProj, proj, view);

      const worldMats = evalNodeHierarchy(asset, pose);
      const skin = asset.skins[0];
      const jCount = skin ? Math.min(skin.joints.length, MAX_SKIN_JOINTS) : 0;
      if (skin) {
        const tmp = new Float32Array(16);
        for (let j = 0; j < jCount; j++) {
          mat4Multiply(tmp, worldMats[skin.joints[j]], skin.inverseBindMatrices[j]);
          jointMats.set(tmp, j * 16);
        }
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, jointTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, Math.max(1, jCount), gl.RGBA, gl.FLOAT, jointMats);

      gl.useProgram(program);
      gl.uniformMatrix4fv(uniforms.viewProj, false, viewProj);
      gl.uniform1i(uniforms.jointTex, 1);
      gl.uniform1i(uniforms.jointCount, jCount);
      gl.uniform3f(uniforms.lightDir, light.keyPosition.x, light.keyPosition.y, light.keyPosition.z);
      gl.uniform3f(uniforms.shadowTint, 0.72, 0.78, 0.92);
      gl.uniform3f(uniforms.rimColor, 0.61, 0.91, 0.97);
      gl.uniform3f(uniforms.outlineColor, outlineRgb[0], outlineRgb[1], outlineRgb[2]);
      gl.uniform3f(uniforms.cameraPos, eye[0], eye[1], eye[2]);
      gl.uniform3f(uniforms.headCenter, 0, h * 0.72, 0);

      const opaqueQueue: GpuPrimitive[] = [];
      const blendQueue: GpuPrimitive[] = [];
      for (const prim of primitives) {
        const mat = prim.materialIndex !== null ? asset.materials[prim.materialIndex] : null;
        if (mat && mat.baseColorFactor[3] < 0.05) continue;
        if (mat?.alphaMode === 'BLEND') blendQueue.push(prim);
        else opaqueQueue.push(prim);
      }

      const drawPrim = (prim: GpuPrimitive, isBlend: boolean) => {
        applyMorphs(prim, pose);
        const mat = prim.materialIndex !== null ? asset.materials[prim.materialIndex] : null;
        const c = mat?.baseColorFactor ?? [0.85, 0.9, 0.98, 1];
        const tex = mat?.baseColorTextureIndex !== null && mat?.baseColorTextureIndex !== undefined
          ? textures[mat.baseColorTextureIndex]
          : null;
        const modelM = !prim.hasSkin && prim.ownerNodeIndex >= 0 ? worldMats[prim.ownerNodeIndex] : identityMat;

        gl.bindVertexArray(prim.vao);
        gl.uniformMatrix4fv(uniforms.modelMat, false, modelM);
        gl.uniform1i(uniforms.useSkin, prim.hasSkin ? 1 : 0);
        gl.uniform1i(uniforms.hasColor, prim.hasColor ? 1 : 0);
        gl.uniform1f(uniforms.isFace, prim.isFace ? 1 : 0);
        gl.uniform1f(uniforms.isHair, prim.isHair ? 1 : 0);
        gl.uniform4f(uniforms.baseColor, c[0], c[1], c[2], c[3]);
        const alphaModeInt = mat?.alphaMode === 'MASK' ? 1 : mat?.alphaMode === 'BLEND' ? 2 : 0;
        gl.uniform1i(uniforms.alphaMode, alphaModeInt);
        gl.uniform1f(uniforms.alphaCutoff, mat?.alphaCutoff ?? 0.5);
        if (tex) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform1i(uniforms.baseTex, 0);
          gl.uniform1i(uniforms.hasTex, 1);
        } else {
          gl.uniform1i(uniforms.hasTex, 0);
        }

        if (mat?.doubleSided) gl.disable(gl.CULL_FACE);
        else {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
        }
        gl.uniform1f(uniforms.isOutline, 0);
        gl.uniform1f(uniforms.outlineWidth, 0);
        if (prim.indexBuffer) gl.drawElements(gl.TRIANGLES, prim.indexCount, prim.indexType, 0);
        else gl.drawArrays(gl.TRIANGLES, 0, prim.vertexCount);

        if (!isBlend && mat?.alphaMode === 'OPAQUE' && !mat.doubleSided) {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.FRONT);
          gl.uniform1f(uniforms.isOutline, 1);
          gl.uniform1f(uniforms.outlineWidth, 0.0028);
          if (prim.indexBuffer) gl.drawElements(gl.TRIANGLES, prim.indexCount, prim.indexType, 0);
          else gl.drawArrays(gl.TRIANGLES, 0, prim.vertexCount);
        }
      };

      gl.disable(gl.BLEND);
      gl.depthMask(true);
      for (const prim of opaqueQueue) drawPrim(prim, false);

      if (blendQueue.length > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        for (const prim of blendQueue) drawPrim(prim, true);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      gl.bindVertexArray(null);
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      assetGen += 1;
      clearGpuAssets();
      gl.deleteTexture(jointTex);
      gl.deleteProgram(program);
    },
  };
}
