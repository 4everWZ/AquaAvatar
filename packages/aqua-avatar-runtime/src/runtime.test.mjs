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
  createAquaSpaceManifest,
  createAquaSpaceState,
  createNprMaterialDescriptors,
  mountAquaAvatar,
  periodFromHour,
  setAquaSpaceMode,
  validateSpaceItem,
} from './index.ts';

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
  assert.ok(dragRig.blendShapes.Mouth_Gulp_Open >= 0.75);
  assert.ok(dragRig.blendShapes.jawOpen >= 0.65);
  assert.ok(dragRig.bones.Head.y > 0.3);
  assert.equal(dragRig.flukeRollL, MAX_FLUKE_ROLL_RAD);
  assert.equal(dragRig.flukeRollR, -MAX_FLUKE_ROLL_RAD);
  assert.equal(dragRig.tailAngles[3], 0.55);
  assert.equal(dragRig.tailAngles[4], -0.55);

  controller.handleFileDrop([{ id: 'doc1', name: 'draft.docx' }]);
  assert.equal(controller.getActivityState().stomachItems.length, 1);
  assert.equal(controller.getManifest().stomachCount, 1);

  for (let i = 0; i < 60; i++) {
    controller.applyPoseFrame({}, 1 / 60);
  }
  assert.equal(gulpDone, true);

  controller.triggerSpit();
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
