// Reproduce the runtime post-skin shape for the specified captured material triangles.
// Input is an in-process JSON manifest; stdout is packed f32 tick × face × xyz in exact input order.
import fs from 'node:fs';
import path from 'node:path';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {prepareElasticGeometry,makeCaudalWarp} from '../../../../packages/aqua-avatar-runtime/src/caudal_elastic.mjs';
import {evaluatePoseWorldMatrices} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const [glb,folder]=process.argv.slice(2);
const manifest=JSON.parse(fs.readFileSync(0,'utf8')), raw=fs.readFileSync(glb);
const asset=parseGlbBrowser(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
const geo=prepareElasticGeometry(asset,evaluatePoseWorldMatrices(asset.nodes,{}));
const meta=JSON.parse(fs.readFileSync(path.join(folder,'daily-review-poses.json'),'utf8')), sw=meta.sweep;
if(!geo||manifest.node<0||asset.nodes[manifest.node]?.mesh!==geo.mesh||manifest.parts.length!==1||manifest.parts[0].primitive!==geo.primitive||!['post-skin','linear-blend'].includes(meta.surfaceEvaluation))throw Error('Recorded deformation does not match the selected material triangles.');
if(sw.bin!=='daily-review-poses-sweep.bin')throw Error('Unexpected sweep filename');
const mat=fs.readFileSync(path.join(folder,sw.bin));
if(mat.byteLength!==sw.frames*sw.nodes*16*4||meta.nodeNames.some((v,i)=>v!==asset.nodes[i]?.name))throw Error('Invalid or unmatched matrix trace');
const W=new Float32Array(mat.buffer.slice(mat.byteOffset,mat.byteOffset+mat.byteLength)), p=asset.meshes[geo.mesh].primitives[geo.primitive], skin=asset.skins[0];
if(!Array.isArray(meta.blendFrames)||meta.blendFrames.length!==sw.frames||(manifest.parts[0].barycentric!=null&&p.targets?.length)||
   (meta.surfaceEvaluation==='linear-blend'&&meta.blendFrames.some(f=>f.surface)))throw Error('Unsupported or inconsistent recorded surface');
const captureSection=geo.sectionForCapture(meta.blendFrames.find(f=>f.surface?.params.measuredChord)?.surface.params);
// Barycentric weights are optional; existing garment audits sample face centroids.
const part=manifest.parts[0], f=part.faces, bary=part.barycentric;
if(bary!=null&&(!Array.isArray(bary)||bary.length!==f.length||bary.some(w=>!Array.isArray(w)||w.length!==3||
   !w.every(x=>Number.isFinite(x)&&x>=0&&x<=1)||Math.abs(w[0]+w[1]+w[2]-1)>1e-6)))throw Error('Invalid material barycentrics');
if(!Array.isArray(manifest.ticks)||!manifest.ticks.every(i=>Number.isInteger(i)&&i>=0&&i<sw.frames))throw Error('Invalid pose frame');
const ids=f.flatMap(i=>[p.idx[i*3],p.idx[i*3+1],p.idx[i*3+2]]);
if(!f.every(i=>Number.isInteger(i)&&i>=0&&i<p.idx.length/3))throw Error('Invalid face');
if(part.indices!=null&&(!Array.isArray(part.indices)||part.indices.length!==f.length||
   part.indices.some((tri,j)=>!Array.isArray(tri)||tri.length!==3||tri.some((n,k)=>n!==ids[3*j+k]))))throw Error('GLB material triangle topology differs');
const precalc=ids.map(i=>{
 const x=p.pos[i*3],y=p.pos[i*3+1],z=p.pos[i*3+2], terms=[];let sum=0;
 for(let j=i*4;j<i*4+4;j++)sum+=p.weights[j];
 if(sum<.0001)throw Error('Unexpected unweighted material sample');
 for(let j=i*4;j<i*4+4;j++){const weight=p.weights[j]/sum;if(!weight)continue;const jid=p.joints[j], m=skin.ibms[jid];
  terms.push([16*skin.joints[jid],weight, m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]]);
 }return {axis:geo.axis[i],arc:captureSection?.basis[i],material:geo.indentation?.material.subarray(4*i,4*i+4),terms};
});
const data=new Float32Array(manifest.ticks.length*f.length*3);
for(let ti=0;ti<manifest.ticks.length;ti++){
 const tick=manifest.ticks[ti],start=tick*sw.nodes*16,field=meta.blendFrames[tick].surface;
 const warp=field?makeCaudalWarp(field.state,field.params):null;
 for(let j=0;j<precalc.length;j++){const {axis,arc,material,terms}=precalc[j], v=[0,0,0];
  for(const [offset,weight,x,y,z] of terms){const k=start+offset;for(let a=0;a<3;a++)v[a]+=weight*(W[k+a]*x+W[k+4+a]*y+W[k+8+a]*z+W[k+12+a]);}
  const q=warp?warp(v,axis,arc,material):v, out=(ti*f.length+Math.floor(j/3))*3;
  if(bary==null){data[out]+=q[0]/3;data[out+1]+=q[1]/3;data[out+2]+=q[2]/3;}
  else{const w=bary[Math.floor(j/3)][j%3];for(let k=0;k<3;k++)data[out+k]+=q[k]*w;}
 }
}
process.stdout.write(Buffer.from(data.buffer));
