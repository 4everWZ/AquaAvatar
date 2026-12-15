import { parseGlb } from './glb.mjs';

// Pose transforms are absolute changes from the baked rest pose. In particular,
// child joints do not inherit the parent a second time. Column-major Rz Ry Rx S.
export function writeBone(out, offset, pivot, pose = []) {
  const [x, y, z] = pivot;
  const [dx = 0, dy = 0, dz = 0, rx = 0, ry = 0, rz = 0, height = 1, width = 1] = pose;
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry);
  const e = Math.cos(rz), f = Math.sin(rz);
  out[offset] = e * c * width;
  out[offset + 1] = f * c * width;
  out[offset + 2] = -d * width;
  out[offset + 3] = 0;
  out[offset + 4] = e * d * b - f * a;
  out[offset + 5] = f * d * b + e * a;
  out[offset + 6] = c * b;
  out[offset + 7] = 0;
  out[offset + 8] = (e * d * a + f * b) * height;
  out[offset + 9] = (f * d * a - e * b) * height;
  out[offset + 10] = c * a * height;
  out[offset + 11] = 0;
  out[offset + 12] = x + dx - out[offset] * x - out[offset + 4] * y - out[offset + 8] * z;
  out[offset + 13] = y + dy - out[offset + 1] * x - out[offset + 5] * y - out[offset + 9] * z;
  out[offset + 14] = z + dz - out[offset + 2] * x - out[offset + 6] * y - out[offset + 10] * z;
  out[offset + 15] = 1;
}

const vertex = `#version 300 es
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 pigment;
layout(location=3) in uvec4 joints;
layout(location=4) in vec4 weights;
layout(location=5) in float group;
layout(std140) uniform Skeleton { mat4 bones[BONE_COUNT]; };
uniform vec2 zoom;
out vec3 rest;
out vec3 n;
out vec3 paint;
flat out int material;
void main() {
  vec4 w = weights / max(dot(weights, vec4(1.)), .00001);
  mat4 skin = bones[joints.x] * w.x + bones[joints.y] * w.y +
              bones[joints.z] * w.z + bones[joints.w] * w.w;
  vec3 p = (skin * vec4(point, 1.)).xyz - vec3(0., .34, 3.75);
  // Slightly above the subject, as in the orthographic Blender study.
  gl_Position = vec4(zoom * vec2(p.x, .998592 * p.z + .05305 * p.y),
                     (.998592 * p.y - .05305 * p.z) * .25, 1.);
  rest = point;
  n = mat3(skin) * normal;
  paint = mix(pigment * 12.92, 1.055 * pow(max(pigment, vec3(0.)), vec3(1./2.4)) - .055,
              step(vec3(.0031308), pigment));
  material = int(group + .5);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 rest;
in vec3 n;
in vec3 paint;
flat in int material;
uniform vec3 leftLid;
uniform vec3 rightLid;
out vec4 pixel;

vec3 shade() {
  // Replace only the compressed eye patches with an ink arc on the curved
  // face. Keep brows, mouth and open eyes at their original painted values.
  vec3 lid = rest.x < 0. ? leftLid : rightLid;
  bool closed = lid.z < .22 && abs(rest.z - lid.y) < .105 && rest.y < -.12;
  if (material == 4) {
    if (closed) discard;
    return paint;
  }
  vec3 V = vec3(0., -.998592, .05305);
  vec3 N = n * inversesqrt(max(dot(n, n), .000001));
  if (dot(N, V) < 0.) N = -N;
  vec3 L = normalize(vec3(-.45, -.66, .68));
  float light = dot(N, L);
  float rim = 1. - smoothstep(.06, .46, dot(N,V));
  float key = smoothstep(.14, .34, light);
  float bright = smoothstep(.70, .84, light);
  if (material == 1 || material == 2) {
    float soft = smoothstep(-.35, .96, light);
    float exposure = material == 1 ? .53 + .47 * soft : mix(key, soft, .64);
    vec3 skin = paint * mix(vec3(.91,.735,.77), vec3(1.04,1.045,1.06), exposure);
    if (material == 1) {
      vec2 cheek = (vec2(abs(rest.x), rest.z) - vec2(.218, 6.315)) / vec2(.114, .055);
      skin = mix(skin, vec3(1.,.46,.53), .47 * exp(-dot(cheek,cheek)) * step(rest.y,-.12));
      float aa = max(.001,fwidth(rest.z)*.57);
      if (closed) {
        float t = (rest.x-lid.x)/.122;
        float arch = mix(-.023 + .030*t*t, .011 - .016*t*t, smoothstep(.05,.22,lid.z));
        float dist = length(vec2(.122*max(abs(t)-.93,0.),rest.z-lid.y-arch));
        float width = max(.008,.015-.006*t*t);
        skin = mix(vec3(.10,.065,.21), skin, smoothstep(width-aa,width+aa,dist));
      }
    }
    return skin + vec3(.038,.048,.06)*rim;
  }
  if (material == 3) {
    // The interrupted crown glint is anchored in rest space so it travels
    // with the locks, while the narrow rim follows their changing normals.
    vec3 ink = paint * mix(vec3(.68,.70,.84), vec3(.98,1.02,1.06), key);
    float u = rest.x * 25. + rest.y * 13.;
    float h = rest.z + .20 * rest.x * rest.x + .008 * sin(u*2.2);
    float flecks = smoothstep(-.42,.69,sin(u) + .56 * sin(u*2.37));
    float crown = 1. - smoothstep(.005,.02+.051*flecks,abs(h - 6.84));
    float curls = smoothstep(.25,.55,N.z)*(1.-smoothstep(.60,.79,N.z))*(1.-smoothstep(5.9,6.1,h));
    float glint = (crown * (.26 + .74*flecks) + .53*curls) * (.21 + .79*key);
    ink += vec3(.04,.064,.11)*bright + vec3(.20,.255,.30)*glint;
    return ink + vec3(.075,.14,.17)*rim*smoothstep(-.32,.43,N.z);
  }
  if (material == 5) {
    float spec = smoothstep(.84,.99,dot(N,normalize(V+L)));
    return paint * (.82 + .25*key) + vec3(.26,.31,.40)*spec;
  }
  float fold = mix(key, smoothstep(-.16,1.,light), .33);
  vec3 cloth = paint * mix(vec3(.72,.72,.85),vec3(.983,.981,1.),fold);
  return cloth + vec3(.029,.04,.066)*bright + vec3(.045,.065,.10)*rim;
}
void main() { pixel = vec4(shade(), 1.); }`;

const screen = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv*2.-1.,0.,1.);
}`;

const ink = `#version 300 es
precision highp float;
uniform highp sampler2D image;
uniform highp sampler2D depth;
uniform vec2 radius;
in vec2 uv;
out vec4 pixel;
void main() {
  // One bilinear read resolves four subpixels. Compare depth, not pigment,
  // so the ink never retraces the embroidered lines or iris highlights.
  vec4 c = texture(image,uv);
  vec4 d = vec4(texture(depth,uv-radius).r, texture(depth,uv+radius).r,
                texture(depth,uv+vec2(radius.x,-radius.y)).r,
                texture(depth,uv+vec2(-radius.x,radius.y)).r);
  float nearZ = min(min(d.x,d.y),min(d.z,d.w));
  float farZ = max(max(d.x,d.y),max(d.z,d.w));
  float contour = smoothstep(.009,.035,farZ-nearZ);
  float outside = dot(vec4(.225),1.-step(vec4(.999),d));
  vec3 line = vec3(.059,.092,.249);
  c.rgb = mix(c.rgb,c.a*line,contour*(.33 + .19*step(.999,farZ)));
  pixel = c + vec4(line,1.)*(outside*(1.-c.a));
}`;

function link(gl, vs, fs) {
  const program = gl.createProgram();
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(kind);
      try {
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      } finally {
        gl.deleteShader(shader);
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

function upload(gl, primitives, own) {
  const buffers = new Map();
  function bind(target, data) {
    if (!buffers.has(data)) {
      const buffer = own(gl.createBuffer(), gl.deleteBuffer);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      buffers.set(data, buffer);
    } else gl.bindBuffer(target, buffers.get(data));
  }
  return primitives.map(({ attributes, indices }) => {
    const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
    gl.bindVertexArray(vao);
    attributes.forEach(({ data, size, type, stride, offset, normalized }, index) => {
      bind(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(index);
      if (index === 3) gl.vertexAttribIPointer(index, size, type, stride, offset);
      else gl.vertexAttribPointer(index, size, type, normalized, stride, offset);
    });
    bind(gl.ELEMENT_ARRAY_BUFFER, indices.data);
    gl.bindVertexArray(null);
    const { count, type, offset } = indices;
    return { vao, count, type, offset };
  });
}

function surface(gl, own) {
  const fbo = own(gl.createFramebuffer(), gl.deleteFramebuffer);
  function attach(attachment, filter) {
    const texture = own(gl.createTexture(), gl.deleteTexture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
    return texture;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  const image = attach(gl.COLOR_ATTACHMENT0, gl.LINEAR);
  const depth = attach(gl.DEPTH_ATTACHMENT, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  let w, h;
  function begin(width, height) {
    const factor = Math.max(width, height) <= 1024 ? 2 : 1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    if (width * factor !== w || height * factor !== h) {
      w = width * factor;
      h = height * factor;
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete toon framebuffer');
    }
    gl.viewport(0, 0, w, h);
  }
  return { begin, image, depth };
}

export function createRenderer(canvas, glbArrayBuffer, pivots = {}) {
  const { joints, primitives } = parseGlb(glbArrayBuffer);
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) throw new Error('WebGL 2 is required for toon rendering');
  if (joints.length * 64 > gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE)) throw new Error('Too many toon joints');
  const release = [];
  function own(handle, remove) {
    if (!handle) throw new Error('WebGL resource allocation failed');
    release.push(() => remove.call(gl, handle));
    return handle;
  }
  function dispose() {
    while (release.length) release.pop()();
  }
  try {
    const toon = own(link(gl, vertex.replace('BONE_COUNT', String(joints.length)), fragment), gl.deleteProgram);
    const finish = own(link(gl, screen, ink), gl.deleteProgram);
    const parts = upload(gl, primitives, own);
    const target = surface(gl, own);
    const origins = joints.map(name => pivots[name] ?? [0, 0, 0]);
    const transforms = new Float32Array(16 * joints.length);
    const block = own(gl.createBuffer(), gl.deleteBuffer);
    gl.bindBuffer(gl.UNIFORM_BUFFER, block);
    gl.bufferData(gl.UNIFORM_BUFFER, transforms.byteLength, gl.DYNAMIC_DRAW);
    gl.uniformBlockBinding(toon, gl.getUniformBlockIndex(toon, 'Skeleton'), 0);
    const zoom = gl.getUniformLocation(toon, 'zoom');
    const leftLid = gl.getUniformLocation(toon, 'leftLid');
    const rightLid = gl.getUniformLocation(toon, 'rightLid');
    const leftEye = pivots.eyeL ?? [0, 0, 0], rightEye = pivots.eyeR ?? [0, 0, 0];
    const radius = gl.getUniformLocation(finish, 'radius');
    gl.useProgram(finish);
    gl.uniform1i(gl.getUniformLocation(finish, 'image'), 0);
    gl.uniform1i(gl.getUniformLocation(finish, 'depth'), 1);
    gl.clearColor(0, 0, 0, 0);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    function draw(pose) {
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
      if (!release.length || !width || !height || gl.isContextLost()) return;
      const bones = pose?.bones;
      for (let i = 0; i < joints.length; i++) writeBone(transforms, i * 16, origins[i], bones?.[joints[i]]);
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, block);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, transforms);
      target.begin(width, height);
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(toon);
      gl.uniform3f(leftLid, leftEye[0], leftEye[2], bones?.eyeL?.[6] ?? 1);
      gl.uniform3f(rightLid, rightEye[0], rightEye[2], bones?.eyeR?.[6] ?? 1);
      const scale = Math.min(2 / 8.23, 2 * width / (3.8 * height));
      gl.uniform2f(zoom, scale * height / width, scale);
      for (const part of parts) {
        gl.bindVertexArray(part.vao);
        gl.drawElements(gl.TRIANGLES, part.count, part.type, part.offset);
      }
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.DEPTH_TEST);
      gl.viewport(0, 0, width, height);
      gl.useProgram(finish);
      gl.uniform2f(radius, .65 / width, .65 / height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.image);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, target.depth);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(null);
    }
    return { draw, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
