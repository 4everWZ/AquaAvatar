import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ANCHOR,
  COORDINATE_SPEC,
  DEFAULT_AQUA_PALETTE,
  FORWARD,
  MAX_FLUKE_ROLL_RAD,
  NPR_CEL_FRAGMENT_SHADER,
  NPR_FACE_FRAGMENT_SHADER,
  NPR_FACE_VERTEX_SHADER,
  NPR_OUTLINE_VERTEX_SHADER,
  TAIL_SEGMENT_COUNT,
  UNIT,
  UP,
  buildAquaSpaceThreeScene,
  buildChibiFallbackParts,
  clampBlendShapes,
  computeDayNightLighting,
  computeSkinMatrices,
  createAquaSpaceManifest,
  createAquaSpaceState,
  createNprMaterialDescriptors,
  MAX_SKIN_JOINTS,
  mountAquaAvatar,
  parseGlb,
  periodFromHour,
  resolveMorphWeight,
  setAquaSpaceMode,
  validateSpaceItem,
} from './index.ts';
import { buildPoseRotMap } from './pose_rotations.mjs';
import { parseGlbBrowser } from './preview_gl.mjs';
import { createMotionEngine } from '../../motion-engine/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

function makeMockThree() {
  class Node {
    constructor(type) {
      this.type = type;
      this.name = '';
      this.children = [];
      this.userData = {};
      this.position = {
        x: 0,
        y: 0,
        z: 0,
        set(x, y, z) {
          this.x = x;
          this.y = y;
          this.z = z;
        },
      };
      this.rotation = { x: 0, y: 0, z: 0 };
    }
    add(child) {
      this.children.push(child);
    }
    remove(child) {
      this.children = this.children.filter((c) => c !== child);
    }
    lookAt() {}
    updateProjectionMatrix() {}
  }
  return {
    Scene: class extends Node {
      constructor() {
        super('Scene');
      }
    },
    Group: class extends Node {
      constructor() {
        super('Group');
      }
    },
    PerspectiveCamera: class extends Node {
      constructor(fov, aspect) {
        super('Camera');
        this.fov = fov;
        this.aspect = aspect;
      }
    },
    Mesh: class extends Node {
      constructor(geometry, material) {
        super('Mesh');
        this.geometry = geometry;
        this.material = material;
      }
    },
    AmbientLight: class extends Node {
      constructor(color, intensity) {
        super('AmbientLight');
        this.color = color;
        this.intensity = intensity;
      }
    },
    DirectionalLight: class extends Node {
      constructor(color, intensity) {
        super('DirectionalLight');
        this.color = color;
        this.intensity = intensity;
      }
    },
    BoxGeometry: class {
      constructor(w, h, d) {
        this.w = w;
        this.h = h;
        this.d = d;
      }
    },
    SphereGeometry: class {},
    CylinderGeometry: class {},
    PlaneGeometry: class {},
    Color: class {
      constructor(c) {
        this.c = c;
      }
    },
    Fog: class {
      constructor(c, near, far) {
        this.c = c;
        this.near = near;
        this.far = far;
      }
    },
    MeshStandardMaterial: class {
      constructor(p) {
        Object.assign(this, p);
      }
    },
    WebGLRenderer: class {
      constructor() {
        this.renders = 0;
        this.disposed = false;
        this.clearAlpha = null;
        this.domElement = { parentNode: null };
      }
      setSize() {}
      setPixelRatio() {}
      setClearAlpha(a) {
        this.clearAlpha = a;
      }
      render() {
        this.renders += 1;
      }
      dispose() {
        this.disposed = true;
      }
    },
  };
}

test('coordinate convention matches Tuber_Studio interactive-home.md', () => {
  assert.equal(UNIT, 'meters');
  assert.equal(UP, 'Y');
  assert.equal(FORWARD, 'Z');
  assert.equal(ANCHOR, 'bottom-center');
  assert.equal(COORDINATE_SPEC.unit, 'meters');
  assert.equal(COORDINATE_SPEC.up, 'Y');
  assert.equal(COORDINATE_SPEC.forward, 'Z');
  assert.equal(COORDINATE_SPEC.anchor, 'bottom-center');
  assert.equal(COORDINATE_SPEC.handedness, 'right-handed');
});

test('AquaSpace manifest includes required furniture, stomach basket sync, and day/night lighting', () => {
  const emptyState = createAquaSpaceState({
    mode: 'aqua_space',
    hour: 14,
    activity: {
      posture: 'read',
      location: 'sofa',
      mood: 'focused',
      bookLocation: 'sofa',
      privacyPaused: false,
      stomachItems: [],
      lastMotionPrompt: '',
    },
  });
  const mEmpty = createAquaSpaceManifest(emptyState);
  const kinds = new Set(mEmpty.items.map((i) => i.kind));
  for (const req of ['bookshelf', 'active_book', 'stomach_basket', 'memory_diary_shelf', 'sofa', 'ocean_window', 'bed']) {
    assert.ok(kinds.has(req), `Missing AquaSpace item kind: ${req}`);
  }
  for (const item of mEmpty.items) {
    assert.ok(validateSpaceItem(item), `Invalid item: ${item.id}`);
  }

  const basketEmpty = mEmpty.items.find((i) => i.kind === 'stomach_basket');
  assert.equal(basketEmpty.metadata.glowing, false);
  assert.equal(basketEmpty.metadata.stomachCount, 0);

  const loadedState = createAquaSpaceState({
    mode: 'aqua_space',
    hour: 23,
    activity: {
      posture: 'idle',
      location: 'room',
      mood: 'sleepy',
      bookLocation: 'bookshelf',
      privacyPaused: false,
      stomachItems: [
        { id: 'f1', name: 'notes.md' },
        { id: 'f2', name: 'photo.png' },
      ],
      lastMotionPrompt: '',
    },
  });
  const mLoaded = createAquaSpaceManifest(loadedState);
  const basketLoaded = mLoaded.items.find((i) => i.kind === 'stomach_basket');
  assert.equal(basketLoaded.metadata.glowing, true);
  assert.equal(basketLoaded.metadata.stomachCount, 2);
  assert.ok(basketLoaded.metadata.glowIntensity > basketEmpty.metadata.glowIntensity);

  assert.equal(periodFromHour(14), '下午');
  assert.equal(periodFromHour(23), '深夜');
  const day = computeDayNightLighting(12);
  const night = computeDayNightLighting(1);
  assert.ok(day.ambientIntensity > night.ambientIntensity);
  assert.ok(night.lampIntensity > day.lampIntensity);

  const built = buildAquaSpaceThreeScene(makeMockThree(), mLoaded);
  assert.ok(built.itemMeshes.stomach_basket);
  assert.equal(built.itemMeshes.stomach_basket.position.y, basketLoaded.position.y + basketLoaded.size.y / 2);
});

test('mode switch desktop_cutout <-> aqua_space preserves activity and stomach state', () => {
  const initial = createAquaSpaceState({
    mode: 'desktop_cutout',
    hour: 20,
    activity: {
      posture: 'read',
      location: 'sofa',
      mood: 'cheerful',
      bookLocation: 'hand',
      privacyPaused: true,
      stomachItems: [{ id: 'a1', name: 'report.pdf' }],
      lastMotionPrompt: '捧书抬头',
    },
  });
  const space = setAquaSpaceMode(initial, 'aqua_space');
  assert.equal(space.mode, 'aqua_space');
  assert.deepEqual(space.activity, initial.activity);
  const back = setAquaSpaceMode(space, 'desktop_cutout');
  assert.equal(back.mode, 'desktop_cutout');
  assert.deepEqual(back.activity, initial.activity);
});

test('runtime has zero Tauri, Rust, or desktop OS imports and obeys <= 1000 line rule', () => {
  const forbiddenImport =
    /(?:\bfrom\s*['"]|\bimport\s*\(\s*['"]|\brequire\s*\(\s*['"])(?:@tauri-apps|tauri|windows-sys|rusqlite|node:child_process|node:fs|child_process)/i;
  const forbiddenToken = /\b(@tauri-apps|windows-sys|rusqlite|node:child_process|node:fs|child_process)\b/i;
  const srcDir = path.join(pkgRoot, 'src');
  for (const file of fs.readdirSync(srcDir)) {
    if (file.endsWith('.test.mjs')) continue;
    const full = path.join(srcDir, file);
    const content = fs.readFileSync(full, 'utf8');
    const lines = content.split(/\r?\n/).length;
    assert.ok(lines <= 1000, `${file} exceeds 1000 lines (${lines})`);
    assert.ok(!forbiddenImport.test(content), `${file} imports forbidden desktop/Tauri module`);
    assert.ok(!forbiddenToken.test(content), `${file} references forbidden desktop/OS token`);
  }
  const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
  assert.equal(pkgJson.dependencies, undefined);
  assert.equal(pkgJson.peerDependenciesMeta?.three?.optional, true);
});

test('NPR shaders define Face SDF, 2-step cel ramp, angel ring, rim, and distance-compensated outline', () => {
  assert.ok(NPR_FACE_VERTEX_SHADER.includes('uSphereNormalBlend'));
  assert.ok(NPR_FACE_FRAGMENT_SHADER.includes('uFaceSdfMap'));
  assert.ok(NPR_FACE_FRAGMENT_SHADER.includes('uSdfThreshold'));
  assert.ok(NPR_CEL_FRAGMENT_SHADER.includes('uCelThreshold'));
  assert.ok(NPR_CEL_FRAGMENT_SHADER.includes('uAngelRingColor'));
  assert.ok(NPR_CEL_FRAGMENT_SHADER.includes('uRimStrength'));
  assert.ok(NPR_OUTLINE_VERTEX_SHADER.includes('uOutlineMinWidth'));
  assert.ok(NPR_OUTLINE_VERTEX_SHADER.includes('uOutlineMaxWidth'));
  assert.notEqual(DEFAULT_AQUA_PALETTE.outlineColor.toLowerCase(), '#000000');

  const descs = createNprMaterialDescriptors();
  assert.equal(descs.outline.side, 'back');
  assert.equal(descs.face.side, 'front');
  assert.equal(descs.hair.uniforms.uHairMode.value, 1.0);
});

test('procedural Chibi Aqua fallback includes whale ears, apron, and 7-segment tail + horizontal flukes', () => {
  const parts = buildChibiFallbackParts();
  const names = new Set(parts.map((p) => p.name));
  assert.ok(names.has('FinEar_L') && names.has('FinEar_R'));
  assert.ok(names.has('Skirt_Apron'));
  for (let i = 1; i <= TAIL_SEGMENT_COUNT; i++) {
    assert.ok(names.has(`Tail_0${i}`), `Missing Tail_0${i}`);
    const seg = parts.find((p) => p.name === `Tail_0${i}`);
    assert.ok(seg.position[1] >= 0.02, `${seg.name} below floor guard`);
  }
  assert.ok(names.has('Tail_Fluke_L') && names.has('Tail_Fluke_R'));
  const maxTop = Math.max(...parts.map((p) => p.position[1] + p.size[1] / 2));
  assert.ok(maxTop > 0.78 && maxTop < 0.92, `Expected Chibi height ~0.85m, got ${maxTop}`);
});

test('BlendShape clamping, anti-flip fluke roll, cursor look, drag-over, gulp/spit, lip-sync', () => {
  const clamped = clampBlendShapes({
    Mouth_Gulp_Open: 2.5,
    Cheek_Puff_Chew: -0.4,
    Eye_Peek_Curious: Number.NaN,
    Eye_Happy_Arc: 0.7,
    blink: Infinity,
    jawOpen: 1.2,
    eyeYaw: 4.0,
    eyePitch: -3.0,
  });
  assert.equal(clamped.Mouth_Gulp_Open, 1);
  assert.equal(clamped.Cheek_Puff_Chew, 0);
  assert.equal(clamped.Eye_Peek_Curious, 0);
  assert.equal(clamped.Eye_Happy_Arc, 0.7);
  assert.equal(clamped.blink, 0);
  assert.equal(clamped.jawOpen, 1);
  assert.equal(clamped.eyeYaw, 0.55);
  assert.equal(clamped.eyePitch, -0.45);

  let gulpDone = false;
  let spitCalled = false;
  const controller = mountAquaAvatar(null, {
    bridge: {
      onGulpComplete: () => {
        gulpDone = true;
      },
      onSpitUndo: () => {
        spitCalled = true;
      },
    },
  });

  controller.setCursorTarget(0.8, -0.5);
  controller.setDragOver(true);
  controller.setLipSync({ volume: 0.7, openness: 0.65, viseme: 'aa' });
  const dragRig = controller.applyPoseFrame({
    headYaw: 0.1,
    tailAngles: [0.2, -0.1, 0.3, 9.0, -9.0, 0.0, 0.1],
    flukeRollL: 3.14,
    flukeRollR: -3.14,
    blendShapes: { Eye_Happy_Arc: 0.5 },
  });
  assert.equal(dragRig.blendShapes.Mouth_Gulp_Open, 0);
  assert.ok(dragRig.blendShapes.jawOpen >= 0.65);
  assert.ok(dragRig.bones.Head.y > 0.3);
  assert.equal(dragRig.flukeRollL, MAX_FLUKE_ROLL_RAD);
  assert.equal(dragRig.flukeRollR, -MAX_FLUKE_ROLL_RAD);
  assert.equal(dragRig.tailAngles[3], 0.55);
  assert.equal(dragRig.tailAngles[4], -0.55);

  controller.handleFileDrop([{ id: 'doc1', name: 'draft.docx' }]);
  assert.equal(controller.getActivityState().stomachItems.length, 0);
  assert.equal(controller.applyPoseFrame({}).blendShapes.Mouth_Gulp_Open, 0);
  controller.setStomachQueue([{ id: 'doc1', name: 'draft.docx' }]);
  assert.equal(controller.getActivityState().stomachItems.length, 1);
  controller.triggerGulp();
  assert.equal(controller.getManifest().stomachCount, 1);

  for (let i = 0; i < 60; i++) {
    controller.applyPoseFrame({}, 1 / 60);
  }
  assert.equal(gulpDone, true);

  controller.triggerSpit();
  assert.equal(spitCalled, false);
  controller.requestSpitUndo();
  assert.equal(spitCalled, true);
  const spitRig = controller.applyPoseFrame({}, 0.25);
  assert.ok(spitRig.blendShapes.jawOpen > 0.4);

  // Verify gaze alignment: center 0.5 in unit01 maps to 0; signed pose.gaze takes precedence.
  controller.setCursorTarget(0, 0);
  const unitCenter = controller.applyPoseFrame({ eyeEncoding: 'unit01', blendShapes: { eyeYaw: 0.5, eyePitch: 0.5 } });
  assert.equal(unitCenter.blendShapes.eyeYaw, 0);
  assert.equal(unitCenter.blendShapes.eyePitch, 0);
  const gazeOverride = controller.applyPoseFrame({
    eyeEncoding: 'unit01',
    gaze: { yaw: -0.25, pitch: 0.15 },
    blendShapes: { eyeYaw: 1.0, eyePitch: 0.0 },
  });
  assert.equal(gazeOverride.blendShapes.eyeYaw, -0.25);
  assert.equal(gazeOverride.blendShapes.eyePitch, 0.15);
  controller.dispose();
});

test('idle auto-throttling, hidden=0-draws rule, and clean disposal', () => {
  let clock = 0;
  const modes = [];
  let modelDisposed = false;
  const controller = mountAquaAvatar(
    { clientWidth: 400, clientHeight: 400, appendChild() {} },
    {
      three: makeMockThree(),
      now: () => clock,
      activeFps: 60,
      idleFps: 10,
      bridge: { onModeChange: (m) => modes.push(m) },
    },
  );

  // Initial dirty frame draws immediately.
  const first = controller.renderFrame(clock);
  assert.equal(first.drawn, true);
  assert.equal(first.drawCount, 1);

  // Idle throttling skips frame 20ms later (idle interval = 100ms).
  clock = 20;
  const throttled = controller.renderFrame(clock);
  assert.equal(throttled.drawn, false);
  assert.equal(throttled.reason, 'unchanged');

  // After 105ms an idle tick draws.
  clock = 105;
  const idleTick = controller.renderFrame(clock);
  assert.equal(idleTick.drawn, true);
  assert.equal(idleTick.drawCount, 2);

  // Hidden = strictly 0 draws even after huge elapsed time and dirty state changes.
  controller.setHidden(true);
  controller.setHour(22);
  clock = 5000;
  const hiddenTick = controller.renderFrame(clock);
  assert.equal(hiddenTick.drawn, false);
  assert.equal(hiddenTick.reason, 'hidden');
  assert.equal(hiddenTick.drawCount, 2);

  // Restoring visibility allows drawing again.
  controller.setHidden(false);
  const resumed = controller.renderFrame(clock);
  assert.equal(resumed.drawn, true);
  assert.equal(resumed.drawCount, 3);

  // Mode toggle triggers bridge and keeps state.
  controller.setStomachQueue([{ id: 's1', name: 'memo.txt' }]);
  controller.toggleMode();
  assert.equal(controller.mode, 'aqua_space');
  assert.deepEqual(modes, ['aqua_space']);
  assert.equal(controller.getManifest().stomachCount, 1);

  // Load & dispose injected model handle cleanly.
  return controller
    .loadModel('synthetic.glb', async () => ({
      kind: 'glb',
      bones: {},
      morphTargets: {},
      dispose: () => {
        modelDisposed = true;
      },
    }))
    .then((ok) => {
      assert.equal(ok, true);
      assert.equal(controller.modelKind, 'glb');
      controller.dispose();
      assert.equal(modelDisposed, true);
      assert.equal(controller.isDisposed, true);
      const afterDispose = controller.renderFrame(9999);
      assert.equal(afterDispose.drawn, false);
      assert.equal(afterDispose.reason, 'disposed');
    });
});

function buildSyntheticGlb() {
  // Single triangle with POSITION, NORMAL, TEXCOORD_0, JOINTS_0, WEIGHTS_0, indices, 1 skin, 1 morph target, 1 image.
  const pos = new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 0.85, 0]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = new Float32Array([0, 0, 1, 0, 0.5, 1]);
  const idx = new Uint16Array([0, 1, 2]);
  const joints = new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const morphPos = new Float32Array([0, 0, 0, 0, 0.05, 0, 0, 0.02, 0]);
  const ibms = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.4, 0, 1,
  ]);
  const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const sparseIdx = new Uint16Array([1]);
  const sparseVal = new Float32Array([0.015, -0.02, 0.005]);

  const chunks = [
    new Uint8Array(pos.buffer),
    new Uint8Array(nrm.buffer),
    new Uint8Array(uv.buffer),
    new Uint8Array(idx.buffer),
    new Uint8Array(joints.buffer),
    new Uint8Array(weights.buffer),
    new Uint8Array(morphPos.buffer),
    new Uint8Array(ibms.buffer),
    imgBytes,
    new Uint8Array(sparseIdx.buffer),
    new Uint8Array(sparseVal.buffer),
  ];
  const views = [];
  let cursor = 0;
  for (const c of chunks) {
    const pad = (4 - (c.byteLength % 4)) % 4;
    views.push({ buffer: 0, byteOffset: cursor, byteLength: c.byteLength });
    cursor += c.byteLength + pad;
  }
  const bin = new Uint8Array(cursor);
  cursor = 0;
  for (const c of chunks) {
    bin.set(c, cursor);
    cursor += c.byteLength + ((4 - (c.byteLength % 4)) % 4);
  }

  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: 3, type: 'SCALAR' },
      { bufferView: 4, componentType: 5123, count: 3, type: 'VEC4' },
      { bufferView: 5, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 6, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 7, componentType: 5126, count: 2, type: 'MAT4' },
      {
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        sparse: {
          count: 1,
          indices: { bufferView: 9, byteOffset: 0, componentType: 5123 },
          values: { bufferView: 10, byteOffset: 0 },
        },
      },
    ],
    images: [{ mimeType: 'image/png', bufferView: 8, name: 'albedo' }],
    textures: [{ source: 0 }],
    materials: [{
      name: 'aqua_mat',
      alphaMode: 'MASK',
      alphaCutoff: 0.45,
      pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.9, 1], baseColorTexture: { index: 0 } },
    }],
    nodes: [
      { name: 'Hips', children: [1], translation: [0, 0.25, 0] },
      { name: 'Head', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.4, 0, 1] },
      { name: 'AquaMesh', mesh: 0, skin: 0 },
    ],
    skins: [{ name: 'AquaRig', joints: [0, 1], inverseBindMatrices: 7 }],
    meshes: [{
      name: 'HeadMesh',
      extras: { targetNames: ['Mouth_Gulp_Open', 'Cheek_Puff_Chew'] },
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, JOINTS_0: 4, WEIGHTS_0: 5 },
        indices: 3,
        material: 0,
        targets: [{ POSITION: 6 }, { POSITION: 8 }],
      }],
    }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonChunkLen = jsonBytes.byteLength + jsonPad;
  const totalLen = 12 + 8 + jsonChunkLen + 8 + bin.byteLength;
  const glb = new Uint8Array(totalLen);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonChunkLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.set(jsonBytes, 20);
  glb.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonChunkLen);
  const binOff = 20 + jsonChunkLen;
  dv.setUint32(binOff, bin.byteLength, true);
  dv.setUint32(binOff + 4, 0x004e4942, true);
  glb.set(bin, binOff + 8);
  return glb;
}

test('GLB 2.0 binary parser extracts geometry, skin, textures, morph targets, and FK matrices', () => {
  assert.throws(() => parseGlb(new Uint8Array(8)), RangeError);
  assert.throws(() => parseGlbBrowser(new Uint8Array(8)), RangeError);
  const badMagic = new Uint8Array(24);
  assert.throws(() => parseGlb(badMagic), TypeError);
  assert.throws(() => parseGlbBrowser(badMagic), TypeError);

  const synthetic = buildSyntheticGlb();
  const asset = parseGlb(synthetic);
  const browserAsset = parseGlbBrowser(synthetic);
  assert.equal(asset.meshes.length, 1);
  assert.equal(asset.jointCount, 2);
  assert.equal(asset.images.length, 1);
  assert.equal(asset.images[0].mimeType, 'image/png');
  assert.equal(asset.materials[0].alphaMode, 'MASK');
  assert.ok(Math.abs(asset.materials[0].alphaCutoff - 0.45) < 1e-6);
  assert.ok(Math.abs(browserAsset.materials[0].alphaCutoff - 0.45) < 1e-6);
  assert.equal(asset.morphTargetNames[0], 'Mouth_Gulp_Open');
  assert.equal(asset.morphTargetNames[1], 'Cheek_Puff_Chew');
  assert.ok(Math.abs(asset.bounds.heightMeters - 0.85) < 1e-4);

  const prim = asset.meshes[0].primitives[0];
  assert.equal(prim.positions.length, 9);
  assert.equal(prim.normals.length, 9);
  assert.equal(prim.uvs.length, 6);
  assert.equal(prim.indices.length, 3);
  assert.equal(prim.joints.length, 12);
  assert.equal(prim.weights.length, 12);
  assert.equal(prim.morphTargets[0].positionDeltas.length, 9);
  // Sparse-only morph target accessor (bufferView omitted) must decode cleanly in both loaders.
  const spDeltas = prim.morphTargets[1].positionDeltas;
  const brSpDeltas = browserAsset.meshes[0].primitives[0].targets[1].posDelta;
  assert.ok(spDeltas && Math.abs(spDeltas[3] - 0.015) < 1e-6 && Math.abs(spDeltas[4] + 0.02) < 1e-6 && spDeltas[0] === 0);
  assert.ok(brSpDeltas && Math.abs(brSpDeltas[3] - 0.015) < 1e-6 && Math.abs(brSpDeltas[4] + 0.02) < 1e-6 && brSpDeltas[0] === 0);

  // Canonical BlendShape alias resolution (blink -> eyeBlinkLeft / EA_blink_L, jawOpen -> EA_aa).
  assert.equal(resolveMorphWeight('eyeBlinkLeft', { blink: 0.7 }), 0.7);
  assert.equal(resolveMorphWeight('EA_blink_R', { blink: 0.6 }), 0.6);
  assert.equal(resolveMorphWeight('EA_aa', { jawOpen: 0.8 }), 0.8);
  assert.equal(resolveMorphWeight('EA_blink_L', { blink: 0.6, EA_blink_L: 0.2 }), 0.2);

  const matsNeutral = new Float32Array(MAX_SKIN_JOINTS * 16);
  const matsTurned = new Float32Array(MAX_SKIN_JOINTS * 16);
  computeSkinMatrices(asset, { headYaw: 0 }, matsNeutral);
  computeSkinMatrices(asset, { headYaw: 0.6 }, matsTurned);
  assert.ok(matsTurned.every(Number.isFinite));
  assert.notEqual(matsNeutral[16], matsTurned[16], 'Head joint matrix should rotate with headYaw');
  // Head node uses node.matrix with ty=0.4: applying headYaw must preserve its translation (ty stays 0.25, not -0.15).
  assert.ok(Math.abs(matsNeutral[16 + 13] - matsTurned[16 + 13]) < 1e-5, 'node.matrix translation must survive pose rotation');

  const checkFaceSparseMorphs = (parsed, browserParsed, faceMatName, formLabel) => {
    const aiCare = ['Mouth_Gulp_Open', 'Cheek_Puff_Chew', 'Eye_Peek_Curious', 'Eye_Happy_Arc'];
    for (const target of aiCare) {
      let maxFace = 0;
      let maxAll = 0;
      for (const m of parsed.meshes) {
        for (const pr of m.primitives) {
          const mat = pr.materialIndex !== null ? parsed.materials[pr.materialIndex] : null;
          const mt = pr.morphTargets.find((t) => t.name === target);
          if (mt?.positionDeltas) {
            for (let i = 0; i < mt.positionDeltas.length; i += 3) {
              const d = Math.hypot(mt.positionDeltas[i], mt.positionDeltas[i + 1], mt.positionDeltas[i + 2]);
              if (d > maxAll) maxAll = d;
              if (mat?.name === faceMatName && d > maxFace) maxFace = d;
            }
          }
        }
      }
      assert.ok(maxFace > 0.002, `${formLabel} ${faceMatName} sparse morph ${target} must decode >2mm delta, got ${maxFace}`);
      assert.ok(maxAll > 0.01, `${formLabel} sparse morph ${target} must decode >10mm total delta, got ${maxAll}`);

      let brMaxFace = 0;
      for (const m of browserParsed.meshes) {
        for (const pr of m.primitives) {
          const mat = pr.mat !== null ? browserParsed.materials[pr.mat] : null;
          if (!mat || mat.name !== faceMatName) continue;
          const mt = pr.targets.find((t) => t.name === target);
          if (mt?.posDelta) {
            for (let i = 0; i < mt.posDelta.length; i += 3) {
              const d = Math.hypot(mt.posDelta[i], mt.posDelta[i + 1], mt.posDelta[i + 2]);
              if (d > brMaxFace) brMaxFace = d;
            }
          }
        }
      }
      assert.ok(Math.abs(brMaxFace - maxFace) < 1e-5, `${formLabel} preview_gl sparse morph ${target} must match glb_loader`);
    }
  };

  // Optional smoke-parse of real local sculpted v1 GLBs if present via relative path.
  assert.ok(MAX_SKIN_JOINTS >= 256, `MAX_SKIN_JOINTS must support 177/240-bone sculpted rigs, got ${MAX_SKIN_JOINTS}`);
  const localChibi = path.resolve(pkgRoot, '../../.local/models/chibi_v1/aqua_chibi_v1.glb');
  if (fs.existsSync(localChibi)) {
    const rawChibi = fs.readFileSync(localChibi);
    const chibi = parseGlb(rawChibi);
    const chibiBr = parseGlbBrowser(rawChibi);
    assert.ok(chibi.meshes.length > 0);
    assert.ok(chibi.images.length > 0);
    assert.ok(chibi.jointCount >= 41, `Expected >=41 sculpted Chibi joints, got ${chibi.jointCount}`);
    assert.ok(chibi.jointCount <= MAX_SKIN_JOINTS, `Chibi joints (${chibi.jointCount}) must fit MAX_SKIN_JOINTS (${MAX_SKIN_JOINTS})`);
    assert.ok(chibi.bounds.heightMeters > 0.5 && chibi.bounds.heightMeters < 1.6);
    checkFaceSparseMorphs(chibi, chibiBr, 'N00_000_00_Face_00_SKIN', 'Chibi');
    for (const [side, alias] of [['L','J_Opt_L_CatEar1_02'], ['R','J_Opt_R_CatEar1_01']]) {
      const idx = chibi.skins[0].jointNames.indexOf(alias);
      assert.ok(idx >= 0, alias);
      const idle = new Float32Array(MAX_SKIN_JOINTS * 16);
      const moved = new Float32Array(idle.length);
      computeSkinMatrices(chibi, {}, idle);
      computeSkinMatrices(chibi, { secondary: { ['finEar' + side]: 0.18 } }, moved);
      const matrix = (arr, i) => arr.slice(i * 16, i * 16 + 16);
      assert.notDeepEqual(matrix(idle, idx), matrix(moved, idx));
      const other = chibi.skins[0].jointNames.indexOf(side === 'L' ? 'J_Opt_R_CatEar1_01' : 'J_Opt_L_CatEar1_02');
      assert.deepEqual(matrix(idle, other), matrix(moved, other));
    }
    const tailIdx = chibi.skins[0].jointNames.indexOf('J_Opt_C_FoxTail4_01');
    assert.ok(tailIdx >= 64, `Expected Chibi tail joint index >= 64, got ${tailIdx}`);
    const j0 = new Float32Array(MAX_SKIN_JOINTS * 16);
    const j1 = new Float32Array(MAX_SKIN_JOINTS * 16);
    computeSkinMatrices(chibi, { tailAngles: [0, 0, 0, 0, 0, 0, 0] }, j0);
    computeSkinMatrices(chibi, { tailAngles: [0, 0, 0, 0.35, 0, 0, 0] }, j1);
    assert.ok(j1.every(Number.isFinite));
    assert.notEqual(j0[tailIdx * 16], j1[tailIdx * 16], 'Chibi tail joint >= 64 must animate cleanly');
  }
  const localMature = path.resolve(pkgRoot, '../../.local/models/mature_v1/aqua_mature_v1.glb');
  if (fs.existsSync(localMature)) {
    const rawMature = fs.readFileSync(localMature);
    const mature = parseGlb(rawMature);
    const matureBr = parseGlbBrowser(rawMature);
    assert.ok(mature.meshes.length > 0);
    assert.ok(mature.images.length > 0);
    assert.ok(mature.jointCount >= 41, `Expected >=41 sculpted Mature joints, got ${mature.jointCount}`);
    assert.ok(mature.jointCount <= MAX_SKIN_JOINTS, `Mature joints (${mature.jointCount}) must fit MAX_SKIN_JOINTS (${MAX_SKIN_JOINTS})`);
    assert.ok(mature.bounds.heightMeters > 1.2 && mature.bounds.heightMeters < 2.0);
    checkFaceSparseMorphs(mature, matureBr, 'Material_head.001', 'Mature');
    const tailIdx = mature.skins[0].jointNames.indexOf('Aqua_caudal_04');
    assert.ok(tailIdx >= 0, 'Mature GLB must contain Aqua_caudal_04');
    const j0 = new Float32Array(MAX_SKIN_JOINTS * 16);
    const j1 = new Float32Array(MAX_SKIN_JOINTS * 16);
    computeSkinMatrices(mature, { tailAngles: [0, 0, 0, 0, 0, 0, 0] }, j0);
    computeSkinMatrices(mature, { tailAngles: [0, 0, 0, 0.35, 0, 0, 0] }, j1);
    assert.ok(j1.every(Number.isFinite));
    assert.notEqual(j0[tailIdx * 16], j1[tailIdx * 16], 'Mature tail joint must animate cleanly');
  }
});

test('real motion-engine live stepping drives AvatarController cleanly across bilingual prompts', () => {
  const engine = createMotionEngine();
  const controller = mountAquaAvatar(null, { mode: 'desktop_cutout' });
  const prompts = ['蹑手蹑脚凑到右边偷看', '张嘴期待接住文件并吞咽', 'cough and spit out', '开心晃尾'];
  for (let p = 0; p < prompts.length; p++) {
    engine.setIntent(prompts[p]);
    for (let t = 0; t < 30; t++) {
      const frame = engine.step(1 / 60);
      const rig = controller.applyPoseFrame({ ...frame, eyeEncoding: 'unit01' }, 1 / 60);
      for (const val of Object.values(rig.blendShapes)) {
        assert.ok(Number.isFinite(val), 'blendShape must be finite');
      }
      assert.ok(Math.abs(rig.flukeRollL) <= MAX_FLUKE_ROLL_RAD + 1e-6);
      assert.ok(Math.abs(rig.flukeRollR) <= MAX_FLUKE_ROLL_RAD + 1e-6);
    }
  }
  controller.dispose();
});
test('host, GLB and preview share eye, fin, relative tail and root channels', () => {
  const avatar = mountAquaAvatar(null);
  const pose = {
    rootPosition: [1.2, 0.3, -0.1], gaze: { yaw: -0.22, pitch: 0.12 },
    tailPitch: [-0.72], tailLocalPitch: [0.04], tailRoll: [-0.02],
    secondary: { finEarL: 0.1, finEarR: 0.27 },
  };
  const rig = avatar.applyPoseFrame(pose);
  const map = buildPoseRotMap(pose);
  assert.deepEqual(rig.rootOffset, { x: 1.2, y: 0.3, z: -0.1 });
  assert.deepEqual(map['eye.L'], [0.12, -0.22, 0]);
  assert.equal(rig.bones.Eye_L.y, map.J_Adj_L_FaceEye[1]);
  assert.equal(rig.bones.FinEar_R.z, -0.27);
  assert.equal(map.J_Opt_R_CatEar1_01[2], rig.bones.FinEar_R.z);
  assert.deepEqual(map.Aqua_caudal_01, [0.04, 0, -0.02]);
  assert.deepEqual(map.J_Opt_C_FoxTail1_01, map.Aqua_caudal_01);
  assert.equal(rig.bones.Tail_01.x, 0.04);
  avatar.dispose();
});
