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

export function projectSoles(samples,world,project){
  const result={};
  for(const side of ['L','R']){
    let bottom=null;
    for(const terms of samples[side]){
      const point=[0,0,0];
      for(const [bone,x,y,z,w] of terms){const m=world[bone];for(let k=0;k<3;k++)point[k]+=m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12]*w;}
      const p=project(point);if(p && (!bottom||bottom[1]<p[1]))bottom=p;
    }
    result[side]=bottom;
  }
  return result;
}
