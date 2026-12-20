// Browser-native ESM WebGL2 GLB 2.0 SkinnedMesh + MorphTarget + NPR helper for preview.html (zero bundler/TS/Tauri).
// Supports up to 256 joints via RGBA32F DataTexture, glTF 2.0 sparse accessors, runtime BlendShapes + aliases,
// COLOR_0, doubleSided, alphaMode (OPAQUE/MASK/BLEND) + alphaCutoff, non-skinned node transforms, and Chibi/Mature rigs.
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const MAX_JOINTS = 256;

const MORPH_ALIAS_FALLBACKS = {
  eyeBlinkLeft: ['blink'],
  eyeBlinkRight: ['blink'],
  EA_blink: ['blink'],
  EA_blink_L: ['eyeBlinkLeft', 'blink'],
  EA_blink_R: ['eyeBlinkRight', 'blink'],
  EA_aa: ['jawOpen'],
};

function clamp01(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

function resolveMorphWeightBrowser(name, bs, defW = 0) {
  if (bs) {
    if (bs[name] !== undefined) return clamp01(bs[name]);
    const aliases = MORPH_ALIAS_FALLBACKS[name];
    if (aliases) {
      for (const a of aliases) if (bs[a] !== undefined) return clamp01(bs[a]);
    }
  }
  return clamp01(defW);
}

function readCompF32(dv, off, compType, norm) {
  if (compType === 5126) return dv.getFloat32(off, true);
  if (compType === 5121) return norm ? dv.getUint8(off) / 255 : dv.getUint8(off);
  if (compType === 5123) return norm ? dv.getUint16(off, true) / 65535 : dv.getUint16(off, true);
  if (compType === 5120) return norm ? Math.max(-1, dv.getInt8(off) / 127) : dv.getInt8(off);
  if (compType === 5122) return norm ? Math.max(-1, dv.getInt16(off, true) / 32767) : dv.getInt16(off, true);
  if (compType === 5125) return dv.getUint32(off, true);
  return 0;
}

function readF32(json, bin, idx) {
  if (idx === undefined || idx < 0) return null;
  const acc = json.accessors?.[idx];
  if (!acc) return null;
  const hasView = acc.bufferView !== undefined;
  const hasSparse = Boolean(acc.sparse && acc.sparse.count > 0);
  if (!hasView && !hasSparse) return null;
  const comps = TYPE_COMPS[acc.type];
  const size = COMP_SIZE[acc.componentType];
  if (!comps || !size) return null;
  const norm = Boolean(acc.normalized);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Float32Array(acc.count * comps);
  if (hasView) {
    const view = json.bufferViews?.[acc.bufferView];
    if (!view) return null;
    const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = view.byteStride ?? comps * size;
    for (let i = 0; i < acc.count; i++) {
      for (let c = 0; c < comps; c++) {
        const o = base + i * stride + c * size;
        if (o + size > bin.byteLength) return out;
        out[i * comps + c] = readCompF32(dv, o, acc.componentType, norm);
      }
    }
  }
  if (hasSparse) {
    const sp = acc.sparse;
    const iv = json.bufferViews?.[sp.indices?.bufferView];
    const vv = json.bufferViews?.[sp.values?.bufferView];
    const it = sp.indices?.componentType;
    const isz = COMP_SIZE[it];
    if (iv && vv && isz) {
      const ib = (iv.byteOffset ?? 0) + (sp.indices.byteOffset ?? 0);
      const vb = (vv.byteOffset ?? 0) + (sp.values.byteOffset ?? 0);
      const vs = comps * size;
      for (let k = 0; k < sp.count; k++) {
        const io = ib + k * isz;
        if (io + isz > bin.byteLength) break;
        const ti = it === 5121 ? dv.getUint8(io) : it === 5123 ? dv.getUint16(io, true) : it === 5125 ? dv.getUint32(io, true) : -1;
        if (ti < 0 || ti >= acc.count) continue;
        for (let c = 0; c < comps; c++) {
          const vo = vb + k * vs + c * size;
          if (vo + size > bin.byteLength) return out;
          out[ti * comps + c] = readCompF32(dv, vo, acc.componentType, norm);
        }
      }
    }
  }
  return out;
}

function readUint(json, bin, idx) {
  if (idx === undefined || idx < 0) return null;
  const acc = json.accessors?.[idx];
  const view = acc && json.bufferViews?.[acc.bufferView];
  if (!acc || !view) return null;
  const comps = TYPE_COMPS[acc.type];
  const size = COMP_SIZE[acc.componentType];
  if (!comps || !size) return null;
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = view.byteStride ?? comps * size;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = acc.componentType === 5125 ? new Uint32Array(acc.count * comps) : new Uint16Array(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) {
      const o = base + i * stride + c * size;
      if (o + size > bin.byteLength) return out;
      if (acc.componentType === 5121) out[i * comps + c] = dv.getUint8(o);
      else if (acc.componentType === 5123) out[i * comps + c] = dv.getUint16(o, true);
      else if (acc.componentType === 5125) out[i * comps + c] = dv.getUint32(o, true);
    }
  }
  return out;
}

export function parseGlbBrowser(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 20) throw new RangeError('Invalid GLB: buffer shorter than 20-byte header.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) {
    throw new TypeError('Invalid GLB 2.0 header');
  }
  const totalLen = dv.getUint32(8, true);
  if (totalLen > bytes.byteLength) throw new RangeError('Invalid GLB: declared length exceeds buffer size.');
  let off = 12;
  let json = null;
  let bin = new Uint8Array(0);
  const td = new TextDecoder();
  while (off + 8 <= totalLen) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    off += 8;
    if (off + len > bytes.byteLength) throw new RangeError('Invalid GLB: chunk exceeds buffer bounds.');
    const slice = bytes.subarray(off, off + len);
    if (type === CHUNK_JSON) json = JSON.parse(td.decode(slice));
    else if (type === CHUNK_BIN) bin = slice;
    off += len;
  }
  if (!json || typeof json !== 'object') throw new TypeError('Invalid GLB: missing JSON chunk.');

  const nodes = (json.nodes ?? []).map((n, i) => ({
    i, name: n.name ?? `Node_${i}`, parent: -1, children: n.children ?? [],
    t: n.translation ?? [0, 0, 0], r: n.rotation ?? [0, 0, 0, 1], s: n.scale ?? [1, 1, 1],
    m: n.matrix ? new Float32Array(n.matrix) : null,
    mesh: typeof n.mesh === 'number' ? n.mesh : null,
  }));
  for (const n of nodes) for (const c of n.children) if (nodes[c]) nodes[c].parent = n.i;
  const images = (json.images ?? []).map((img) => {
    const v = json.bufferViews?.[img.bufferView];
    return { mimeType: img.mimeType ?? 'image/png', bytes: v ? bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + (v.byteLength ?? 0)) : new Uint8Array(0) };
  });
  const textures = (json.textures ?? []).map((t) => ({ source: t.source ?? null }));
  const materials = (json.materials ?? []).map((m) => ({
    name: m.name ?? '',
    color: m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1],
    tex: m.pbrMetallicRoughness?.baseColorTexture?.index ?? null,
    alphaMode: m.alphaMode === 'MASK' || m.alphaMode === 'BLEND' ? m.alphaMode : 'OPAQUE',
    alphaCutoff: typeof m.alphaCutoff === 'number' && Number.isFinite(m.alphaCutoff) ? m.alphaCutoff : 0.5,
    doubleSided: Boolean(m.doubleSided),
  }));
  const skins = (json.skins ?? []).map((s) => {
    const ibmAll = readF32(json, bin, s.inverseBindMatrices);
    return {
      joints: s.joints ?? [],
      ibms: (s.joints ?? []).map((_, j) => ibmAll ? ibmAll.slice(j * 16, (j + 1) * 16) : new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])),
    };
  });
  let minY = Infinity, maxY = -Infinity;
  const meshes = (json.meshes ?? []).map((m) => {
    const targetNames = Array.isArray(m.extras?.targetNames) ? m.extras.targetNames.map(String) : [];
    const defaultWeights = Array.isArray(m.weights) ? m.weights.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)) : [];
    return {
      name: m.name ?? '',
      defaultWeights,
      primitives: (m.primitives ?? []).map((p) => {
        const pos = readF32(json, bin, p.attributes?.POSITION);
        if (!pos) return null;
        const targets = [];
        if (Array.isArray(p.targets)) {
          for (let ti = 0; ti < p.targets.length; ti++) {
            targets.push({
              name: targetNames[ti] ?? `target_${ti}`,
              posDelta: readF32(json, bin, p.targets[ti]?.POSITION),
            });
          }
        }
        for (let k = 1; k < pos.length; k += 3) { if (pos[k] < minY) minY = pos[k]; if (pos[k] > maxY) maxY = pos[k]; }
        const j = readUint(json, bin, p.attributes?.JOINTS_0);
        const rawCol = readF32(json, bin, p.attributes?.COLOR_0);
        let col = null;
        if (rawCol) {
          const nv = pos.length / 3;
          if (rawCol.length === nv * 4) col = rawCol;
          else if (rawCol.length === nv * 3) {
            col = new Float32Array(nv * 4);
            for (let k = 0; k < nv; k++) {
              col[k * 4] = rawCol[k * 3]; col[k * 4 + 1] = rawCol[k * 3 + 1]; col[k * 4 + 2] = rawCol[k * 3 + 2]; col[k * 4 + 3] = 1;
            }
          }
        }
        return {
          mat: p.material ?? null, pos, nrm: readF32(json, bin, p.attributes?.NORMAL),
          uv: readF32(json, bin, p.attributes?.TEXCOORD_0), col, idx: readUint(json, bin, p.indices),
          joints: j ? Uint16Array.from(j) : null, weights: readF32(json, bin, p.attributes?.WEIGHTS_0),
          targets,
        };
      }).filter(Boolean),
    };
  });
  return { nodes, skins, images, textures, materials, meshes, height: Number.isFinite(minY) ? Math.max(0.3, maxY - minY) : 0.85 };
}

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUv;
layout(location=3) in uvec4 aJ; layout(location=4) in vec4 aW; layout(location=5) in vec4 aCol;
uniform mat4 uVP; uniform mat4 uModel; uniform sampler2D uJTex; uniform int uJCnt; uniform int uSkin; uniform int uHasCol; uniform float uOut;
out vec3 vN; out vec3 vP; out vec2 vUv; out vec4 vCol;
mat4 fJ(uint idx){
  int j = int(min(idx, uint(max(0, uJCnt - 1))));
  return mat4(texelFetch(uJTex,ivec2(0,j),0), texelFetch(uJTex,ivec2(1,j),0), texelFetch(uJTex,ivec2(2,j),0), texelFetch(uJTex,ivec2(3,j),0));
}
void main(){
  mat4 sm = uModel;
  if(uSkin>0 && uJCnt>0){ float ws=aW.x+aW.y+aW.z+aW.w; if(ws>0.0001){ vec4 w=aW/ws;
    sm = fJ(aJ.x)*w.x + fJ(aJ.y)*w.y + fJ(aJ.z)*w.z + fJ(aJ.w)*w.w; } }
  vec4 wp=sm*vec4(aPos,1.0);
  vec3 rawN=mat3(sm)*aNrm;
  vec3 wn=length(rawN)>1e-6?normalize(rawN):vec3(0.0,1.0,0.0);
  if(uOut>0.0) wp.xyz += wn*uOut;
  vP=wp.xyz; vN=wn; vUv=aUv; vCol=uHasCol>0?aCol:vec4(1.0); gl_Position=uVP*wp;
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vP; in vec2 vUv; in vec4 vCol;
uniform vec4 uCol; uniform sampler2D uTex; uniform int uHasTex;
uniform int uAMode; uniform float uACut;
uniform vec3 uL; uniform vec3 uCam; uniform float uIsOut;
out vec4 fc;
void main(){
  vec4 tc=uHasTex>0?texture(uTex,vUv):vec4(1.0);
  float a=tc.a*uCol.a*vCol.a;
  if(uAMode==1){ if(a<uACut) discard; a=1.0; }
  else if(uAMode==2){ if(a<0.02) discard; }
  else { a=1.0; }
  if(uIsOut>0.5){ fc=vec4(0.102,0.137,0.259,1.0); return; }
  vec3 alb=tc.rgb*uCol.rgb*vCol.rgb;
  vec3 N=normalize(vN); vec3 L=normalize(uL); vec3 V=normalize(uCam-vP);
  float cel=smoothstep(0.46,0.52,dot(N,L)*0.5+0.5);
  vec3 col=mix(alb*vec3(0.76,0.82,0.94),alb,cel);
  col+=vec3(0.61,0.91,0.97)*smoothstep(0.55,0.88,pow(clamp(1.0-max(dot(N,V),0.0),0.0,1.0),3.0))*0.20;
  fc=vec4(col,a);
}`;

function mId(o) { o.fill(0); o[0]=o[5]=o[10]=o[15]=1; return o; }
function mMul(o, a, b) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
}
function mTRS(o, t, q, s) {
  const [x,y,z,w]=q, x2=x+x,y2=y+y,z2=z+z, xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2,wx=w*x2,wy=w*y2,wz=w*z2;
  o[0]=(1-(yy+zz))*s[0]; o[1]=(xy+wz)*s[0]; o[2]=(xz-wy)*s[0]; o[3]=0;
  o[4]=(xy-wz)*s[1]; o[5]=(1-(xx+zz))*s[1]; o[6]=(yz+wx)*s[1]; o[7]=0;
  o[8]=(xz+wy)*s[2]; o[9]=(yz-wx)*s[2]; o[10]=(1-(xx+yy))*s[2]; o[11]=0;
  o[12]=t[0]; o[13]=t[1]; o[14]=t[2]; o[15]=1;
}
function qEuler(x, y, z) {
  const cx=Math.cos(x/2),sx=Math.sin(x/2),cy=Math.cos(y/2),sy=Math.sin(y/2),cz=Math.cos(z/2),sz=Math.sin(z/2);
  return [sx*cy*cz+cx*sy*sz, cx*sy*cz-sx*cy*sz, cx*cy*sz+sx*sy*cz, cx*cy*cz-sx*sy*sz];
}
function qMul(a, b) {
  return [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1], a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
    a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3], a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
}
function mPersp(o, fov, aspect, n, f) {
  const t = 1/Math.tan(fov/2); o.fill(0); o[0]=t/aspect; o[5]=t; o[10]=(f+n)/(n-f); o[11]=-1; o[14]=2*f*n/(n-f);
}
function mLook(o, e, t) {
  let zx=e[0]-t[0],zy=e[1]-t[1],zz=e[2]-t[2], l=Math.hypot(zx,zy,zz)||1; zx/=l;zy/=l;zz/=l;
  let xx=zz,xy=0,xz=-zx; l=Math.hypot(xx,xy,xz)||1; xx/=l;xz/=l;
  const yx=zy*xz-zz*xy, yy=zz*xx-zx*xz, yz=zx*xy-zy*xx;
  o[0]=xx;o[1]=yx;o[2]=zx;o[3]=0; o[4]=xy;o[5]=yy;o[6]=zy;o[7]=0; o[8]=xz;o[9]=yz;o[10]=zz;o[11]=0;
  o[12]=-(xx*e[0]+xy*e[1]+xz*e[2]); o[13]=-(yx*e[0]+yy*e[1]+yz*e[2]); o[14]=-(zx*e[0]+zy*e[1]+zz*e[2]); o[15]=1;
}

export function createBrowserGlRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) return null;
  const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null; };
  const vs = mk(gl.VERTEX_SHADER, VS), fs = mk(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  const u = (n) => gl.getUniformLocation(prog, n);
  const L = {
    vp:u('uVP'), mod:u('uModel'), jtex:u('uJTex'), jcnt:u('uJCnt'), skin:u('uSkin'), hcol:u('uHasCol'), out:u('uOut'),
    col:u('uCol'), tex:u('uTex'), ht:u('uHasTex'), am:u('uAMode'), ac:u('uACut'), l:u('uL'), cam:u('uCam'), iso:u('uIsOut'),
  };
  let asset = null, prims = [], texs = [], bufs = [], assetGen = 0, disposed = false;
  let readyPromise = Promise.resolve();
  const jm = new Float32Array(MAX_JOINTS * 16), idM = mId(new Float32Array(16)), proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
  const jTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, jTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  for (let j = 0; j < MAX_JOINTS; j++) mId(jm.subarray(j * 16, (j + 1) * 16));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, MAX_JOINTS, 0, gl.RGBA, gl.FLOAT, jm);

  function clearGpu() {
    for (const p of prims) gl.deleteVertexArray(p.vao);
    for (const b of bufs) gl.deleteBuffer(b);
    for (const t of texs) if (t) gl.deleteTexture(t);
    prims = []; bufs = []; texs = [];
  }

  function setAsset(next) {
    if (disposed) return;
    const gen = ++assetGen;
    clearGpu();
    asset = next;
    const pending = [];
    gl.activeTexture(gl.TEXTURE0);
    texs = next.textures.map((t) => {
      const img = t.source !== null ? next.images[t.source] : null;
      if (!img) return null;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const p = createImageBitmap(new Blob([img.bytes], { type: img.mimeType })).then((b) => {
        if (disposed || gen !== assetGen) { b.close?.(); return; }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        b.close?.();
      }).catch(() => {});
      pending.push(p);
      return tex;
    });
    readyPromise = Promise.all(pending).then(() => {});
    const meshOwner = new Map();
    for (const n of next.nodes) if (n.mesh !== null && !meshOwner.has(n.mesh)) meshOwner.set(n.mesh, n.i);
    const mkBuf = (tgt, data, usage = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(tgt, b); gl.bufferData(tgt, data, usage); bufs.push(b); return b; };
    for (let mi = 0; mi < next.meshes.length; mi++) {
      const m = next.meshes[mi];
      const owner = meshOwner.get(mi) ?? -1;
      for (const s of m.primitives) {
        const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
        const blendedPos = new Float32Array(s.pos);
        const posBuf = mkBuf(gl.ARRAY_BUFFER, blendedPos, s.targets?.length ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.nrm ?? new Float32Array(s.pos.length)); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.uv ?? new Float32Array(s.pos.length / 3 * 2)); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.joints ?? new Uint16Array(s.pos.length / 3 * 4)); gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_SHORT, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.weights ?? new Float32Array(s.pos.length / 3 * 4)); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
        if (s.col) { mkBuf(gl.ARRAY_BUFFER, s.col); gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0); }
        else { gl.disableVertexAttribArray(5); gl.vertexAttrib4f(5, 1, 1, 1, 1); }
        const ib = s.idx ? mkBuf(gl.ELEMENT_ARRAY_BUFFER, s.idx) : null;
        prims.push({
          vao, posBuf, blendedPos, src: s, defW: m.defaultWeights ?? [], lastMorph: '',
          ib, cnt: s.idx ? s.idx.length : s.pos.length / 3, it: s.idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
          skin: !!(s.joints && s.weights && next.skins.length), hasCol: Boolean(s.col), owner, mat: s.mat,
        });
      }
    }
    gl.bindVertexArray(null);
  }

  function applyMorphs(p, pose) {
    const targets = p.src.targets;
    if (!targets || !targets.length) return;
    const bs = pose?.blendShapes;
    let hash = '';
    for (let ti = 0; ti < targets.length; ti++) {
      hash += resolveMorphWeightBrowser(targets[ti].name, bs, p.defW[ti] ?? 0).toFixed(2) + ',';
    }
    if (hash === p.lastMorph) return;
    p.lastMorph = hash;
    p.blendedPos.set(p.src.pos);
    for (let ti = 0; ti < targets.length; ti++) {
      const w = resolveMorphWeightBrowser(targets[ti].name, bs, p.defW[ti] ?? 0);
      const d = targets[ti].posDelta;
      if (w < 0.001 || !d) continue;
      for (let k = 0; k < p.blendedPos.length; k++) p.blendedPos[k] += d[k] * w;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, p.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.blendedPos);
  }

  function render(pose, orbitYaw = 0, spaceMode = false, bgHex = '#10244a') {
    if (disposed || !asset || !prims.length) return false;
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (spaceMode) {
      const n = parseInt(bgHex.replace('#', ''), 16) || 0x10244a;
      gl.clearColor(((n>>16)&255)/255, ((n>>8)&255)/255, (n&255)/255, 1);
    } else gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);

    const h = asset.height, dist = h * 2.45;
    const eye = [Math.sin(orbitYaw) * dist, h * 0.58, Math.cos(orbitYaw) * dist];
    mPersp(proj, 34 * Math.PI / 180, canvas.width / Math.max(1, canvas.height), 0.05, 30);
    mLook(view, eye, [0, h * 0.48, 0]);
    mMul(vp, proj, view);

    const hd = [pose.headPitch ?? 0, pose.headYaw ?? 0, pose.headRoll ?? 0];
    const ch = [pose.chestPitch ?? 0, pose.chestYaw ?? 0, 0];
    const sp = [pose.spinePitch ?? 0, 0, 0];
    const aL = [pose.armPitchL ?? 0, pose.shoulderYawL ?? 0, 0];
    const aR = [pose.armPitchR ?? 0, pose.shoulderYawR ?? 0, 0];
    const lL = [pose.legSwingL ?? 0, 0, 0], lR = [pose.legSwingR ?? 0, 0, 0];
    const kL = [pose.kneeBendL ?? 0, 0, 0], kR = [pose.kneeBendR ?? 0, 0, 0];
    const fL = [0, 0, Math.max(-0.45, Math.min(0.45, pose.flukeRollL ?? 0))];
    const fR = [0, 0, Math.max(-0.45, Math.min(0.45, pose.flukeRollR ?? 0))];
    const rotMap = {
      Head: hd, J_Bip_C_Head: hd, head: hd,
      Chest: ch, J_Bip_C_Chest: ch, chest: ch,
      Spine: sp, J_Bip_C_Spine: sp, spine: sp,
      UpperArm_L: aL, J_Bip_L_UpperArm: aL, 'upper_arm.L': aL,
      UpperArm_R: aR, J_Bip_R_UpperArm: aR, 'upper_arm.R': aR,
      UpperLeg_L: lL, J_Bip_L_UpperLeg: lL, 'upper_leg.L': lL,
      UpperLeg_R: lR, J_Bip_R_UpperLeg: lR, 'upper_leg.R': lR,
      LowerLeg_L: kL, J_Bip_L_LowerLeg: kL, 'lower_leg.L': kL,
      LowerLeg_R: kR, J_Bip_R_LowerLeg: kR, 'lower_leg.R': kR,
      Tail_Fluke_L: fL, 'Q fluke.L': fL, 'Aqua_fluke.L': fL,
      Tail_Fluke_R: fR, 'Q fluke.R': fR, 'Aqua_fluke.R': fR,
    };
    const qTail = ['J_Opt_C_FoxTail1_01','J_Opt_C_FoxTail2_01','J_Opt_C_FoxTail3_01','J_Opt_C_FoxTail4_01','J_Opt_C_FoxTail5_01','J_Opt_C_FoxTail5_end_01'];
    if (pose.tailAngles) for (let i = 0; i < Math.min(7, pose.tailAngles.length); i++) {
      const r = [0, pose.tailAngles[i] ?? 0, 0];
      rotMap[`Tail_0${i+1}`] = r; rotMap[`Aqua_caudal_0${i+1}`] = r;
      if (i < qTail.length) rotMap[qTail[i]] = r;
    }

    const world = asset.nodes.map(() => mId(new Float32Array(16)));
    const vis = new Uint8Array(asset.nodes.length), loc = new Float32Array(16), exM = new Float32Array(16);
    const evalN = (i) => {
      if (vis[i]) return; vis[i] = 1;
      const n = asset.nodes[i];
      if (n.parent >= 0) evalN(n.parent);
      const ex = rotMap[n.name];
      const hasEx = ex && (Math.abs(ex[0]) > 1e-6 || Math.abs(ex[1]) > 1e-6 || Math.abs(ex[2]) > 1e-6);
      if (n.m) {
        if (hasEx) { mTRS(exM, [0, 0, 0], qEuler(ex[0], ex[1], ex[2]), [1, 1, 1]); mMul(loc, n.m, exM); }
        else loc.set(n.m);
      } else mTRS(loc, n.t, hasEx ? qMul(n.r, qEuler(ex[0], ex[1], ex[2])) : n.r, n.s);
      if (n.parent >= 0) mMul(world[i], world[n.parent], loc); else world[i].set(loc);
    };
    for (let i = 0; i < asset.nodes.length; i++) evalN(i);
    const skin = asset.skins[0];
    const jCnt = skin ? Math.min(skin.joints.length, MAX_JOINTS) : 0;
    if (skin) {
      const tmp = new Float32Array(16);
      for (let j = 0; j < jCnt; j++) {
        mMul(tmp, world[skin.joints[j]], skin.ibms[j]);
        jm.set(tmp, j * 16);
      }
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, jTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, Math.max(1, jCnt), gl.RGBA, gl.FLOAT, jm);

    gl.useProgram(prog);
    gl.uniformMatrix4fv(L.vp, false, vp);
    gl.uniform1i(L.jtex, 1);
    gl.uniform1i(L.jcnt, jCnt);
    gl.uniform3f(L.l, 1.8, 2.8, 2.2);
    gl.uniform3f(L.cam, eye[0], eye[1], eye[2]);

    const opaque = [], blend = [];
    for (const p of prims) {
      const mat = p.mat !== null ? asset.materials[p.mat] : null;
      if (mat && mat.color[3] < 0.05) continue;
      if (mat?.alphaMode === 'BLEND') blend.push(p);
      else opaque.push(p);
    }
    const drawP = (p, isBlend) => {
      applyMorphs(p, pose);
      const mat = p.mat !== null ? asset.materials[p.mat] : null;
      const c = mat?.color ?? [0.85, 0.9, 0.98, 1];
      const t = mat?.tex !== null && mat?.tex !== undefined ? texs[mat.tex] : null;
      const am = mat?.alphaMode === 'MASK' ? 1 : mat?.alphaMode === 'BLEND' ? 2 : 0;
      gl.bindVertexArray(p.vao);
      gl.uniformMatrix4fv(L.mod, false, !p.skin && p.owner >= 0 ? world[p.owner] : idM);
      gl.uniform1i(L.skin, p.skin ? 1 : 0);
      gl.uniform1i(L.hcol, p.hasCol ? 1 : 0);
      gl.uniform4f(L.col, c[0], c[1], c[2], c[3]);
      gl.uniform1i(L.am, am);
      gl.uniform1f(L.ac, mat?.alphaCutoff ?? 0.5);
      if (t) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(L.tex, 0); gl.uniform1i(L.ht, 1); } else gl.uniform1i(L.ht, 0);
      if (mat?.doubleSided) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
      gl.uniform1f(L.iso, 0); gl.uniform1f(L.out, 0);
      if (p.ib) gl.drawElements(gl.TRIANGLES, p.cnt, p.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, p.cnt);
      if (!isBlend && mat?.alphaMode === 'OPAQUE' && !mat.doubleSided) {
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.uniform1f(L.iso, 1); gl.uniform1f(L.out, 0.0028);
        if (p.ib) gl.drawElements(gl.TRIANGLES, p.cnt, p.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, p.cnt);
      }
    };
    gl.disable(gl.BLEND); gl.depthMask(true);
    for (const p of opaque) drawP(p, false);
    if (blend.length) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      for (const p of blend) drawP(p, true);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    return true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    assetGen += 1;
    clearGpu();
    gl.deleteTexture(jTex);
    gl.deleteProgram(prog);
  }

  return { setAsset, whenTexturesReady: () => readyPromise, render, dispose };
}
