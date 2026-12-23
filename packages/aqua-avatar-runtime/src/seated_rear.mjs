import {matrixMultiply} from './pose_math.mjs';
const names=[];
for(const side of ['L','R'])for(const row of [1,2])for(const i of [1,2,3,4])names.push('J_Sec_'+side+'_SkirtBack'+row+'_0'+i);
const allowed=new Map([
 ['Pleated navy overskirt • rear caudal opening','Skirt | deep indigo wool satin'],
 ['Continuous hem border','Binding | indigo silk'],
 ['Continuous hem border.001','Trim | drawn warm gold cord'],
 ['Continuous hem border.002','Trim | drawn warm gold cord'],
 ['Rounded ruffle piping 1','Pale lilac cloth turn 1'],
 ['Rounded ruffle piping 2','Pale lilac cloth turn 2'],
 ['Ruffled gathered petticoat tier 1','Petticoat | warm ivory.001'],
 ['Ruffled gathered petticoat tier 2','Petticoat | shadow lavender'],
]);
for(const prefix of ['Fine linking arch','Gold petal embroidery'])for(const suffix of ['00','00.001','01','10.001','11','11.001'])allowed.set(prefix+' '+suffix,'Trim | drawn warm gold cord');
for(const prefix of ['Crossed gold stems','Tiny gold cross'])for(const suffix of ['00','11'])allowed.set(prefix+' '+suffix,'Trim | drawn warm gold cord');
function affine(m){
 if(!Array.isArray(m)||m.length!==16||!m.every(x=>Number.isFinite(x)&&Math.abs(x)<5)||Math.max(Math.abs(m[3]),Math.abs(m[7]),Math.abs(m[11]),Math.abs(m[15]-1))>=1e-4)return false;
 const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5]);
 return Number.isFinite(det)&&det>.01&&det<100;
}
export function prepareSeatedRear(asset,meta){
 const {nodes,skins,meshes,materials}=asset;
 if(!meta||meta.version!==1||meta.reference!=='captured-standing-hips-local'||meta.hip!=='J_Bip_C_Hips'||skins.length!==1||skins[0].joints.length>256||!nodes.some(n=>n.name==='Aqua Q reference caudal skin')||!Array.isArray(meta.joints)||meta.joints.length!==16||!Array.isArray(meta.surfaces)||meta.surfaces.length!==24)return null;
 const find=name=>{const a=nodes.filter(n=>n.name===name);return a.length===1?a[0]:null;};
 const hip=find(meta.hip)?.i;
 if(!Number.isInteger(hip)||!skins[0].joints.includes(hip))return null;
 const entries=[],seen=new Set();
 for(const j of meta.joints){
  if(!names.includes(j?.name)||seen.has(j.name)||!affine(j.hipLocal))return null;
  const node=find(j.name),idx=node?skins[0].joints.indexOf(node.i):-1;
  const [,side,level,num]=/^J_Sec_([LR])_SkirtBack([12])_(0[1-4])$/.exec(j.name);
  const parent=level==='1'?'J_Bip_'+side+'_UpperLeg':'J_Sec_'+side+'_SkirtBack1_'+num;
  if(!node||nodes[node.parent]?.name!==parent)return null;
  if(idx<0||skins[0].ibms[idx]?.length!==16||!skins[0].ibms[idx].every(Number.isFinite))return null;
  const bindLocal=new Float32Array(16);matrixMultiply(bindLocal,j.hipLocal,skins[0].ibms[idx]);
  seen.add(j.name);entries.push({idx,bindLocal});
 }
 const surfaces=new Set(),surfaceNames=new Set();
 for(const s of meta.surfaces){
  if(!s||!allowed.has(s.node)||allowed.get(s.node)!==s.material||surfaceNames.has(s.node))return null;
  const n=find(s.node);
  if(!n||n.skin!==0||!Number.isInteger(n.mesh)||nodes.filter(q=>q.mesh===n.mesh).length!==1)return null;
  const p=meshes[n.mesh]?.primitives;
  if(p?.length!==1||materials[p[0].mat]?.name!==s.material||!p[0].joints||!p[0].weights)return null;
  surfaces.add(p[0]);surfaceNames.add(s.node);
 }
 // The complete validated outer cloth and attached gold must be selected.
 if([...allowed.keys()].some(n=>!surfaceNames.has(n)))return null;
 return {hip,entries,surfaces};
}
export function seatedRearWeight(pose,spaceMode=false){
 const seat=pose?.activityPose?.seated;
 if(spaceMode||pose?.locomotion&&pose.locomotion!=='ground'||!Number.isFinite(seat))return 0;
 const u=Math.max(0,Math.min(1,(seat-.02)/.12));return u*u*(3-2*u);
}
// Same exact palette for color, contact render and offline CPU skin measurement.
// Ordinary skeleton is untouched, including shared Back-weighted body vertices.
export function seatedRearPalette(binding,world,normal,pose,out,scratch,spaceMode=false){
 const alpha=seatedRearWeight(pose,spaceMode);
 if(!binding||alpha===0||!world[binding.hip]?.every(Number.isFinite))return null;
 out.set(normal);
 for(const {idx,bindLocal} of binding.entries){
  matrixMultiply(scratch,world[binding.hip],bindLocal);
  const at=idx*16;
  for(let i=0;i<16;i++)out[at+i]=normal[at+i]+alpha*(scratch[i]-normal[at+i]);
 }
 return out;
}
