// Extract an advected material coordinate from each original leaf's actual front/back profile.
// Returning null keeps the rigid-body control path for unfamiliar assets.
const unit=x=>Math.max(0,Math.min(1,x));
function legacyBoundStations(primitive,skin,leaves,axis,mid,span){
 const {pos,joints,weights}=primitive,n=pos.length/3,count=17;
 const sides=[[],[]];
 for(let i=0;i<n;i++){
   const x=pos[3*i],z=pos[3*i+2],l=x<mid?0:1,a=Math.abs(x-mid)/span[l];
   if(a<.23||axis[i]<.65)continue;
   let sum=0,lw=0;for(let j=4*i;j<4*i+4;j++){sum+=weights[j];if(skin.joints[joints[j]]===leaves[l])lw+=weights[j];}
   if(sum>0&&lw/sum>=.3)sides[l].push([a,z]);
 }
 const stations=sides.map(cloud=>{
  const raw=Array.from({length:count},(_,k)=>{const u=k/(count-1),v=cloud.filter(([x])=>Math.abs(x-u)<.048).map(p=>p[1]).sort((a,b)=>a-b);
   if(v.length<14)return null;const lo=v[Math.floor(.01*(v.length-1))],hi=v[Math.ceil(.99*(v.length-1))];return hi-lo>.018?[lo,hi]:null;
  });
  const valid=raw.map((v,k)=>v?k:-1).filter(k=>k>=0);if(valid.length<5)return null;
  const filled=raw.map((v,k)=>v??raw[valid.reduce((a,b)=>Math.abs(k-a)<Math.abs(k-b)?a:b)]);
  return filled.map((v,k)=>v.map((q,j)=>.2*filled[Math.max(0,k-1)][j]+.6*q+.2*filled[Math.min(count-1,k+1)][j]));
 });

 return stations;
}

// Intersect the original caudal surface, including material blended to the distal shaft. Bone weights alone truncate the underside.
function fullSurfaceStations(primitive,mid,span,count){
 const pos=primitive.pos, ix=primitive.idx;if(!ix?.length)return [null,null];
 const N=count-1,first=Math.ceil(.31*N),ranges=Array.from({length:2},()=>Array.from({length:count},()=>[Infinity,-Infinity]));
 // One face is visited only at stations within its x bounds. Original poses, weights and UV are unaffected.
 for(let j=0;j+2<ix.length;j+=3){
  const i0=3*ix[j],i1=3*ix[j+1],i2=3*ix[j+2], x0=pos[i0],x1=pos[i1],x2=pos[i2];
  const lo=Math.min(x0,x1,x2),hi=Math.max(x0,x1,x2);
  if(hi===lo)continue;
  const vertices=[i0,i1,i2];
  for(let side=0;side<2;side++){
   const sign=side?1:-1, step=span[side]/N, origin=mid;
   const t0=sign*(lo-origin)/step,t1=sign*(hi-origin)/step;
   const begin=Math.max(first,Math.ceil(Math.min(t0,t1)-1e-6)),end=Math.min(N,Math.floor(Math.max(t0,t1)+1e-6));
   for(let k=begin;k<=end;k++){
    const cut=origin+sign*k*step, pair=ranges[side][k];
    for(let e=0;e<3;e++){const a=vertices[e],b=vertices[(e+1)%3],dx=pos[b]-pos[a];if(Math.abs(dx)<1e-9)continue;
     const u=(cut-pos[a])/dx;if(u<-.00001||u>1.00001)continue;const z=pos[a+2]+unit(u)*(pos[b+2]-pos[a+2]);pair[0]=Math.min(pair[0],z);pair[1]=Math.max(pair[1],z);
    }
   }
  }
 }
 return ranges.map(row=>{
  const valid=[];for(let k=first;k<=N;k++)if(Number.isFinite(row[k][0])&&row[k][1]>=row[k][0])valid.push(k);
  if(valid.length< N-first-1)return null;
  const extend=k=>row[valid.reduce((a,b)=>Math.abs(k-a)<Math.abs(k-b)?a:b)];
  return row.map((p,k)=>{
   const q=valid.includes(k)?p:extend(k),centre=(q[0]+q[1])*.5,half=Math.max(.0005,(q[1]-q[0])*.5);
   return [centre-half,centre+half];
  });
 });
}
export function measureLeafSections(primitive,skin,leaves,axis,mid,span,{version=2}={}){
 const {pos}=primitive,n=pos.length/3,count=17;
 if(version!==1&&version!==2)throw Error('Unknown leaf section definition');
 const stations=version===1?legacyBoundStations(primitive,skin,leaves,axis,mid,span):fullSurfaceStations(primitive,mid,span,count);
 if(stations.some(v=>!v))return null;
 const typical=stations.map(seq=>{const widths=seq.slice(5,14).map(s=>s[1]-s[0]).sort((a,b)=>a-b);return widths[Math.floor(widths.length/2)];});
 const basis=new Float32Array(n),material=new Float32Array(n);
 for(let i=0;i<n;i++){
  const x=pos[i*3],z=pos[i*3+2],l=x<mid?0:1, t=unit(Math.abs(x-mid)/span[l])*(count-1),k=Math.min(count-2,Math.floor(t)),s=t-k;
  const curve=stations[l],lo=curve[k][0]*(1-s)+curve[k+1][0]*s,hi=curve[k][1]*(1-s)+curve[k+1][1]*s;
  const c=unit((z-lo)/(hi-lo));material[i]=c;
  // Both free margins can move with the whole leaf but not with this camber component.
  // The local width tapers the arc at a narrow tip. Displace both sides of the thick surface together.
  basis[i]=4*c*(1-c)*(1+.24*(c-.5))*Math.min(1.15,(hi-lo)/typical[l]);
 }
 return {basis,material,stations,typical};
}

// Area-weighted tangential gradient of a scalar defined on a triangle mesh.
// One-time mesh preparation; no per-frame scan or topology-dependent guesses.
export function surfaceScalarGradient(pos,indices,scalar){
  if(!pos||pos.length%3||scalar?.length!==pos.length/3)throw TypeError('invalid position/scalar arrays');
  const count=scalar.length,acc=new Float64Array(pos.length),mass=new Float64Array(count);
  const n=indices?.length??count;
  for(let j=0;j+2<n;j+=3){
    const i0=indices?indices[j]:j,i1=indices?indices[j+1]:j+1,i2=indices?indices[j+2]:j+2;
    if(i0>=count||i1>=count||i2>=count)throw RangeError('triangle index out of range');
    const a=3*i0,b=3*i1,c=3*i2;
    const ux=pos[b]-pos[a],uy=pos[b+1]-pos[a+1],uz=pos[b+2]-pos[a+2];
    const vx=pos[c]-pos[a],vy=pos[c+1]-pos[a+1],vz=pos[c+2]-pos[a+2];
    const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    const area=Math.hypot(nx,ny,nz),du=scalar[i1]-scalar[i0],dv=scalar[i2]-scalar[i0];
    if(!(area>1e-10)||!Number.isFinite(du)||!Number.isFinite(dv))continue;
    // dual basis: cross(e2,n)/|n|², cross(n,e1)/|n|².
    // Multiply by triangle area now to accumulate its contribution.
    const x=(du*(vy*nz-vz*ny)+dv*(ny*uz-nz*uy))/area;
    const y=(du*(vz*nx-vx*nz)+dv*(nz*ux-nx*uz))/area;
    const z=(du*(vx*ny-vy*nx)+dv*(nx*uy-ny*ux))/area;
    for(const i of [i0,i1,i2]){const k=3*i;acc[k]+=x;acc[k+1]+=y;acc[k+2]+=z;mass[i]+=area;}
  }
  const out=new Float32Array(pos.length);
  for(let i=0;i<count;i++)if(mass[i]>0){const k=3*i;out[k]=acc[k]/mass[i];out[k+1]=acc[k+1]/mass[i];out[k+2]=acc[k+2]/mass[i];}
  return out;
}
