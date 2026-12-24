// Pure, bounded source-local sheet projection. No IO, WebGL, external
// dependencies, time history, global cloth or body edits. Three true
// pressure keys and per-segment actual source adjacency only.
export function createRearPressureSolver(data) {
  const N=data.vertexCount,N3=N*3,src=Float64Array.from(data.sourceRestLocal),shape=Float64Array.from(data.shapeLocal),knots=Float64Array.from(data.pressureKnots),F=Int32Array.from(data.sourceFaces);
  if(src.length!==N3||shape.length!==4*N3||knots.length!==4)throw Error('source calibration mismatch');
  const centers=new Float64Array(F.length);
  for(let j=0;j<F.length;j+=3)for(let k=0;k<3;k++)centers[j+k]=(src[F[j]*3+k]+src[F[j+1]*3+k]+src[F[j+2]*3+k])/3;
  const regions=data.segments.map(s=>{
    const free=Uint8Array.from({length:N},()=>0),active=Int32Array.from(s.free);
    for(const i of active)free[i]=1;
    return {active,free,edges:Int32Array.from(s.edges),rest:Float64Array.from(s.rest),pairs:Int32Array.from(s.candidateFacePairs)};
  });
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const vec=(q,i)=>[q[i*3],q[i*3+1],q[i*3+2]];
  const tri=(q,i)=>[vec(q,F[3*i]),vec(q,F[3*i+1]),vec(q,F[3*i+2])];
  const edge=(A,i)=>sub(A[(i+1)%3],A[i]);
  function contact(q,i,j,free) {
    const a0=F[3*i]*3,a1=F[3*i+1]*3,a2=F[3*i+2]*3,b0=F[3*j]*3,b1=F[3*j+1]*3,b2=F[3*j+2]*3;
    // No expensive triangle narrowphase unless current AABBs intersect.
    for(let k=0;k<3;k++)if(Math.max(q[a0+k],q[a1+k],q[a2+k])<Math.min(q[b0+k],q[b1+k],q[b2+k])-1e-8||Math.max(q[b0+k],q[b1+k],q[b2+k])<Math.min(q[a0+k],q[a1+k],q[a2+k])-1e-8)return false;
    const A=tri(q,i),B=tri(q,j),ae=[edge(A,0),edge(A,1),edge(A,2)],be=[edge(B,0),edge(B,1),edge(B,2)],na=cross(ae[0],ae[1]),nb=cross(be[0],be[1]);
    const axes=[na,nb];for(const e of ae)for(const f of be)axes.push(cross(e,f));
    // Include in-plane axes for coplanar triangle separation.
    for(const e of ae)axes.push(cross(na,e));for(const e of be)axes.push(cross(nb,e));
    const srcOrder=[centers[3*i]-centers[3*j],centers[3*i+1]-centers[3*j+1],centers[3*i+2]-centers[3*j+2]];
    const actualOrder=[(A[0][0]+A[1][0]+A[2][0]-B[0][0]-B[1][0]-B[2][0])/3,(A[0][1]+A[1][1]+A[2][1]-B[0][1]-B[1][1]-B[2][1])/3,(A[0][2]+A[1][2]+A[2][2]-B[0][2]-B[1][2]-B[2][2])/3];
    let best=Infinity,nBest=null;
    for(const a of axes){
      const ll=Math.hypot(...a);if(ll<1e-12)continue;const n=a.map(x=>x/ll),pa=A.map(x=>dot(n,x)),pb=B.map(x=>dot(n,x));
      const ga=Math.min(...pa)-Math.max(...pb),gb=Math.min(...pb)-Math.max(...pa);
      if(ga>1e-8||gb>1e-8)return false;
      let order=dot(srcOrder,n);if(Math.abs(order)<.00015)order=dot(actualOrder,n);
      let g=ga;if(order<0){for(let k=0;k<3;k++)n[k]=-n[k];g=gb;}
      const need=.0006-g;if(need<best){best=need;nBest=n;}
    }
    if(!nBest||!(best>0))return false;
    const ia=[F[3*i],F[3*i+1],F[3*i+2]].filter(k=>free[k]),ib=[F[3*j],F[3*j+1],F[3*j+2]].filter(k=>free[k]);
    if(!ia.length&&!ib.length)return false;
    const wa=ia.length&&ib.length?.5:1,wb=ia.length&&ib.length?.5:1;
    for(const v of ia)for(let k=0;k<3;k++)q[v*3+k]+=wa*best*nBest[k];
    for(const v of ib)for(let k=0;k<3;k++)q[v*3+k]-=wb*best*nBest[k];
    return true;
  }
  function edgeProjection(q,s) {
    let count=0;
    for(let i=0;i<s.rest.length;i++){
      const a=s.edges[2*i],b=s.edges[2*i+1],ia=3*a,ib=3*b,L=s.rest[i],dx=q[ib]-q[ia],dy=q[ib+1]-q[ia+1],dz=q[ib+2]-q[ia+2],ll=Math.hypot(dx,dy,dz);
      if(ll>=.75*L&&ll<=1.25*L)continue;
      if(ll<1e-12)continue;
      const target=Math.max(.755*L,Math.min(1.245*L,ll)),gain=(ll-target)/ll,wa=s.free[a]?(s.free[b]?.5:1):0,wb=s.free[b]?(s.free[a]?.5:1):0;
      q[ia]+=dx*gain*wa;q[ia+1]+=dy*gain*wa;q[ia+2]+=dz*gain*wa;q[ib]-=dx*gain*wb;q[ib+1]-=dy*gain*wb;q[ib+2]-=dz*gain*wb;count++;
    }
    return count;
  }
  function floor(q,s,n,off) {
    const l=dot(n,n);if(l<1e-9)throw Error('actual source plane unavailable');let c=0;
    for(const a of s.active){const i=3*a;const y=q[i]*n[0]+q[i+1]*n[1]+q[i+2]*n[2]+off;if(y>=.002-1e-10)continue;
      const f=(.002-y)/l;q[i]+=f*n[0];q[i+1]+=f*n[1];q[i+2]+=f*n[2];c++;}
    return c;
  }
  function solve(p,normal,off) {
    const q=new Float64Array(N3);if(p<=0){q.set(shape.subarray(0,N3));return {q,iterations:0,contacts:0,edgeCorrections:0,planeCorrections:0};}
    let seg=0;while(seg<2&&p>knots[seg+1])seg++;const t=Math.max(0,Math.min(1,(p-knots[seg])/(knots[seg+1]-knots[seg])));
    const a0=seg*N3,b0=(seg+1)*N3;for(let i=0;i<N3;i++)q[i]=shape[a0+i]*(1-t)+shape[b0+i]*t;
    // The three exact material anchors independently passed all constraints.
    if(t<1e-6||t>1-1e-6)return {q,iterations:0,contacts:0,edgeCorrections:0,planeCorrections:0};
    const s=regions[seg];let it=0,ct=0,ec=0,fc=0;
    for(;it<20;it++){
      const e=edgeProjection(q,s);let c=0;let f=floor(q,s,normal,off);
      for(let j=0;j<s.pairs.length;j+=2)if(contact(q,s.pairs[j],s.pairs[j+1],s.free))c++;
      f+=floor(q,s,normal,off);ec+=e;ct+=c;fc+=f;
      if(e===0&&c===0&&f===0){it++;break;}
    }
    return {q,iterations:it,contacts:ct,edgeCorrections:ec,planeCorrections:fc};
  }
  return {solve};
}
