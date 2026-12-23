#define main aqf3_worker_main
#include "certificate.cpp"
#undef main
void need(bool v,const char*why){if(!v){cerr<<"FAIL "<<why<<'\n';exit(1);}cout<<"PASS "<<why<<'\n';}
int main(){
 const P lo={-.01,-.01,-.01},hi={.01,.01,.01};
 const Triangle a={P{-.1,-.1,-.1},P{-.1,.1,-.1},P{-.1,0,.1}},b={P{.1,-.1,-.1},P{.1,.1,-.1},P{.1,0,.1}};
 need(!tri(a[0],a[1],a[2],lo,hi)&&!tri(b[0],b[1],b[2],lo,hi),"both triangle endpoints clear");
 for(int i=0;i<3;i++)need(!sweptVertexHits(a[i],b[i],lo,hi),"individual vertex track clear");
 need(sweptTriangle(a,b,lo,hi,C::now(),100)==SweepProof::blocked,"triangle interior crosses at intermediate time");
 const Triangle c={P{.07,-.02,0},P{.08,-.01,0},P{.06,-.01,.005}},d={P{-.02,.07,0},P{-.01,.08,0},P{-.01,.06,.005}};
 need(hullSeparated(c,d,lo,hi),"diagonal separating plane with both axis ranges overlapping");
 need(sweptTriangle(c,d,lo,hi,C::now(),100)==SweepProof::clear,"whole swept hull certified");
 const Triangle e={P{-1,-1,0},P{1,-1,0},P{0,-1,.001}},f={P{-1,1,1},P{1,1,-1},P{0,1,.001}};
 const P l={-.01,-.01,.19},h={.01,.01,.21};
 need(!hullSeparated(e,f,l,h),"coarse six-point hull overlaps box");
 need(sweptTriangle(e,f,l,h,C::now(),100)==SweepProof::clear,"refined continuous subinterval proof resolves coarse hull false alarm");
 need(sweptTriangle(e,f,l,h,C::now()-chrono::milliseconds(10),.01)==SweepProof::unknown,"deadline cannot return clear");
}
