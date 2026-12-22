"""Check actual surface edge incidence by longitudinal region, including non-target shaft."""
from pathlib import Path
import argparse,json
import numpy as np
from read_glb import arrays
p=argparse.ArgumentParser();p.add_argument('mesh',type=Path);p.add_argument('out',type=Path);a=p.parse_args()
v,t,_,_=arrays(a.mesh);non=np.zeros(3*len(t),'u8');nv=len(v)
for i,(aa,bb) in enumerate([(0,1),(1,2),(2,0)]):
 q=t[:,aa];r=t[:,bb];non[i*len(t):(i+1)*len(t)]=np.minimum(q,r).astype('u8')*nv+np.maximum(q,r)
non.sort();starts=np.r_[0,np.flatnonzero(non[1:]!=non[:-1])+1];counts=np.diff(np.r_[starts,len(non)]);edge=non[starts];Y=v[:,1];lo,hi=float(Y.min()),float(Y.max())
out={'vertices':len(v),'faces':len(t),'boundary':int((counts==1).sum()),'nonmanifold_edges_degree_gt2':int((counts>2).sum()),'manifold_edges_degree2':int((counts==2).sum())}
for key,sel in [('open',counts==1),('nonmanifold',counts>2)]:
 ee=edge[sel];u=(hi-(Y[(ee//nv).astype(int)]+Y[(ee%nv).astype(int)])/2)/(hi-lo);out[key+'_by_region']={'shaft_upper60pct':int((u<.6).sum()),'fork_and_blades':int((u>=.6).sum())}
print(json.dumps(out));a.out.parent.mkdir(exist_ok=True,parents=True);a.out.write_text(json.dumps(out,indent=2)+'\n')
