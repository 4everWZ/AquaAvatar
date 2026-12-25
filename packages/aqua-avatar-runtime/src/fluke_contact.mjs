// Sphere contact against the two imported whale flukes in model coordinates (metres).
// The cheap broad phase bounds the convex hull of every influencing joint; the narrow
// phase tests actual posed triangles. A screen-space overlap or joint pivot is insufficient.
const isFluke = /^(?:Q fluke[.]|Aqua_fluke[.]|tail_fluke_)/i;
const box = () => [Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
function extend(b,x,y,z){
  b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.min(b[2],z);
  b[3]=Math.max(b[3],x);b[4]=Math.max(b[4],y);b[5]=Math.max(b[5],z);
}
function boundsNear(b,p,r){
  let d=0;for(let k=0;k<3;k++){const e=Math.max(0,b[k]-p[k],p[k]-b[k+3]);d+=e*e;}return d<=r*r;
}
function boneLocalBounds(b,m,out){
  const x=(b[0]+b[3])*.5,y=(b[1]+b[4])*.5,z=(b[2]+b[5])*.5;
  const hx=(b[3]-b[0])*.5,hy=(b[4]-b[1])*.5,hz=(b[5]-b[2])*.5;
  for(let k=0;k<3;k++){
    const v=m[k]*x+m[4+k]*y+m[8+k]*z+m[12+k];
    const h=Math.abs(m[k])*hx+Math.abs(m[4+k])*hy+Math.abs(m[8+k])*hz;
    out[k]=Math.min(out[k],v-h);out[k+3]=Math.max(out[k+3],v+h);
  }
}
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sum=(a,b,t)=>[a[0]+t*b[0],a[1]+t*b[1],a[2]+t*b[2]];
const distance2=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
function edgePoint(p,a,b){
  const e=sub(b,a),l=dot(e,e);return sum(a,e,l?Math.max(0,Math.min(1,dot(sub(p,a),e)/l)):0);
}
// Orthogonal projection inside the face; points outside or on a collapsed face
// resolve against its three closed segments.
export function nearestTrianglePoint(p,a,b,c){
  const u=sub(b,a),v=sub(c,a),w=sub(p,a),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),wu=dot(w,u),wv=dot(w,v);
  const den=uu*vv-uv*uv;
  if(den>Number.EPSILON*uu*vv*8){
    const j=(vv*wu-uv*wv)/den,k=(uu*wv-uv*wu)/den;
    if(j>=0&&k>=0&&j+k<=1)return sum(sum(a,u,j),v,k);
  }
  const ab=edgePoint(p,a,b),bc=edgePoint(p,b,c),ca=edgePoint(p,c,a);
  const db=distance2(p,bc),da=distance2(p,ca),d=distance2(p,ab);
  return d<=db&&d<=da?ab:db<=da?bc:ca;
}

export function barycentricPoint(p,a,b,c){
  const u=sub(b,a),v=sub(c,a),w=sub(p,a),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),d=uu*vv-uv*uv;
  if(!(d>Number.EPSILON*uu*vv*8))return null;
  const q=(vv*dot(w,u)-uv*dot(w,v))/d,r=(uu*dot(w,v)-uv*dot(w,u))/d;
  return [1-q-r,q,r];
}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function rayTriangle(o,d,a,b,c){
  const e1=sub(b,a),e2=sub(c,a),p=cross(d,e2),det=dot(e1,p);
  if(Math.abs(det)<1e-12)return null;
  const inv=1/det,t=sub(o,a),u=dot(t,p)*inv;if(u<0||u>1)return null;
  const q=cross(t,e1),v=dot(d,q)*inv;if(v<0||u+v>1)return null;
  const distance=dot(e2,q)*inv;return distance>0?{distance,barycentric:[1-u-v,u,v]}:null;
}
function rayBox(b,o,d,pad,best){
  let lo=0,hi=best;
  for(let k=0;k<3;k++){
    if(Math.abs(d[k])<1e-12){if(o[k]<b[k]-pad||o[k]>b[k+3]+pad)return false;continue;}
    let a=(b[k]-pad-o[k])/d[k],z=(b[k+3]+pad-o[k])/d[k];if(a>z)[a,z]=[z,a];
    lo=Math.max(lo,a);hi=Math.min(hi,z);if(lo>hi)return false;
  }return hi>=0;
}
export function createFlukeProbe(asset,{tailMesh=null,tailPrimitive=0}={}){
  const skin=asset.skins[0], groups=[],blocks=[];
  if(!skin)return null;
  const flags=skin.joints.map(node=>{
    for(let n=node;n>=0&&asset.nodes[n];n=asset.nodes[n].parent)if(isFluke.test(asset.nodes[n].name))return true;
    return false;
  });
  let ntri=0;
  for(let mi=0;mi<asset.meshes.length;mi++)for(const [pi,p] of asset.meshes[mi].primitives.entries()){
    const full=tailMesh!==null&&mi===tailMesh&&pi===tailPrimitive;if(tailMesh!==null&&!full)continue;
    if(!p.joints||!p.weights||!p.pos)continue;
    const nv=p.pos.length/3,indices=p.idx,ni=indices?.length??nv;
    // Most clothing, face and hair primitives contain no fluke joint. A cheap
    // pass over joint indices can exclude them without scanning weights or allocating.
    if(!full){
      let hasFluke=false;for(let j=0;j<p.joints.length;j++)if(flags[p.joints[j]]){hasFluke=true;break;}
      if(!hasFluke)continue;
    }
    const eligible=new Uint8Array(nv);let eligibleCount=0;
    for(let i=0;i<nv;i++){
      let fluke=0,all=0;
      for(let j=4*i;j<4*i+4;j++){const w=p.weights[j];if(w>0){all+=w;if(flags[p.joints[j]])fluke+=w;}}
      eligible[i]=+(all>0&&fluke/all>=.5);eligibleCount+=eligible[i];
    }
    if(!full&&!eligibleCount)continue;
    // Reject unsupported deformers explicitly rather than emitting a false physical hit.
    if(p.targets?.some(t=>t.posDelta?.some((v,i)=>eligible[Math.floor(i/3)]&&v!==0)))return null;
    // Keep only four packed influences per potentially referenced vertex. Source vertex
    // order and arithmetic are unchanged; a zero slot is not part of any accepted face.
    const cap=full?nv:eligibleCount,slots=new Uint32Array(nv),bones=new Uint32Array(4*cap),
      values=new Float64Array(16*cap),positions=new Float64Array(3*nv),stamps=new Uint32Array(nv);
    const data={mi,pi,slots,bones,values,positions,stamps,eligible};blocks.push(data);
    // A vertex shared by adjacent triangles extends their group bounds only once.
    // Bone ids and vertex slots are 1-based in the tables; zero means absent.
    const seen=new Uint32Array(nv);let used=0,group,groupId=0;
    function extendVertex(i){
      if(seen[i]===groupId)return;seen[i]=groupId;
      let slot=slots[i],b;
      if(!slot){
        slots[i]=slot=++used;b=4*(slot-1);
        const x=p.pos[3*i],y=p.pos[3*i+1],z=p.pos[3*i+2],first=4*i;
        let total=0;for(let j=first;j<first+4;j++)if(p.weights[j]>0)total+=p.weights[j];
        for(let j=first;j<first+4;j++){
          const w=p.weights[j]/total;if(!(w>0))continue;
          const k=p.joints[j],m=skin.ibms[k];if(!m)throw Error('missing inverse bind for a whale fluke');
          const off=4*b;bones[b++]=skin.joints[k]+1;
          values[off]=m[0]*x+m[4]*y+m[8]*z+m[12];values[off+1]=m[1]*x+m[5]*y+m[9]*z+m[13];
          values[off+2]=m[2]*x+m[6]*y+m[10]*z+m[14];values[off+3]=w;
        }
      }
      const first=4*(slot-1);for(b=first;b<first+4&&bones[b];b++){
        const node=bones[b]-1;let bound=group.local.get(node);if(!bound){bound=box();group.local.set(node,bound);}
        const j=4*b;extend(bound,values[j],values[j+1],values[j+2]);
      }
    }
    for(let i=0;i+2<ni;i+=3){
      const a=indices?indices[i]:i,b=indices?indices[i+1]:i+1,c=indices?indices[i+2]:i+2;
      const leaf=Boolean(eligible[a]&&eligible[b]&&eligible[c]);
      if(!full&&!leaf)continue;
      if(!group||group.triangles.length===64){
        group={data,triangles:[],local:new Map(),bounds:box(),stamp:0};groups.push(group);groupId++;
      }
      group.triangles.push([a,b,c,i/3,leaf]);if(leaf)ntri++;
      extendVertex(a);extendVertex(b);extendVertex(c);
    }
  }
  if(!ntri)return null;
  let current=null, elastic=null, stamp=0;
  function skinVertex(data,i){
    const offset=3*i, p=data.positions;
    if(data.stamps[i]!==stamp){
      let x=0,y=0,z=0;
      const at=4*(data.slots[i]-1);for(let k=at;k<at+4&&data.bones[k];k++){
        const j=4*k,a=data.values[j],b=data.values[j+1],c=data.values[j+2],w=data.values[j+3];
        const m=current[data.bones[k]-1];x+=w*(m[0]*a+m[4]*b+m[8]*c+m[12]);y+=w*(m[1]*a+m[5]*b+m[9]*c+m[13]);z+=w*(m[2]*a+m[6]*b+m[10]*c+m[14]);
      }
      const v=elastic?elastic.warpVertex(data.mi,data.pi,i,[x,y,z]):[x,y,z];
      p[offset]=v[0];p[offset+1]=v[1];p[offset+2]=v[2];data.stamps[i]=stamp;
    }
    return p.subarray(offset,offset+3);
  }
  function pose(world,profile){
    if(current!==world||elastic!==profile){
      current=world;elastic=profile;stamp=(stamp+1)>>>0;
      if(!stamp){for(const b of blocks)b.stamps.fill(0);for(const g of groups)g.stamp=0;stamp=1;}
    }
  }
  // Read once at release. Never attach a free toy to a moving lobe afterwards.
  function outside(world,side,profile=null){
    if(!Array.isArray(world)||!(side===-1||side===1))return null;pose(world,profile);
    let extent=-Infinity,best=null;
    for(const d of blocks)for(let i=0;i<d.slots.length;i++)if(d.slots[i]&&d.eligible[i]){
      const p=skinVertex(d,i),value=p[0]*side;if(value>extent){extent=value;best=p;}
    }
    return best?Array.from(best):null;
  }
  function detail(g,a,b,c,triangle,p,bary=null){
    const vertices=[a,b,c].map(i=>Array.from(skinVertex(g.data,i)));
    const n=cross(sub(vertices[1],vertices[0]),sub(vertices[2],vertices[0])),len=Math.hypot(...n);
    const barycentric=bary??barycentricPoint(p,...vertices);
    if(!barycentric||!(len>1e-12))return null;
    return {mesh:g.data.mi,primitive:g.data.pi,triangle,indices:[a,b,c],point:Array.from(p),vertices,barycentric,normal:n.map(v=>v/len)};
  }
  function bounds(g){
    if(g.stamp!==stamp){const b=box();for(const [bone,r] of g.local)boneLocalBounds(r,current[bone],b);g.bounds=b;g.stamp=stamp;}
    return g.bounds;
  }
  function ray(world,origin,direction,profile=null){
    if(!Array.isArray(world)||!origin?.every(Number.isFinite)||!direction?.every(Number.isFinite))return null;
    const len=Math.hypot(...direction);if(!(len>1e-6))return null;
    const d=direction.map(x=>x/len);pose(world,profile);
    let best=null,distance=Infinity,bestLeaf=false;
    for(const g of groups){
      if(!rayBox(bounds(g),origin,d,elastic?.magnitude??0,distance))continue;
      for(const [a,b,c,tri,leaf] of g.triangles){
        const v=[a,b,c].map(i=>skinVertex(g.data,i)),hit=rayTriangle(origin,d,...v);
        if(!hit||hit.distance>=distance)continue;
        const p=sum(origin,d,hit.distance),result=detail(g,a,b,c,tri,p,hit.barycentric);
        if(!result)continue;
        // The live GLB's tail skin is front-face culled unless material is
        // explicitly double-sided. Do not pick an invisible reverse wall.
        const mat=asset.materials?.[asset.meshes[g.data.mi].primitives[g.data.pi].mat];
        if(!mat?.doubleSided&&dot(result.normal,d)>=0)continue;
        distance=hit.distance;best=result;bestLeaf=leaf;
      }
    }return bestLeaf?best:null;
  }
  function query(world,center,radius,profile=null){
    if(!Array.isArray(world)||center?.length!==3||!center.every(Number.isFinite)||!(radius>0&&Number.isFinite(radius)))return null;
    pose(world,profile);
    for(const g of groups){
      if(g.stamp!==stamp){
        const bounds=box();for(const [bone,b] of g.local)boneLocalBounds(b,current[bone],bounds);
        g.bounds=bounds;g.stamp=stamp;
      }
      if(!boundsNear(g.bounds,center,radius+(elastic?.magnitude??0)+1e-8))continue;
      for(const [a,b,c,triangle,leaf] of g.triangles){
        if(!leaf)continue;
        const witness=nearestTrianglePoint(center,skinVertex(g.data,a),skinVertex(g.data,b),skinVertex(g.data,c));
        if(distance2(center,witness)<=radius*radius){const hit=detail(g,a,b,c,triangle,witness);if(hit)return hit;}
      }
    }
    return null;
  }
  return {query,outside,ray,triangles:ntri};
}
