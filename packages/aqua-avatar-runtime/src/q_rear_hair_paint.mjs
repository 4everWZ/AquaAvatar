/** Optional display-only chart for exact approved Q. Does not alter parsed asset or physical proof.
 * Pass real raw bytes, their actual parsed asset, and the privately approved chart PNG.
 * An opaque token is asset-instance-bound; missing/mismatched data returns null (original look).
 */
const approvedSource='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d';
const approvedChart='21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d';
const entries=new WeakMap();
const asBytes=x=>x instanceof ArrayBuffer?new Uint8Array(x):ArrayBuffer.isView(x)?new Uint8Array(x.buffer,x.byteOffset,x.byteLength):null;
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
function target(asset){
 if(asset?.nodes?.length!==329||asset.skins?.length!==1||asset.skins[0].joints?.length!==177||asset.materials?.length!==61)return null;
 const mesh=asset.meshes?.[66],p=mesh?.primitives?.[13],mat=asset.materials?.[p?.mat];
 if(mesh?.primitives?.length!==33||p?.pos?.length!==8475*3||!p?.idx||p.idx.length!==10766*3||p.col!=null||p.uv?.length!==8475*2||!p.joints||!p.weights||p.targets?.length!==141||p.mat!==16||mat?.name!=='N00_000_Hair_00_HAIR_08'||mat.alphaMode!=='OPAQUE'||!mat.doubleSided)return null;
 if(asset.meshes.reduce((n,m)=>n+m.primitives.length,0)!==191)return null;
 let triangles=0;
 for(let i=0;i<p.idx.length;i+=3){const a=p.idx[i]<452,b=p.idx[i+1]<452,c=p.idx[i+2]<452;if(a!==b||a!==c)return null;if(a)triangles++;}
 if(triangles!==520)return null;
 const charts=[[0,226,704,0,.9552976,1.1841313],[226,452,608,224,.8204960,1.0718118]];
 const coords=new Float32Array(8475*3);
 for(const [begin,end,start,offset,lo,hi] of charts){
  let mn=Infinity,mx=-Infinity;
  for(let i=begin;i<end;i++){
   const u=p.uv[2*i],v=p.uv[2*i+1];if(!Number.isFinite(u)||!Number.isFinite(v))return null;
   mn=Math.min(mn,u);mx=Math.max(mx,u);
   // Explicit float32 arithmetic matches the reviewed asset builder's original-coordinate remap.
   coords[i*3]=Math.fround(Math.fround(Math.fround(Math.fround(u*768)-start)+offset)/512);
   coords[i*3+1]=v;coords[i*3+2]=1;
  }
  if(Math.abs(mn-lo)>5e-4||Math.abs(mx-hi)>5e-4)return null;
 }
 return coords;
}
export async function prepareQRearHairPaint(asset,sourceRaw,approvedPng,subtle=globalThis.crypto?.subtle){
 try{
  const source=asBytes(sourceRaw),chart=asBytes(approvedPng);
  if(source?.byteLength!==24437544||chart?.byteLength!==171977||!subtle)return null;
  // Copy the small chart so later caller buffer writes cannot affect admitted pixels.
  const bytes=new Uint8Array(chart);
  if(hex(await subtle.digest('SHA-256',source))!==approvedSource||hex(await subtle.digest('SHA-256',bytes))!==approvedChart)return null;
  const coords=target(asset);if(!coords)return null;
  const token=Object.freeze({kind:'q-rear-34-35-display-only',sourceSha:approvedSource});
  entries.set(token,{asset,bytes,coords});return token;
 }catch{return null;}
}
export function qRearHairPaintData(token,asset){
 const e=token&&entries.get(token);return e?.asset===asset?{bytes:e.bytes,coords:e.coords,width:512,height:768}:null;
}
