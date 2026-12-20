// Anime NPR GLSL shaders for WebGL2 / Three.js ShaderMaterial.
// Includes Face SDF / spherical-normal shadow threshold, 2-step cel ramp,
// hair angel-ring & Fresnel rim light, and distance-compensated inverted-hull outline.

export interface AquaNprPalette {
  /** Deep-sea hair root blue. */
  hairRoot: string;
  /** Mid cerulean transition. */
  hairMid: string;
  /** Bright aqua hair tips. */
  hairTip: string;
  /** Angel-ring specular band tint. */
  angelRing: string;
  /** Rim highlight tint. */
  rimLight: string;
  /** Skin base tone. */
  skinBase: string;
  /** Soft cool-warm anime skin shadow tint. */
  skinShadow: string;
  /** Navy maid bodice tone. */
  outfitNavy: string;
  /** Deep navy-indigo outline (never harsh pure black). */
  outlineColor: string;
}

export const DEFAULT_AQUA_PALETTE: Readonly<AquaNprPalette> = Object.freeze({
  hairRoot: '#1d3c78',
  hairMid: '#2d73b8',
  hairTip: '#6fd3e8',
  angelRing: '#d9f4fb',
  rimLight: '#9be9f7',
  skinBase: '#fff1eb',
  skinShadow: '#ebc4c2',
  outfitNavy: '#1f2d56',
  outlineColor: '#1a2342',
});

export const NPR_FACE_VERTEX_SHADER = /* glsl */ `
precision highp float;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

uniform vec3 uHeadCenter;
uniform float uSphereNormalBlend;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;

  vec3 meshNormal = normalize(mat3(modelMatrix) * normal);
  vec3 sphereNormal = normalize(worldPos.xyz - uHeadCenter);
  // Smoothly bend face normals outward from head center to eliminate harsh nose/cheek blotches.
  vWorldNormal = normalize(mix(meshNormal, sphereNormal, clamp(uSphereNormalBlend, 0.0, 1.0)));

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const NPR_FACE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

uniform vec3 uLightDir;
uniform vec3 uBaseColor;
uniform vec3 uShadowColor;
uniform vec3 uRimColor;
uniform float uSdfThreshold;
uniform float uSdfSoftness;
uniform float uUseSdfMap;
uniform sampler2D uFaceSdfMap;
uniform vec3 uHeadForward;
uniform vec3 uHeadRight;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float lit;
  if (uUseSdfMap > 0.5) {
    // Face SDF shadow lookup flipped horizontally by light side relative to head right axis.
    float sideDot = dot(normalize(vec3(L.x, 0.0, L.z)), normalize(uHeadRight));
    float forwardDot = dot(normalize(vec3(L.x, 0.0, L.z)), normalize(uHeadForward));
    vec2 sdfUv = sideDot < 0.0 ? vec2(1.0 - vUv.x, vUv.y) : vUv;
    float sdfVal = texture2D(uFaceSdfMap, sdfUv).r;
    float threshold = 1.0 - (forwardDot * 0.5 + 0.5);
    lit = smoothstep(threshold - uSdfSoftness, threshold + uSdfSoftness, sdfVal);
  } else {
    float ndl = dot(N, L) * 0.5 + 0.5;
    lit = smoothstep(uSdfThreshold - uSdfSoftness, uSdfThreshold + uSdfSoftness, ndl);
  }

  vec3 color = mix(uShadowColor, uBaseColor, lit);
  float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.2);
  float rimMask = smoothstep(0.55, 0.85, rim) * smoothstep(0.0, 0.35, dot(N, L) + 0.25);
  color += uRimColor * rimMask * 0.22;

  gl_FragColor = vec4(color, 1.0);
}
`;

export const NPR_CEL_VERTEX_SHADER = /* glsl */ `
precision highp float;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const NPR_CEL_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

uniform vec3 uLightDir;
uniform vec3 uColorRoot;
uniform vec3 uColorMid;
uniform vec3 uColorTip;
uniform vec3 uShadowTint;
uniform vec3 uAngelRingColor;
uniform vec3 uRimColor;
uniform float uCelThreshold;
uniform float uCelSoftness;
uniform float uShadowFloor;
uniform float uHairMode;
uniform float uGradientFlip;
uniform float uAngelRingCenter;
uniform float uAngelRingWidth;
uniform float uRimPower;
uniform float uRimStrength;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float t = uGradientFlip > 0.5 ? (1.0 - vUv.y) : vUv.y;
  vec3 grad = t < 0.5
    ? mix(uColorRoot, uColorMid, t * 2.0)
    : mix(uColorMid, uColorTip, (t - 0.5) * 2.0);

  // 2-step cel ramp (lit vs crisp cool shadow).
  float ndl = dot(N, L) * 0.5 + 0.5;
  float celStep = smoothstep(uCelThreshold - uCelSoftness, uCelThreshold + uCelSoftness, ndl);
  vec3 shadowColor = grad * uShadowTint;
  vec3 base = mix(shadowColor, grad, max(uShadowFloor, celStep));

  // Hair angel-ring specular band oriented around view/light vertical arc.
  if (uHairMode > 0.5) {
    vec3 H = normalize(L + V);
    float specBand = abs((vUv.y - uAngelRingCenter) + (H.y - 0.35) * 0.12);
    float ringMask = 1.0 - smoothstep(uAngelRingWidth * 0.45, uAngelRingWidth, specBand);
    float viewAlign = smoothstep(0.15, 0.75, max(dot(N, V), 0.0));
    base += uAngelRingColor * ringMask * viewAlign * (0.38 + 0.25 * celStep);
  }

  // Fresnel rim highlight for clean silhouette separation against desktop or room backdrop.
  float fresnel = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), uRimPower);
  float rimMask = smoothstep(0.45, 0.85, fresnel);
  base += uRimColor * rimMask * uRimStrength;

  gl_FragColor = vec4(base, 1.0);
}
`;

export const NPR_OUTLINE_VERTEX_SHADER = /* glsl */ `
precision highp float;

uniform float uOutlineWidth;
uniform float uOutlineMinWidth;
uniform float uOutlineMaxWidth;

void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  float dist = max(-mvPos.z, 0.15);
  // Distance-compensated inverted-hull extrusion clamped for close-ups and desktop-320 scale.
  float compensated = clamp(uOutlineWidth * (0.65 + dist * 0.45), uOutlineMinWidth, uOutlineMaxWidth);
  vec3 extruded = position + normalize(normal) * compensated;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
}
`;

export const NPR_OUTLINE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uOutlineColor;
uniform float uOutlineAlpha;

void main() {
  gl_FragColor = vec4(uOutlineColor, uOutlineAlpha);
}
`;

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [0.5, 0.5, 0.5];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export interface NprMaterialDescriptor {
  id: 'face' | 'hair' | 'body' | 'outline';
  vertexShader: string;
  fragmentShader: string;
  side: 'front' | 'back';
  uniforms: Record<string, { value: number | number[] }>;
}

export function createNprMaterialDescriptors(
  palette: AquaNprPalette = DEFAULT_AQUA_PALETTE,
): Record<'face' | 'hair' | 'body' | 'outline', NprMaterialDescriptor> {
  return {
    face: {
      id: 'face',
      vertexShader: NPR_FACE_VERTEX_SHADER,
      fragmentShader: NPR_FACE_FRAGMENT_SHADER,
      side: 'front',
      uniforms: {
        uHeadCenter: { value: [0, 0.62, 0] },
        uSphereNormalBlend: { value: 0.78 },
        uLightDir: { value: [0.45, 0.72, 0.55] },
        uBaseColor: { value: hexToRgbTuple(palette.skinBase) },
        uShadowColor: { value: hexToRgbTuple(palette.skinShadow) },
        uRimColor: { value: hexToRgbTuple(palette.rimLight) },
        uSdfThreshold: { value: 0.48 },
        uSdfSoftness: { value: 0.045 },
        uUseSdfMap: { value: 0 },
        uHeadForward: { value: [0, 0, 1] },
        uHeadRight: { value: [1, 0, 0] },
      },
    },
    hair: {
      id: 'hair',
      vertexShader: NPR_CEL_VERTEX_SHADER,
      fragmentShader: NPR_CEL_FRAGMENT_SHADER,
      side: 'front',
      uniforms: {
        uLightDir: { value: [0.45, 0.72, 0.55] },
        uColorRoot: { value: hexToRgbTuple(palette.hairRoot) },
        uColorMid: { value: hexToRgbTuple(palette.hairMid) },
        uColorTip: { value: hexToRgbTuple(palette.hairTip) },
        uShadowTint: { value: [0.68, 0.74, 0.9] },
        uAngelRingColor: { value: hexToRgbTuple(palette.angelRing) },
        uRimColor: { value: hexToRgbTuple(palette.rimLight) },
        uCelThreshold: { value: 0.52 },
        uCelSoftness: { value: 0.04 },
        uShadowFloor: { value: 0.0 },
        uHairMode: { value: 1.0 },
        uGradientFlip: { value: 1.0 },
        uAngelRingCenter: { value: 0.64 },
        uAngelRingWidth: { value: 0.085 },
        uRimPower: { value: 2.8 },
        uRimStrength: { value: 0.32 },
      },
    },
    body: {
      id: 'body',
      vertexShader: NPR_CEL_VERTEX_SHADER,
      fragmentShader: NPR_CEL_FRAGMENT_SHADER,
      side: 'front',
      uniforms: {
        uLightDir: { value: [0.45, 0.72, 0.55] },
        uColorRoot: { value: hexToRgbTuple(palette.outfitNavy) },
        uColorMid: { value: hexToRgbTuple(palette.hairMid) },
        uColorTip: { value: hexToRgbTuple(palette.outfitNavy) },
        uShadowTint: { value: [0.7, 0.75, 0.88] },
        uAngelRingColor: { value: hexToRgbTuple(palette.angelRing) },
        uRimColor: { value: hexToRgbTuple(palette.rimLight) },
        uCelThreshold: { value: 0.5 },
        uCelSoftness: { value: 0.035 },
        uShadowFloor: { value: 0.0 },
        uHairMode: { value: 0.0 },
        uGradientFlip: { value: 0.0 },
        uAngelRingCenter: { value: 0.5 },
        uAngelRingWidth: { value: 0.08 },
        uRimPower: { value: 3.1 },
        uRimStrength: { value: 0.24 },
      },
    },
    outline: {
      id: 'outline',
      vertexShader: NPR_OUTLINE_VERTEX_SHADER,
      fragmentShader: NPR_OUTLINE_FRAGMENT_SHADER,
      side: 'back',
      uniforms: {
        uOutlineWidth: { value: 0.0055 },
        uOutlineMinWidth: { value: 0.0025 },
        uOutlineMaxWidth: { value: 0.011 },
        uOutlineColor: { value: hexToRgbTuple(palette.outlineColor) },
        uOutlineAlpha: { value: 1.0 },
      },
    },
  };
}

/** Compiles a WebGL2/WebGL shader program cleanly without throwing unhandled GL leaks. */
export function compileShaderProgram(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram | null {
  const compile = (type: number, source: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vertexSource);
  const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}
