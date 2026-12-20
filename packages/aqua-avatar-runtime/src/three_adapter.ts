// Optional Three.js adapter with zero hardcoded import of `three`.
// Callers (e.g., Tuber_Studio or a Vite app) pass their own THREE module,
// or call tryLoadThree() to load an optional peer dependency dynamically.

import { AQUA_SPACE_CAMERA_PRESETS, buildAquaSpaceThreeScene } from './aqua_space.ts';
import { createNprMaterialDescriptors, DEFAULT_AQUA_PALETTE, type AquaNprPalette } from './npr_shader.ts';
import type { SpaceLayoutManifest, ThreeLike } from './types.ts';

export interface ThreeSceneBridge {
  readonly scene: any;
  readonly camera: any;
  readonly renderer: any;
  syncManifest(manifest: SpaceLayoutManifest): void;
  render(): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

/** Dynamically imports optional peer dependency `three`, returning null when absent. */
export async function tryLoadThree(): Promise<ThreeLike | null> {
  try {
    const modName = 'three';
    const loaded = await import(/* @vite-ignore */ modName);
    if (loaded && typeof loaded.Scene === 'function' && typeof loaded.WebGLRenderer === 'function') {
      return loaded as ThreeLike;
    }
    return null;
  } catch {
    return null;
  }
}

export function createThreeNprMaterials(
  THREE: ThreeLike,
  palette: AquaNprPalette = DEFAULT_AQUA_PALETTE,
): Record<'face' | 'hair' | 'body' | 'outline', any> | null {
  if (!THREE.ShaderMaterial) return null;
  const descriptors = createNprMaterialDescriptors(palette);
  const out: Record<string, any> = {};
  for (const [key, desc] of Object.entries(descriptors)) {
    const uniforms: Record<string, { value: unknown }> = {};
    for (const [uKey, uVal] of Object.entries(desc.uniforms)) {
      uniforms[uKey] = {
        value:
          Array.isArray(uVal.value) && uVal.value.length === 3 && THREE.Vector3
            ? new THREE.Vector3(uVal.value[0], uVal.value[1], uVal.value[2])
            : uVal.value,
      };
    }
    out[key] = new THREE.ShaderMaterial({
      vertexShader: desc.vertexShader,
      fragmentShader: desc.fragmentShader,
      uniforms,
      side: desc.side === 'back' ? (THREE.BackSide ?? 1) : (THREE.FrontSide ?? 0),
    });
  }
  return out as Record<'face' | 'hair' | 'body' | 'outline', any>;
}

/** Builds a lightweight Three.js scene bridge ready for desktop_cutout or aqua_space rendering. */
export function createThreeSceneBridge(
  THREE: ThreeLike,
  container: { clientWidth?: number; clientHeight?: number; appendChild?: (el: any) => void } | null,
  initialManifest: SpaceLayoutManifest,
): ThreeSceneBridge {
  const width = Math.max(1, container?.clientWidth ?? 480);
  const height = Math.max(1, container?.clientHeight ?? 480);

  const scene = new THREE.Scene();
  const preset = AQUA_SPACE_CAMERA_PRESETS[initialManifest.cameraPreset];
  const camera = new THREE.PerspectiveCamera(preset.fov, width / height, 0.05, 40);
  camera.position.set(...preset.position);
  camera.lookAt(...preset.target);

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setSize?.(width, height);
  renderer.setPixelRatio?.(typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1);
  if (renderer.domElement && container?.appendChild) {
    container.appendChild(renderer.domElement);
  }

  const ambient = new THREE.AmbientLight(initialManifest.lighting.ambientColor, initialManifest.lighting.ambientIntensity);
  const keyLight = new THREE.DirectionalLight(initialManifest.lighting.keyColor, initialManifest.lighting.keyIntensity);
  keyLight.position.set(
    initialManifest.lighting.keyPosition.x,
    initialManifest.lighting.keyPosition.y,
    initialManifest.lighting.keyPosition.z,
  );
  scene.add(ambient);
  scene.add(keyLight);

  let spaceGroup: any = null;
  let disposed = false;

  const syncManifest = (manifest: SpaceLayoutManifest) => {
    if (disposed) return;
    ambient.color = new THREE.Color(manifest.lighting.ambientColor);
    ambient.intensity = manifest.lighting.ambientIntensity;
    keyLight.color = new THREE.Color(manifest.lighting.keyColor);
    keyLight.intensity = manifest.lighting.keyIntensity;
    keyLight.position.set(
      manifest.lighting.keyPosition.x,
      manifest.lighting.keyPosition.y,
      manifest.lighting.keyPosition.z,
    );

    if (manifest.mode === 'aqua_space') {
      scene.background = new THREE.Color(manifest.lighting.skyTop);
      if (THREE.Fog) scene.fog = new THREE.Fog(manifest.lighting.fogColor, 4.0, 12.0);
      renderer.setClearAlpha?.(1);
    } else {
      scene.background = null;
      scene.fog = null;
      renderer.setClearAlpha?.(0);
    }

    if (spaceGroup) {
      scene.remove(spaceGroup);
      spaceGroup = null;
    }
    if (manifest.mode === 'aqua_space') {
      const built = buildAquaSpaceThreeScene(THREE, manifest);
      spaceGroup = built.group;
      scene.add(spaceGroup);
    }

    const camPreset = AQUA_SPACE_CAMERA_PRESETS[manifest.cameraPreset];
    camera.fov = camPreset.fov;
    camera.position.set(...camPreset.position);
    camera.lookAt(...camPreset.target);
    camera.updateProjectionMatrix?.();
  };

  syncManifest(initialManifest);

  return {
    scene,
    camera,
    renderer,
    syncManifest,
    render() {
      if (!disposed) renderer.render(scene, camera);
    },
    resize(nextWidth: number, nextHeight: number) {
      if (disposed) return;
      const w = Math.max(1, nextWidth);
      const h = Math.max(1, nextHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix?.();
      renderer.setSize?.(w, h);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (spaceGroup) {
        scene.remove(spaceGroup);
        spaceGroup = null;
      }
      renderer.dispose?.();
      const el = renderer.domElement;
      if (el?.parentNode?.removeChild) {
        el.parentNode.removeChild(el);
      }
    },
  };
}
