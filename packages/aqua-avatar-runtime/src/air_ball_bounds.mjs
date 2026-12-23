const identity=new Float64Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const empty=()=>new Float64Array([Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]);
const affine=m=>m?.length===16&&m.every(Number.isFinite)&&Math.abs(m[3])+Math.abs(m[7])+Math.abs(m[11])+Math.abs(m[15]-1)<1e-5;
function coverBox(box,m,x,y,z,hx,hy,hz){
 for(let k=0;k<3;k++){
  const center=m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12],half=Math.abs(m[k])*hx+Math.abs(m[k+4])*hy+Math.abs(m[k+8])*hz;
  box[k]=Math.min(box[k],center-half);box[k+3]=Math.max(box[k+3],center+half);
 }
}
function mergeBounds(nodes){
 const bones=new Map();for(const node of nodes)for(const [j,b] of node.bones){if(!bones.has(j))bones.set(j,empty());const a=bones.get(j);for(let k=0;k<3;k++){a[k]=Math.min(a[k],b[k]);a[k+3]=Math.max(a[k+3],b[k+3]);}}return bones;
}
function worldBox(block,world){
 const out=empty();
 for(const [j,b]of block.bones){
  const m=j===-1?identity:world[j];if(!m)return null;
  coverBox(out,m,(b[0]+b[3])*.5,(b[1]+b[4])*.5,(b[2]+b[5])*.5,(b[3]-b[0])*.5,(b[4]-b[1])*.5,(b[5]-b[2])*.5);
 }
 // Point used by the exact path is rounded to Float32 after F64 skinning.
 for(let k=0;k<3;k++){const pad=2**-21*(1+Math.max(Math.abs(out[k]),Math.abs(out[k+3])));out[k]-=pad;out[k+3]+=pad;}
 return out;
}
const overlaps=(b,c,r)=>!((c[0]<b[0]-r)||(c[0]>b[3]+r)||(c[1]<b[1]-r)||(c[1]>b[4]+r)||(c[2]<b[2]-r)||(c[2]>b[5]+r));
/**
 * Build once per candidate rig, never during idle or contact query. Bounds contain
 * any renderer blend of authored morph weights [0,1], including their F32
 * accumulation tolerance; actual survivor samples still use blendedPos.
 */
export function makeAirBallBounds(asset,prims){
 const skin=asset.skins[0],result=[];
 if(asset.skins.length!==1||skin.joints.length!==skin.ibms.length)return null;
 // The inverse bind matrices are immutable for this loaded rig. Validate each
 // matrix once, not once per influence in every triangle block.
 if(!skin.joints.every(j=>Number.isSafeInteger(j)&&j>=0&&j<asset.nodes.length)||!skin.ibms.every(affine))return null;
 for(const p of prims){
  const src=p.src,n=src.pos.length/3,count=src.idx?.length??n;
  if(!Number.isSafeInteger(n)||!p.blendedPos||p.blendedPos.length!==src.pos.length||!src.pos.every(Number.isFinite)||count%3!==0)return null;
  if(p.skin&&(!src.joints||!src.weights||src.joints.length!==n*4||src.weights.length!==n*4))return null;
  const lo=new Float64Array(src.pos),hi=new Float64Array(src.pos);let nt=0;
  for(const t of src.targets??[]){
   const a=t.posDelta;if(!a)continue;
   if(a.length!==lo.length||!a.every(Number.isFinite))return null;
   nt++;for(let k=0;k<a.length;k++){const v=a[k];if(v<0)lo[k]+=v;else hi[k]+=v;}
  }
  if(nt>10000)return null;
  // F32 rounding bound is relative to total absolute additions; lo/hi enclose
  // positive and negative increments separately, so hi-lo = sum |delta|.
  for(let k=0;k<lo.length;k++){const pad=(nt+2)*2**-22*(1+Math.abs(src.pos[k])+hi[k]-lo[k]);lo[k]-=pad;hi[k]+=pad;}
  const blocks=[];
  // Each block shares exact original triangles, including all rigid accessories.
  for(let first=0;first<count;first+=192){
   const last=Math.min(count,first+192),bones=new Map(),seen=new Set();
   function add(j,m,x,y,z,hx,hy,hz){
    if(!bones.has(j))bones.set(j,empty());
    coverBox(bones.get(j),m,x,y,z,hx,hy,hz);
   }
   for(let k=first;k<last;k++){
    const i=src.idx?.[k]??k;if(!Number.isSafeInteger(i)||i<0||i>=n)return null;if(seen.has(i))continue;seen.add(i);
    const a=3*i,x=(lo[a]+hi[a])*.5,y=(lo[a+1]+hi[a+1])*.5,z=(lo[a+2]+hi[a+2])*.5,hx=(hi[a]-lo[a])*.5,hy=(hi[a+1]-lo[a+1])*.5,hz=(hi[a+2]-lo[a+2])*.5;
    if(!p.skin){add(p.owner>=0?p.owner:-1,identity,x,y,z,hx,hy,hz);continue;}
    let total=0;
    for(let j=4*i;j<4*i+4;j++){const w=src.weights[j];if(!Number.isFinite(w)||w<0)return null;if(!w)continue;
      total+=w;const idx=src.joints[j],bone=skin.joints[idx],m=skin.ibms[idx];if(!Number.isSafeInteger(idx)||idx<0||idx>=skin.joints.length)return null;
      add(bone,m,x,y,z,hx,hy,hz);
    }
    if(total<=.0001){
      // Shader unweighted path is identity. Tiny nonzero weights are ambiguous
      // with previous CPU normalization, so enclose both.
      add(-1,identity,x,y,z,hx,hy,hz);
    }
   }
   if(!bones.size)return null;
   blocks.push({first,last,bones});
  }
  // Adjacent index blocks share the same local envelopes; merge into a
  // small hierarchy to reject entire primitives before touching their leaves.
  let layer=blocks;
  while(layer.length>1){const next=[];for(let i=0;i<layer.length;i+=8){const children=layer.slice(i,i+8);next.push({bones:mergeBounds(children),children});}layer=next;}
  result.push({p,blocks,root:layer[0]??null});
 }
 return result;
}
/** Exact old cube/triangle narrow-phase on conservative blocks. */
export function queryAirBallBounds(bounds,world,center,radius,eligible,point,nearest,distance){
 if(!bounds||!center?.every(Number.isFinite)||!Number.isFinite(radius)||radius<=0||!world.every(affine))return 0;
 let best=Infinity;
 for(const {p,root}of bounds){
  const f=eligible.get(p),cache=new Map();
  function get(i){
   let v=cache.get(i);if(v===undefined){v=point(p,i,world).map(Math.fround);if(!v.every(Number.isFinite))return null;cache.set(i,v);}
   return v;
  }
  const stack=root?[root]:[];while(stack.length){const block=stack.pop();
   const b=worldBox(block,world);if(!b)return 0;if(!overlaps(b,center,radius))continue;
   if(block.children){stack.push(...block.children);continue;}
   const idx=p.src.idx;
   for(let i=block.first;i<block.last;i+=3){
    const a=idx?.[i]??i,b=idx?.[i+1]??i+1,c=idx?.[i+2]??i+2;if(f?.[a]&&f[b]&&f[c])continue;
    const A=get(a),B=get(b),C=get(c);if(!A||!B||!C)return 0;
    let outside=false;for(let k=0;k<3;k++){const lo=Math.min(A[k],B[k],C[k]),hi=Math.max(A[k],B[k],C[k]);if(center[k]<lo-radius||center[k]>hi+radius){outside=true;break;}}if(outside)continue;
    best=Math.min(best,distance(center,nearest(center,A,B,C)));
   }
  }
 }
 return Number.isFinite(best)?best:radius+.000001;
}
