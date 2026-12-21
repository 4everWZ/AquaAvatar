// Compare local milestones using the desktop renderer's real skin and pose math.
// The two test shapes use pitch only. A rotated bind normal is a reference
// for local folding, not a test of contacts or distant surface intersections.
import { readFileSync } from 'node:fs';
import { parseGlbBrowser } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { evaluatePoseWorldMatrices } from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';

const point = (m, [x, y, z]) => [0, 1, 2].map(i => m[12+i] + x*m[i] + y*m[i+4] + z*m[i+8]);
const difference = (a, b) => a.map((x, i) => x - b[i]);
const cross = ([x,y,z], [a,b,c]) => [y*c-z*b, z*a-x*c, x*b-y*a];
const pitch = m => Math.atan2(-m[6], -m[5]);

function measure(asset, tailPitch) {
  const { nodes, meshes, skins: [skin] } = asset;
  const bind = evaluatePoseWorldMatrices(nodes, {});
  const pose = evaluatePoseWorldMatrices(nodes, { tailShapeBlend: 1, tailPitch });
  const shafts = skin.joints.filter(j => /FoxTail|caudal_/.test(nodes[j].name));
  if (shafts.length < 6) throw new Error('Expected a fitted Aqua shaft');
  const turns = new Map(shafts.map(j => [j, pitch(pose[j]) - pitch(bind[j])]));
  for (const j of skin.joints) {
    if (/fluke\./i.test(nodes[j].name)) turns.set(j, turns.get(nodes[j].parent));
  }
  const [mesh] = meshes.flatMap(m => m.primitives).filter(p => p.joints &&
    p.joints.some((j, k) => turns.has(skin.joints[j]) && p.weights[k] > .02))
    .sort((a, b) => b.pos.length - a.pos.length);
  const source = [], target = [], angle = [];
  for (let v = 0; v < mesh.pos.length / 3; v++) {
    const position = mesh.pos.subarray(3*v, 3*v+3);
    const a = [0,0,0], b = [0,0,0];
    let turn = 0;
    for (let k = 4*v; k < 4*v+4; k++) {
      const weight = mesh.weights[k];
      if (weight <= 0) continue;
      const j = mesh.joints[k], id = skin.joints[j];
      const local = point(skin.ibms[j], position);
      const x = point(bind[id], local), y = point(pose[id], local);
      for (let i = 0; i < 3; i++) {
        a[i] += x[i] * weight;
        b[i] += y[i] * weight;
      }
      turn += (turns.get(id) ?? 0) * weight;
    }
    source.push(a);
    target.push(b);
    angle.push(turn);
  }
  let tested = 0, compressed = 0, reversed = 0, minAreaRatio = Infinity;
  for (let k = 0; k < mesh.idx.length; k += 3) {
    const [i,j,l] = mesh.idx.subarray(k,k+3);
    const normal = p => cross(difference(p[j], p[i]), difference(p[l], p[i]));
    const a = normal(source), b = normal(target);
    if (Math.hypot(...a) < 1e-10) continue;
    const ratio = Math.hypot(...b) / Math.hypot(...a);
    const theta = (angle[i] + angle[j] + angle[l]) / 3;
    const c = Math.cos(theta), s = Math.sin(theta);
    const [x,y,z] = a;
    if (b[0]*x + b[1]*(y*c-z*s) + b[2]*(z*c+y*s) < 0) reversed++;
    if (ratio < .30) compressed++;
    minAreaRatio = Math.min(minAreaRatio, ratio);
    tested++;
  }
  const directions = shafts.map(j => pitch(pose[j]) - Math.PI/2);
  const error = Math.max(Math.abs(directions[0]-tailPitch[0]), Math.abs(directions.at(-1)-tailPitch.at(-1)));
  if (!tested || !Number.isFinite(minAreaRatio) || error > .001) throw new Error('Missing or incorrect test pose');
  return { tested, compressed, reversed, minAreaRatio: +minAreaRatio.toFixed(4) };
}

const tags = process.argv.slice(2);
if (!tags.length) throw new Error('Pass a local milestone name');
for (const tag of tags) {
  if (!/^[a-z0-9_-]+$/i.test(tag)) throw new Error('Invalid milestone');
  for (const form of ['chibi', 'mature']) {
    const file = `.local/models/${form}_milestones/${tag}/aqua_${form}_${tag}.glb`;
    const asset = parseGlbBrowser(readFileSync(file));
    console.log({ tag, form, horizontal: measure(asset, [0]), arc: measure(asset, [.4 - Math.PI/2, 0]) });
  }
}
