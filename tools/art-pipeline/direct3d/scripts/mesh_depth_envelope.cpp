// Front and rear *outermost* depth and existing linear vertex colour; no new model and no voxel sculpture.
#include <algorithm>
#include <cmath>
#include <cstdint>
extern "C" void envelope(int n,int nf,const float* p,const int32_t* t,const float* rgb,float* hi,float* lo,float* hc,float* lc){
for(int f=0;f<nf;f++){int a=t[f*3],b=t[f*3+1],c=t[f*3+2];const float *A=p+a*3,*B=p+b*3,*C=p+c*3;
float det=(B[1]-C[1])*(A[0]-C[0])+(C[0]-B[0])*(A[1]-C[1]);if(std::abs(det)<1e-8f)continue;
int x0=std::max(0,(int)std::floor(std::min({A[0],B[0],C[0]}))),x1=std::min(n-1,(int)std::ceil(std::max({A[0],B[0],C[0]})));
int y0=std::max(0,(int)std::floor(std::min({A[1],B[1],C[1]}))),y1=std::min(n-1,(int)std::ceil(std::max({A[1],B[1],C[1]})));
for(int y=y0;y<=y1;++y)for(int x=x0;x<=x1;++x){float dx=x+.5f-C[0],dy=y+.5f-C[1];float u=((B[1]-C[1])*dx+(C[0]-B[0])*dy)/det,v=((C[1]-A[1])*dx+(A[0]-C[0])*dy)/det,w=1-u-v;if(std::min({u,v,w})<-.00001f)continue;int h=y*n+x;float z=u*A[2]+v*B[2]+w*C[2];
bool front=z>hi[h],back=z<lo[h];if(!front&&!back)continue;if(front)hi[h]=z;if(back)lo[h]=z;for(int k=0;k<3;++k){float q=u*rgb[3*a+k]+v*rgb[3*b+k]+w*rgb[3*c+k];if(front)hc[3*h+k]=q;if(back)lc[3*h+k]=q;}}}}
