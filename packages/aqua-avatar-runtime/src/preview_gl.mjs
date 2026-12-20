// Browser-native ESM WebGL2 GLB 2.0 SkinnedMesh + NPR helper for preview.html (zero bundler/TS/Tauri).
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const MAX_JOINTS = 64;

function readF32(json, bin, idx) {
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
  const out = new Float32Array(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) {
      const o = base + i * stride + c * size;
      if (o + size > bin.byteLength) return out;
      if (acc.componentType === 5126) out[i * comps + c] = dv.getFloat32(o, true);
      else if (acc.componentType === 5121) out[i * comps + c] = acc.normalized ? dv.getUint8(o) / 255 : dv.getUint8(o);
      else if (acc.componentType === 5123) out[i * comps + c] = acc.normalized ? dv.getUint16(o, true) / 65535 : dv.getUint16(o, true);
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
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) {
    throw new Error('Invalid GLB 2.0 header');
  }
  const totalLen = dv.getUint32(8, true);
  let off = 12;
  let json = null;
  let bin = new Uint8Array(0);
  const td = new TextDecoder();
  while (off + 8 <= totalLen) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    off += 8;
    const slice = bytes.subarray(off, off + len);
    if (type === CHUNK_JSON) json = JSON.parse(td.decode(slice));
    else if (type === CHUNK_BIN) bin = slice;
    off += len;
  }
  const nodes = (json.nodes ?? []).map((n, i) => ({
    i, name: n.name ?? `Node_${i}`, parent: -1, children: n.children ?? [],
    t: n.translation ?? [0, 0, 0], r: n.rotation ?? [0, 0, 0, 1], s: n.scale ?? [1, 1, 1],
    m: n.matrix ? new Float32Array(n.matrix) : null,
  }));
  for (const n of nodes) for (const c of n.children) if (nodes[c]) nodes[c].parent = n.i;
  const images = (json.images ?? []).map((img) => {
    const v = json.bufferViews?.[img.bufferView];
    return { mimeType: img.mimeType ?? 'image/png', bytes: v ? bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + (v.byteLength ?? 0)) : new Uint8Array(0) };
  });
  const textures = (json.textures ?? []).map((t) => ({ source: t.source ?? null }));
  const materials = (json.materials ?? []).map((m) => ({
    color: m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1],
    tex: m.pbrMetallicRoughness?.baseColorTexture?.index ?? null,
  }));
  const skins = (json.skins ?? []).map((s) => {
    const ibmAll = readF32(json, bin, s.inverseBindMatrices);
    return {
      joints: s.joints ?? [],
      ibms: (s.joints ?? []).map((_, j) => ibmAll ? ibmAll.slice(j * 16, (j + 1) * 16) : new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])),
    };
  });
  let minY = Infinity, maxY = -Infinity;
  const meshes = (json.meshes ?? []).map((m) => ({
    name: m.name ?? '',
    primitives: (m.primitives ?? []).map((p) => {
      const pos = readF32(json, bin, p.attributes?.POSITION);
      if (!pos) return null;
      for (let k = 1; k < pos.length; k += 3) { if (pos[k] < minY) minY = pos[k]; if (pos[k] > maxY) maxY = pos[k]; }
      const j = readUint(json, bin, p.attributes?.JOINTS_0);
      return {
        mat: p.material ?? null, pos, nrm: readF32(json, bin, p.attributes?.NORMAL),
        uv: readF32(json, bin, p.attributes?.TEXCOORD_0), idx: readUint(json, bin, p.indices),
        joints: j ? Uint16Array.from(j) : null, weights: readF32(json, bin, p.attributes?.WEIGHTS_0),
      };
    }).filter(Boolean),
  }));
  return { nodes, skins, images, textures, materials, meshes, height: Number.isFinite(minY) ? Math.max(0.3, maxY - minY) : 0.85 };
}

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUv;
layout(location=3) in uvec4 aJ; layout(location=4) in vec4 aW;
uniform mat4 uVP; uniform mat4 uJM[${MAX_JOINTS}]; uniform int uSkin; uniform float uOut;
out vec3 vN; out vec3 vP; out vec2 vUv;
void main(){
  mat4 sm = mat4(1.0);
  if(uSkin>0){ float ws=aW.x+aW.y+aW.z+aW.w; if(ws>0.0001){ vec4 w=aW/ws;
    sm=uJM[min(aJ.x,${MAX_JOINTS-1}u)]*w.x+uJM[min(aJ.y,${MAX_JOINTS-1}u)]*w.y+uJM[min(aJ.z,${MAX_JOINTS-1}u)]*w.z+uJM[min(aJ.w,${MAX_JOINTS-1}u)]*w.w; } }
  vec4 wp=sm*vec4(aPos,1.0); vec3 wn=normalize(mat3(sm)*aNrm);
  if(uOut>0.0) wp.xyz += wn*uOut;
  vP=wp.xyz; vN=wn; vUv=aUv; gl_Position=uVP*wp;
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vP; in vec2 vUv;
uniform vec4 uCol; uniform sampler2D uTex; uniform int uHasTex;
uniform vec3 uL; uniform vec3 uCam; uniform float uIsOut;
out vec4 fc;
void main(){
  if(uIsOut>0.5){ fc=vec4(0.102,0.137,0.259,1.0); return; }
  vec4 tc=uHasTex>0?texture(uTex,vUv):vec4(1.0);
  vec3 alb=tc.rgb*uCol.rgb; float a=tc.a*uCol.a; if(a<0.1) discard;
  vec3 N=normalize(vN); vec3 L=normalize(uL); vec3 V=normalize(uCam-vP);
  float cel=smoothstep(0.46,0.52,dot(N,L)*0.5+0.5);
  vec3 col=mix(alb*vec3(0.72,0.78,0.92),alb,cel);
  col+=vec3(0.61,0.91,0.97)*smoothstep(0.5,0.85,pow(clamp(1.0-max(dot(N,V),0.0),0.0,1.0),3.0))*0.24;
  fc=vec4(col,a);
}`;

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
  const L = { vp:u('uVP'), jm:u('uJM[0]'), skin:u('uSkin'), out:u('uOut'), col:u('uCol'), tex:u('uTex'), ht:u('uHasTex'), l:u('uL'), cam:u('uCam'), iso:u('uIsOut') };
  let asset = null, prims = [], texs = [], bufs = [];
  const jm = new Float32Array(MAX_JOINTS * 16), proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);

  function setAsset(next) {
    for (const p of prims) gl.deleteVertexArray(p.vao);
    for (const b of bufs) gl.deleteBuffer(b);
    for (const t of texs) if (t) gl.deleteTexture(t);
    prims = []; bufs = []; texs = []; asset = next;
    texs = next.textures.map((t) => {
      const img = t.source !== null ? next.images[t.source] : null;
      if (!img) return null;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      createImageBitmap(new Blob([img.bytes], { type: img.mimeType })).then((b) => {
        gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b); gl.generateMipmap(gl.TEXTURE_2D); b.close?.();
      }).catch(() => {});
      return tex;
    });
    const mkBuf = (tgt, data) => { const b = gl.createBuffer(); gl.bindBuffer(tgt, b); gl.bufferData(tgt, data, gl.STATIC_DRAW); bufs.push(b); return b; };
    for (const m of next.meshes) for (const s of m.primitives) {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      mkBuf(gl.ARRAY_BUFFER, s.pos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      mkBuf(gl.ARRAY_BUFFER, s.nrm ?? new Float32Array(s.pos.length)); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      mkBuf(gl.ARRAY_BUFFER, s.uv ?? new Float32Array(s.pos.length / 3 * 2)); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
      mkBuf(gl.ARRAY_BUFFER, s.joints ?? new Uint16Array(s.pos.length / 3 * 4)); gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_SHORT, 0, 0);
      mkBuf(gl.ARRAY_BUFFER, s.weights ?? new Float32Array(s.pos.length / 3 * 4)); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
      const ib = s.idx ? mkBuf(gl.ELEMENT_ARRAY_BUFFER, s.idx) : null;
      prims.push({ vao, ib, cnt: s.idx ? s.idx.length : s.pos.length / 3, it: s.idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, skin: !!(s.joints && s.weights && next.skins.length), mat: s.mat });
    }
    gl.bindVertexArray(null);
  }

  function render(pose, orbitYaw = 0, spaceMode = false, bgHex = '#10244a') {
    if (!asset || !prims.length) return false;
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (spaceMode) {
      const n = parseInt(bgHex.replace('#', ''), 16) || 0x10244a;
      gl.clearColor(((n>>16)&255)/255, ((n>>8)&255)/255, (n&255)/255, 1);
    } else gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);

    const h = asset.height, dist = h * 2.45;
    const eye = [Math.sin(orbitYaw) * dist, h * 0.58, Math.cos(orbitYaw) * dist];
    mPersp(proj, 34 * Math.PI / 180, canvas.width / Math.max(1, canvas.height), 0.05, 30);
    mLook(view, eye, [0, h * 0.48, 0]);
    mMul(vp, proj, view);

    const rotMap = {
      Head: [pose.headPitch ?? 0, pose.headYaw ?? 0, pose.headRoll ?? 0],
      Chest: [pose.chestPitch ?? 0, pose.chestYaw ?? 0, 0],
      Spine: [pose.spinePitch ?? 0, 0, 0],
      UpperArm_L: [pose.armPitchL ?? 0, pose.shoulderYawL ?? 0, 0],
      UpperArm_R: [pose.armPitchR ?? 0, pose.shoulderYawR ?? 0, 0],
      Tail_Fluke_L: [0, 0, Math.max(-0.45, Math.min(0.45, pose.flukeRollL ?? 0))],
      Tail_Fluke_R: [0, 0, Math.max(-0.45, Math.min(0.45, pose.flukeRollR ?? 0))],
    };
    if (pose.tailAngles) for (let i = 0; i < Math.min(7, pose.tailAngles.length); i++) rotMap[`Tail_0${i+1}`] = [0, pose.tailAngles[i] ?? 0, 0];

    const world = asset.nodes.map(() => new Float32Array(16));
    const vis = new Uint8Array(asset.nodes.length), loc = new Float32Array(16);
    const evalN = (i) => {
      if (vis[i]) return; vis[i] = 1;
      const n = asset.nodes[i];
      if (n.parent >= 0) evalN(n.parent);
      const ex = rotMap[n.name];
      if (n.m && !ex) loc.set(n.m); else mTRS(loc, n.t, ex ? qMul(n.r, qEuler(ex[0], ex[1], ex[2])) : n.r, n.s);
      if (n.parent >= 0) mMul(world[i], world[n.parent], loc); else world[i].set(loc);
    };
    for (let i = 0; i < asset.nodes.length; i++) evalN(i);
    const skin = asset.skins[0];
    if (skin) {
      const tmp = new Float32Array(16);
      for (let j = 0; j < Math.min(skin.joints.length, MAX_JOINTS); j++) {
        mMul(tmp, world[skin.joints[j]], skin.ibms[j]);
        jm.set(tmp, j * 16);
      }
    }

    gl.useProgram(prog);
    gl.uniformMatrix4fv(L.vp, false, vp);
    gl.uniformMatrix4fv(L.jm, false, jm);
    gl.uniform3f(L.l, 1.8, 2.8, 2.2);
    gl.uniform3f(L.cam, eye[0], eye[1], eye[2]);
    for (const p of prims) {
      const mat = p.mat !== null ? asset.materials[p.mat] : null;
      const c = mat?.color ?? [0.85, 0.9, 0.98, 1];
      const t = mat?.tex !== null && mat?.tex !== undefined ? texs[mat.tex] : null;
      gl.bindVertexArray(p.vao);
      gl.uniform1i(L.skin, p.skin ? 1 : 0);
      gl.uniform4f(L.col, c[0], c[1], c[2], c[3]);
      if (t) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(L.tex, 0); gl.uniform1i(L.ht, 1); } else gl.uniform1i(L.ht, 0);
      gl.cullFace(gl.BACK); gl.uniform1f(L.iso, 0); gl.uniform1f(L.out, 0);
      if (p.ib) gl.drawElements(gl.TRIANGLES, p.cnt, p.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, p.cnt);
      gl.cullFace(gl.FRONT); gl.uniform1f(L.iso, 1); gl.uniform1f(L.out, 0.0042);
      if (p.ib) gl.drawElements(gl.TRIANGLES, p.cnt, p.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, p.cnt);
    }
    gl.bindVertexArray(null);
    return true;
  }

  return { setAsset, render };
}
