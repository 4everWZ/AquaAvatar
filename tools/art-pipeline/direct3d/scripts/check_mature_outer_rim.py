"""Check a built outer-wing edit against its private indexed control (--surface NPZs)."""
from pathlib import Path
import argparse,json
import numpy as np
from scipy.spatial import ConvexHull

def section_mm(mesh, station):
    f=mesh['faces'];v=mesh['posed'];u=mesh['plane'][:,0]
    u=(u-(u.min()+u.max())/2)/np.ptp(u)
    f=f[(mesh['tag'][f]==2).all(axis=1)]
    d=u[f]-station;keep=(d.min(1)<=0)&(d.max(1)>=0);f,d=f[keep],d[keep]
    pts=[]
    for i,j in [(0,1),(1,2),(2,0)]:
        k=(d[:,i]*d[:,j]<=0)&(abs(d[:,i]-d[:,j])>1.e-12)
        h=(d[k,i]/(d[k,i]-d[k,j]))[:,None]
        pts.extend((v[f[k,i]]*(1-h)+v[f[k,j]]*h)[:,[1,2]])
    p=np.asarray(pts);loop=p[ConvexHull(p).vertices];edge=np.roll(loop,1,axis=0)-loop
    n=edge[:,[1,0]]*[-1,1]/np.linalg.norm(edge,axis=1)[:,None]
    return float(np.ptp(loop@n.T,axis=0).min()*1000)

def check(control,candidate):
    with np.load(control,allow_pickle=False) as a,np.load(candidate,allow_pickle=False) as b:
        if not np.array_equal(a['faces'],b['faces']) or not np.array_equal(a['tag'],b['tag']):
            raise ValueError('Original indexed topology or anatomical region correspondence changed')
        u=a['plane'][:,0];u=(u-.5*(u.min()+u.max()))/np.ptp(u)
        mask=(a['tag']!=2)|(np.abs(u)<=.30)
        unchanged=float(np.linalg.norm(a['posed'][mask]-b['posed'][mask],axis=1).max()*1000)
        spans=[float(np.ptp(x['posed'][:,0])*1000) for x in [a,b]]
        thickness={str(s):[section_mm(d,s) for d in (a,b)] for s in [.30,.40,.465,.49]}
        if unchanged>.005 or abs(spans[1]-spans[0])>.01 or abs(thickness['0.3'][1]-thickness['0.3'][0])>.25:
            raise ValueError('Collar, shaft, protected middle section or lateral span changed')
        if any(not .32<c/o<.86 for s,(o,c) in thickness.items() if s!='0.3'):
            raise ValueError('Outside sections are not locally thinner, or were reduced to a flat fin')
        return {'frozenMaxMm':unchanged,'spanMm':spans,'trueSectionMm':thickness}
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for flag in ['control','candidate']:parser.add_argument('--'+flag,type=Path,required=True)
    args=parser.parse_args();print(json.dumps(check(args.control,args.candidate),indent=2))
