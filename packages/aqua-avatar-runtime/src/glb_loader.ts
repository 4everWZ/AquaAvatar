// Pure TypeScript/ESM binary GLB 2.0 parser (zero external dependencies, zero Tauri/Rust/OS deps).
// Extracts meshes, UVs, normals, indices, skin joints/weights, inverseBindMatrices, node hierarchy,
// materials, embedded images, and morph targets.

import type { Vec3 } from './types.ts';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'

const COMPONENT_SIZE: Record<number, number> = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};

const TYPE_COMPONENTS: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

export interface GlbMorphTarget {
  name: string;
  positionDeltas: Float32Array | null;
  normalDeltas: Float32Array | null;
}

export interface GlbPrimitive {
  materialIndex: number | null;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  indices: Uint16Array | Uint32Array | null;
  joints: Uint16Array | null;
  weights: Float32Array | null;
  morphTargets: GlbMorphTarget[];
}

export interface GlbMesh {
  name: string;
  primitives: GlbPrimitive[];
  targetNames: string[];
  defaultWeights: number[];
}

export interface GlbNode {
  index: number;
  name: string;
  parent: number;
  children: number[];
  translation: [number, number, number];
  rotation: [number, number, number, number]; // xyzw quaternion
  scale: [number, number, number];
  matrix: Float32Array | null;
  meshIndex: number | null;
  skinIndex: number | null;
  seatFit?: { radiusPerThigh: number; dropPerThigh: number } | null;
}

export interface GlbSkin {
  name: string;
  joints: number[];
  jointNames: string[];
  inverseBindMatrices: Float32Array[];
}

export interface GlbImage {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface GlbMaterial {
  name: string;
  baseColorFactor: [number, number, number, number];
  baseColorTextureIndex: number | null;
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
  alphaCutoff: number;
  doubleSided: boolean;
  outline?: boolean;
}

export interface GlbTexture {
  sourceIndex: number | null;
}

export interface ParsedGlbAsset {
  meshes: GlbMesh[];
  nodes: GlbNode[];
  skins: GlbSkin[];
  images: GlbImage[];
  textures: GlbTexture[];
  materials: GlbMaterial[];
  jointCount: number;
  morphTargetNames: string[];
  bounds: { min: Vec3; max: Vec3; heightMeters: number };
}

function readComponentAsFloat(
  dv: DataView,
  off: number,
  componentType: number,
  normalized: boolean,
): number {
  if (componentType === 5126) return dv.getFloat32(off, true);
  if (componentType === 5121) return normalized ? dv.getUint8(off) / 255 : dv.getUint8(off);
  if (componentType === 5123) return normalized ? dv.getUint16(off, true) / 65535 : dv.getUint16(off, true);
  if (componentType === 5120) return normalized ? Math.max(-1, dv.getInt8(off) / 127) : dv.getInt8(off);
  if (componentType === 5122) return normalized ? Math.max(-1, dv.getInt16(off, true) / 32767) : dv.getInt16(off, true);
  if (componentType === 5125) return dv.getUint32(off, true);
  return 0;
}

function readAccessorAsFloat32(
  json: any,
  bin: Uint8Array,
  accessorIndex: number | undefined,
): Float32Array | null {
  if (accessorIndex === undefined || accessorIndex < 0) return null;
  const acc = json.accessors?.[accessorIndex];
  if (!acc) return null;
  const hasView = acc.bufferView !== undefined;
  const hasSparse = Boolean(acc.sparse && acc.sparse.count > 0);
  if (!hasView && !hasSparse) return null;

  const compCount = TYPE_COMPONENTS[acc.type];
  const compSize = COMPONENT_SIZE[acc.componentType];
  if (!compCount || !compSize) return null;

  const count = acc.count as number;
  const normalized = Boolean(acc.normalized);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Float32Array(count * compCount);

  if (hasView) {
    const view = json.bufferViews?.[acc.bufferView];
    if (!view) return null;
    const baseOffset = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = view.byteStride ?? compCount * compSize;
    for (let i = 0; i < count; i++) {
      const row = baseOffset + i * stride;
      for (let c = 0; c < compCount; c++) {
        const off = row + c * compSize;
        if (off + compSize > bin.byteLength) return out;
        out[i * compCount + c] = readComponentAsFloat(dv, off, acc.componentType, normalized);
      }
    }
  }

  if (hasSparse) {
    const sp = acc.sparse;
    const idxView = json.bufferViews?.[sp.indices?.bufferView];
    const valView = json.bufferViews?.[sp.values?.bufferView];
    const idxType = sp.indices?.componentType;
    const idxSize = COMPONENT_SIZE[idxType];
    if (idxView && valView && idxSize) {
      const spCount = sp.count as number;
      const idxBase = (idxView.byteOffset ?? 0) + (sp.indices.byteOffset ?? 0);
      const valBase = (valView.byteOffset ?? 0) + (sp.values.byteOffset ?? 0);
      const valStride = compCount * compSize;
      for (let k = 0; k < spCount; k++) {
        const iOff = idxBase + k * idxSize;
        if (iOff + idxSize > bin.byteLength) break;
        let targetIdx = 0;
        if (idxType === 5121) targetIdx = dv.getUint8(iOff);
        else if (idxType === 5123) targetIdx = dv.getUint16(iOff, true);
        else if (idxType === 5125) targetIdx = dv.getUint32(iOff, true);
        if (targetIdx >= count) continue;
        const vRow = valBase + k * valStride;
        for (let c = 0; c < compCount; c++) {
          const vOff = vRow + c * compSize;
          if (vOff + compSize > bin.byteLength) return out;
          out[targetIdx * compCount + c] = readComponentAsFloat(dv, vOff, acc.componentType, normalized);
        }
      }
    }
  }
  return out;
}

function readAccessorAsUint(
  json: any,
  bin: Uint8Array,
  accessorIndex: number | undefined,
): Uint16Array | Uint32Array | null {
  if (accessorIndex === undefined || accessorIndex < 0) return null;
  const acc = json.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) return null;
  const view = json.bufferViews?.[acc.bufferView];
  if (!view) return null;

  const compCount = TYPE_COMPONENTS[acc.type];
  const compSize = COMPONENT_SIZE[acc.componentType];
  if (!compCount || !compSize) return null;

  const count = acc.count as number;
  const total = count * compCount;
  const baseOffset = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = view.byteStride ?? compCount * compSize;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const use32 = acc.componentType === 5125;
  const out = use32 ? new Uint32Array(total) : new Uint16Array(total);

  for (let i = 0; i < count; i++) {
    const row = baseOffset + i * stride;
    for (let c = 0; c < compCount; c++) {
      const off = row + c * compSize;
      if (off + compSize > bin.byteLength) return out;
      if (acc.componentType === 5121) out[i * compCount + c] = dv.getUint8(off);
      else if (acc.componentType === 5123) out[i * compCount + c] = dv.getUint16(off, true);
      else if (acc.componentType === 5125) out[i * compCount + c] = dv.getUint32(off, true);
    }
  }
  return out;
}

/** Parses a binary GLB 2.0 buffer into CPU-accessible geometry, skin, texture, and morph assets. */
export function parseGlb(input: ArrayBuffer | Uint8Array): ParsedGlbAsset {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 20) {
    throw new RangeError('Invalid GLB: buffer shorter than 20-byte header.');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const declaredLen = dv.getUint32(8, true);
  if (magic !== GLB_MAGIC) throw new TypeError('Invalid GLB: bad magic header.');
  if (version !== GLB_VERSION) throw new RangeError(`Unsupported GLB version: ${version}.`);
  if (declaredLen > bytes.byteLength) {
    throw new RangeError('Invalid GLB: declared length exceeds buffer size.');
  }

  let offset = 12;
  let json: any = null;
  let bin = new Uint8Array(0);
  const decoder = new TextDecoder('utf-8');

  while (offset + 8 <= declaredLen) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLen > bytes.byteLength) {
      throw new RangeError('Invalid GLB: chunk exceeds buffer bounds.');
    }
    const slice = bytes.subarray(offset, offset + chunkLen);
    if (chunkType === CHUNK_JSON) {
      json = JSON.parse(decoder.decode(slice));
    } else if (chunkType === CHUNK_BIN) {
      bin = slice;
    }
    offset += chunkLen;
  }

  if (!json || typeof json !== 'object') {
    throw new TypeError('Invalid GLB: missing JSON chunk.');
  }

  // Parse nodes + parent links.
  const rawNodes: any[] = Array.isArray(json.nodes) ? json.nodes : [];
  const nodes: GlbNode[] = rawNodes.map((n, index) => ({
    index,
    name: typeof n.name === 'string' && n.name ? n.name : `Node_${index}`,
    parent: -1,
    children: Array.isArray(n.children) ? [...n.children] : [],
    seatFit: n.extras?.aquaSeatFit ?? null,
    translation: Array.isArray(n.translation) && n.translation.length === 3
      ? [n.translation[0], n.translation[1], n.translation[2]]
      : [0, 0, 0],
    rotation: Array.isArray(n.rotation) && n.rotation.length === 4
      ? [n.rotation[0], n.rotation[1], n.rotation[2], n.rotation[3]]
      : [0, 0, 0, 1],
    scale: Array.isArray(n.scale) && n.scale.length === 3
      ? [n.scale[0], n.scale[1], n.scale[2]]
      : [1, 1, 1],
    matrix: Array.isArray(n.matrix) && n.matrix.length === 16
      ? new Float32Array(n.matrix)
      : null,
    meshIndex: typeof n.mesh === 'number' ? n.mesh : null,
    skinIndex: typeof n.skin === 'number' ? n.skin : null,
  }));
  for (const node of nodes) {
    for (const childIdx of node.children) {
      if (nodes[childIdx]) nodes[childIdx].parent = node.index;
    }
  }

  // Parse embedded images & textures.
  const images: GlbImage[] = (Array.isArray(json.images) ? json.images : []).map((img: any, i: number) => {
    let imgBytes = new Uint8Array(0);
    if (typeof img.bufferView === 'number') {
      const view = json.bufferViews?.[img.bufferView];
      if (view) {
        const start = view.byteOffset ?? 0;
        const end = Math.min(bin.byteLength, start + (view.byteLength ?? 0));
        imgBytes = bin.slice(start, end);
      }
    }
    return {
      name: typeof img.name === 'string' && img.name ? img.name : `Image_${i}`,
      mimeType: typeof img.mimeType === 'string' ? img.mimeType : 'application/octet-stream',
      bytes: imgBytes,
    };
  });
  const textures: GlbTexture[] = (Array.isArray(json.textures) ? json.textures : []).map((t: any) => ({
    sourceIndex: typeof t.source === 'number' ? t.source : null,
  }));
  const materials: GlbMaterial[] = (Array.isArray(json.materials) ? json.materials : []).map((m: any, i: number) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    const f = Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length === 4
      ? [pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2], pbr.baseColorFactor[3]]
      : [1, 1, 1, 1];
    return {
      name: typeof m.name === 'string' && m.name ? m.name : `Material_${i}`,
      baseColorFactor: f as [number, number, number, number],
      baseColorTextureIndex: typeof pbr.baseColorTexture?.index === 'number' ? pbr.baseColorTexture.index : null,
      alphaMode: m.alphaMode === 'MASK' || m.alphaMode === 'BLEND' ? m.alphaMode : 'OPAQUE',
      alphaCutoff: typeof m.alphaCutoff === 'number' && Number.isFinite(m.alphaCutoff) ? m.alphaCutoff : 0.5,
      doubleSided: Boolean(m.doubleSided),
      outline: m.extras?.aquaOutline !== false,
    };
  });

  // Parse skins.
  const skins: GlbSkin[] = (Array.isArray(json.skins) ? json.skins : []).map((s: any, i: number) => {
    const joints: number[] = Array.isArray(s.joints) ? [...s.joints] : [];
    const jointNames = joints.map((ji) => nodes[ji]?.name ?? `Joint_${ji}`);
    const ibmAll = readAccessorAsFloat32(json, bin, s.inverseBindMatrices);
    const inverseBindMatrices: Float32Array[] = [];
    for (let j = 0; j < joints.length; j++) {
      if (ibmAll && (j + 1) * 16 <= ibmAll.length) {
        inverseBindMatrices.push(ibmAll.slice(j * 16, (j + 1) * 16));
      } else {
        const id = new Float32Array(16);
        id[0] = id[5] = id[10] = id[15] = 1;
        inverseBindMatrices.push(id);
      }
    }
    return {
      name: typeof s.name === 'string' && s.name ? s.name : `Skin_${i}`,
      joints,
      jointNames,
      inverseBindMatrices,
    };
  });

  // Parse meshes, primitives, morph targets, and bounds.
  const minX = [Infinity, Infinity, Infinity];
  const maxX = [-Infinity, -Infinity, -Infinity];
  const morphNameSet = new Set<string>();

  const meshes: GlbMesh[] = (Array.isArray(json.meshes) ? json.meshes : []).map((m: any, mi: number) => {
    const targetNames: string[] = Array.isArray(m.extras?.targetNames)
      ? m.extras.targetNames.map(String)
      : [];
    const defaultWeights: number[] = Array.isArray(m.weights)
      ? m.weights.map((v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0))
      : [];
    for (const tn of targetNames) morphNameSet.add(tn);

    const primitives: GlbPrimitive[] = [];
    for (const p of Array.isArray(m.primitives) ? m.primitives : []) {
      const attrs = p.attributes ?? {};
      const positions = readAccessorAsFloat32(json, bin, attrs.POSITION);
      if (!positions || positions.length === 0) continue;

      for (let k = 0; k < positions.length; k += 3) {
        const x = positions[k];
        const y = positions[k + 1];
        const z = positions[k + 2];
        if (x < minX[0]) minX[0] = x;
        if (y < minX[1]) minX[1] = y;
        if (z < minX[2]) minX[2] = z;
        if (x > maxX[0]) maxX[0] = x;
        if (y > maxX[1]) maxX[1] = y;
        if (z > maxX[2]) maxX[2] = z;
      }

      const normals = readAccessorAsFloat32(json, bin, attrs.NORMAL);
      const uvs = readAccessorAsFloat32(json, bin, attrs.TEXCOORD_0);
      const rawColors = readAccessorAsFloat32(json, bin, attrs.COLOR_0);
      let colors: Float32Array | null = null;
      if (rawColors) {
        const nv = positions.length / 3;
        if (rawColors.length === nv * 4) {
          colors = rawColors;
        } else if (rawColors.length === nv * 3) {
          colors = new Float32Array(nv * 4);
          for (let i = 0; i < nv; i++) {
            colors[i * 4] = rawColors[i * 3];
            colors[i * 4 + 1] = rawColors[i * 3 + 1];
            colors[i * 4 + 2] = rawColors[i * 3 + 2];
            colors[i * 4 + 3] = 1;
          }
        }
      }
      const indices = readAccessorAsUint(json, bin, p.indices);
      const rawJoints = readAccessorAsUint(json, bin, attrs.JOINTS_0);
      const joints = rawJoints ? Uint16Array.from(rawJoints) : null;
      const weights = readAccessorAsFloat32(json, bin, attrs.WEIGHTS_0);

      const morphTargets: GlbMorphTarget[] = [];
      if (Array.isArray(p.targets)) {
        for (let ti = 0; ti < p.targets.length; ti++) {
          const t = p.targets[ti];
          const tName = targetNames[ti] ?? `target_${ti}`;
          morphNameSet.add(tName);
          morphTargets.push({
            name: tName,
            positionDeltas: readAccessorAsFloat32(json, bin, t.POSITION),
            normalDeltas: readAccessorAsFloat32(json, bin, t.NORMAL),
          });
        }
      }

      primitives.push({
        materialIndex: typeof p.material === 'number' ? p.material : null,
        positions,
        normals,
        uvs,
        colors,
        indices,
        joints,
        weights,
        morphTargets,
      });
    }

    return {
      name: typeof m.name === 'string' && m.name ? m.name : `Mesh_${mi}`,
      primitives,
      targetNames,
      defaultWeights,
    };
  });

  const safeMin: Vec3 = Number.isFinite(minX[0]) ? { x: minX[0], y: minX[1], z: minX[2] } : { x: 0, y: 0, z: 0 };
  const safeMax: Vec3 = Number.isFinite(maxX[0]) ? { x: maxX[0], y: maxX[1], z: maxX[2] } : { x: 0, y: 0, z: 0 };

  return {
    meshes,
    nodes,
    skins,
    images,
    textures,
    materials,
    jointCount: skins[0]?.joints.length ?? 0,
    morphTargetNames: [...morphNameSet],
    bounds: {
      min: safeMin,
      max: safeMax,
      heightMeters: Math.max(0, safeMax.y - safeMin.y),
    },
  };
}

/** Fetches and parses a GLB 2.0 model over HTTP/file URL without external dependencies. */
export async function loadGlbFromUrl(
  url: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<ParsedGlbAsset> {
  const fetcher = options?.fetchImpl ?? fetch;
  const res = await fetcher(url, { signal: options?.signal });
  if (!res.ok) {
    throw new Error(`Failed to load GLB (${res.status}): ${url}`);
  }
  const buffer = await res.arrayBuffer();
  return parseGlb(buffer);
}
