#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <iomanip>
#include <limits>
#include <string>
#include <vector>
#include <windows.h>
#include <psapi.h>
#include <fcntl.h>
#include <io.h>
#include <cstring>
#include <filesystem>
#include <bcrypt.h>
#include <streambuf>
using namespace std;using C=chrono::steady_clock;using P=array<double,3>;using M=array<double,16>;using F=array<float,3>;
double ms(C::time_point a){return chrono::duration<double,milli>(C::now()-a).count();}
template<class T>T rd(istream&f){T x{};f.read((char*)&x,sizeof x);if(!f)throw runtime_error("read");return x;}
template<int N>struct B{uint32_t j;array<double,N>a;};
template<int N>vector<B<N>> rb(istream&f){vector<B<N>>v(rd<uint32_t>(f));for(auto&b:v){b.j=rd<uint32_t>(f);for(auto&x:b.a)x=rd<double>(f);}return v;}
vector<uint32_t> ru(istream&f){vector<uint32_t>a(rd<uint32_t>(f));for(auto&v:a)v=rd<uint32_t>(f);return a;}
struct Influence{uint32_t j;double w;};struct Weights{unsigned n;array<Influence,4>w;};
struct Delta{uint32_t i;F v;}; struct Target{P max;vector<Delta>d;};
struct Block{vector<B<8>>b;vector<uint32_t>used,f;};
struct Parent{vector<B<6>>b;vector<Block>blocks;vector<F>base,current;vector<Weights>w;vector<Target>d;vector<double>effective;vector<uint32_t>joints;uint32_t generation=0;P extent{};};
struct Sample{uint32_t p,v;};struct Arm{array<uint32_t,3>j;vector<Sample>arm,foot,envelope;};
struct Model{unsigned N,J,lastFrame=0,epoch=1;vector<uint32_t>jointNodes;vector<M>ibm;vector<Parent>parents;array<Arm,2>arm;};
vector<Sample> samples(istream&f){vector<Sample>a(rd<uint32_t>(f));for(auto&x:a){x.p=rd<uint32_t>(f);x.v=rd<uint32_t>(f);}return a;}
Model load(istream&f){Model m;m.J=rd<uint32_t>(f);m.N=rd<uint32_t>(f);m.jointNodes.resize(m.J);m.ibm.resize(m.J);for(unsigned j=0;j<m.J;j++){m.jointNodes[j]=rd<uint32_t>(f);for(auto&v:m.ibm[j])v=rd<double>(f);}
m.parents.resize(rd<uint32_t>(f));for(auto&p:m.parents){p.b=rb<6>(f);p.blocks.resize(rd<uint32_t>(f));for(auto&b:p.blocks){b.b=rb<8>(f);b.used=ru(f);b.f=ru(f);}p.base.resize(rd<uint32_t>(f));p.w.resize(p.base.size());for(auto&v:p.base)for(auto&x:v)x=rd<float>(f);for(auto&w:p.w){w.n=rd<uint32_t>(f);if(w.n>4)throw runtime_error("weight count");for(unsigned j=0;j<w.n;j++){w.w[j].j=rd<uint32_t>(f);w.w[j].w=rd<double>(f);p.joints.push_back(w.w[j].j);}}sort(p.joints.begin(),p.joints.end());p.joints.erase(unique(p.joints.begin(),p.joints.end()),p.joints.end());
p.d.resize(rd<uint32_t>(f));for(auto&t:p.d){t.d.resize(rd<uint32_t>(f));for(auto&v:t.max)v=rd<double>(f);for(auto&d:t.d){d.i=rd<uint32_t>(f);for(auto&x:d.v)x=rd<float>(f);}}p.effective.resize(p.d.size());p.current=p.base;}
for(auto&a:m.arm){for(auto&j:a.j)j=rd<uint32_t>(f);a.arm=samples(f);a.foot=samples(f);}return m;}
// Fixed certified Q profiles have the same actual 18-node upper-arm subtree
// on each side (including all finger bones). Collect only referenced source
// vertices with >1% total arm influence, not the old sparse bearing sample.
// These node intervals are verified against the immutable source in the
// private preparation test and checked against the certified arm bindings.
void prepareArmEnvelopes(Model&m){
 if(m.arm[0].j!=array<uint32_t,3>{84,83,82}||m.arm[1].j!=array<uint32_t,3>{103,102,101})throw runtime_error("unsupported Q arm envelope binding");
 for(unsigned k=0;k<m.parents.size();k++){
  const auto&p=m.parents[k];vector<uint8_t> used(p.base.size());for(const auto&b:p.blocks)for(auto i:b.used)used[i]=1;
  for(unsigned i=0;i<used.size();i++)if(used[i]){
   double weights[2]={};const auto&w=p.w[i];
   for(unsigned j=0;j<w.n;j++){const auto&g=w.w[j];uint32_t node=g.j<m.J?m.jointNodes[g.j]:g.j-m.J;
    if(node>=67&&node<=84)weights[0]+=g.w;
    if(node>=86&&node<=103)weights[1]+=g.w;
   }
   for(unsigned s=0;s<2;s++)if(weights[s]>.01)m.arm[s].envelope.push_back({k,i});
  }
 }
 if(m.arm[0].envelope.size()!=18988||m.arm[1].envelope.size()!=19011)throw runtime_error("unsupported Q arm envelope coverage");
}
M mul(const M&a,const M&b){M o{};for(int j=0;j<4;j++)for(int i=0;i<4;i++)for(int k=0;k<4;k++)o[i+4*j]+=a[i+4*k]*b[k+4*j];return o;}
P skAt(const Parent&p,const vector<F>&positions,unsigned i,const vector<M>&pal){P r{};auto&v=positions[i];auto&w=p.w[i];for(unsigned j=0;j<w.n;j++){auto&t=w.w[j];auto&m=pal[t.j];for(int k=0;k<3;k++)r[k]+=(m[k]*v[0]+m[k+4]*v[1]+m[k+8]*v[2]+m[k+12])*t.w;}return r;}
P sk(const Parent&p,unsigned i,const vector<M>&pal){return skAt(p,p.current,i,pal);}
P pos(const M&m){return {m[12],m[13],m[14]};}P sub(P a,P b){return {a[0]-b[0],a[1]-b[1],a[2]-b[2]};}double dot(P a,P b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
// outward margin covers ordinary double and float32 roundoff for this measured model scale
constexpr double eps=2e-6;
P extentWorld(const Parent&p,const vector<M>&pal){P out{};for(auto j:p.joints){auto&m=pal[j];for(int k=0;k<3;k++){double x=0;for(int i=0;i<3;i++)x+=abs(m[k+4*i])*p.extent[i];out[k]=max(out[k],x);}}return out;}
bool parentOutside(const Parent&p,const vector<M>&w,const P&lo,const P&hi,const P&e){for(int k=0;k<3;k++){double mn=INFINITY,mx=-INFINITY;for(auto&b:p.b){auto&m=w[b.j];double a=m[k+12],z=a;for(int j=0;j<3;j++){double v=m[k+4*j]*b.a[j],q=m[k+4*j]*b.a[3+j];a+=min(v,q);z+=max(v,q);}mn=min(mn,a);mx=max(mx,z);}if(mn-e[k]>hi[k]+eps||mx+e[k]<lo[k]-eps)return true;}return false;}
bool blockOutside(const Block&p,const vector<M>&w,const P&lo,const P&hi,const P&e){for(int k=0;k<3;k++){double a=0,z=0;for(auto&b:p.b){auto&m=w[b.j];for(int j=0;j<4;j++){double v=m[k+4*j]*b.a[j],q=m[k+4*j]*b.a[4+j];a+=min(v,q);z+=max(v,q);}}if(a-e[k]>hi[k]+eps||z+e[k]<lo[k]-eps)return true;}return false;}
bool inside(P p,P lo,P hi){for(int k=0;k<3;k++)if(p[k]<lo[k]-eps||p[k]>hi[k]+eps)return false;return true;}
bool tri(P a,P b,P c,const P&lo,const P&hi){for(int k=0;k<3;k++)if(min({a[k],b[k],c[k]})>hi[k]+eps||max({a[k],b[k],c[k]})<lo[k]-eps)return false;array<P,16> v{},o{};v[0]=a;v[1]=b;v[2]=c;int n=3;for(int k=0;k<3;k++)for(int side=0;side<2;side++){int count=0;double bd=side?hi[k]+eps:lo[k]-eps;double sign=side?-1:1;for(int i=0;i<n;i++){auto&a=v[i];auto&b=v[(i+1)%n];double x=(a[k]-bd)*sign,y=(b[k]-bd)*sign;if(x>=0)o[count++]=a;if((x>=0)!=(y>=0)){double r=x/(x-y);for(int d=0;d<3;d++)o[count][d]=a[d]+(b[d]-a[d])*r;count++;}}if(!count)return false;n=count;swap(v,o);}return n>0;}
struct InputWeight{uint32_t generation;vector<double>w;};
struct Witness{vector<double>t;double minGap=INFINITY,tilt=0,foot=INFINITY,armMinY=INFINITY,armMaxZ=-INFINITY;uint32_t armVertices=0;};struct Result{int phase=0,mask=0;const char*reason="unknown";uint32_t blocks=0,verts=0,faces=0,updates=0;double elapsed=0,updateMs=0;array<Witness,2>w;};
void applyWeights(Parent&p,const InputWeight&g){p.current=p.base;
 // Renderer accumulates each active target in source order, storing Float32 after every individual addition.
 for(unsigned t=0;t<p.d.size();t++){double v=g.w[t];if(v<.001)continue;for(auto&d:p.d[t].d)for(int k=0;k<3;k++)p.current[d.i][k]=float(double(p.current[d.i][k])+double(d.v[k])*v);}
 p.extent={};for(unsigned v=0;v<p.base.size();v++)for(int k=0;k<3;k++)p.extent[k]=max(p.extent[k],abs(double(p.current[v][k])-double(p.base[v][k])));p.generation=g.generation;p.effective=g.w;}
bool readWitness(Model&m,const vector<M>&w,const vector<M>&pal,const P&lo,const P&hi,Result&r){ for(int s=0;s<2;s++){auto&a=m.arm[s];auto&v=r.w[s];if(a.arm.empty())continue;P e=pos(w[a.j[1]]),h=pos(w[a.j[2]]),axis=sub(h,e);double ll=dot(axis,axis);if(ll<1e-12)return false;v.tilt=asin(clamp(axis[1]/sqrt(ll),-1.,1.))*180/3.141592653589793;
 for(auto&z:a.arm){P p=sk(m.parents[z.p],z.v,pal);double t=dot(sub(p,e),axis)/ll,gap=(p[1]-hi[1])*1000;if(t<.04||t>.85||p[0]<lo[0]||p[0]>hi[0]||p[2]<lo[2]||p[2]>hi[2])continue;v.minGap=min(v.minGap,gap);if(gap>=-.3&&gap<=3.5)v.t.push_back(t);}for(auto&z:a.foot)v.foot=min(v.foot,sk(m.parents[z.p],z.v,pal)[1]);sort(v.t.begin(),v.t.end());for(const auto&z:a.envelope){P p=sk(m.parents[z.p],z.v,pal);v.armMinY=min(v.armMinY,p[1]);v.armMaxZ=max(v.armMaxZ,p[2]);v.armVertices++;}}
 return true;
}
Result evaluate(Model&m,const vector<M>&w,const P&lo,const P&hi,const vector<InputWeight>&G,uint32_t mesh,uint32_t frame,uint32_t weightFrame,uint32_t demanded,uint32_t supplied,double budget){
 auto start=C::now();Result r;auto done=[&](int ph,const char*why){r.elapsed=ms(start);r.phase=r.elapsed>budget?0:ph;r.mask=r.phase==1?3:0;r.reason=r.elapsed>budget?"budget":why;return r;};if(mesh!=m.epoch||frame<=m.lastFrame||frame!=weightFrame||demanded!=3||supplied!=3||G.size()!=m.parents.size()||w.size()!=m.N)return done(0,"identity-or-uncovered");m.lastFrame=frame;for(int k=0;k<3;k++)if(!isfinite(lo[k])||!isfinite(hi[k])||lo[k]>=hi[k])return done(0,"invalid-prism");for(const auto&mat:w)for(double z:mat)if(!isfinite(z))return done(0,"invalid-matrix");
 for(unsigned i=0;i<G.size();i++){auto&p=m.parents[i];auto&g=G[i];if(g.generation<p.generation||g.w.size()!=p.d.size()||(g.generation==p.generation&&g.w!=p.effective))return done(0,"weight-generation");for(auto x:g.w)if(!isfinite(x)||x<0||x>1)return done(0,"invalid-weight");}
 for(unsigned i=0;i<G.size();i++){auto&p=m.parents[i];auto&g=G[i];if(g.generation==p.generation)continue;if(ms(start)>budget)return done(0,"budget");applyWeights(p,g);r.updates++;
 }
 r.updateMs=ms(start);vector<M>pal(m.J+m.N);for(unsigned j=0;j<m.J;j++)pal[j]=mul(w[m.jointNodes[j]],m.ibm[j]);for(unsigned j=0;j<m.N;j++)pal[m.J+j]=w[j];vector<P>vv;
 for(auto&p:m.parents){if(ms(start)>budget)return done(0,"budget");P e=extentWorld(p,pal);if(parentOutside(p,w,lo,hi,e))continue;unsigned bno=0;for(auto&b:p.blocks){if((bno++&31)==0&&ms(start)>budget)return done(0,"budget");if(blockOutside(b,w,lo,hi,e))continue;r.blocks++;vv.resize(b.used.size());for(unsigned i=0;i<b.used.size();i++){if((i&255)==0&&ms(start)>budget)return done(0,"budget");P x=sk(p,b.used[i],pal);vv[i]=x;r.verts++;if(inside(x,lo,hi))return done(2,"vertex");}
 for(unsigned i=0;i<b.f.size();i+=3){if((i&255)==0&&ms(start)>budget)return done(0,"budget");r.faces++;if(tri(vv[b.f[i]],vv[b.f[i+1]],vv[b.f[i+2]],lo,hi))return done(2,"triangle");}}}
 if(!readWitness(m,w,pal,lo,hi,r))return done(0,"invalid-axis");
 return done(1,"clear");
}
#include "swept_surface.hpp"

// Build selector is fixed at compile time; no request or CLI can switch the asset.
#ifndef AQUA_FOREARM_PROFILE
#define AQUA_FOREARM_PROFILE 0
#endif
#if AQUA_FOREARM_PROFILE == 0
constexpr const char* assetProfile="original-q";
constexpr size_t certificateBytes=28540148;
constexpr const char* certificateSha256="20406cb844c6cfddc0476c52930a7f2584fdbc6d320e0d1ad73882844ba1260d";
#elif AQUA_FOREARM_PROFILE == 1
constexpr const char* assetProfile="preview-989c260";
constexpr size_t certificateBytes=22102244;
constexpr const char* certificateSha256="0ea81fd8b092c8aa9e16ce76ee506bd99492b06ebe30e5c7376e89ff27706fcb";
#elif AQUA_FOREARM_PROFILE == 2
constexpr const char* assetProfile="combined-q-27d450ce";
constexpr size_t certificateBytes=24128404;
constexpr const char* certificateSha256="9fc6ba9934bbed18bc299a2c55c034b435a9a85b153efc49f8d5050037717001";
#else
#error Unsupported AQF3 asset profile
#endif

// Hash exactly the bytes that will be parsed, avoiding a second path open
// between verification and load. The input copy is released after startup.
string sha256(vector<char>& bytes) {
 struct Handles {
  BCRYPT_ALG_HANDLE alg=nullptr; BCRYPT_HASH_HANDLE hash=nullptr;
  vector<UCHAR> object;
  ~Handles(){if(hash)BCryptDestroyHash(hash);if(alg)BCryptCloseAlgorithmProvider(alg,0);}
 } h;
 if(BCryptOpenAlgorithmProvider(&h.alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)!=0)throw runtime_error("SHA256 provider unavailable");
 DWORD n=0,got=0;
 if(BCryptGetProperty(h.alg,BCRYPT_OBJECT_LENGTH,reinterpret_cast<PUCHAR>(&n),sizeof(n),&got,0)!=0||got!=sizeof(n))throw runtime_error("SHA256 object unavailable");
 h.object.resize(n);
 if(BCryptCreateHash(h.alg,&h.hash,h.object.data(),n,nullptr,0,0)!=0||
    BCryptHashData(h.hash,reinterpret_cast<PUCHAR>(bytes.data()),static_cast<ULONG>(bytes.size()),0)!=0)throw runtime_error("SHA256 update failed");
 array<UCHAR,32> digest{};
 if(BCryptFinishHash(h.hash,digest.data(),static_cast<ULONG>(digest.size()),0)!=0)throw runtime_error("SHA256 result failed");
 constexpr char hex[]="0123456789abcdef";string value;value.reserve(64);
 for(auto c:digest){value+=hex[c>>4];value+=hex[c&15];}
 return value;
}
struct MemoryStreamBuf:streambuf {
 explicit MemoryStreamBuf(vector<char>&bytes){auto p=bytes.data();setg(p,p,p+bytes.size());}
};
Model loadVerified(const string&file) {
 if(filesystem::file_size(file)!=certificateBytes)throw runtime_error("unsupported certificate size");
 ifstream input(file,ios::binary);vector<char> bytes(certificateBytes);
 input.read(bytes.data(),bytes.size());
 if(size_t(input.gcount())!=bytes.size()||input.peek()!=char_traits<char>::eof())throw runtime_error("certificate length mismatch");
 if(sha256(bytes)!=certificateSha256)throw runtime_error("unsupported certificate digest");
 MemoryStreamBuf buffer(bytes);istream stream(&buffer);auto model=load(stream);
 if(stream.peek()!=char_traits<char>::eof())throw runtime_error("certificate trailing data");
 return model;
}
struct Cursor {
 const vector<uint8_t>& b;size_t o=0;bool ok=true;
 template<class T>T read(){T x{};if(o+sizeof(T)>b.size()){ok=false;return x;}memcpy(&x,b.data()+o,sizeof(T));o+=sizeof(T);return x;}
};
struct Identity{uint32_t id=0,epoch=0,frame=0,weightFrame=0,demanded=0,supplied=0;};
void reply(const Identity&i,const Result&r,double elapsed,const Identity*from=nullptr){
 const bool clear=r.phase==1&&r.mask==3;cout<<setprecision(17)<<"{\"requestId\":"<<i.id<<",\"assetEpoch\":"<<i.epoch<<",\"poseFrameId\":"<<i.frame<<",\"weightFrameId\":"<<i.weightFrame<<",\"demandedMask\":"<<i.demanded<<",\"suppliedMask\":"<<i.supplied<<",\"evaluatedMask\":"<<(clear?3:0)<<",\"phase\":\""<<(clear?"clear":r.phase==2?"blocked":"unknown")<<"\",\"reason\":\""<<r.reason<<"\",\"elapsedMs\":"<<elapsed<<",\"kernelMs\":"<<r.elapsed<<",\"triangleIntersections\":";
 if(clear)cout<<0;else if(r.phase==2&&(string(r.reason)=="triangle"||string(r.reason)=="swept-triangle"))cout<<1;else cout<<"null";
 cout<<",\"verifiedInsideVertices\":";if(clear)cout<<0;else if(r.phase==2&&(string(r.reason)=="vertex"||string(r.reason)=="swept-vertex"))cout<<1;else cout<<"null";
 cout<<",\"countsExact\":"<<(clear?"true":"false")<<",\"sides\":";
 if(!clear)cout<<"null,\"foot\":null";else{
 cout<<"{";for(int j=0;j<2;j++){if(j)cout<<",";auto&v=r.w[j];cout<<"\""<<(j?"R":"L")<<"\":{\"near\":"<<v.t.size()<<",\"span\":"<<(v.t.empty()?0:v.t.back()-v.t.front())<<",\"minGap\":";if(isfinite(v.minGap))cout<<v.minGap;else cout<<"null";cout<<",\"tilt\":"<<v.tilt<<",\"longitudinal\":[";for(unsigned k=0;k<v.t.size();k++){if(k)cout<<",";cout<<v.t[k];}cout<<"]}";}cout<<"},\"foot\":{\"L\":";if(isfinite(r.w[0].foot))cout<<r.w[0].foot;else cout<<"null";cout<<",\"R\":";if(isfinite(r.w[1].foot))cout<<r.w[1].foot;else cout<<"null";cout<<"}";
 }
 if(clear){
  cout<<",\"armEnvelope\":{";
  for(int j=0;j<2;j++){
   if(j)cout<<",";const auto&v=r.w[j];
   cout<<"\""<<(j?"R":"L")<<"\":{\"frameId\":"<<i.frame<<",\"meshEpoch\":"<<i.epoch<<",\"count\":"<<v.armVertices<<",\"minY\":";
   if(isfinite(v.armMinY))cout<<v.armMinY;else cout<<"null";
   cout<<",\"maxZ\":";if(isfinite(v.armMaxZ))cout<<v.armMaxZ;else cout<<"null";
   cout<<"}";
  }cout<<"}";
 }else cout<<",\"armEnvelope\":null";
 if(from)cout<<",\"swept\":true,\"sweptClear\":"<<(clear?"true":"false")<<",\"interpolation\":\"linear-vertex\",\"fromPoseFrameId\":"<<from->frame<<",\"fromWeightFrameId\":"<<from->weightFrame;
 cout<<"}\n"<<flush;
}
bool readExact(char*dst,size_t n){cin.read(dst,n);return size_t(cin.gcount())==n;}
Result unknown(const char*r){Result x;x.reason=r;return x;}
struct Frame {
 Identity id{};P lo{},hi{};vector<M>w;vector<InputWeight>weights;bool valid=false;
};
Frame parseFrame(const vector<uint8_t>&bytes,const Model&m,const vector<unsigned>&morph){
 Frame f;Cursor c{bytes};
 auto&i=f.id;i.id=c.read<uint32_t>();i.epoch=c.read<uint32_t>();i.frame=c.read<uint32_t>();i.weightFrame=c.read<uint32_t>();i.demanded=c.read<uint32_t>();i.supplied=c.read<uint32_t>();
 const auto count=c.read<uint32_t>(),primitiveCount=c.read<uint32_t>();
 if(count!=m.N||primitiveCount!=morph.size()||i.demanded!=3||i.supplied!=3||i.frame==0||i.frame!=i.weightFrame||i.epoch!=m.epoch)return f;
 bool valid=true;
 for(auto&x:f.lo){x=c.read<double>();valid=valid&&isfinite(x)&&abs(x)<=1e4;}
 for(auto&x:f.hi){x=c.read<double>();valid=valid&&isfinite(x)&&abs(x)<=1e4;}
 for(int k=0;k<3;k++)valid=valid&&f.lo[k]<f.hi[k];
 f.w.resize(m.N);f.weights.resize(m.parents.size());
 for(auto&mat:f.w){
  for(auto&v:mat){v=double(c.read<float>());valid=valid&&isfinite(v)&&abs(v)<=1e6;}
  valid=valid&&mat[3]==0&&mat[7]==0&&mat[11]==0&&mat[15]==1;
 }
 for(unsigned p:morph){
  auto actual=c.read<uint32_t>(),n=c.read<uint32_t>(),gen=c.read<uint32_t>();
  if(actual!=p||n!=m.parents[p].d.size()||gen==0)return f;
  auto&g=f.weights[p];g.generation=gen;g.w.resize(n);
  for(auto&v:g.w){v=c.read<double>();valid=valid&&isfinite(v)&&v>=0&&v<=1;}
 }
 f.valid=valid&&c.ok&&c.o==bytes.size();return f;
}
// Frame identity excludes its request ID and prism. Same-ID reuse is only
// admitted for an identical endpoint payload already observed on this pipe.
bool sameEndpoint(const vector<uint8_t>&a,const vector<uint8_t>&b){
 return a.size()==b.size()&&a.size()>=80&&equal(a.begin()+4,a.begin()+32,b.begin()+4)&&equal(a.begin()+80,a.end(),b.begin()+80);
}
int main(int argc,char**argv){
 if(argc!=4||string(argv[2])!="--stdin")return 2;
 try{
 const auto epoch64=stoull(argv[3]);if(epoch64==0||epoch64>UINT32_MAX||to_string(epoch64)!=argv[3])return 2;
 _setmode(_fileno(stdin),_O_BINARY);ios::sync_with_stdio(false);cin.tie(nullptr);
 auto init=C::now();const string meshFile=string(argv[1])+"/morph-mesh.bin";auto m=loadVerified(meshFile);m.epoch=(uint32_t)epoch64;
 vector<unsigned> morph;size_t targets=0;for(unsigned p=0;p<m.parents.size();p++)if(!m.parents[p].d.empty()){morph.push_back(p);targets+=m.parents[p].d.size();}
 if(m.N!=329||m.parents.size()!=191||morph.size()!=33||targets!=4653)throw runtime_error("unsupported asset shape");prepareArmEnvelopes(m);
 const size_t payloadBytes=8*4+6*8+size_t(m.N)*16*4+morph.size()*12+targets*8;constexpr uint32_t magic=0x33465141,sweepMagic=0x53465141,version=1;
 const size_t frameBytes=12+payloadBytes,sweepBytes=2*frameBytes;
 vector<M>w(m.N);vector<InputWeight>g(m.parents.size());for(unsigned p:morph)g[p].w.resize(m.parents[p].d.size());
 cout<<"{\"ready\":true,\"protocol\":1,\"magic\":\"AQF3\",\"assetProfile\":\""<<assetProfile<<"\",\"certificateSha256\":\""<<certificateSha256<<"\",\"certificateBytes\":"<<certificateBytes<<",\"assetEpoch\":"<<m.epoch<<",\"matrixCount\":"<<m.N<<",\"morphPrimitiveCount\":"<<morph.size()<<",\"weightCount\":"<<targets<<",\"payloadBytes\":"<<payloadBytes<<",\"sweptMagic\":\"AQFS\",\"sweptProtocol\":1,\"sweptPacketBytes\":"<<sweepBytes+12<<",\"setupMs\":"<<ms(init)<<"}\n"<<flush;
 vector<uint8_t>b(payloadBytes),swept(sweepBytes),lastEndpoint;uint32_t lastId=0,lastSeenFrame=0;
 for(;;){
 array<uint32_t,3>head{};cin.read((char*)head.data(),sizeof(head));if(cin.gcount()==0&&cin.eof())return 0;
 if(cin.gcount()!=sizeof(head)){reply({},unknown("truncated-header"),0);return 3;}
 if(head[0]==sweepMagic){
  if(head[1]!=version||head[2]!=sweepBytes){reply({},unknown("bad-sweep-header"),0);return 3;}
  if(!readExact((char*)swept.data(),sweepBytes)){reply({},unknown("truncated-sweep"),0);return 3;}
  auto start=C::now();
  auto innerHeader=[&](size_t o){array<uint32_t,3> h{};memcpy(h.data(),swept.data()+o,12);return h[0]==magic&&h[1]==version&&h[2]==payloadBytes;};
  if(!innerHeader(0)||!innerHeader(frameBytes)){Identity none{};reply({},unknown("bad-sweep-inner-header"),ms(start),&none);continue;}
  vector<uint8_t> left(swept.begin()+12,swept.begin()+frameBytes),right(swept.begin()+frameBytes+12,swept.end());
  Frame from=parseFrame(left,m,morph),to=parseFrame(right,m,morph);
  auto&i=to.id;auto&f=from.id;
  auto reject=[&](const char*reason){reply(i,unknown(reason),ms(start),&f);};
  if(i.id==0||i.id<=lastId){reject("request-id");continue;}
  lastId=i.id;
  if(!from.valid||!to.valid||i.id!=f.id||i.id!=i.frame||
     uint64_t(f.frame)+1!=i.frame||f.epoch!=i.epoch||f.frame<lastSeenFrame||
     (f.frame==lastSeenFrame&&!sameEndpoint(left,lastEndpoint))||
     from.lo!=to.lo||from.hi!=to.hi){reject("sweep-identity-or-prism");continue;}
  lastSeenFrame=i.frame;lastEndpoint=move(right);
  const double budget=8-ms(start);
  Result r=budget>0?evaluateSwept(m,from.w,to.w,to.lo,to.hi,from.weights,to.weights,i.epoch,i.frame,budget):unknown("budget");
  double elapsed=ms(start);if(elapsed>8){r.phase=0;r.mask=0;r.reason="budget";}
  reply(i,r,elapsed,&f);continue;
 }
 if(head[0]!=magic||head[1]!=version||head[2]>payloadBytes){reply({},unknown("bad-header-or-oversize"),0);return 3;}
 size_t n=head[2];if(!readExact((char*)b.data(),n)){reply({},unknown("truncated-payload"),0);return 3;}
 auto start=C::now();
 if(n!=payloadBytes){Identity i{};if(n>=4)memcpy(&i.id,b.data(),4);if(i.id>lastId)lastId=i.id;reply(i,unknown("payload-length"),ms(start));continue;}
 Cursor c{b};Identity i;i.id=c.read<uint32_t>();i.epoch=c.read<uint32_t>();i.frame=c.read<uint32_t>();i.weightFrame=c.read<uint32_t>();i.demanded=c.read<uint32_t>();i.supplied=c.read<uint32_t>();auto worldCount=c.read<uint32_t>(),primitiveCount=c.read<uint32_t>();
 if(i.id==0||i.id<=lastId){reply(i,unknown("request-id"),ms(start));continue;}lastId=i.id;
 if(i.epoch!=m.epoch||i.frame==0||i.frame<=lastSeenFrame){reply(i,unknown("identity-or-mask"),ms(start));continue;}lastSeenFrame=i.frame;if(i.frame!=i.weightFrame||worldCount!=m.N||primitiveCount!=morph.size()||i.demanded!=3||i.supplied!=3){reply(i,unknown("identity-or-mask"),ms(start));continue;}
 P lo{},hi{};bool valid=true;for(auto&x:lo){x=c.read<double>();valid=valid&&isfinite(x)&&abs(x)<=1e4;}for(auto&x:hi){x=c.read<double>();valid=valid&&isfinite(x)&&abs(x)<=1e4;}for(int k=0;k<3;k++)valid=valid&&lo[k]<hi[k];
 for(auto&mat:w){for(auto&v:mat){v=double(c.read<float>());valid=valid&&isfinite(v)&&abs(v)<=1e6;}valid=valid&&mat[3]==0&&mat[7]==0&&mat[11]==0&&mat[15]==1;}
 bool weights=true;for(unsigned p:morph){auto actual=c.read<uint32_t>(),count=c.read<uint32_t>(),gen=c.read<uint32_t>();if(actual!=p||count!=m.parents[p].d.size()||gen==0){weights=false;break;}g[p].generation=gen;for(auto&v:g[p].w){v=c.read<double>();weights=weights&&isfinite(v)&&v>=0&&v<=1;}}
 if(!valid||!weights||!c.ok||c.o!=b.size()){reply(i,unknown("invalid-matrix-prism-or-weights"),ms(start));continue;}
 lastEndpoint=b;
 const double budget=8-ms(start);Result r=budget>0?evaluate(m,w,lo,hi,g,i.epoch,i.frame,i.weightFrame,i.demanded,i.supplied,budget):unknown("budget");
 double elapsed=ms(start);if(elapsed>8){r.phase=0;r.mask=0;r.reason="budget";}
 reply(i,r,elapsed);
 }
 }catch(const exception&e){cerr<<e.what()<<"\n";reply({},unknown("worker-error"),0);return 4;}
}
