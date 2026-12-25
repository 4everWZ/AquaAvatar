import {createRearPressureSolver} from './mature_floor_rear_solver.mjs';
import {MATURE_FLOOR_MODEL_SHA,MATURE_FLOOR_REST_VERSION,matureFloorModelChart} from './mature_floor_rest.mjs';
import {rotateVector} from './pose_math.mjs';
function bytesOf(raw){return raw instanceof ArrayBuffer?new Uint8Array(raw):new Uint8Array(raw);}
function decode(text,kind){
 if(typeof text!=='string')throw Error('invalid mature floor chart data');
 const b=Uint8Array.from(atob(text),c=>c.charCodeAt(0)),view=new DataView(b.buffer),width=kind==='f32'?4:2;
 if(b.length%width)throw Error('truncated mature floor chart');
 const out=kind==='f32'?new Float32Array(b.length/4):new Uint16Array(b.length/2);
 for(let i=0;i<out.length;i++)out[i]=kind==='f32'?view.getFloat32(i*width,true):view.getUint16(i*width,true);
 if(kind==='f32'&&!out.every(Number.isFinite))throw Error('nonfinite mature floor chart');return out;
}
const finiteArray=(a,n)=>a?.length===n&&Array.from(a).every(Number.isFinite);
function normalsFor(pos,idx,sum){
 sum.fill(0);for(let i=0;i<idx.length;i+=3){
  const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3,ux=pos[b]-pos[a],uy=pos[b+1]-pos[a+1],uz=pos[b+2]-pos[a+2],vx=pos[c]-pos[a],vy=pos[c+1]-pos[a+1],vz=pos[c+2]-pos[a+2],x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
  for(const j of [a,b,c]){sum[j]+=x;sum[j+1]+=y;sum[j+2]+=z;}
 }
}
function normalTransport(src,positions,normal,idx){
 const before=new Float64Array(src.pos.length),after=new Float64Array(src.pos.length);normalsFor(src.pos,idx,before);
 return ()=>{
  normalsFor(positions,idx,after);
  for(let i=0;i<normal.length;i+=3){
   const l0=Math.hypot(before[i],before[i+1],before[i+2]),l1=Math.hypot(after[i],after[i+1],after[i+2]),nx=src.nrm[i],ny=src.nrm[i+1],nz=src.nrm[i+2];
   if(l0<1e-10||l1<1e-10){normal[i]=nx;normal[i+1]=ny;normal[i+2]=nz;continue;}
   const ax=before[i]/l0,ay=before[i+1]/l0,az=before[i+2]/l0,bx=after[i]/l1,by=after[i+1]/l1,bz=after[i+2]/l1,co=ax*bx+ay*by+az*bz;
   let x,y,z;
   if(co<-.999999){x=bx;y=by;z=bz;}else{
    const ux=ay*bz-az*by,uy=az*bx-ax*bz,uz=ax*by-ay*bx,vx=uy*nz-uz*ny,vy=uz*nx-ux*nz,vz=ux*ny-uy*nx,d=1+co;
    x=nx+vx+(uy*vz-uz*vy)/d;y=ny+vy+(uz*vx-ux*vz)/d;z=nz+vz+(ux*vy-uy*vx)/d;
   }
   const l=Math.max(1e-10,Math.hypot(x,y,z));normal[i]=x/l;normal[i+1]=y/l;normal[i+2]=z/l;
  }
 };
}
export async function prepareMatureFloorRestSidecar(asset,rawChart,digest,receipt){
 if(!matureFloorModelChart(digest,receipt?.chartSha256)||receipt?.enabled!==true||receipt.modelSha256!==digest||!/^[a-f0-9]{64}$/.test(receipt.chartSha256)||!globalThis.crypto?.subtle)return null;
 const bytes=bytesOf(rawChart);
 if(bytes.length<1000||bytes.length>500000)return null;
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 if(sha!==receipt.chartSha256)return null;
 try{
  const c=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(c.format!==1||c.profile!==MATURE_FLOOR_REST_VERSION||c.modelSha256!==MATURE_FLOOR_MODEL_SHA||c.node!==242||c.mesh!==5||c.primitive!==0||c.rawVertexCount!==7232||c.weldedVertexCount!==6601)return null;
  const owner=asset.nodes[c.node],src=asset.meshes[c.mesh]?.primitives[c.primitive];if(owner?.name!=='06 | Pleated rear lining'||owner.mesh!==c.mesh||!src||src.joints||src.weights||src.targets?.length||!finiteArray(src.pos,7232*3)||!finiteArray(src.nrm,src.pos.length)||!src.idx?.length)return null;
  const map=decode(c.rear.rawToWeld,'u16'),delta=decode(c.rear.deltaLocal,'f32'),N=c.weldedVertexCount,N3=N*3;
  if(map.length!==7232||map.some(x=>x>=N)||delta.length!==3*N3)return null;
  const local=new Float64Array(N3),cnt=new Uint16Array(N);
  for(let i=0;i<map.length;i++){const a=map[i]*3;cnt[map[i]]++;for(let k=0;k<3;k++)local[a+k]+=src.pos[i*3+k];}
  for(let i=0;i<N;i++){if(!cnt[i])return null;for(let k=0;k<3;k++)local[i*3+k]/=cnt[i];}
  for(let i=0;i<map.length;i++)for(let k=0;k<3;k++)if(Math.abs(src.pos[3*i+k]-local[3*map[i]+k])>2e-6)return null;
  const faces=Uint16Array.from(src.idx,i=>map[i]),shapes=new Float64Array(4*N3);shapes.set(local);
  for(let i=0;i<delta.length;i++)shapes[i+N3]=local[i%N3]+delta[i];
  const knots=c.rear.pressureKnots;if(!finiteArray(knots,4)||knots[0]!==0||!knots.slice(1).every((x,i)=>x>knots[i])||knots[3]>.03)return null;
  if(c.rear.segments?.length!==3)return null;
  const segments=c.rear.segments.map(s=>{
   const free=decode(s.free,'u16'),edges=decode(s.edges,'u16'),candidateFacePairs=decode(s.facePairs,'u16');
   if(free.length>350||free.some(x=>x>=N)||edges.length%2||edges.some(x=>x>=N)||edges.length>2300||candidateFacePairs.length%2||candidateFacePairs.some(x=>x>=faces.length/3)||candidateFacePairs.length>4000)throw Error('mature rear calibration bounds');
   const rest=new Float64Array(edges.length/2);for(let i=0;i<rest.length;i++){const a=3*edges[2*i],b=3*edges[2*i+1];rest[i]=Math.hypot(local[b]-local[a],local[b+1]-local[a+1],local[b+2]-local[a+2]);if(rest[i]<1e-6)throw Error('degenerate material edge');}
   return{free,edges,rest,candidateFacePairs};
  });
  const route={...c.route,deckDigest:digest,chartDigest:sha,shoeLocal:c.route.shoeLocal.map(x=>{const a=decode(x,'f32'),v=[];if(a.length%3||a.length<900||a.length>2500)throw Error('shoe chart');for(let i=0;i<a.length;i+=3)v.push(Array.from(a.subarray(i,i+3)));return v;})};
  route.toeReach=Math.max(...route.shoeLocal[1].map(x=>rotateVector(route.startFootQ[1],x)[2]));
  for(const root of route.skirtRoots){if(asset.nodes[root.node]?.name!==root.name||Math.abs(root.angle)>.8)return null;const st=[root.node],desc=[];while(st.length){const i=st.pop();desc.push(i);st.push(...asset.nodes[i].children);}root.desc=desc;}
  const solver=createRearPressureSolver({vertexCount:N,sourceRestLocal:local,shapeLocal:shapes,pressureKnots:knots,sourceFaces:faces,segments});
  const positions=new Float32Array(src.pos),normals=new Float32Array(src.nrm),transport=normalTransport(src,positions,normals,src.idx);
  const resting=Object.freeze({valid:true,active:false,restored:true,pressureMm:0}),unchangedRest=Object.freeze({changed:false,receipt:resting});
  let active=false,lastPlane=null,lastReceipt=null,solves=0,restores=0,cacheHits=0,sourceScans=0;
  const rear={source:src,owner:c.node,profile:c.profile,sourceSha256:digest,chartSha256:sha,positions,normals,
   stats:()=>({bound:true,active,solves,restores,cacheHits,sourceScans}),
   sample(matrix,allowed){
    if(!finiteArray(matrix,16))return {changed:false,receipt:{valid:false,active:false,reason:'invalid source matrix'}};
    // Walking, reading, sleeping and standing do not lease this garment.
    // Restore once on exit, without scanning even one fabric vertex afterward.
    if(!allowed){
      if(!active)return unchangedRest;
      positions.set(src.pos);normals.set(src.nrm);restores++;active=false;lastPlane=null;lastReceipt=resting;
      return {changed:true,receipt:resting};
    }
    const plane=[matrix[1],matrix[5],matrix[9],matrix[13]];
    // Only the actual gravity plane (not camera/head/face time) affects the
    // reviewed local constraint solve. At a held contact the same plane is exact.
    if(active&&lastPlane&&plane.every((x,i)=>x===lastPlane[i])){
      cacheHits++;return{changed:false,receipt:lastReceipt};
    }
    sourceScans++;let min=Infinity;for(let i=0;i<src.pos.length;i+=3)min=Math.min(min,matrix[1]*src.pos[i]+matrix[5]*src.pos[i+1]+matrix[9]*src.pos[i+2]+matrix[13]);
    const pressure=Math.max(0,.002-min);
    if(pressure<=0){const changed=active;if(changed){positions.set(src.pos);normals.set(src.nrm);restores++;}active=false;lastPlane=null;
     lastReceipt={valid:true,active:false,restored:true,pressureMm:0,minYmm:min*1000};return{changed,receipt:lastReceipt};}
    if(pressure>knots.at(-1)+.00001)return{changed:false,receipt:{valid:false,active:false,reason:'mature floor pressure outside reviewed source range'}};
    solves++;const sol=solver.solve(pressure,plane.slice(0,3),plane[3]);
    let low=Infinity;for(let i=0;i<map.length;i++){const a=3*map[i],b=3*i;positions[b]=sol.q[a];positions[b+1]=sol.q[a+1];positions[b+2]=sol.q[a+2];low=Math.min(low,plane[0]*positions[b]+plane[1]*positions[b+1]+plane[2]*positions[b+2]+plane[3]);}
    transport();active=true;lastPlane=plane;lastReceipt={valid:low>=.0019,active:true,restored:false,pressureMm:pressure*1000,minYmm:low*1000,iterations:sol.iterations};
    return{changed:true,receipt:lastReceipt};
   }};
  return{route,rear,sourceSha256:digest,chartSha256:sha};
 }catch{return null;}
}
