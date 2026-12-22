// Small CPU review rasterizer, with true per-pixel triangle depth and vertex colours.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
extern "C" void draw(int size,int nface,const float* pos,const int32_t* tri,const uint8_t* col,uint8_t* rgba){
 std::vector<float> zbuf(size*size,-1.e20f);
 for(int i=0;i<nface;++i){int a=tri[3*i],b=tri[3*i+1],c=tri[3*i+2];
 const float *A=pos+3*a,*B=pos+3*b,*C=pos+3*c;
 float det=(B[1]-C[1])*(A[0]-C[0])+(C[0]-B[0])*(A[1]-C[1]); if(std::abs(det)<1.e-8f)continue;
 int x0=std::max(0,(int)std::floor(std::min({A[0],B[0],C[0]}))),x1=std::min(size-1,(int)std::ceil(std::max({A[0],B[0],C[0]})));
 int y0=std::max(0,(int)std::floor(std::min({A[1],B[1],C[1]}))),y1=std::min(size-1,(int)std::ceil(std::max({A[1],B[1],C[1]})));
 for(int y=y0;y<=y1;++y)for(int x=x0;x<=x1;++x){float dx=x+.5f-C[0],dy=y+.5f-C[1];
 float u=((B[1]-C[1])*dx+(C[0]-B[0])*dy)/det;
 float v=((C[1]-A[1])*dx+(A[0]-C[0])*dy)/det,w=1.f-u-v;
 if(u<-.0001f||v<-.0001f||w<-.0001f)continue;
 float z=u*A[2]+v*B[2]+w*C[2];int p=y*size+x;
 if(z<=zbuf[p])continue;zbuf[p]=z;
 for(int k=0;k<3;++k)rgba[p*4+k]=(uint8_t)std::clamp(u*col[a*4+k]+v*col[b*4+k]+w*col[c*4+k],0.f,255.f);
 rgba[p*4+3]=255;}}
}
