"""Sample the accepted raw stem/left blade's exterior, then lay out a constrained redraw of its topology."""
from pathlib import Path
from local_paths import qadir
import argparse,ctypes,json,subprocess
import cv2,numpy as np
from scipy import ndimage as nd
from read_glb import arrays
R=Path(__file__).resolve().parents[1];p=argparse.ArgumentParser();p.add_argument('src',type=Path);p.add_argument('out',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
v,t,c,_=arrays(a.src);H=float(v[:,1].max()-v[:,1].min());hiY=float(v[:,1].max());xc=float((v[:,0].max()+v[:,0].min())/2)
N=896;S=800.;M=45.;pix=np.ascontiguousarray(np.stack([N/2+(v[:,0]-xc)*S/H,M+(hiY-v[:,1])*S/H,v[:,2]/H],1),np.float32);tris=np.ascontiguousarray(t,np.int32);rgb=np.ascontiguousarray(c[:,:3],np.float32)
hi=np.full((N,N),-np.inf,np.float32);lo=np.full((N,N),np.inf,np.float32);hc=np.zeros((N,N,3),np.float32);lc=hc.copy()
lib=qadir()/'libenvelope.so';lib.parent.mkdir(exist_ok=True,parents=True);src=R/'scripts/mesh_depth_envelope.cpp'
if not lib.is_file() or lib.stat().st_mtime<src.stat().st_mtime:subprocess.run(['c++','-std=c++17','-O3','-fPIC','-shared',str(src),'-o',str(lib)],check=True)
fn=ctypes.CDLL(str(lib)).envelope;fn.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*7;fn(N,len(tris),*[x.ctypes.data for x in (pix,tris,rgb,hi,lo,hc,lc)])
mask=np.isfinite(hi)&np.isfinite(lo);labels,k=nd.label(mask);sizes=np.bincount(labels.ravel());sizes[0]=0;mask=labels==np.argmax(sizes);ext=nd.binary_fill_holes(nd.binary_closing(mask,iterations=2))
near=tuple(nd.distance_transform_edt(~mask,return_distances=False,return_indices=True))
def fill(z):return np.asarray(z[near],np.float32)
hi=nd.gaussian_filter(nd.median_filter(fill(hi),size=3),1.15);lo=nd.gaussian_filter(nd.median_filter(fill(lo),size=3),1.15)
hc=np.stack([nd.gaussian_filter(fill(hc[:,:,j]),.85) for j in range(3)],2);lc=np.stack([nd.gaussian_filter(fill(lc[:,:,j]),.85) for j in range(3)],2)
np.savez(a.out/'envelope.npz',hi=hi,lo=lo,hc=hc,lc=lc,mask=ext,H=H,hiY=hiY,xc=xc,N=N,S=S,M=M)
# Closed outer outline sampled by arclength. No optical occluder/invented underlying shape.
co,_=cv2.findContours(ext.astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE);poly=max(co,key=cv2.contourArea)[:,0,:].astype(float)
poly=nd.gaussian_filter1d(poly,2.,axis=0,mode='wrap');p2=np.vstack([poly,poly[:1]]);seg=np.sqrt(np.sum(np.diff(p2,axis=0)**2,1));cs=np.r_[0.,seg.cumsum()];ts=np.arange(0,cs[-1],6.2);q=np.stack([np.interp(ts,cs,p2[:,i]) for i in [0,1]],1)
# A numerical positive orientation (image y down) is still CCW in the CDT's own xy convention.
if np.sum(q[:,0]*np.roll(q[:,1],-1)-q[:,1]*np.roll(q[:,0],-1))<0:q=q[::-1]
pts=q.tolist();edges=[];ids=list(range(len(q)));z=np.roll(q,-1,axis=0);last=None
for u in np.r_[np.arange(.013,.708,.021),np.arange(.714,.966,.014),.976,.986,.992]:
 y=M+u*S;sel=(q[:,1]>y)!=(z[:,1]>y);xv=np.sort(q[sel,0]+(y-q[sel,1])*(z[sel,0]-q[sel,0])/(z[sel,1]-q[sel,1]))
 this=[]
 for left,right in zip(xv[::2],xv[1::2]):
  if right-left < 2.5:continue
  count=15 if u<.71 else max(4,int(round((right-left)/12)))
  row=[]
  for j,x in enumerate(np.linspace(left,right,count+1)):
   if j in (0,count):
    delta=np.square(q[:,0]-x)+np.square(q[:,1]-y);closest=int(np.argmin(delta))
    if delta[closest] < 1.7**2:
     row.append(closest);continue
   row.append(len(pts));pts.append([float(x),float(y)])
  edges.extend(zip(row[:-1],row[1:]));this.append(row)
 if u<.71 and last and len(this)==len(last)==1 and len(this[0])==len(last[0]):
  # Longitudinal shaft rails plus full-width stations support bending along the existing curved axis.
  edges.extend(zip(last[0][1:-1],this[0][1:-1]))
 last=this
np.savez(a.out/'layout.npz',coords=np.asarray(pts),edges=np.asarray(edges,np.int32),outerids=np.asarray(ids,np.int32));print('exterior pixels',mask.sum(),'of',N*N,'hole-fill pixels',int(ext.sum()-mask.sum()),'boundary vertices',len(q),'layout vertices',len(pts),'constraint edges',len(edges))
audit={'grid_size':N,'pixels_per_stature':S,'covered_pixels_before_fill':int(mask.sum()),'filled_projection_holes_pixels':int(ext.sum()-mask.sum()),'connected_exterior_pixels_after_fill':int(ext.sum())}
(a.out/'projection-audit.json').write_text(json.dumps(audit,indent=2)+'\n',encoding='utf8')
