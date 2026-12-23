// Physical leaf sections from the original GLB; material anchors remain the same across all poses.
// For each selected section, intersect the actual upper/lower triangles at three chord coordinates.
// Their midpoint is a material midline, independent of rigid translation or rotation of the leaf.
import fs from 'node:fs';
import path from 'node:path';
import {parseGlbBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {prepareElasticGeometry,makeCaudalWarp} from '../../../../packages/aqua-avatar-runtime/src/caudal_elastic.mjs';
import {evaluatePoseWorldMatrices} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const [file,folder,destination]=process.argv.slice(2);
if(!file||!folder||!destination)throw Error('Usage: node check_leaf_camber.mjs <original or candidate GLB> <recorded form folder> <new private result json>');
const sub=(x,y)=>x.map((v,k)=>v-y[k]),dot=(a,b)=>a.reduce((r,x,k)=>r+x*b[k],0),norm=a=>Math.hypot(...a);
const interp=(a,b,f)=>a.map((v,k)=>v+(b[k]-v)*f);
const vec=(p,i)=>[p[3*i],p[3*i+1],p[3*i+2]];
const raw=fs.readFileSync(file), a=parseGlbBrowser(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)), R=evaluatePoseWorldMatrices(a.nodes,{});
const g=prepareElasticGeometry(a,R),skin=a.skins[0],p=a.meshes[g.mesh].primitives[g.primitive],midX=(R[g.leaf[0]][12]+R[g.leaf[1]][12])*.5;
const meta=JSON.parse(fs.readFileSync(path.join(folder,'daily-review-poses.json'),'utf8')),sw=meta.sweep;
if(sw.bin!=='daily-review-poses-sweep.bin'||a.nodes.some((n,i)=>meta.nodeNames[i]!==n.name))throw Error('Incompatible skeleton');
const wb=fs.readFileSync(path.join(folder,sw.bin)),W=new Float32Array(wb.buffer.slice(wb.byteOffset,wb.byteOffset+wb.byteLength));
function sections(l,u){
  const x=midX+(l?1:-1)*g.span[l]*u, triangles=[];let lo=Infinity,hi=-Infinity;
  for(let i=0;i<p.idx.length;i+=3){
    const id=[p.idx[i],p.idx[i+1],p.idx[i+2]],v=id.map(i=>vec(p.pos,i));
    if(v.every(q=>q[0]<x)||v.every(q=>q[0]>x))continue;
    // A real leaf's underside can blend heavily to the terminal shaft. A leaf-bone
    // weight cutoff would delete that underside and falsely shorten the cross-section.
    // This dedicated tail mesh and the lateral cutting plane define the anatomical region.
    let found=false;for(const [s,e] of [[0,1],[1,2],[2,0]]){
      const h=v[e][0]-v[s][0];if(!h)continue;const t=(x-v[s][0])/h;if(t<0||t>1)continue;
      const z=v[s][2]+t*(v[e][2]-v[s][2]);lo=Math.min(lo,z);hi=Math.max(hi,z);found=true;
    }if(found)triangles.push({id,v});
  }
  if(!(hi-lo>.025))throw Error('No substantial physical section at '+x);
  const anchors=[.18,.50,.82].map(c=>{
    const z=lo+c*(hi-lo),hits=[];
    for(const {id,v} of triangles){
      const [A,B,C]=v,dx=B[0]-A[0],dz=B[2]-A[2],ex=C[0]-A[0],ez=C[2]-A[2],D=dx*ez-ex*dz;
      if(Math.abs(D)<1e-13)continue;
      const a1=((x-A[0])*ez-(z-A[2])*ex)/D,a2=(dx*(z-A[2])-dz*(x-A[0]))/D,b=[1-a1-a2,a1,a2];
      if(b.some(t=>t<-.00001))continue;hits.push({id,b,y:v.reduce((r,q,k)=>r+b[k]*q[1],0)});
    }
    hits.sort((a,b)=>a.y-b.y);if(hits.length<2||hits.at(-1).y-hits[0].y<.002)throw Error('Invalid upper/lower section at '+[x,z]);
    return [hits[0],hits.at(-1)];
  });
  return {side:l?'positive-x':'negative-x',u,chordWidth:hi-lo,anchors};
}
const probes=[0,1].flatMap(l=>[.55,.75,.86].map(u=>sections(l,u)));
const ids=new Set(probes.flatMap(h=>h.anchors.flat(1).flatMap(t=>t.id))),terms=new Map();
for(const i of ids){const [x,y,z]=vec(p.pos,i),list=[];let sum=0;for(let j=4*i;j<4*i+4;j++)sum+=p.weights[j];
 for(let j=4*i;j<4*i+4;j++){const wt=p.weights[j]/sum;if(!wt)continue;const n=p.joints[j],m=skin.ibms[n];list.push([16*skin.joints[n],wt,m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]]);}terms.set(i,list);}
const captureSection=g.sectionForCapture(meta.blendFrames.find(f=>f.surface?.params.measuredChord)?.surface.params);
const track=probes.map(()=>[]),f32=x=>+x.toFixed(5);
for(let tick=0;tick<sw.frames;tick++){const start=tick*sw.nodes*16,field=meta.blendFrames[tick]?.surface,warp=field?makeCaudalWarp(field.state,field.params):null;
 const positions=new Map();for(const [i,list] of terms){const q=[0,0,0];for(const [n,wt,x,y,z] of list){const j=start+n;for(let k=0;k<3;k++)q[k]+=wt*(W[j+k]*x+W[j+4+k]*y+W[j+8+k]*z+W[j+12+k]);}
 positions.set(i,warp?warp(q,g.axis[i],captureSection?.basis[i],g.indentation?.material.subarray(4*i,4*i+4)):q);}
 for(let i=0;i<probes.length;i++){const v=probes[i].anchors.map(pair=>pair.map(({id,b})=>[0,1,2].map(k=>id.reduce((r,j,t)=>r+b[t]*positions.get(j)[k],0))));const [A,M,B]=v.map(pair=>interp(...pair,.5));
  const d=sub(B,A),length=norm(d),chord=d.map(q=>q/length),normal=sub(v[1][1],v[1][0]),tangent=dot(normal,chord),n=normal.map((x,k)=>x-tangent*chord[k]),nl=norm(n),unit=n.map(q=>q/nl);
  if(length<.01||nl<.001)throw Error('Collapsed material section');
  const h=dot(sub(M,interp(A,B,.5)),unit);track[i].push([f32(h*1000),f32(h/length),f32(norm(normal)*1000),f32(1000*length)]);
 }}
const ev=[{tick:0,action:'rest'},...meta.events],results=probes.map((p,i)=>{const series=track[i],rest=series[0];return {side:p.side,spanFraction:p.u,sourceChordWidthMm:f32(1000*p.chordWidth),rest,columns:['midlineDepthMm','camberOverChord','physicalThicknessMm','chordMm'],series,phases:Object.fromEntries(ev.map((e,k)=>{const a=e.tick,b=ev[k+1]?.tick??series.length;const deltas=series.slice(a,b).map(x=>x[0]-rest[0]);return [e.action,{minMm:f32(Math.min(...deltas)),maxMm:f32(Math.max(...deltas))}];}))};});
fs.writeFileSync(destination,JSON.stringify({form:meta.form,selection:'same upper/lower original triangles at 18/50/82% of the intersected chord; sign follows posed local thickness',ticks:sw.frames,results})+'\n',{flag:'wx'});console.log(meta.form+': '+probes.length+' material sections x '+sw.frames+' ticks');
