import {certifyWebGLFrame,readWebGLFramePixels,readWebGLBodyFrame} from './webgl_frame_receipt.mjs';
import {presentedHandActivity} from '../../contracts/activity_presentation.mjs';
import {getMatureFloorRestChart} from './pose_rotations.mjs';
import {figureVertex,figureFragment} from './figure_shaders.mjs';
import {createFigureFinish,createMatureSkinFinish} from './figure_finish.mjs';
import {qRearHairPaintData} from './q_rear_hair_paint.mjs';
import {elasticGeometry,elasticProfile} from './caudal_elastic.mjs';
import {materialHit} from './leaf_indentation.mjs';
import {createAirBallProbe,airBallHandWeights} from './air_ball_probe.mjs';
import {prepareSeatedRear,seatedRearPalette} from './seated_rear.mjs';
// Browser-native ESM WebGL2 GLB 2.0 SkinnedMesh + MorphTarget + NPR helper for preview.html (zero bundler/TS/Tauri).
// Supports up to 256 joints via RGBA32F DataTexture, glTF 2.0 sparse accessors, runtime BlendShapes + aliases,
// COLOR_0, doubleSided, alphaMode (OPAQUE/MASK/BLEND) + alphaCutoff, non-skinned node transforms, and Chibi/Mature rigs.
import { evaluatePoseWorldMatrices, getTailSpan, prepareTailFloorSamples, prepareSwingSoleClearance, getActivityAnchors, faceWeights, getAirBallArmBindings } from './pose_rotations.mjs';
import { createActivityProps, activityBookFrame, bookPageGazeTarget } from './activity_props.mjs';
import {footSkinSamples,projectSoles} from './sole_probe.mjs';
import { createFlukeProbe } from './fluke_contact.mjs';
import {createRegionBinding,detailedContactAttribute} from './contact_regions.mjs';
import { skinContactLabels, createContactReader, createAirContactPatch } from './contact_surface.mjs';
import {createAirMaterialRecorder} from './air_ball_material_evidence.mjs';

// Intersect a normalized portrait point's camera ray with a model-space depth plane.
function portraitPlane(point, vp, z) {
  if (!point || !vp || !Number.isFinite(z)) return null;
  const u = 2 * point[0] - 1, v = 1 - 2 * point[1];
  const row = (i, ndc) => [0, 4, 8, 12].map(k => vp[k + i] - ndc * vp[k + 3]);
  const [a, b, c, d] = row(0, u), [e, f, g, h] = row(1, v);
  const det = a * f - b * e;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  const r = -c * z - d, s = -g * z - h;
  return [(r * f - b * s) / det, (a * s - e * r) / det, z];
}

// A body tap selects the actual lateral side of the current posed face. A central
// tap has no lateral gaze target; do not guess anatomical labels from screen left.
export function touchSideFromEyes(x,eyes){
  if(!Number.isFinite(x)||!Array.isArray(eyes)||eyes.length!==2||eyes.some(q=>!['L','R'].includes(q.side)||!Number.isFinite(q.x))||eyes[0].side===eyes[1].side)return null;
  const [lo,hi]=eyes.slice().sort((a,b)=>a.x-b.x);if(hi.x-lo.x<1e-4)return null;
  return x<lo.x?lo.side:x>hi.x?hi.side:null;
}

// The side is still the actual touched pixel. Only the vertical gaze target rises
// relative to this particular posed face and the hands supporting its book.
export function aboveBookPoint(x,eyes,hands){
  const visible=q=>Array.isArray(q)&&q.length===2&&q.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
  if(!Number.isFinite(x)||x<0||x>=1||![eyes,hands].every(q=>Array.isArray(q)&&q.length===2&&q.every(visible)))return null;
  const eye=(eyes[0][1]+eyes[1][1])*.5,hand=(hands[0][1]+hands[1][1])*.5;
  const y=eye-.5*(hand-eye);return hand>eye&&y>0&&y<1?[x,y]:null;
}

// The toy is a flat desktop prop. Choose one consistent foreground depth for
// its camera ray, relative to the two real eye pivots; it is not a 3-D contact.
export function projectFaceTarget(point, vp, eye, height, solverEye) {
  if (!point?.every(Number.isFinite) || point.length!==2 || point.some(v=>v<0||v>1) ||
      !eye?.every(Number.isFinite) || eye.length!==3 || !solverEye?.every(Number.isFinite) || solverEye.length!==3 ||
      !Number.isFinite(height) || height<=0) return null;
  const hit=portraitPlane(point,vp,eye[2]+.36*height);
  return hit && hit.map((v,i)=>solverEye[i]+(v-eye[i])/height);
}

// Keep the touched side on the existing camera ray. The vertical acknowledgement
// must be measured from the actual 3D book and eye, not from portrait pixels:
// perspective at the foreground gaze plane can cancel a valid screen lift.
export function bookLiftTarget(target,eye,bookSpine,height,solverEye){
  const world3=p=>p?.length===3&&Array.from(p).every(Number.isFinite);
  if(![target,eye,bookSpine,solverEye].every(world3)||!Number.isFinite(height)||height<=0)return null;
  const rise=(eye[1]-bookSpine[1])/(2*height);
  if(!(rise>0))return null;
  return [target[0],solverEye[1]+rise,target[2]];
}

// The rear appendage uses a plane behind the avatar and the rig's actual reach.
export function projectTailTarget(point, vp, model, solver) {
  if (!point || !model?.length || !solver?.length || !vp) return null;
  const hit=portraitPlane(point, vp, model.origin[2]-model.length*.36);
  if (!hit) return null;
  // The fixed desktop camera looks down -Z. Do not steer a rear-mounted
  // chain across the pelvis or up behind the torso to reach a foreground
  // pointer. Re-evaluate this corridor when the body turns under the cursor.
  if (model.pelvis) {
    const side = (model.origin[0] - model.pelvis[0]) / model.length;
    const lateral = (hit[0] - model.pelvis[0]) / model.length;
    const height = (hit[1] - model.pelvis[1]) / model.length;
    if (height > -.35 && Math.abs(lateral) < .31) return null;
    if (Math.abs(side) > .09 && lateral * side < 0) return null;
  }
  return hit.map((value, i) => solver.origin[i] + (value - model.origin[i]) * solver.length / model.length);
}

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

export function resolveMorphWeightBrowser(name, bs, defW = 0) {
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
    seatFit: n.extras?.aquaSeatFit ?? null,
    t: n.translation ?? [0, 0, 0], r: n.rotation ?? [0, 0, 0, 1], s: n.scale ?? [1, 1, 1],
    m: n.matrix ? new Float32Array(n.matrix) : null,
    mesh: typeof n.mesh === 'number' ? n.mesh : null, skin: n.skin ?? null,
  }));
  for (const n of nodes) for (const c of n.children) if (nodes[c]) nodes[c].parent = n.i;
  const images = (json.images ?? []).map((img) => {
    const v = json.bufferViews?.[img.bufferView];
    return { mimeType: img.mimeType ?? 'image/png', bytes: v ? bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + (v.byteLength ?? 0)) : new Uint8Array(0) };
  });
  const textures = (json.textures ?? []).map((t) => ({ source: t.source ?? null, sampler: t.sampler ?? null }));
  const materials = (json.materials ?? []).map((m) => ({
    name: m.name ?? '',
    color: m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1],
    tex: m.pbrMetallicRoughness?.baseColorTexture?.index ?? null,
    alphaMode: m.alphaMode === 'MASK' || m.alphaMode === 'BLEND' ? m.alphaMode : 'OPAQUE',
    alphaCutoff: typeof m.alphaCutoff === 'number' && Number.isFinite(m.alphaCutoff) ? m.alphaCutoff : 0.5,
    doubleSided: Boolean(m.doubleSided),
    outline: m.extras?.aquaOutline !== false,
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
              nrmDelta: p.attributes?.NORMAL === undefined ? null : readF32(json, bin, p.targets[ti]?.NORMAL),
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
  const asset = { nodes, skins, images, textures, materials, meshes, height: Number.isFinite(minY) ? Math.max(0.3, maxY - minY) : 0.85 };
  asset.seatedRear=prepareSeatedRear(asset,json.asset?.extras?.aquaSeatedRear);
  return asset;
}

function mId(o) { o.fill(0); o[0]=o[5]=o[10]=o[15]=1; return o; }
function mMul(o, a, b) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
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

// Keep original texture indices: the NPR shader samples only material.tex (base color).
// Same image may have additional glTF texture entries for unsampled channels, or
// multiple declared samplers. Never alias distinct sampler identities, even though
// this renderer currently uses the same explicit filtering for every texture.
export function planTextureUploads(asset,policy='all') {
  if(policy!=='all'&&policy!=='sampled')throw new RangeError('Unknown texture policy');
  const base=new Set(asset.materials.map(m=>m.tex));
  const owners=new Map();let sampledSlots=0,selectedSlots=0,uniqueUploads=0;
  const slots=asset.textures.map((t,i)=>{
    if(t.source===null||!asset.images[t.source])return null;
    if(base.has(i))sampledSlots++;
    else if(policy==='sampled')return null;
    selectedSlots++;
    const key=JSON.stringify([t.source,t.sampler??null]);
    if(policy==='sampled'&&owners.has(key))return owners.get(key);
    owners.set(key,i);uniqueUploads++;return i;
  });
  return {slots,info:{policy,textureSlots:slots.length,sampledSlots,selectedSlots,uniqueUploads,completedUploads:0,failedUploads:0}};
}

export function createBrowserGlRenderer(canvas,{desktopFramingScale=1,airBallCheck=false,airMaterialIdentity=null,traceSurface=false,deskTracking=false,texturePolicy='all',figureFinish='painted',observeFigureFloor=null,swingSoleClearance=true,qRearHairPaint=null,matureFloorRear=null}={}) {
  const framing=Number.isFinite(desktopFramingScale)?Math.max(1,Math.min(1.2,desktopFramingScale)):1;
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) return null;
  const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null; };
  if(!['painted','skin-contact','skin-only'].includes(figureFinish))throw RangeError('Unknown figure finish');
  const skinOnly=figureFinish==='skin-only',high=skinOnly||figureFinish==='skin-contact';
  const vs = mk(gl.VERTEX_SHADER, figureVertex), fs = mk(gl.FRAGMENT_SHADER, figureFragment(high,!!qRearHairPaint));
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  const u = (n) => gl.getUniformLocation(prog, n);
  const L = {
    pressCount:u('uPressCount'),pressCenter:u('uPressCenter[0]'),pressShape:u('uPressShape[0]'),pressDir:u('uPressDir[0]'),
    elBow:u('uElBow'),elFloor:u('uElFloor'),elEnabled:u('uElEnabled'),elGround:u('uElGround'),elN:u('uElN'),elCenter:u('uElCenter'),elYaw:u('uElYaw'),elChord:u('uElChord'),elShaft:u('uElShaft[0]'),elLeaf:u('uElLeaf[0]'),elTable:u('uElTable'),
    airSphere:u('uAirSphere'),contact:u('uContact'), vp:u('uVP'), mod:u('uModel'), jtex:u('uJTex'), jcnt:u('uJCnt'), skin:u('uSkin'), hcol:u('uHasCol'), out:u('uOut'),
    qRearPaint:qRearHairPaint?u('uQRearPaint'):null,qRearTex:qRearHairPaint?u('uQRearTex'):null,
    col:u('uCol'), tex:u('uTex'), ht:u('uHasTex'), am:u('uAMode'), ac:u('uACut'), l:u('uL'), cam:u('uCam'), iso:u('uIsOut'),
  };
  let asset = null, prims = [], texs = [], bufs = [], assetGen = 0, disposed = false, props, ownDeskGeometry=null;
  let deskDrawId=0,deskDraw=null,lastActivityPose=null,lastActivityDraw=null;
  // Opt in only on the explicitly measured local surface. No per-frame snapshots on the everyday path.
  let surfaceDraw=null,surfaceOrdinal=0,surfaceStage=null;
  let airArms,airProbe,drawHands,airFrame,drawnBall,airPatch;
  const airMaterial=airMaterialIdentity?createAirMaterialRecorder(airMaterialIdentity):null;
  let editorSoles, rearTexture=null, rearPalette=null;
  const rearScratch=new Float32Array(16);
  let posedWorld, posedFrame, eyePivots=[], drawContact=null, drawWidth=0,drawHeight=0, contactReader=null, contactRowReader=null, flukes, leafRay;
  let readyPromise = Promise.resolve(),textureInfo=null;
  let rearPaintTex=null,rearPaintReady=false,privateClassicRearPaint=false;
  const jm = new Float32Array(MAX_JOINTS * 16), idM = mId(new Float32Array(16)), proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
  const finish=skinOnly?createMatureSkinFinish(gl,prog):high?createFigureFinish(gl,mk,prog,observeFigureFloor):null;
  let privateClassicSkin=false;
  const elTex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,elTex);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,129,2,0,gl.RED,gl.FLOAT,null);
  const elTables=new Float32Array(258);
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
    for (const t of new Set(texs)) if (t) gl.deleteTexture(t);
    prims = []; bufs = []; texs = [];
    if(rearPaintTex){gl.deleteTexture(rearPaintTex);rearPaintTex=null;}rearPaintReady=false;
  }

  function setAsset(next) {
    lastActivityPose=null;lastActivityDraw=null;
    ownDeskGeometry=null;surfaceDraw=null;posedWorld = posedFrame = null;editorSoles=undefined;drawContact=null;flukes=undefined;leafRay=undefined;
    if (disposed) return;
    const gen = ++assetGen;
    clearGpu();
    asset = next;airProbe=null;drawHands=null;airFrame=null;drawnBall=null;airMaterial?.reset();airArms=airBallCheck&&getAirBallArmBindings(next.nodes);
    if(rearTexture){gl.deleteTexture(rearTexture);rearTexture=null;rearPalette=null;}
    if(next.seatedRear){
      rearTexture=gl.createTexture();rearPalette=new Float32Array(jm.length);
      gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,rearTexture);
      for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);
      for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,4,MAX_JOINTS,0,gl.RGBA,gl.FLOAT,null);
    }
    eyePivots=['L','R'].map(side=>asset.nodes.findIndex(n=>n.name==='J_Adj_'+side+'_FaceEye'||n.name==='eye.'+side));
    prepareTailFloorSamples(next);
    if(swingSoleClearance)prepareSwingSoleClearance(next);
    const pending = [];
    gl.activeTexture(gl.TEXTURE0);
    const plan=planTextureUploads(next,texturePolicy),info=textureInfo=plan.info;
    texs=Array(plan.slots.length).fill(null);
    for(const [i,slot] of plan.slots.entries()){
      if(slot===null)continue;
      if(slot!==i){texs[i]=texs[slot];continue;}
      const img=next.images[next.textures[i].source],tex=texs[i]=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const p = createImageBitmap(new Blob([img.bytes], { type: img.mimeType })).then((b) => {
        try {
          if (disposed || gen !== assetGen) return;
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          info.completedUploads++;
        } finally { b.close?.(); }
      }).catch(() => { if (!disposed && gen === assetGen) info.failedUploads++; });
      pending.push(p);
    }
    const rearPaint=qRearHairPaintData(qRearHairPaint,next);
    if(rearPaint&&(rearPaintTex=gl.createTexture())){
      const tex=rearPaintTex;
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      const displayInfo=info.qRearHairPaint={ready:false,textureWidth:rearPaint.width,textureHeight:rearPaint.height,attributeBytes:rearPaint.coords.byteLength,logicalRGBA8MipBytes:2097148};
      pending.push(createImageBitmap(new Blob([rearPaint.bytes],{type:'image/png'})).then(b=>{
        try{
          if(disposed||gen!==assetGen||b.width!==rearPaint.width||b.height!==rearPaint.height||!tex)return;
          gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,tex);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,b);
          gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
          rearPaintReady=true;displayInfo.ready=true;
        }finally{b.close?.();}
      }).catch(()=>{}));
      gl.activeTexture(gl.TEXTURE0);
    }
    readyPromise = Promise.all(pending).then(() => {});
    finish?.setAsset(next);
    const labels=skinContactLabels(next.nodes,next.skins[0]);
    const regions=createRegionBinding(next.nodes,next.skins[0]);
    const elGeometry=elasticGeometry(next);
    const meshOwner = new Map();
    for (const n of next.nodes) if (n.mesh !== null && !meshOwner.has(n.mesh)) meshOwner.set(n.mesh, n.i);
    const mkBuf = (tgt, data, usage = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(tgt, b); gl.bufferData(tgt, data, usage); bufs.push(b); return b; };
    for (let mi = 0; mi < next.meshes.length; mi++) {
      const m = next.meshes[mi];
      const owner = meshOwner.get(mi) ?? -1;
      for (const [pi,s] of m.primitives.entries()) {
        const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
        const blendedPos = new Float32Array(s.pos),isMatureFloorRear=!!matureFloorRear&&matureFloorRear.source===s&&matureFloorRear.owner===owner;
        const posBuf = mkBuf(gl.ARRAY_BUFFER, blendedPos, s.targets?.length||isMatureFloorRear ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        // Only author-supplied normal targets need a mutable shading buffer.
        const blendedNrm = s.nrm && (isMatureFloorRear||s.targets?.some(t => t.nrmDelta?.length === s.nrm.length)) ? new Float32Array(s.nrm) : null;
        const nrmBuf = mkBuf(gl.ARRAY_BUFFER, blendedNrm ?? s.nrm ?? new Float32Array(s.pos.length), blendedNrm ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.uv ?? new Float32Array(s.pos.length / 3 * 2)); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.joints ?? new Uint16Array(s.pos.length / 3 * 4)); gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_SHORT, 0, 0);
        mkBuf(gl.ARRAY_BUFFER, s.weights ?? new Float32Array(s.pos.length / 3 * 4)); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
        const hasRearPaint=!!rearPaint&&mi===66&&pi===13;
        if(hasRearPaint){mkBuf(gl.ARRAY_BUFFER,rearPaint.coords);gl.enableVertexAttribArray(5);gl.vertexAttribPointer(5,3,gl.FLOAT,false,0,0);}
        else if (s.col) { mkBuf(gl.ARRAY_BUFFER, s.col); gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0); }
        else { gl.disableVertexAttribArray(5); gl.vertexAttrib4f(5, 1, 1, 1, 1); }
        mkBuf(gl.ARRAY_BUFFER,detailedContactAttribute(s,owner,labels,regions,next.nodes[owner]?.name,next.materials[s.mat]?.name));gl.enableVertexAttribArray(6);gl.vertexAttribPointer(6,3,gl.UNSIGNED_BYTE,true,0,0);
        const isElastic=elGeometry?.mesh===mi&&elGeometry?.primitive===pi;
        if(isElastic){mkBuf(gl.ARRAY_BUFFER,elGeometry.axis);gl.enableVertexAttribArray(7);gl.vertexAttribPointer(7,1,gl.FLOAT,false,0,0);}
        else {gl.disableVertexAttribArray(7);gl.vertexAttrib1f(7,-1);}
        if(isElastic&&elGeometry.section){
          for(const [loc,data,width] of [[8,elGeometry.section.basis,1],[9,elGeometry.section.axisGradient,3],[10,elGeometry.section.arcGradient,3]]){
            mkBuf(gl.ARRAY_BUFFER,data);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,width,gl.FLOAT,false,0,0);
          }
        }else{
          gl.disableVertexAttribArray(8);gl.vertexAttrib1f(8,-1);gl.disableVertexAttribArray(9);gl.vertexAttrib3f(9,0,0,0);gl.disableVertexAttribArray(10);gl.vertexAttrib3f(10,0,0,0);
        }
        if(isElastic&&elGeometry.indentation){
          mkBuf(gl.ARRAY_BUFFER,elGeometry.indentation.material);gl.enableVertexAttribArray(11);gl.vertexAttribPointer(11,4,gl.FLOAT,false,0,0);
          for(let k=0;k<3;k++){mkBuf(gl.ARRAY_BUFFER,elGeometry.indentation.gradients[k]);gl.enableVertexAttribArray(12+k);gl.vertexAttribPointer(12+k,3,gl.FLOAT,false,0,0);}
        }else{for(let k=11;k<=14;k++)gl.disableVertexAttribArray(k);gl.vertexAttrib4f(11,0,0,0,0);for(let k=12;k<=14;k++)gl.vertexAttrib3f(k,0,0,0);}
        if(airArms&&s.joints&&s.weights&&/skin/i.test(next.materials[s.mat]?.name??'')){mkBuf(gl.ARRAY_BUFFER,airBallHandWeights(next,s,airArms));gl.enableVertexAttribArray(15);gl.vertexAttribPointer(15,2,gl.UNSIGNED_BYTE,true,0,0);}
        else{gl.disableVertexAttribArray(15);gl.vertexAttrib2f(15,0,0);}
        const ib = s.idx ? mkBuf(gl.ELEMENT_ARRAY_BUFFER, s.idx) : null;
        prims.push({
          mi,pi,vao, isElastic,isMatureFloorRear, posBuf, blendedPos, nrmBuf, blendedNrm, src: s, defW: m.defaultWeights ?? [], lastMorph: '',
          ib, cnt: s.idx ? s.idx.length : s.pos.length / 3, it: s.idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
          skin: !!(s.joints && s.weights && next.skins.length), hasCol: Boolean(s.col), hasRearPaint, owner, mat: s.mat,
        });
      }
    }
    gl.bindVertexArray(null);
  }

  function applyMorphs(p, pose, restore=null) {
    const targets = p.src.targets;
    if (!targets || !targets.length) return;
    const bs = restore?null:faceWeights(targets,pose?.blendShapes);
    let hash = restore?.key??'';
    if(!restore)for (let ti = 0; ti < targets.length; ti++) {
      const w = resolveMorphWeightBrowser(targets[ti].name, bs, p.defW[ti] ?? 0);
      // Exact empty/full authored targets are physical boundaries, not a rounded cache bucket.
      hash += (w === 0 || w === 1 ? String(w) : w.toFixed(2)) + ',';
    }
    // The rounded cache key can represent an older, genuinely different buffer.
    if (hash === p.lastMorph && (!restore || restore.weights===p.surfaceWeights)) return;
    p.lastMorph = hash;
    const uploaded=traceSurface?new Float64Array(targets.length):null;
    p.blendedPos.set(p.src.pos);
    p.blendedNrm?.set(p.src.nrm);
    for (let ti = 0; ti < targets.length; ti++) {
      const w = restore?restore.weights[ti]:resolveMorphWeightBrowser(targets[ti].name, bs, p.defW[ti] ?? 0);
      const d = targets[ti].posDelta;
      if(uploaded)uploaded[ti]=w;
      if (w < 0.001) continue;
      if (d) for (let k = 0; k < p.blendedPos.length; k++) p.blendedPos[k] += d[k] * w;
      const n = targets[ti].nrmDelta;
      if (p.blendedNrm && n?.length === p.blendedNrm.length)
        for (let k = 0; k < n.length; k++) p.blendedNrm[k] += n[k] * w;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, p.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.blendedPos);
    if (p.blendedNrm) {
      gl.bindBuffer(gl.ARRAY_BUFFER, p.nrmBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.blendedNrm);
    }
    if(uploaded){p.surfaceWeights=uploaded;p.surfaceUpload=(p.surfaceUpload??0)+1;}
  }

  let matureRearUploads=0,maxMatureRearUploadVertices=0;
  const matureFloorRestInfo=()=>matureFloorRear?{...matureFloorRear.stats(),modelSha256:matureFloorRear.sourceSha256,chartSha256:matureFloorRear.chartSha256,uploads:matureRearUploads,maxUploadedVertexCount:maxMatureRearUploadVertices}:null;
  function render(pose, orbitYaw = 0, spaceMode = false, bgHex = '#10244a', showProps=true, toySphere=null, restoreMorphs=null) {
    airMaterial?.startDraw();
    if (disposed || !asset || !prims.length){airMaterial?.reset();return false;}
    const world = evaluatePoseWorldMatrices(asset.nodes, pose);
    const floorChart=matureFloorRear&&!spaceMode?getMatureFloorRestChart(asset.nodes,pose):null;
    const rearFloorSample=matureFloorRear?matureFloorRear.sample(world[matureFloorRear.owner],!!floorChart):null;
    // An unexpected unreviewed pressure cannot blank an accepted draw or
    // expose a stale P242 surface as a new pose.
    if(rearFloorSample&&!rearFloorSample.receipt.valid){airMaterial?.reset();return false;}
    if(traceSurface)surfaceDraw=null;if(deskTracking)deskDraw=null;
    const captureStarted=traceSurface?performance.now():0;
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
    // Make the slim mature form clearer at the same native host dimensions.
    // Maintain the projected ground origin while framing closer; the same VP
    // is shared by the real color render, picking, and projected contact points.
    // Explicit stage/room views keep their independent framing.
    if(!spaceMode&&framing!==1){
      const groundNdc=proj[5]*view[13]/(-view[14]);
      proj[0]*=framing;proj[5]*=framing;proj[9]=(framing-1)*groundNdc;
    }
    mMul(vp, proj, view);

    posedWorld = world;posedFrame=pose;airFrame=null;drawnBall=null;
    const elastic=elasticProfile(asset,pose);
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

    const corrected=rearPalette&&seatedRearPalette(asset.seatedRear,world,jm,pose,rearPalette,rearScratch,spaceMode);
    if(corrected){gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,rearTexture);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,4,jCnt,gl.RGBA,gl.FLOAT,corrected);}
    gl.useProgram(prog);
    gl.uniformMatrix4fv(L.vp, false, vp);
    gl.uniform1i(L.jtex, 1);
    gl.uniform1i(L.jcnt, jCnt);
    gl.uniform3f(L.l, 1.8, 2.8, 2.2);
    gl.uniform3f(L.cam, eye[0], eye[1], eye[2]);
    gl.uniform1i(L.elEnabled,0);gl.uniform1i(L.pressCount,0);gl.uniform1i(L.elTable,2);gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,elTex);
    if(elastic){
      const {state,params,warp}=elastic;
      const presses=state.presses??[];gl.uniform1i(L.pressCount,presses.length);
      if(presses.length){gl.uniform4fv(L.pressCenter,presses.flatMap(e=>[e.side,e.s,e.c,e.d]));gl.uniform4fv(L.pressShape,presses.flatMap(e=>[e.spanRadius,e.chordRadius,e.depth,0]));gl.uniform3fv(L.pressDir,presses.flatMap(e=>e.dir));}
      gl.uniform3fv(L.elCenter,params.center);gl.uniform2f(L.elYaw,Math.cos(params.yaw),Math.sin(params.yaw));
      const [ba,bb]=params.bowRange??[0,1];gl.uniform4f(L.elBow,...(state.bow??[0,0]),ba,1/(bb-ba));
      gl.uniform2fv(L.elFloor,params.floorMix);gl.uniform1f(L.elChord,params.chord);gl.uniform1i(L.elGround,+params.grounded);gl.uniform1i(L.elN,state.shaft.length);
      gl.uniform1fv(L.elShaft,state.shaft);gl.uniform4fv(L.elLeaf,state.leaves.flatMap((l,i)=>[l.compression,l.span,l.chord,params.span[i]]));
      elTables.set(warp.tables[0]);elTables.set(warp.tables[1],129);gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,elTex);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,129,2,gl.RED,gl.FLOAT,elTables);gl.uniform1i(L.elTable,2);
    }

    const opaque = [], blend = [];
    for (const p of prims) {
      const mat = p.mat !== null ? asset.materials[p.mat] : null;
      if (mat && mat.color[3] < 0.05) continue;
      if (mat?.alphaMode === 'BLEND') blend.push(p);
      else opaque.push(p);
    }
    const drawP = (p, isBlend, picking) => {
      if(!picking){applyMorphs(p, pose, restoreMorphs?.get(p));
        if(p.isMatureFloorRear&&rearFloorSample?.changed){
          p.blendedPos.set(matureFloorRear.positions);p.blendedNrm.set(matureFloorRear.normals);
          gl.bindBuffer(gl.ARRAY_BUFFER,p.posBuf);gl.bufferSubData(gl.ARRAY_BUFFER,0,p.blendedPos);
          gl.bindBuffer(gl.ARRAY_BUFFER,p.nrmBuf);gl.bufferSubData(gl.ARRAY_BUFFER,0,p.blendedNrm);
          matureRearUploads++;maxMatureRearUploadVertices=Math.max(maxMatureRearUploadVertices,p.blendedPos.length/3);
        }
      }
      const mat = p.mat !== null ? asset.materials[p.mat] : null;
      finish?.material(p.mat,!privateClassicSkin);
      const c = mat?.color ?? [0.85, 0.9, 0.98, 1];
      const t = mat?.tex !== null && mat?.tex !== undefined ? texs[mat.tex] : null;
      const am = mat?.alphaMode === 'MASK' ? 1 : mat?.alphaMode === 'BLEND' ? 2 : 0;
      gl.uniform1i(L.elEnabled,+(!!elastic&&!!p.isElastic));
      if(corrected)gl.uniform1i(L.jtex,asset.seatedRear.surfaces.has(p.src)?3:1);
      gl.bindVertexArray(p.vao);
      gl.uniformMatrix4fv(L.mod, false, !p.skin && p.owner >= 0 ? world[p.owner] : idM);
      gl.uniform1i(L.skin, p.skin ? 1 : 0);
      const paintDraw=!!qRearHairPaint&&rearPaintReady&&p.hasRearPaint&&!picking&&!privateClassicRearPaint;
      if(qRearHairPaint){
        gl.uniform1i(L.qRearPaint,paintDraw?1:0);
        gl.uniform1i(L.qRearTex,paintDraw?4:0);
        if(paintDraw){gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,rearPaintTex);}
      }
      gl.uniform1i(L.hcol, (p.hasCol||paintDraw) ? 1 : 0);
      gl.uniform4f(L.col, c[0], c[1], c[2], c[3]);
      gl.uniform1i(L.am, am);
      gl.uniform1f(L.ac, mat?.alphaCutoff ?? 0.5);
      if (t) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(L.tex, 0); gl.uniform1i(L.ht, 1); } else gl.uniform1i(L.ht, 0);
      if (mat?.doubleSided) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
      gl.uniform1f(L.iso, 0); gl.uniform1f(L.out, 0);
      if (p.ib) gl.drawElements(gl.TRIANGLES, p.cnt, p.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, p.cnt);
      if (!isBlend && !(picking>=4) && mat?.alphaMode === 'OPAQUE' && !mat.doubleSided && mat.outline !== false) {
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.uniform1f(L.iso, 1); gl.uniform1f(L.out, 0.0028);
        if (p.ib) gl.drawElements(gl.TRIANGLES, p.cnt, p.it, 0); else gl.drawArrays(gl.TRIANGLES, 0, p.cnt);
      }
    };
    const ball=typeof toySphere==='function'?toySphere():toySphere;
    const held=presentedHandActivity(pose.activityPose,pose.activityPlan);
    const anchors=showProps&&Math.max(held.read??0,held.eat??0)>.05?getActivityAnchors(asset.nodes,world,pose):null;
    let actualHandObject=null;
    const activityDraws=traceSurface?{seat:0,book:0}:null;
    const desk=showProps?ownDeskGeometry:null;
    function drawScene(picking,pickBall=false){
      if(!spaceMode&&!picking)finish?.draw?.(world,pose,vp,h,canvas.height);
      gl.useProgram(prog);gl.uniform1i(L.contact,picking>=4?picking:picking?1:0);gl.enable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.depthMask(true);
      // Use the actual sphere mesh; the normal body/prop IDs always win.
      if(picking&&pickBall){gl.uniform1i(L.contact,3);(props??=createActivityProps(gl,L)).drawSphere(ball.center,ball.radius,true);gl.uniform1i(L.contact,1);}
      for(const p of opaque)drawP(p,false,picking);
      if(qRearHairPaint)gl.uniform1i(L.qRearPaint,0);
      gl.uniform1i(L.elEnabled,0);
      if(anchors){finish?.material(null);
        if(picking)gl.uniform1i(L.contact,2); // depth-writing non-body book or food
        const drawn=(props??=createActivityProps(gl,L)).draw(anchors,held,picking?null:activityDraws);
        if(!picking)actualHandObject=drawn;
        if(picking)gl.uniform1i(L.contact,picking>=4?picking:1);
      }
      if(desk){finish?.material(null);
        if(picking)gl.uniform1i(L.contact,2);
        (props??=createActivityProps(gl,L)).drawDesk(desk);
        if(picking)gl.uniform1i(L.contact,picking>=4?picking:1);
      }
      if(blend.length){
        if(!picking){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);}
        for(const p of blend)drawP(p,true,picking);
        gl.depthMask(true);gl.disable(gl.BLEND);
      }
      if(qRearHairPaint)gl.uniform1i(L.qRearPaint,0);
      // Visible film draws last; only the explicitly offered toy participates in the separate picking pass.
      gl.uniform1i(L.elEnabled,0);
      if(!picking&&ball?.center?.length===3&&ball.center.every(Number.isFinite)&&Number.isFinite(ball.radius)&&ball.radius>0){
        (props??=createActivityProps(gl,L)).drawSphere(ball.center,ball.radius,ball.handToy===true);
      }
      gl.uniform1i(L.contact,0);gl.bindVertexArray(null);
    }
    drawScene(false);
    lastActivityPose=pose;
    if(pose.activityPlan&&(lastActivityDraw?.plan!==pose.activityPlan||lastActivityDraw.object!==actualHandObject))
      lastActivityDraw=Object.freeze({plan:pose.activityPlan,object:actualHandObject});
    if(!pose.activityPlan)lastActivityDraw=null;
    if(deskTracking)deskDraw={id:++deskDrawId,pose,attached:!!desk};
    if(traceSurface){
      const outline=opaque.some(p=>{const m=asset.materials[p.mat];return m?.alphaMode==='OPAQUE'&&!m.doubleSided&&m.outline!==false;});
      const shape=prims.some(p=>p.src.targets?.length);
      // Includes post-skin/outline and scene attachments if applicable; an LBS+morph consumer must decline these.
      const extra=!!(elastic||corrected||outline||anchors||ball||rearFloorSample?.receipt.active);
      const bodySurfaceLayers=1+(shape?2:0)+(extra?4:0);
      surfaceDraw={id:++surfaceOrdinal,stamp:captureStarted,meshEpoch:assetGen,surfaceLayers:desk?(bodySurfaceLayers|4):bodySurfaceLayers,bodySurfaceLayers,pose,world,activityDraws,deskAttached:!!desk,matureFloorRear:rearFloorSample?.receipt??null,alternatePalette:!!corrected,alternateElastic:!!elastic,args:[orbitYaw,spaceMode,bgHex,showProps,toySphere]};
    }
    drawWidth=canvas.width;drawHeight=canvas.height;drawContact=(pickBall=false)=>drawScene(true,pickBall==='layout'?!!(ball?.center?.length===3&&ball.center.every(Number.isFinite)&&Number.isFinite(ball.radius)&&ball.radius>0):pickBall);
    if(airArms&&!spaceMode&&!elastic&&!anchors&&pose.locomotion==='ground'&&Math.hypot(...(pose.rootVelocity??[Infinity]))<.03){
      airFrame=pose;drawHands=(side,center,radius)=>{gl.useProgram(prog);gl.uniform4f(L.airSphere,...center,radius);drawScene(side==='L'?4:5);};drawnBall=ball;
    }
    if(airMaterial){
      if(airFrame&&drawnBall?.handToy===true&&!corrected&&!rearFloorSample?.receipt.active&&!restoreMorphs&&skin?.joints.length<=MAX_JOINTS&&canvas.isConnected&&!gl.isContextLost()&&gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)===null)
        airMaterial.commit({frame:airFrame,meshEpoch:assetGen,vp:Array.from(vp),width:canvas.width,height:canvas.height,ball:drawnBall,drawnPrimitives:new Set([...opaque,...blend])});
      else airMaterial.reset();
    }
    return true;
  }

  // Return a copy of the state actually submitted to GL, not weights resolved from a later intent.
  // The caller supplies the pose object it drew. A picking pass, stale pose, or lost context cannot mint a new frame.
  function readDrawnSurface(expected){
    const f=surfaceDraw;if(!f||!expected||expected!==f.pose||disposed||gl.isContextLost())return null;
    const morphs=[];
    for(const p of prims){if(!p.src.targets?.length)continue;if(!p.surfaceWeights)return null;
      morphs.push({mi:p.mi,pi:p.pi,upload:p.surfaceUpload,weights:p.surfaceWeights.slice()});}
    const matrices=new Float32Array(f.world.length*16);f.world.forEach((m,i)=>matrices.set(m,i*16));
    const matureRear=prims.find(p=>p.isMatureFloorRear);
    // Actual trace-only position/palette owners; the visual outline is not material geometry.
    const positionOverrides=prims.flatMap(p=>[...(f.alternateElastic&&p.isElastic?['elastic']:[]),...(f.alternatePalette&&asset.seatedRear?.surfaces.has(p.src)?['seated-palette']:[]),...(p.isMatureFloorRear?['rear-position']:[])].map(kind=>({mi:p.mi,pi:p.pi,kind})));
    return {id:f.id,stamp:f.stamp,meshEpoch:f.meshEpoch,surfaceLayers:f.surfaceLayers,bodySurfaceLayers:f.bodySurfaceLayers,deskAttached:f.deskAttached,activityDraws:f.activityDraws,matrices,morphs,positionOverrides,
      handBall:airFrame===expected&&drawnBall===f.args[4]&&drawnBall?.handToy===true?{center:[...drawnBall.center],radius:drawnBall.radius}:null,
      ...(f.matureFloorRear&&matureRear?{matureFloorRear:{...f.matureFloorRear,sourceSha256:matureFloorRear.sourceSha256,chartSha256:matureFloorRear.chartSha256,owner:matureRear.owner,mesh:matureRear.mi,primitive:matureRear.pi,positions:matureRear.blendedPos.slice()}}:{})};

  }

  // Run a proposed posture through the actual GPU submission without ever drawing
  // it to the visible framebuffer. Restore the last accepted pose's joint texture,
  // effective morphs and picking callbacks synchronously, before returning to the event loop.
  // This debug surface is only created on demand by an explicitly enabled private fixture.
  function stageSurface(candidate,visible){
    const prior=surfaceDraw;
    if(!traceSurface||!prior||prior.pose!==visible||!candidate||disposed||gl.isContextLost()||
      gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)!==null||gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)!==null)return null;
    const savedRenderbuffer=gl.getParameter(gl.RENDERBUFFER_BINDING),savedMorphs=new Map();
    for(const p of prims)if(p.src.targets?.length){if(!p.surfaceWeights)return null;savedMorphs.set(p,{key:p.lastMorph,weights:p.surfaceWeights});}
    let sample=null,restored=false;
    try{
      if(!surfaceStage){
        const fb=gl.createFramebuffer(),color=gl.createRenderbuffer(),depth=gl.createRenderbuffer();
        surfaceStage={fb,color,depth,ok:false};
        if(!fb||!color||!depth)return null;
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        for(const [attachment,format,rb] of [[gl.COLOR_ATTACHMENT0,gl.RGBA8,color],[gl.DEPTH_ATTACHMENT,gl.DEPTH_COMPONENT16,depth]]){
          gl.bindRenderbuffer(gl.RENDERBUFFER,rb);gl.renderbufferStorage(gl.RENDERBUFFER,format,1,1);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,rb);
        }
        surfaceStage.ok=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
      }
      if(!surfaceStage.ok)return null;
      gl.bindFramebuffer(gl.FRAMEBUFFER,surfaceStage.fb);
      if(render(candidate,...prior.args))sample=readDrawnSurface(candidate);
    }finally{
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindRenderbuffer(gl.RENDERBUFFER,savedRenderbuffer);
      if(!disposed&&!gl.isContextLost())restored=render(visible,...prior.args,savedMorphs);
    }
    return restored&&surfaceDraw?.pose===visible?sample:null;
  }

  // Detached trace-only view replay. Restore the actual uploaded morph weights from the
  // already drawn source, not a fresh evaluation of its subsequently cached expression.
  // Never override the pose/deformation or permit an ordinary connected canvas to use it.
  function replayDrawnSurface(pose,orbitYaw,reference){
    if(!traceSurface||canvas.isConnected||disposed||!pose||reference?.asset!==asset||!Number.isFinite(orbitYaw)||
      !Array.isArray(reference.morphs)||reference.matrices?.length!==asset.nodes.length*16)return false;
    const world=evaluatePoseWorldMatrices(asset.nodes,pose);
    if(!world.every((m,j)=>m.every((v,i)=>Math.fround(v)===reference.matrices[j*16+i])))return false;
    const records=new Map();for(const m of reference.morphs){const key=m.mi+':'+m.pi;if(records.has(key))return false;records.set(key,m);}
    const replay=new Map();for(const p of prims){if(!p.src.targets?.length)continue;
      const key=p.mi+':'+p.pi,r=records.get(key);if(!r||r.weights?.length!==p.src.targets.length||!Array.from(r.weights).every(Number.isFinite))return false;
      replay.set(p,{key:'detached-source:'+reference.id+':'+key,weights:Float64Array.from(r.weights)});records.delete(key);
    }
    return records.size===0&&render(pose,orbitYaw,false,'#10244a',true,null,replay);
  }
  function dispose() {
    if (disposed) return;
    if(surfaceStage){gl.deleteFramebuffer(surfaceStage.fb);gl.deleteRenderbuffer(surfaceStage.color);gl.deleteRenderbuffer(surfaceStage.depth);surfaceStage=null;}
    disposed = true;airMaterial?.reset();
    drawContact=null;contactReader?.dispose();contactRowReader?.dispose();airPatch?.dispose();props?.dispose();
    assetGen += 1;
    clearGpu();
    gl.deleteTexture(jTex);gl.deleteTexture(elTex);if(rearTexture)gl.deleteTexture(rearTexture);
    finish?.dispose();gl.deleteProgram(prog);
  }

  function tailTarget(point, solver) {
    if (disposed || !posedWorld || !point) return null;
    return projectTailTarget(point, vp, getTailSpan(asset.nodes, posedWorld), solver);
  }
  function gazeTarget(point,solverEye) {
    if(disposed || !posedWorld || eyePivots.some(i=>i<0)) return null;
    const [l,r]=eyePivots.map(i=>posedWorld[i]);
    const eye=[12,13,14].map(k=>(l[k]+r[k])*.5);
    return projectFaceTarget(point,vp,eye,asset.height,solverEye);
  }
  // True 3-D target from the last hand-ball draw, not a screen-depth guess.
  function handBallGazeTarget(ball,solverEye){
    if(disposed||gl.isContextLost()||!airFrame||drawnBall!==ball||ball?.handToy!==true||!solverEye?.every(Number.isFinite)||solverEye.length!==3||eyePivots.some(i=>i<0)||!(asset.height>0)||gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)!==null)return null;
    const uv=projectPoint(ball.center);if(!uv||uv.some(v=>v<0||v>1))return null;
    const eye=[12,13,14].map(k=>(posedWorld[eyePivots[0]][k]+posedWorld[eyePivots[1]][k])*.5);
    const delta=ball.center.map((v,i)=>(v-eye[i])/asset.height);
    return delta.every(Number.isFinite)&&Math.hypot(...delta)>.05?delta.map((v,i)=>solverEye[i]+v):null;
  }
  // Only the actual previously submitted object on the current owner is a
  // valid reading target. No fabricated page for a revoked/hidden book.
  function readingPageTarget(plan,solverEye){
    if(disposed||!posedWorld||!posedFrame||lastActivityPose!==posedFrame||
       plan?.status!=='selected'||plan.activity!=='read'||plan.support!=='feet'||plan.motor!=='read'||plan.object!=='book'||lastActivityDraw?.plan!==plan||lastActivityDraw.object!=='book'||eyePivots.some(i=>i<0))return null;
    const read=presentedHandActivity(posedFrame.activityPose,plan).read;
    if(read<.70)return null; // hand ownership and actual page extent must be established
    const anchors=getActivityAnchors(asset.nodes,posedWorld,posedFrame);
    const eye=[12,13,14].map(k=>(posedWorld[eyePivots[0]][k]+posedWorld[eyePivots[1]][k])*.5);
    return bookPageGazeTarget(anchors,read,eye,asset.height,solverEye);
  }

  // Called at a completed visible body hit, before delayed single-tap arbitration.
  function bodyTouchSight(point,solverEye,liftFromBook=false){
    if(disposed||!posedWorld||eyePivots.some(i=>i<0)||!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||point.some(x=>x<0||x>=1))return null;
    const eyes=eyePivots.map((i,k)=>({side:k===0?'L':'R',point:projectPoint(Array.from(posedWorld[i].slice(12,15)))}));
    if(eyes.some(q=>!q.point))return null;const side=touchSideFromEyes(point[0],eyes.map(q=>({side:q.side,x:q.point[0]})));
    if(!side)return null;
    if(liftFromBook&&posedFrame&&presentedHandActivity(posedFrame.activityPose,posedFrame.activityPlan).read>.95){
      const anchors=getActivityAnchors(asset.nodes,posedWorld,posedFrame);
      const lifted=aboveBookPoint(point[0],eyes.map(q=>q.point),anchors?.hands?.map(projectPoint));
      if(lifted&&anchors){
        const eye=[12,13,14].map(k=>(posedWorld[eyePivots[0]][k]+posedWorld[eyePivots[1]][k])*.5);
        const book=activityBookFrame(anchors,posedFrame.activityPose.read);
        const target=bookLiftTarget(gazeTarget(lifted,solverEye),eye,book.spine,asset.height,solverEye);
        if(target)return {side,target,raisedFromBook:true};
      }
    }
    const target=gazeTarget(point,solverEye);return target?{side,target}:null;
  }
  // Acknowledgement is a small turn toward the actually contacted flank, not
  // an impossible look behind the neck or a cursor ray on a foreground plane.
  // The hit must come from the currently visible, material-identified leaf.
  function leafTouchSight(hit,solverEye,reading=false,liftFromBook=false){
    if(disposed||!posedWorld||!posedFrame||eyePivots.some(i=>i<0)||!solverEye?.every(Number.isFinite)||solverEye.length!==3||!hit?.point?.every(Number.isFinite)||hit.point.length!==3)return null;
    const g=elasticGeometry(asset),yaw=posedFrame.rootYaw??0,mat=materialHit(g,hit,yaw,1);
    if(!mat||!Number.isFinite(yaw)||!(asset.height>0))return null;
    const eyes=eyePivots.map(i=>Array.from(posedWorld[i].slice(12,15))),mid=eyes[0].map((v,i)=>(v+eyes[1][i])*.5);
    const cs=Math.cos(yaw),sn=Math.sin(yaw),lateral=p=>(p[0]-mid[0])*cs-(p[2]-mid[2])*sn;
    const actual=lateral(hit.point),side=Math.sign(actual);
    if(side!==mat.side||Math.abs(actual)<.045*asset.height)return null;
    const e=eyes.map(lateral);if(Math.abs(e[0]-e[1])<1e-5)return null;
    const label=(side*(e[0]-e[1])>0)?'L':'R';
    // Existing brief head/eye steering envelope; orient toward the flank.
    const turn=yaw+(posedFrame.chestYaw??0),c=Math.cos(turn),s=Math.sin(turn),x=side*.11,z=.36;
    const raised=reading&&liftFromBook&&presentedHandActivity(posedFrame.activityPose,posedFrame.activityPlan).read>.95;
    return {side:label,leaf:true,target:[solverEye[0]+x*c+z*s,solverEye[1]+(raised?.055:reading?-.015:-.035),solverEye[2]-x*s+z*c],raisedFromBook:raised};
  }
  function flukeContact(center,radius){
    if(disposed||!posedWorld)return null;
    if(flukes===undefined)flukes=createFlukeProbe(asset);
    return flukes?.query(posedWorld,center,radius,elasticProfile(asset,posedFrame))??null;
  }
  function flukeContactAt(pose,center,radius){
    if(disposed||!asset||!pose)return null;
    if(flukes===undefined)flukes=createFlukeProbe(asset);
    return flukes?.query(evaluatePoseWorldMatrices(asset.nodes,pose),center,radius,elasticProfile(asset,pose))??null;
  }
  function flukeLaunch(side){
    if(disposed||!posedWorld)return null;
    if(flukes===undefined)flukes=createFlukeProbe(asset);
    const point=flukes?.outside(posedWorld,side,elasticProfile(asset,posedFrame));return point?{point,height:asset.height}:null;
  }
  // Snapshot the exact visible debug camera, never the offscreen candidate camera.
  function viewProjection(){
    if(!traceSurface||!surfaceDraw||disposed||gl.isContextLost()||gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)!==null)return null;
    return {vp:Array.from(vp),frameId:surfaceDraw.id,meshEpoch:surfaceDraw.meshEpoch,width:canvas.width,height:canvas.height};
  }
  function projectPoint(p){
    if(disposed||!posedWorld||p?.length!==3||!p.every(Number.isFinite))return null;
    const at=k=>vp[k]*p[0]+vp[k+4]*p[1]+vp[k+8]*p[2]+vp[k+12],w=at(3);
    if(w<=0)return null;return [(.5+.5*at(0)/w),(.5-.5*at(1)/w)];
  }
  // Only edit entry/resize needs this frozen support point; no per-frame skin scan.
  function editorScaleAnchor(){
    if(!asset||!posedWorld||!posedFrame||disposed)return null;
    const seated=posedFrame.activityPose?.seated??0;
    if(seated>.5){
      const a=getActivityAnchors(asset.nodes,posedWorld,posedFrame);
      if(a?.floorSquat&&a?.seat?.length===3){
        const [x,y,z]=a.seat,point=projectPoint([x,Math.max(.001,y*Math.min(1,seated*1.4)),z]);
        if(point)return {kind:'seat',point};
      }
    }
    if(editorSoles===undefined){
      const feet=Object.fromEntries(['L','R'].map(side=>[side,asset.nodes.findIndex(n=>
        n.name==='J_Bip_'+side+'_Foot'||n.name==='foot.'+side)]));
      editorSoles=asset.skins.length===1&&Object.values(feet).every(i=>i>=0)?
        footSkinSamples(asset,feet,m=>Boolean(m&&/Patent shoes|Shoes_01_CLOTH/i.test(m.name))):null;
    }
    if(!editorSoles)return null;
    const projected=projectSoles(editorSoles,posedWorld,projectPoint);
    const planted=['L','R'].filter(side=>posedFrame.footContacts?.[side]?.planted&&projected[side]);
    const visible=['L','R'].filter(side=>projected[side]);
    const chosen=planted.length?planted:visible;
    if(!chosen.length)return null;
    const point=[0,1].map(i=>chosen.reduce((sum,side)=>sum+projected[side][i],0)/chosen.length);
    // A desktop idle can still be in free-space navigation (unplanted at
    // screen Y>0). Pin its actual visible soles for visual framing without
    // claiming floor contact; physical ground support remains a separate state.
    return {kind:planted.length?(planted.length===2?'both soles':'sole '+planted[0]):'visible soles',point};
  }
  function pickElasticLeaf(x,y){
    const geo=elasticGeometry(asset);if(!geo?.indentation||!posedWorld||disposed)return null;
    const visible=contactAt(x,y);if(visible.part!=='tail')return null;
    if(leafRay===undefined)leafRay=createFlukeProbe(asset,{tailMesh:geo.mesh,tailPrimitive:geo.primitive});
    // Solve the two unprojected camera planes using a general 4x4 inverse,
    // since a side camera may be parallel to a fixed world-Z plane.
    const m=Array.from({length:4},(_,r)=>Array.from({length:8},(_,c)=>c<4?vp[4*c+r]:+(c-4===r)));
    for(let k=0;k<4;k++){let pivot=k;for(let i=k+1;i<4;i++)if(Math.abs(m[i][k])>Math.abs(m[pivot][k]))pivot=i;
      if(Math.abs(m[pivot][k])<1e-10)return null;[m[k],m[pivot]]=[m[pivot],m[k]];const q=m[k][k];m[k]=m[k].map(v=>v/q);for(let r=0;r<4;r++)if(r!==k){const c=m[r][k];m[r]=m[r].map((v,i)=>v-c*m[k][i]);}}
    // Match the actual clicked pixel's center (contact reader floors x/y).
    const u=(Math.floor(x*canvas.width)+.5)/canvas.width*2-1,v=1-(Math.floor(y*canvas.height)+.5)/canvas.height*2;
    const plane=z=>{const a=[u,v,z,1],b=m.map(row=>row.slice(4).reduce((s,x,i)=>s+x*a[i],0));return b.slice(0,3).map(x=>x/b[3]);};
    const near=plane(-1),far=plane(1),dir=far.map((v,i)=>v-near[i]);
    const hit=leafRay?.ray(posedWorld,near,dir,elasticProfile(asset,posedFrame));
    // Reuse the depth-winning tag from this very query. A stationary hold's
    // timer has no fresh DOM event, and a cached screen side is not skin.
    return hit?{...hit,surface:visible.detail??null}:null;
  }
  function airBallProposal(side='L'){
    if(!airFrame||!airArms||disposed)return null;
    airProbe??=createAirBallProbe(asset,prims,airArms,p=>evaluatePoseWorldMatrices(asset.nodes,p));
    return airProbe?.proposal(posedWorld,airFrame,side)??null;
  }
  function airBallWitness(center,radius,side,verify=false,outsideFrame=null,materialContext=null){
    if(!airFrame||!airProbe||!drawnBall||drawnBall.radius!==radius||drawnBall.center.some((v,i)=>Math.abs(v-center[i])>1e-8))return null;
    const binding=airMaterial&&!disposed&&!gl.isContextLost()&&gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)===null?airMaterial.bind(airFrame,center,radius,side,materialContext):null;
    const hit=airProbe.hand(posedWorld,center,side,null,binding&&!verify?{outsideRadius:radius,drawnPrimitives:binding.draw.drawnPrimitives}:null);if(!hit)return null;
    if(!verify){
      if(binding){const {outsideVertices,...nearest}=hit;airMaterial.remember(binding,outsideVertices);return {...nearest,frame:airFrame,materialDrawId:binding.draw.id};}
      return {...hit,frame:airFrame};
    }
    if(!outsideFrame||!drawHands)return null;
    const clearance=airProbe.clearance(posedWorld,center,radius,side);
    if(!(clearance>radius))return {...hit,frame:airFrame,clearance};
    const samples=(airPatch??=createAirContactPatch(gl)).read(projectPoint(hit.point),canvas.width,canvas.height,()=>drawHands(side,center,radius),center,radius);
    const near=(a,b)=>Math.hypot(...a.map((x,k)=>x-b[k]));
    samples.sort((a,b)=>near(a,hit.point)-near(b,hit.point));
    if(!samples.length)return null;
    const prior=evaluatePoseWorldMatrices(asset.nodes,outsideFrame);
    const history=airMaterial?.prior(binding,outsideFrame,materialContext?.priorDrawId);
    for(const sample of samples.slice(0,12)){
      const actual=airProbe.hand(posedWorld,sample,side,prior,binding?{witness:true,outsideVertices:history?.vertices,drawnPrimitives:binding.draw.drawnPrimitives}:null);
      if(!actual||actual.distance>radius*.009||near(actual.point,center)>radius||near(actual.previous,center)<=radius)continue;
      if(binding){
        const materialEvidence=airMaterial.finish(binding,actual,history,sample,samples.length),{material,...ordinary}=actual;
        return {...ordinary,distance:near(actual.point,center),clearance,frame:airFrame,visiblePixels:samples.length,materialEvidence};
      }
      return {...actual,distance:near(actual.point,center),clearance,frame:airFrame,visiblePixels:samples.length};
    }
    return null;
  }
  function contactAt(x,y,ball=null){
    if(!drawContact||disposed)return {part:null,alpha:0};
    return (contactReader??=createContactReader(gl)).read(x,y,canvas.width,canvas.height,()=>drawContact(!!ball&&drawnBall===ball&&!!airFrame&&!gl.isContextLost()));
  }
  function contactsOnRow(xs,y){
    if(!drawContact||disposed)return xs.map(()=>({part:null,alpha:0}));
    return (contactRowReader??=createContactReader(gl)).row(xs,y,canvas.width,canvas.height,drawContact);
  }
  // Optional same-visible-pose native-only comparison. The switch is stack-scoped to this one draw.
  function diagnosticClassicRearPaint(...args){
    if(!traceSurface||!qRearHairPaint||!rearPaintReady||disposed||privateClassicRearPaint)return false;
    privateClassicRearPaint=true;try{return render(...args);}finally{privateClassicRearPaint=false;}
  }
  // Same native program, pose and GL draw order; temporary uniform branch only in explicit traced M QA.
  function diagnosticClassicMatureSkin(...args){
    if(!traceSurface||!skinOnly||!asset||disposed||privateClassicSkin)return false;
    privateClassicSkin=true;try{return render(...args);}finally{privateClassicSkin=false;}
  }
  const drawMatches=()=>drawWidth===canvas.width&&drawHeight===canvas.height;
  return { readBodyFrame:expected=>drawContact&&drawMatches()?readWebGLBodyFrame(gl,canvas,expected,lastActivityPose,()=>drawContact('layout'),{disposed}):null,readFramePixels:expected=>drawMatches()?readWebGLFramePixels(gl,canvas,expected,lastActivityPose,{disposed}):null, certifyFrame:(expected,options)=>drawMatches()?certifyWebGLFrame(gl,canvas,expected,lastActivityPose,{...options,disposed}):null, activityDrawReceipt:expected=>!disposed&&lastActivityPose===expected?lastActivityDraw:null, figureFinish, swingSoleClearance, diagnosticClassicMatureSkin, figureEffectInfo:()=>skinOnly?finish.info():null, diagnosticClassicRearPaint, deskDrawReceipt:expected=>deskTracking&&!disposed&&deskDraw?.pose===expected?{id:deskDraw.id,attached:deskDraw.attached}:null, setOwnDesk:geo=>{ownDeskGeometry=geo??null;},stageSurface,readDrawnSurface,matureFloorRestInfo,replayDrawnSurface,viewProjection,bodyTouchSight,readingPageTarget,leafTouchSight,airBallProposal,airBallWitness,handBallGazeTarget,setAsset, whenTexturesReady: () => readyPromise, textureUploadInfo:()=>textureInfo&&{...textureInfo}, render, contactAt, contactsOnRow, pickElasticLeaf, flukeContact, flukeContactAt, flukeLaunch, projectPoint, editorScaleAnchor, tailTarget, gazeTarget, dispose };
}
