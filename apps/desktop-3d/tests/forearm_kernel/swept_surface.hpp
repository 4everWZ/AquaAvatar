// Included by certificate.cpp after its fixed certificate/model and frame evaluator.
// All moving vertices follow straight segments between two exact, morphed and
// skinned endpoint surfaces. Each intermediate triangle is a convex combination
// of its six endpoint vertices. A separating plane for that enclosing hull is
// a proof of clearance; ambiguous hulls are bisected, never accepted by sampling.
enum class SweepProof { clear, blocked, unknown };
using Triangle = array<P,3>;

P lerp(P a,P b){return {(a[0]+b[0])*.5,(a[1]+b[1])*.5,(a[2]+b[2])*.5};}
P cross3(P a,P b){return {a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]};}

// Reuse the certificate's same affine bounds and morph extents. A common
// separating axis of the union of endpoint intervals bounds every vertex
// segment. Two individual endpoint "outside" answers are not interchangeable.
pair<double,double> parentInterval(const Parent&p,const vector<M>&w,int k,double extent){
 double mn=INFINITY,mx=-INFINITY;
 for(const auto&b:p.b){
  const auto&m=w[b.j];double a=m[k+12],z=a;
  for(int j=0;j<3;j++){double v=m[k+4*j]*b.a[j],q=m[k+4*j]*b.a[3+j];a+=min(v,q);z+=max(v,q);}
  mn=min(mn,a);mx=max(mx,z);
 }
 return {mn-extent,mx+extent};
}
pair<double,double> blockInterval(const Block&b,const vector<M>&w,int k,double extent){
 double a=0,z=0;
 for(const auto&t:b.b){
  const auto&m=w[t.j];
  for(int j=0;j<4;j++){double v=m[k+4*j]*t.a[j],q=m[k+4*j]*t.a[4+j];a+=min(v,q);z+=max(v,q);}
 }
 return {a-extent,z+extent};
}
template<class Shape,class Interval>
bool sweptOutside(const Shape&s,const vector<M>&a,const vector<M>&b,const P&ea,const P&eb,const P&lo,const P&hi,Interval bound){
 for(int k=0;k<3;k++){
  auto A=bound(s,a,k,ea[k]),B=bound(s,b,k,eb[k]);
  if(min(A.first,B.first)>hi[k]+eps||max(A.second,B.second)<lo[k]-eps)return true;
 }
 return false;
}

bool sweptVertexHits(P a,P b,const P&lo,const P&hi){
 double enter=0,leave=1;
 for(int k=0;k<3;k++){
  double d=b[k]-a[k],l=lo[k]-eps,h=hi[k]+eps;
  if(d==0){if(a[k]<l||a[k]>h)return false;continue;}
  double r=(l-a[k])/d,s=(h-a[k])/d;
  if(r>s)swap(r,s);
  enter=max(enter,r);leave=min(leave,s);
  if(enter>leave)return false;
 }
 return true;
}

bool hullSeparatedOn(const array<P,6>&points,P axis,const P&center,const P&half){
 double ll=sqrt(dot(axis,axis));
 if(!isfinite(ll)||ll<1e-12)return false;
 for(auto&v:axis)v/=ll;
 double radius=0;for(int k=0;k<3;k++)radius+=abs(axis[k])*(half[k]+eps);
 double low=INFINITY,high=-INFINITY;
 for(auto&v:points){double d=dot(sub(v,center),axis);low=min(low,d);high=max(high,d);}
 return low>radius||high<-radius;
}
bool hullSeparated(const Triangle&a,const Triangle&b,const P&lo,const P&hi){
 array<P,6> points={a[0],a[1],a[2],b[0],b[1],b[2]};
 for(int k=0;k<3;k++){
  double mn=INFINITY,mx=-INFINITY;
  for(const auto&v:points){mn=min(mn,v[k]);mx=max(mx,v[k]);}
  if(mn>hi[k]+eps||mx<lo[k]-eps)return true;
 }
 P center=lerp(lo,hi),half=sub(hi,center);
 // Every candidate separating axis is tested against all six vertices.
 // Endpoint triangle normals first, then all possible hull-edge x box-edge
 // axes, then all possible hull-face normals (including degenerate faces).
 for(int k:{0,3}){
  P n=cross3(sub(points[k+1],points[k]),sub(points[k+2],points[k]));
  if(hullSeparatedOn(points,n,center,half))return true;
 }
 for(int i=0;i<6;i++)for(int j=i+1;j<6;j++){
  P d=sub(points[j],points[i]);
  for(P basis:{P{1,0,0},P{0,1,0},P{0,0,1}})
   if(hullSeparatedOn(points,cross3(d,basis),center,half))return true;
 }
 for(int i=0;i<6;i++)for(int j=i+1;j<6;j++)for(int k=j+1;k<6;k++)
  if(hullSeparatedOn(points,cross3(sub(points[j],points[i]),sub(points[k],points[i])),center,half))return true;
 return false;
}
SweepProof sweptTriangle(const Triangle&a,const Triangle&b,const P&lo,const P&hi,C::time_point start,double budget,unsigned depth=0){
 if(ms(start)>budget)return SweepProof::unknown;
 if(hullSeparated(a,b,lo,hi))return SweepProof::clear;
 // Explicit actual-time intersections can distinguish blocked from an
 // unresolved hull. Endpoints are tested once at entry; subsequent midpoints
 // are exact boundaries of the child subintervals.
 if(depth==0&&(tri(a[0],a[1],a[2],lo,hi)||tri(b[0],b[1],b[2],lo,hi)))return SweepProof::blocked;
 Triangle mid={lerp(a[0],b[0]),lerp(a[1],b[1]),lerp(a[2],b[2])};
 if(tri(mid[0],mid[1],mid[2],lo,hi))return SweepProof::blocked;
 if(depth>=7)return SweepProof::unknown;
 const auto left=sweptTriangle(a,mid,lo,hi,start,budget,depth+1);
 if(left!=SweepProof::clear)return left;
 return sweptTriangle(mid,b,lo,hi,start,budget,depth+1);
}

Result evaluateSwept(Model&m,const vector<M>&a,const vector<M>&b,const P&lo,const P&hi,
 const vector<InputWeight>&A,const vector<InputWeight>&B,uint32_t mesh,uint32_t frame,double budget){
 auto start=C::now();Result r;
 auto done=[&](int ph,const char*why){r.elapsed=ms(start);r.phase=r.elapsed>budget?0:ph;r.mask=r.phase==1?3:0;r.reason=r.elapsed>budget?"budget":why;return r;};
 if(mesh!=m.epoch||frame<=m.lastFrame||A.size()!=m.parents.size()||B.size()!=m.parents.size()||a.size()!=m.N||b.size()!=m.N)return done(0,"sweep-identity");
 m.lastFrame=frame;
 // Wire parser already checks matrices, prism and all weight values. The
 // renderer's effective uploads cannot regress or disagree at one generation.
 for(unsigned i=0;i<m.parents.size();i++){
  const auto&p=m.parents[i];const auto&x=A[i];const auto&y=B[i];
  if(x.generation<p.generation||y.generation<x.generation||
     x.w.size()!=p.d.size()||y.w.size()!=p.d.size()||
     (x.generation==p.generation&&x.w!=p.effective)||
     (x.generation==y.generation&&x.w!=y.w))return done(0,"sweep-weight-generation");
 }
 vector<M>pa(m.J+m.N),pb(m.J+m.N);
 for(unsigned j=0;j<m.J;j++){pa[j]=mul(a[m.jointNodes[j]],m.ibm[j]);pb[j]=mul(b[m.jointNodes[j]],m.ibm[j]);}
 for(unsigned j=0;j<m.N;j++){pa[m.J+j]=a[j];pb[m.J+j]=b[j];}
 vector<P>vx,vy;
 vector<F>startPositions;
 for(unsigned k=0;k<m.parents.size();k++){
  if(ms(start)>budget)return done(0,"budget");
  auto&p=m.parents[k];const auto&g0=A[k];const auto&g1=B[k];
  // Advance the same source-order Float32 morph cache through both actual
  // endpoint upload generations. Retain start positions only when needed.
  if(g0.generation!=p.generation){applyWeights(p,g0);r.updates++;}
  P e0=extentWorld(p,pa);
  const bool different=g1.generation!=g0.generation;
  if(different){startPositions=p.current;applyWeights(p,g1);r.updates++;}
  const auto&old=different?startPositions:p.current;P e1=extentWorld(p,pb);
  if(sweptOutside(p,a,b,e0,e1,lo,hi,parentInterval))continue;
  unsigned blockNo=0;
  for(const auto&block:p.blocks){
   if((blockNo++&15)==0&&ms(start)>budget)return done(0,"budget");
   if(sweptOutside(block,a,b,e0,e1,lo,hi,blockInterval))continue;
   r.blocks++;vx.resize(block.used.size());vy.resize(block.used.size());
   for(unsigned i=0;i<block.used.size();i++){
    if((i&127)==0&&ms(start)>budget)return done(0,"budget");
    unsigned j=block.used[i];vx[i]=skAt(p,old,j,pa);vy[i]=sk(p,j,pb);r.verts++;
    if(sweptVertexHits(vx[i],vy[i],lo,hi))return done(2,"swept-vertex");
   }
   for(unsigned i=0;i<block.f.size();i+=3){
    if((i&127)==0&&ms(start)>budget)return done(0,"budget");
    unsigned x=block.f[i],y=block.f[i+1],z=block.f[i+2];r.faces++;
    auto proof=sweptTriangle({vx[x],vx[y],vx[z]},{vy[x],vy[y],vy[z]},lo,hi,start,budget);
    if(proof==SweepProof::blocked)return done(2,"swept-triangle");
    if(proof==SweepProof::unknown)return done(0,"sweep-unresolved");
   }
  }
 }
 // Keep the candidate's existing measured foot and support-band witness;
 // a swept clear is geometrical safety, not a new contact declaration.
 if(!readWitness(m,b,pb,lo,hi,r))return done(0,"invalid-axis");
 return done(1,"clear");
}
