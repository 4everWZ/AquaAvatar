"""Measure the 60 Hz lift/release on the exact skin and clothes in the two isolated GLBs."""
import argparse
import json
from pathlib import Path
import sys
import numpy as np

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from study_outer_pivot import FORMS,ROOT
from runtime_review_skin import RuntimeSkin, classify
from waist_geometry import tree

def by_mesh(s,world,all_layers=False,extra_roles=None):
    # Decode once; project the same normalized four influences as the visible WebGL surface.
    j=s.json; groups=[]
    for i,n in enumerate(j['nodes']):
        role=classify(n.get('name','')) or (extra_roles or {}).get(n.get('name',''))
        if not role or (not all_layers and role not in ('tail','rim','bloomers','overskirt','lining')):continue
        out=[]
        for pr in j['meshes'][n['mesh']]['primitives']:
            a=pr['attributes'];v=s.a(a['POSITION']);f=s.a(pr['indices']).astype('int32').reshape(-1,3)
            if 'skin' in n and 'WEIGHTS_0' in a and 'JOINTS_0' in a:
                w=s.a(a['WEIGHTS_0']).astype(float);sums=w.sum(1,keepdims=True);w/=np.where(sums>.0001,sums,1);ids=s.a(a['JOINTS_0'])
                sk=j['skins'][n['skin']];mat=s.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
                js=np.asarray(sk['joints']);out.append((v,f,w,ids,mat,js,sums[:,0]>.0001))
            else:out.append((v,f,None,None,None,None,None))
        groups.append((role,n['name'],i,out))
    def run(wl):
        geoms={}
        for role,name,i,ps in groups:
            verts=[];faces=[];n=0
            for v,f,weights,ids,mi,jj,on in ps:
                if weights is None:total=v@wl[i,:3,:3].T+wl[i,:3,3]
                else:
                    pal=wl[jj] @ mi;total=np.zeros((len(v),3))
                    for k in range(4):
                        m=pal[ids[:,k],:3];total+=(np.einsum('nij,nj->ni',m[:,:,:3],v)+m[:,:,3])*weights[:,k,None]
                    if not on.all():total[~on]=v[~on]@wl[i,:3,:3].T+wl[i,:3,3]
                verts.append(total);faces.append(f+n);n+=len(v)
            geoms[name]=(role,np.vstack(verts),np.vstack(faces))
        return geoms
    return run

class Strain:
    def __init__(self,v,f,form):
        ed=np.unique(np.sort(np.vstack((f[:,[0,1]],f[:,[1,2]],f[:,[2,0]])),axis=1),axis=0)
        lengths=np.linalg.norm(v[ed[:,1]]-v[ed[:,0]],axis=1);ceiling=.2 if form=='chibi' else .54
        mask=(lengths>.001)&(v[ed].mean(1)[:,1]>ceiling);self.ed=ed[mask];self.length=lengths[mask]
        sel=v[f].mean(1)[:,1]>ceiling;self.tri=f[sel];aa=self.area(v);self.tri=self.tri[aa>1e-8];self.a0=aa[aa>1e-8]
    def area(self,v):
        f=self.tri;return np.linalg.norm(np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]),axis=1)
    def measure(self,v):
        length=np.linalg.norm(v[self.ed[:,1]]-v[self.ed[:,0]],axis=1)/self.length
        lo,hi=np.quantile(length,[.01,.99]);return float(lo),float(hi),float(np.mean(self.area(v)<.5*self.a0))

def intersections(geoms,name):
    _,tv,tf=geoms[name];lo=tv.min(0);hi=tv.max(0);T=tree(tv,tf);hits={}
    for n,(role,v,f) in geoms.items():
        if role=='tail':continue
        if (v.min(0)>hi).any() or (v.max(0)<lo).any():hits.setdefault(role,0);continue
        pairs=T.overlap(tree(v,f));hits[role]=hits.get(role,0)+len({b for _,b in pairs})
    return hits

def inspect(form,key,path,capture):
    r=RuntimeSkin(path);j=json.loads(capture.read_text());meta=j['sweep']
    a=np.memmap(capture.parent/meta['bin'],dtype='<f4',mode='r',shape=(meta['frames'],meta['nodes'],4,4)).transpose(0,1,3,2)
    if [n.get('name',f'Node_{i}') for i,n in enumerate(r.json['nodes'])]!=j['nodeNames']:raise ValueError('sweep belongs to a different rig')
    FN=FORMS[form][0];geom=by_mesh(r,a[0]);first=geom(a[0]);static=r.project(a[0].transpose(0,2,1));si=Strain(*first[FN][1:],form);rows=[]
    for n,(_,v,f) in first.items():
        if np.max(abs(v-static[n][0]))>2e-6 or not np.array_equal(f,static[n][1]):raise ValueError('cached renderer projection disagrees: '+n)
    fluke=[i for i,n in enumerate(j['nodeNames']) if n in ('Q fluke.L','Q fluke.R','Aqua_fluke.L','Aqua_fluke.R')]
    if len(fluke)!=2:raise ValueError('both real fluke pivots required')
    tip=np.take(a[:,:,:3,3],fluke,axis=1).mean(axis=1)
    if tip.shape!=(meta['frames'],3):raise ValueError('incomplete fluke trajectory')
    trav=np.linalg.norm(tip-tip[0],axis=1)
    for frame,w in enumerate(a):
        g=geom(w);lo,hi,small=si.measure(g[FN][1]);hits=intersections(g,FN)
        rows.append({'tick':frame,'edgeP01':round(lo,4),'edgeP99':round(hi,4),'areaBelowHalf':round(small,5),
                     'averageFlukeJointTravelMm':round(float(trav[frame])*1000,2),'clothTriangles':hits})
    def extremal(metric,maximum=True):
        fn=max if maximum else min;rr=fn(rows,key=lambda x:x[metric]);return {'value':rr[metric],'tick':rr['tick']}
    def layer(k):
        rr=max(rows,key=lambda r:r['clothTriangles'][k]);return {'framesTouched':sum(r['clothTriangles'][k]>0 for r in rows),'maxTriangles':rr['clothTriangles'][k],'tickAtMax':rr['tick']}
    # A held calm tail still breathes; completion of the motion is measured by fluke displacement rather than an exact copied rest.
    out={'frames':len(rows),'sampleRateHz':60,'edgeP01Min':extremal('edgeP01',False),'edgeP99Max':extremal('edgeP99'),
         'fractionBelowHalfAreaMax':extremal('areaBelowHalf'),'peakFlukeTravel':extremal('averageFlukeJointTravelMm'),'endFlukeTravelMm':rows[-1]['averageFlukeJointTravelMm'],
         'contacts':{n:layer(n) for n in sorted(rows[0]['clothTriangles'])},'samples':rows}
    print('AQUA_SWEEP',form,key,{k:v for k,v in out.items() if k!='samples'},flush=True)
    return out

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--form',required=True,choices=FORMS);k=p.add_mutually_exclusive_group();k.add_argument('--lining',action='store_true');k.add_argument('--water-silk',action='store_true');args=p.parse_args(sys.argv[sys.argv.index('--')+1:])
    base=ROOT/args.form;before,after=('lining-fit','water-silk') if args.water_silk else ('outer-flex','lining-fit') if args.lining else ('waist-fit','outer-flex');d=base/after;report={}
    for name,path in [('original',base/before/'Aqua.glb'),('guide',d/'Aqua.glb')]:
        report[name]=inspect(args.form,name,path,d/(name+'-review-poses.json'))
    (d/'continuous-motion.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
