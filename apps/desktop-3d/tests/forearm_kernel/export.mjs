/** Rebuild one approved Q surface profile from the real, private GLB and the
 * repository GLB parser. No saved pose or offline review is an input.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const [repoArg, sourceArg, outArg, ...rest] = process.argv.slice(2);
const usage='Usage: node export.mjs <repo-root> <approved-Q.glb> <private-output> [--profile original-q|preview-989c260|combined-q-27d450ce]';
if(!repoArg||!sourceArg||!outArg||rest.length!==0&&(rest.length!==2||rest[0]!=='--profile'))throw Error(usage);
const profile=rest.length?rest[1]:'original-q';
const profiles={
  'original-q':{
    sourceBytes:26423708,sourceSha:'6ddbb2e5f98ac204228ff98774fa953ba1e83e05f48e0fad718ea53faf98c10f',
    certBytes:28540148,certSha:'20406cb844c6cfddc0476c52930a7f2584fdbc6d320e0d1ad73882844ba1260d',
    faces:354407,nonzeroTargets:1836,sparseEntries:532036
  },
  'preview-989c260':{
    sourceBytes:26423700,sourceSha:'6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4',
    certBytes:22102244,certSha:'0ea81fd8b092c8aa9e16ce76ee506bd99492b06ebe30e5c7376e89ff27706fcb',
    faces:354407,nonzeroTargets:466,sparseEntries:129667
  },
  'combined-q-27d450ce':{
    sourceBytes:24437544,sourceSha:'27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d',
    certBytes:24128404,certSha:'9fc6ba9934bbed18bc299a2c55c034b435a9a85b153efc49f8d5050037717001',
    faces:393863,nonzeroTargets:466,sparseEntries:129667
  }
};
if(!Object.hasOwn(profiles,profile))throw Error(usage);
const expected=profiles[profile];
const repo=fs.realpathSync(repoArg),source=fs.realpathSync(sourceArg),out=path.resolve(outArg);
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=fs.readFileSync(source);
if (bytes.length!==expected.sourceBytes || sha(bytes)!==expected.sourceSha) throw Error('The selected asset profile does not match this GLB.');
const runtime=path.join(repo,'packages','aqua-avatar-runtime','src');
const {parseGlbBrowser}=await import(pathToFileURL(path.join(runtime,'preview_gl.mjs')));
const {evaluatePoseWorldMatrices}=await import(pathToFileURL(path.join(runtime,'pose_rotations.mjs')));
const rig=parseGlbBrowser(bytes);
if(rig.nodes.length!==329||rig.skins.length!==1||rig.skins[0].joints.length!==177)throw Error('Selected Q structure changed.');
const point=(m,x,y,z)=>[0,1,2].map(k=>m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12]);

// Each bind-space triangle enters exactly one 25 mm spatial block. Parent and
// block intervals include every contributing joint, including absent weights.
function prepareCertificate(asset,cell=.025){
 const blocks=[],parents=[];let faces=0,vertices=0;
 for(const n of asset.nodes){if(n.mesh===null)continue;const sk=n.skin===null?null:asset.skins[n.skin];for(const p of asset.meshes[n.mesh].primitives){const N=p.pos.length/3,F=p.idx??Array.from({length:N},(_,i)=>i),terms=Array.from({length:N},(_,i)=>{const x=Array.from(p.pos.subarray(i*3,i*3+3));let sum=0,t=new Map();if(sk&&p.joints&&p.weights){for(let k=0;k<4;k++){const j=p.joints[i*4+k],a=p.weights[i*4+k];if(a<=0)continue;const key=sk.joints[j],v=point(sk.ibms[j],...x),old=t.get(key)??[0,0,0,0];for(let d=0;d<3;d++)old[d]+=a*v[d];old[3]+=a;t.set(key,old);sum+=a;}}if(sum<=0)t.set(n.i,[...x,1]);else for(const a of t.values())for(let d=0;d<4;d++)a[d]/=sum;return Array.from(t,([j,a])=>[j,...a]);});
 const parent={blocks:[],B:new Map(),p,node:n,mesh:asset.meshes[n.mesh],skin:sk};parents.push(parent);for(const tt of terms)for(const [j,x,y,z,w] of tt){if(w<=0)continue;const a=[x/w,y/w,z/w],b=parent.B.get(j)??[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];for(let k=0;k<3;k++){b[k]=Math.min(b[k],a[k]);b[3+k]=Math.max(b[3+k],a[k]);}parent.B.set(j,b);}parent.B=[...parent.B].map(([j,b])=>[j,...b]); const groups=new Map();for(let i=0;i<F.length;i+=3){const ids=[F[i],F[i+1],F[i+2]],c=[0,1,2].map(d=>Math.floor((p.pos[ids[0]*3+d]+p.pos[ids[1]*3+d]+p.pos[ids[2]*3+d])/(3*cell))).join(','),g=groups.get(c)??[];g.push(...ids);groups.set(c,g);}
 for(const group of groups.values()){const used=[...new Set(group)],remap=new Map(used.map((v,i)=>[v,i])),T=used.map(i=>terms[i]),B=new Map();
 // Store intervals for each weighted affine coefficient; include zero when that joint is absent on a vertex.
 for(const tt of T)for(const [j,...a] of tt){let b=B.get(j);if(!b){b={lo:[Infinity,Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity,-Infinity],count:0};B.set(j,b);}b.count++;for(let d=0;d<4;d++){b.lo[d]=Math.min(b.lo[d],a[d]);b.hi[d]=Math.max(b.hi[d],a[d]);}}
 for(const b of B.values())if(b.count<T.length)for(let d=0;d<4;d++){b.lo[d]=Math.min(b.lo[d],0);b.hi[d]=Math.max(b.hi[d],0);}
 const child={used,T,F:group.map(i=>remap.get(i)),B:[...B].map(([j,b])=>[j,...b.lo,...b.hi])};blocks.push(child);parent.blocks.push(child);faces+=group.length/3;vertices+=T.length;
 }
 }}
 return {blocks,parents,faces,vertices};
}

const c=prepareCertificate(rig),sk=rig.skins[0],J=sk.joints.length,parents=c.parents;
const arms={L:[],R:[]}, feet={L:[],R:[]}, bones={};
// A fresh neutral runtime pose is used only to name world-left and world-right.
// The exported certificate contains no pose-dependent coordinates.
const neutral=evaluatePoseWorldMatrices(rig.nodes,{});
for(const s of ['L','R']){
  const ids=['UpperArm','LowerArm','Hand','Foot'].map(v=>rig.nodes.findIndex(n=>n.name==='J_Bip_'+s+'_'+v));
  if(ids.some(i=>i<0))throw Error('Missing original-Q limb joint.');
  bones[neutral[ids[0]][12]<0?'L':'R']=ids;
}
if(!bones.L||!bones.R)throw Error('Ambiguous original-Q side.');
const isDesc=(i,root)=>{while(i>=0){if(i===root)return true;i=rig.nodes[i].parent;}return false;};
let nonzeroTargets=0,sparseEntries=0;
for(const [i,P]of parents.entries()){
 const p=P.p,n=P.node,N=p.pos.length/3;
 P.W=Array.from({length:N},(_,v)=>{let sum=0,a=[];if(P.skin&&p.joints&&p.weights){for(let k=0;k<4;k++){const j=p.joints[v*4+k],w=p.weights[v*4+k];if(w>0){sum+=w;a.push([j,w]);}}}if(sum<=1e-10)return [[J+n.i,1]];return a.map(([j,w])=>[j,w/sum]);});
 P.D=p.targets.map(t=>{const a=[];let max=[0,0,0];if(t.posDelta){for(let k=0;k<t.posDelta.length;k+=3){const d=Array.from(t.posDelta.subarray(k,k+3));if(d.some(x=>x!==0)){a.push([k/3,...d]);for(let j=0;j<3;j++)max[j]=Math.max(max[j],Math.abs(d[j]));}}}if(a.length){nonzeroTargets++;sparseEntries+=a.length;}return{a,max};});
 if(P.skin&&p.joints&&p.weights){for(const v of new Set(p.idx??Array.from({length:N},(_,i)=>i))){for(const s of ['L','R']){const a=P.W[v];if(a.reduce((n,[j,w])=>n+(sk.joints[j]===bones[s][1]?w:0),0)>=.65)arms[s].push([i,v]);if(/Patent shoes|Shoes_01_CLOTH/i.test(rig.materials[p.mat].name)&&a.reduce((n,[j,w])=>n+(j<J&&isDesc(sk.joints[j],bones[s][3])?w:0),0)>.98)feet[s].push([i,v]);}}}
}
const mapping=parents.map((P,parentIndex)=>({parentIndex,nodeIndex:P.node.i,nodeName:P.node.name,mi:P.node.mesh,pi:P.mesh.primitives.indexOf(P.p),targetCount:P.p.targets.length,targetNames:P.p.targets.map(x=>x.name)}));
const morph=mapping.filter(p=>p.targetCount);
const unique=(a,f)=>new Set(a.map(f)).size===a.length;
if(mapping.length!==191||morph.length!==33||morph.some(x=>x.targetCount!==141)||!unique(mapping,p=>p.nodeIndex+':'+p.pi)||!unique(mapping,p=>p.mi+':'+p.pi)||c.faces!==expected.faces||nonzeroTargets!==expected.nonzeroTargets||sparseEntries!==expected.sparseEntries||arms.L.length!==553||arms.R.length!==566||feet.L.length!==282||feet.R.length!==282)throw Error('Original-Q certificate mapping changed.');

fs.mkdirSync(out,{recursive:true});
const tmp=path.join(out,'morph-mesh.bin.tmp'),cert=path.join(out,'morph-mesh.bin');
const fd=fs.openSync(tmp,'wx');let buffer=Buffer.allocUnsafe(1024*1024),offset=0;
const flush=()=>{fs.writeSync(fd,buffer,0,offset);offset=0;};
const u=x=>{if(offset+4>buffer.length)flush();buffer.writeUInt32LE(x,offset);offset+=4;};
const f=x=>{if(offset+8>buffer.length)flush();buffer.writeDoubleLE(x,offset);offset+=8;};
const fl=x=>{if(offset+4>buffer.length)flush();buffer.writeFloatLE(x,offset);offset+=4;};
try{
 try{
 u(J);u(rig.nodes.length);for(let j=0;j<J;j++){u(sk.joints[j]);sk.ibms[j].forEach(f);}u(parents.length);
 for(const P of parents){u(P.B.length);for(const b of P.B){u(b[0]);b.slice(1).forEach(f);}
  u(P.blocks.length);for(const b of P.blocks){u(b.B.length);for(const r of b.B){u(r[0]);r.slice(1).forEach(f);}u(b.used.length);b.used.forEach(u);u(b.F.length);b.F.forEach(u);}
  u(P.p.pos.length/3);P.p.pos.forEach(fl);for(const a of P.W){u(a.length);for(const [j,w]of a){u(j);f(w);}}
  u(P.D.length);for(const t of P.D){u(t.a.length);t.max.forEach(f);for(const [i,...a]of t.a){u(i);a.forEach(fl);}}
 }
 for(const s of ['L','R']){bones[s].slice(0,3).forEach(u);u(arms[s].length);arms[s].flat().forEach(u);u(feet[s].length);feet[s].flat().forEach(u);}
 flush();
}finally{fs.closeSync(fd);}
 const generated=fs.readFileSync(tmp),digest=sha(generated);
 if(generated.length!==expected.certBytes||digest!==expected.certSha)throw Error('Rebuilt certificate differs from the selected approved binding.');
 const existing=fs.existsSync(cert);
 if(existing&&!generated.equals(fs.readFileSync(cert)))throw Error('Output already contains a different certificate; use a separate private directory.');
 if(!existing)fs.renameSync(tmp,cert);
 const binding={
   verified:true,assetProfile:profile,source:{path:source,byteLength:bytes.length,sha256:expected.sourceSha},
   cert:{path:cert,byteLength:generated.length,sha256:digest},
   rebuiltCert:{byteLength:generated.length,sha256:digest,byteIdentical:true,comparison:existing?'exact existing bytes and approved identity':'approved byte length and SHA-256'},
   mappingEvidence:{allParents:mapping.length,uniqueParentIds:mapping.length,uniqueNodePrimitiveIds:mapping.length,uniqueMeshPrimitiveIds:mapping.length,morphParents:morph.length,uniqueMorphMeshPrimitiveIds:morph.length},
   manifest:{protocol:1,assetProfile:profile,matrixCount:329,morphPrimitiveCount:33,weightCount:4653,payloadBytes:58756,matrixOrder:rig.nodes.map(n=>({nodeIndex:n.i,name:n.name})),parents:mapping,morph},
   scope:'Verified source/certificate binding for selected Q profile only; no new motion or permission proof; other deformation channels remain unknown.'
 };
 fs.writeFileSync(path.join(out,'surface-binding.json'),JSON.stringify(binding,null,2));
 console.log('Selected Q source and rebuilt certificate match the approved identity.');
}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
