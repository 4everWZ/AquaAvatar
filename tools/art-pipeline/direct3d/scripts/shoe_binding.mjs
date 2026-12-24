/** Complete source shoe triangles, grouped by the physically left/right leg.
 * All referenced vertices must be covered; no alpha or sample-size shortcut.
 * The actual runtime skin term evaluator is supplied by the caller.
 */
export function bindCompleteShoes(asset, rest, feet) {
  if (asset.skins.length !== 1 || feet.length !== 2) throw Error("unsupported rig/skin");
  const skin = asset.skins[0];
  const hips = feet.map(i => asset.nodes[asset.nodes[i].parent].parent);
  const descendant = (i, root) => {
    while (i >= 0) {
      if (i === root) return true;
      i = asset.nodes[i].parent;
    }
    return false;
  };
  const masks = skin.joints.map(i => hips.map(root => descendant(i, root)));
  const sides = [{terms:[], triangles:[]}, {terms:[], triangles:[]}];
  const shoe = m => /patent shoes|Shoes_01_CLOTH/i.test(m?.name ?? "");
  for (const mesh of asset.meshes) for (const p of mesh.primitives) {
    if (!shoe(asset.materials[p.mat])) continue;
    if (!p.idx || p.idx.length % 3 || !p.joints || !p.weights)
      throw Error("shoe primitive must be indexed, skinned triangles");
    if (p.targets?.some(t => t.posDelta?.some(v => v !== 0)))
      throw Error("shoe POSITION morph not covered");
    const ids = new Map();
    for (const i of new Set(p.idx)) {
      const weights = [0,1,2,3].map(k => p.weights[i*4+k]);
      const joints = [0,1,2,3].map(k => p.joints[i*4+k]);
      const total = weights.reduce((x,y) => x+y, 0);
      if (!(total > 0) || !weights.every(v => Number.isFinite(v) && v >= 0) ||
          !joints.every(j => masks[j])) throw Error("bad shoe influence");
      const ratio = [0,1].map(side => weights.reduce(
        (sum,w,k) => sum + (masks[joints[k]][side] ? w : 0), 0) / total);
      const side = ratio[0] > ratio[1] ? 0 : 1;
      if (ratio[side] < .98) throw Error("unassigned shoe vertex");
      const [x,y,z] = p.pos.subarray(i*3,i*3+3);
      const terms = [];
      for (let k=0;k<4;k++) {
        if (!weights[k]) continue;
        const m = skin.ibms[joints[k]], w = weights[k]/total;
        terms.push([skin.joints[joints[k]],
          (m[0]*x+m[4]*y+m[8]*z+m[12])*w,
          (m[1]*x+m[5]*y+m[9]*z+m[13])*w,
          (m[2]*x+m[6]*y+m[10]*z+m[14])*w, w]);
      }
      ids.set(i, [side, sides[side].terms.length]);
      sides[side].terms.push(terms);
    }
    for (let i=0;i<p.idx.length;i+=3) {
      const refs = [0,1,2].map(k => ids.get(p.idx[i+k]));
      if (!refs.every(v => v[0] === refs[0][0])) throw Error("cross-side shoe face");
      sides[refs[0][0]].triangles.push(refs.map(v => v[1]));
    }
  }
  if (sides.some(s => !s.terms.length || !s.triangles.length))
    throw Error("no complete pair of real shoe surfaces");
  return sides;
}
