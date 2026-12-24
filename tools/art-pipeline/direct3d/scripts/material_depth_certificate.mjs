// Offline companion to the real WebGL material capture. A nearer opaque tail
// triangle can prove self-occlusion even when quantization makes the pixel ID
// ambiguous. A leaf-only ray cannot prove that clothing or hair is absent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {prepareElasticGeometry,makeCaudalWarp} from '../../../../packages/aqua-avatar-runtime/src/caudal_elastic.mjs';
import {evaluatePoseWorldMatrices} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {createFlukeProbe} from '../../../../packages/aqua-avatar-runtime/src/fluke_contact.mjs';
const here=fileURLToPath(import.meta.url),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function drawnRay(vp,point){
  assert(vp?.length===16&&vp.every(Number.isFinite)&&point?.length===3&&point.every(Number.isFinite));
  const row=k=>[vp[k],vp[k+4],vp[k+8]],r=[0,1,2,3].map(row),c=r.map((v,k)=>dot(v,point)+vp[12+k]);
  assert(c[3]>0);
  const axis=k=>r[k].map((x,i)=>x-(c[k]/c[3])*r[3][i]),d=cross(axis(0),axis(1)),n=Math.hypot(...d);
  assert(n>1e-10);
  let dir=d.map(x=>x/n);
  if(dot(r[2],dir)*c[3]-dot(r[3],dir)*c[2]<0)dir=dir.map(x=>-x);
  const range=(c[2]+c[3])/(dot(r[2],dir)+dot(r[3],dir));
  assert(Number.isFinite(range)&&range>0,'Target is not beyond the camera near plane');
  return {origin:point.map((x,i)=>x-range*dir[i]),direction:dir,range};
}
export function certifyOne(raw,site,point,ray,hit,height){
  // The depth winner in the original rendered pixel remains the positive label.
  const base={visible:raw.visible,kind:raw.kind,xy:raw.xy};
  if(!hit||hit.mesh!==site.mesh||hit.primitive!==site.primitive||hit.triangle===site.triangle)return base;
  const delta=point.map((v,i)=>v-hit.point[i]),depth=dot(delta,ray.direction);
  if(depth<=Math.max(.003,height*.003))return base;
  assert(Math.hypot(...delta.map((v,i)=>v-depth*ray.direction[i]))<1e-5,'Broken geometric ray');
  const block={triangle:hit.triangle,barycentric:Array.from(hit.barycentric),point:Array.from(hit.point),aheadMm:1000*depth};
  if(raw.visible===true)return {visible:null,kind:'subpixel-depth-conflict',xy:null,block};
  if(raw.visible===false)return base;
  return {visible:false,kind:'opaque-tail-self-occlusion',xy:null,block};
}
function main([glb,poseFile,trackFile,out]){
  assert(glb&&poseFile&&trackFile&&out,'Usage: node material_depth_certificate.mjs same.glb daily-review-poses.json material-observations.json NEW-depth.json');
  assert(!fs.existsSync(out),'Keep original observations and accepted certificates');
  const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),doc=read(trackFile),meta=read(poseFile),sw=meta.sweep,bytes=fs.readFileSync(glb);
  assert.equal(doc.schema,'aqua-rendered-material-tracks-1');assert.equal(meta.contactProtocol,2);
  for(const key of ['source','response','form'])assert.equal(doc[key],meta[key]);
  assert.equal(doc.candidate,meta.version);assert.deepEqual(doc.identity,meta.identity);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),doc.identity.asset);
  const model=parseGlbBrowser(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const geo=prepareElasticGeometry(model,evaluatePoseWorldMatrices(model.nodes,{})),g=geo&&model.meshes[geo.mesh].primitives[geo.primitive];
  assert(g&&!g.targets?.length&&model.materials[g.mat].alphaMode==='OPAQUE','Requires this opaque, supported tail surface');
  const section=geo.sectionForCapture(meta.blendFrames.find(f=>f.surface?.params.measuredChord)?.surface.params);
  assert.equal(sw.bin,'daily-review-poses-sweep.bin');assert.equal(sw.nodes,model.nodes.length);assert.equal(sw.tickRate,doc.sourceTickRate);
  const folder=path.dirname(poseFile),buffer=fs.readFileSync(path.join(folder,sw.bin));
  assert.equal(buffer.length,sw.nodes*sw.frames*64);
  const matrices=new Float32Array(buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength));
  for(const [i,s] of doc.sites.entries()){
    assert.equal(s.mesh,geo.mesh);assert.equal(s.primitive,geo.primitive);
    assert.deepEqual(s.indices,Array.from(g.idx.slice(s.triangle*3,s.triangle*3+3)));
    assert.deepEqual([s.triangle,...s.barycentric],[meta.plan[i].triangle,...meta.plan[i].barycentric]);
  }
  const ticks=doc.frames.map(f=>f.tick);
  const manifest={node:model.nodes.findIndex(n=>n.mesh===geo.mesh),ticks,parts:[{primitive:geo.primitive,faces:doc.sites.map(s=>s.triangle),
    indices:doc.sites.map(s=>s.indices),barycentric:doc.sites.map(s=>s.barycentric)}]};
  const xyz=spawnSync(process.execPath,[path.join(path.dirname(here),'evaluated_tail_markers.mjs'),glb,folder],{input:JSON.stringify(manifest),windowsHide:true});
  assert.equal(xyz.status,0,String(xyz.stderr));assert.equal(xyz.stdout.length,ticks.length*doc.sites.length*12);
  const probe=createFlukeProbe(model,{tailMesh:geo.mesh,tailPrimitive:geo.primitive});assert(probe);
  const counts={},frames=[];let maxAnchorErrorMm=0;
  for(const f of doc.frames){
    const i=f.frame;assert.equal(i,frames.length);assert(f.tick>=0&&f.tick<sw.frames);
    const start=f.tick*sw.nodes*16,world=model.nodes.map((_,j)=>matrices.subarray(start+j*16,start+j*16+16));
    const field=meta.blendFrames[f.tick].surface,warp=field?makeCaudalWarp(field.state,field.params):null;
    // A conservative bound affects broad-phase rejection only; it changes no vertex.
    const profile=warp?{magnitude:model.height,warpVertex:(mi,pi,k,v)=>warp(v,geo.axis[k],section?.basis[k],geo.indentation.material.subarray(k*4,k*4+4))}:null;
    for(const [j,p] of f.modelPoints.entries()){
      const error=1000*Math.hypot(...p.map((x,k)=>x-xyz.stdout.readFloatLE(((i*doc.sites.length+j)*3+k)*4)));
      maxAnchorErrorMm=Math.max(maxAnchorErrorMm,error);assert(error<.05,'The archive does not reproduce the material point in the new draw');
    }
    const views=f.views.map(view=>view.sites.map((raw,j)=>{
      const p=f.modelPoints[j],ray=drawnRay(view.viewProjection,p),hit=probe.ray(world,ray.origin,ray.direction,profile);
      const cert=certifyOne(raw,doc.sites[j],p,ray,hit,model.height);counts[cert.kind]=(counts[cert.kind]??0)+1;return cert;
    }));
    frames.push({frame:i,tick:f.tick,views});
  }
  const result={schema:'aqua-opaque-tail-visibility-1',identity:doc.identity,source:doc.source,form:doc.form,
    response:doc.response,outputSize:doc.outputSize,sourceObservations:path.basename(trackFile),sites:doc.sites,cameras:doc.cameras,
    maxAnchorErrorMm,counts,frames,interpretation:'Positive = original center pixel; self-occluded = another rendered opaque tail triangle in front of the exact calibrated material ray. Other unresolved rays remain unknown.'};
  fs.writeFileSync(out,JSON.stringify(result)+'\n',{flag:'wx'});console.log(JSON.stringify({maxAnchorErrorMm,counts}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===here)main(process.argv.slice(2));
