"""Use Blender's native constrained planar triangulation; the longitudinal shaft stations and rails are real edges."""
import sys
from pathlib import Path
from mathutils import Vector,geometry
import numpy as np
out=Path(sys.argv[sys.argv.index('--')+1]);a=np.load(out/'layout.npz');coords=a['coords'];edge=a['edges'];outer=a['outerids']
vs,es,fs,*_=geometry.delaunay_2d_cdt([Vector(v.tolist()) for v in coords],edge.tolist(),[outer.tolist()],1,.0001,False)
v=np.array([tuple(x) for x in vs]);f=np.array(fs,np.int32);assert f.ndim==2 and f.shape[1]==3
# Numerical order may follow input coordinates. Normalize projected orientation; discard no faces silently.
ar=(v[f[:,1],0]-v[f[:,0],0])*(v[f[:,2],1]-v[f[:,0],1])-(v[f[:,2],0]-v[f[:,0],0])*(v[f[:,1],1]-v[f[:,0],1])
neg=ar<0;f[neg]=f[neg][:,[0,2,1]]
if np.any(abs(ar)<1e-12):raise ValueError('Degenerate CDT triangle.')
# Output type 1 may retain isolated vertices. Compact once without changing faces or geometry.
keep=np.unique(f);idx=np.full(len(v),-1,np.int32);idx[keep]=np.arange(len(keep));f=idx[f];v=v[keep]
np.savez(out/'cdt.npz',xy=v,faces=f);print('Blender CDT',len(v),len(f),'triangle area px2 min/p01',.5*abs(ar).min(),.5*np.percentile(abs(ar),1))
