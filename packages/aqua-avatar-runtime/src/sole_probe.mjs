// Exact linear-blend witnesses from the imported foot subtree, independent of raster/material picking.
export function footSkinSamples(asset, feet, include = () => true) {
  const skin = asset.skins[0];
  const descendant = (index, root) => {
    while (index >= 0) {
      if (index === root) return true;
      index = asset.nodes[index].parent;
    }
    return false;
  };
  const masks = Object.fromEntries(['L', 'R'].map(side => [side, skin.joints.map(index => descendant(index, feet[side]))]));
  const result = { L: [], R: [] };
  for (const mesh of asset.meshes) for (const primitive of mesh.primitives) {
    if (!primitive.joints || !primitive.weights || !include(asset.materials[primitive.mat])) continue;
    const rendered = primitive.idx ? new Set(primitive.idx) : Array.from({length:primitive.pos.length/3},(_,i)=>i);
    for (const i of rendered) {
      let total = 0, left = 0, right = 0;
      for (let channel = 0; channel < 4; channel++) {
        const j = primitive.joints[i*4+channel], w = primitive.weights[i*4+channel];
        total += w;
        if (masks.L[j]) left += w;
        if (masks.R[j]) right += w;
      }
      if (total <= 1e-6) continue;
      const side = left / total > .98 ? 'L' : right / total > .98 ? 'R' : null;
      if (!side) continue;
      const [x, y, z] = primitive.pos.subarray(i*3, i*3+3);
      const influences = [];
      for (let channel = 0; channel < 4; channel++) {
        const j = primitive.joints[i*4+channel], w = primitive.weights[i*4+channel] / total;
        if (!w) continue;
        const m = skin.ibms[j];
        influences.push([skin.joints[j],
          (m[0]*x+m[4]*y+m[8]*z+m[12])*w,
          (m[1]*x+m[5]*y+m[9]*z+m[13])*w,
          (m[2]*x+m[6]*y+m[10]*z+m[14])*w, w]);
      }
      result[side].push(influences);
    }
  }
  return result;
}


// A witness returned by footSkinSamples already stores bind-inverse positions
// with their skin weights. Keep its identity across the whole contact segment.
export function skinSoleWitness(terms, world) {
  const point = [0, 0, 0];
  for (const [bone, x, y, z, w] of terms) {
    const m = world[bone];
    for (let k = 0; k < 3; k++) point[k] += m[k]*x + m[k+4]*y + m[k+8]*z + m[k+12]*w;
  }
  return point;
}

/**
 * Register two *local* lowest patches once in the supplied bind point set.
 * The heel/forefoot keys denote longitudinal end patches, not anatomical
 * certification: the foot-subtree weight filter can omit a real shoe heel.
 * Check the same witnesses against the actual floor in each pose. +Y is up,
 * forward is the ankle-to-toe vector, and band is in the
 * same model units as world. No contact intent, force or autonomous foot IK
 * is inferred here. Use actual sole materials, and account for any nonzero
 * position morph on those materials before using a skin-only trace.
 */
export function registerSolePatches(samples, bindWorld, forward, band) {
  const norm = Math.hypot(forward[0], forward[2]);
  if (!(norm > 0 && Number.isFinite(norm)) || !Number.isFinite(band) || band < 0)
    throw new RangeError('Expected a horizontal shoe direction and a finite nonnegative patch band');
  const dx = forward[0] / norm, dz = forward[2] / norm;
  const seen = new Set(), rows = [];
  let rear = Infinity, front = -Infinity;
  for (const terms of samples) {
    // An exported UV seam can duplicate *identical* terms at the same place.
    // Coincident vertices controlled by different bones are distinct witnesses.
    const id = terms.map(t => t.join(',')).sort().join(';');
    if (seen.has(id)) continue;
    seen.add(id);
    const p = skinSoleWitness(terms, bindWorld), u = p[0]*dx + p[2]*dz;
    if (!Number.isFinite(u) || !Number.isFinite(p[1])) throw new RangeError('Non-finite bind shoe point');
    rows.push({ terms, u, y: p[1] }); rear = Math.min(rear,u); front = Math.max(front,u);
  }
  const patches = { heel: [], forefoot: [] };
  if (!(front > rear)) return patches;
  for (const [name, isEnd] of [
    ['heel', u => u < .33], ['forefoot', u => u >= .67],
  ]) {
    const end = rows.filter(r => isEnd((r.u-rear)/(front-rear)));
    let floor = Infinity;
    for (const r of end) floor = Math.min(floor,r.y);
    patches[name] = end.filter(r => r.y <= floor+band).map(r => r.terms);
  }
  return patches;
}

/** Once for the signed Q walk trial, using the existing directly foot-owned
 * source material samples and actual ankle-to-toe axes. The 6 mm low material
 * band is the physical shoe chord, not a projected bounding box or a fit to px.
 */
export function measureQFloorChord(asset,feet,world){
  const shoe=m=>/patent shoes|Shoes_01_CLOTH/i.test(m?.name??'');
  if(!['L','R'].every(s=>asset.nodes[feet[s]]?.name===`J_Bip_${s}_Foot`))return null;
  for(const mesh of asset.meshes)for(const p of mesh.primitives)
    if(shoe(asset.materials[p.mat])&&p.targets?.some(x=>(x.posDelta??x.positionDeltas)?.some(v=>v!==0)))return null;
  const samples=footSkinSamples(asset,feet,shoe),chords=[];
  for(const side of ['L','R']){
    const i=feet[side],toe=asset.nodes.findIndex(n=>n.parent===i&&/toe/i.test(n.name));if(toe<0||!samples[side]?.length)return null;
    const d=[world[toe][12]-world[i][12],world[toe][14]-world[i][14]],norm=Math.hypot(...d);if(!(norm>1e-5))return null;
    const pts=samples[side].map(t=>skinSoleWitness(t,world));if(!pts.every(p=>p.every(Number.isFinite)))return null;
    const lo=Math.min(...pts.map(p=>p[1])),q=pts.filter(p=>p[1]<=lo+.006).map(p=>(p[0]*d[0]+p[2]*d[1])/norm);
    if(q.length<8)return null;chords.push(Math.max(...q)-Math.min(...q));
  }
  const chord=Math.min(...chords);return chord>=.09&&chord<=.13?chord:null;
}

export function projectSoles(samples,world,project){
  const result={};
  for(const side of ['L','R']){
    let bottom=null;
    for(const terms of samples[side]){
      const p=project(skinSoleWitness(terms,world));if(p && (!bottom||bottom[1]<p[1]))bottom=p;
    }
    result[side]=bottom;
  }
  return result;
}

// The samples must be registered by the same logical contact owner as IK.
export function projectSupportAnchor(samples,world,project,contacts){
  const projected=projectSoles(samples,world,project);
  const planted=['L','R'].filter(side=>contacts?.[side]?.planted&&projected[side]);
  const visible=['L','R'].filter(side=>projected[side]);
  const chosen=planted.length?planted:visible;
  if(!chosen.length)return null;
  const point=[0,1].map(i=>chosen.reduce((sum,side)=>sum+projected[side][i],0)/chosen.length);
  // In free space the visible soles are only a framing anchor, not contact.
  return {kind:planted.length?(planted.length===2?'both soles':'sole '+planted[0]):'visible soles',point};
}
