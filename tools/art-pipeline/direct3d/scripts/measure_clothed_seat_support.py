"""Geometric seat calibration audit using the actual skinned bloomers underside.

The 4 mm posterior grid samples the lowest real garment triangle along vertical
rays. This is a contact / penetration metric, not load simulation or cloth dynamics.
No repository files are written unless an explicit output destination is given.
"""
import argparse,json,sys
from pathlib import Path
import numpy as np

def args():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--repo',required=True,type=Path)
    p.add_argument('--daily',required=True,type=Path,help='Existing daily review containing form/daily-review-poses.json')
    p.add_argument('--read',type=Path,help='Optional independent read-pose JSON keyed by form')
    p.add_argument('--output',type=Path,help='Optional explicit result JSON, otherwise stdout')
    return p.parse_args()

def lower(v,f,points,lo,hi):
 t=v[f];t=t[(t[:,:,1].max(1)>=lo)&(t[:,:,1].min(1)<=hi)]
 y=np.full(len(points),np.nan)
 for i,(x,z) in enumerate(points):
  a=t[(t[:,:,0].min(1)-1e-7<=x)&(t[:,:,0].max(1)+1e-7>=x)&(t[:,:,2].min(1)-1e-7<=z)&(t[:,:,2].max(1)+1e-7>=z)]
  if not len(a):continue
  u=a[:,1,[0,2]]-a[:,0,[0,2]];v=a[:,2,[0,2]]-a[:,0,[0,2]];w=np.array([x,z])-a[:,0,[0,2]]
  den=u[:,0]*v[:,1]-u[:,1]*v[:,0];ok=abs(den)>1e-12;den=np.where(ok,den,1)
  b=(w[:,0]*v[:,1]-w[:,1]*v[:,0])/den;c=(u[:,0]*w[:,1]-u[:,1]*w[:,0])/den
  yy=a[:,0,1]+b*(a[:,1,1]-a[:,0,1])+c*(a[:,2,1]-a[:,0,1])
  ok=ok&(b>=-1e-6)&(c>=-1e-6)&(b+c<=1.000001)&(yy>=lo)&(yy<=hi)
  if ok.any():y[i]=yy[ok].min()
 return y


def audit(repo,daily,read_file=None):
    sys.path.insert(0,str(repo/'tools/art-pipeline/direct3d/scripts'))
    from runtime_review_skin import RuntimeSkin
    reading=json.loads(read_file.read_text(encoding='utf8')) if read_file else {}
    results={}
    for form in ('mature','chibi'):
        skin=RuntimeSkin(repo/'.local/reviews/volume-graft'/form/'water-silk'/'Aqua.glb')
        data=json.loads((daily/form/'daily-review-poses.json').read_text(encoding='utf8'))
        names=[n.get('name',f'Node_{i}') for i,n in enumerate(skin.json['nodes'])]
        if names!=data['nodeNames']:raise ValueError(f'{form}: captured rig names differ from candidate')
        poses=[(k,data['poses'][k]) for k in ('firstFullSeat','seated')]
        if form in reading:poses.append(('read',reading[form]))
        for name,p in poses:
            if p['seated']<.95:raise ValueError(f'{form}/{name}: not fully seated')
            if 'nodeNames' in p and p['nodeNames']!=names:raise ValueError('Read pose rig differs')
            anchor=np.array(p['seat'],float);rad=np.array(p['seatRadius'],float);fw=np.array(p['forward'],float)
            if len(anchor)!=3 or len(rad)!=2 or not np.isfinite(anchor).all() or not np.isfinite(rad).all() or np.any(rad<=0):raise ValueError('Invalid captured seat anchor/radii')
            # For the audited Mature rig, thigh length dominates original and fitted lateral radii.
            # Reconstruct both from the captured physical leg depth and pelvis, even if input uses the fitted seat.
            thigh=rad[1]/.52
            hip=names.index('hips' if form=='mature' else 'J_Bip_C_Hips')
            pelvis_y=float(p['world'][hip][13])
            if form=='mature':
                old_radius=thigh*.62;new_radius=thigh*.527
                old_height=pelvis_y-.23*thigh;new_height=pelvis_y-.53*thigh
                # Reject unrecognized anchor semantics or changed proportions instead of silently reusing calibration.
                if min(abs(rad[0]-old_radius),abs(rad[0]-new_radius))>0.002 or min(abs(anchor[1]-old_height),abs(anchor[1]-new_height))>0.002:
                    raise ValueError(f'{form}/{name}: unsupported radius or height; recalculate new calibration')
                rad[0]=old_radius;anchor[1]=old_height
            else:
                old_radius=new_radius=rad[0];old_height=new_height=anchor[1]
            right=np.array([fw[2],0,-fw[0]])
            parts=skin.project(p['world']);vv,ff,_=next(t for t in parts.values() if t[2]=='bloomers')
            xx,zz=np.meshgrid(np.arange(-rad[0],rad[0]+.001,.004),np.arange(-rad[1],.026,.004))
            q=np.column_stack([xx.ravel(),zz.ravel()]);xyz=anchor+q[:,:1]*right+q[:,1:]*fw
            yy=lower(vv,ff,xyz[:,[0,2]],vv[:,1].min()-.001,vv[:,1].max()+.001)
            ok=np.isfinite(yy);q=q[ok];yy=yy[ok]
            if not len(yy):raise ValueError('No posterior garment surface sampled')
            def footprint(radius):
                x=q[:,0]/(radius*.94);z=q[:,1]/(rad[1]*.94)
                theta=np.arctan2(z,x);step=2*np.pi/32
                limit=np.cos(np.pi/32)/np.cos((theta+step/2)%step-step/2)
                return np.hypot(x,z)<=limit
            def measure(height,mask):
                if not mask.any():raise ValueError('No cloth inside seat footprint')
                gap=(yy-height)*1000;near=mask&(gap>=-8)&(gap<=12);deep=mask&(gap<-15)
                mid=near&(abs(q[:,0])<=.018);left=near&(q[:,0]<-.018);right=near&(q[:,0]>.018)
                centroid=np.round(q[near].mean(0)*1000,1).tolist() if near.any() else None
                return {'heightM':round(float(height),4),'nearAreaMm2':int(near.sum())*16,'deepAreaMm2':int(deep.sum())*16,
                        'leftNearSamples':int(left.sum()),'rightNearSamples':int(right.sum()),'midNearSamples':int(mid.sum()),'centroidMm':centroid,
                        'medianGapMm':round(float(np.median(gap[mask])),1),'deepFraction':round(float(deep.sum()/mask.sum()),3),
                        'minimumGapMm':round(float(gap[mask].min()),1)}
            orig=measure(old_height,footprint(old_radius));only=measure(old_height,footprint(new_radius));both=measure(new_height,footprint(new_radius))
            results.setdefault(form,{})[name]={'original':orig,'widthOnly':only,'widthAndHeight':both,
                'originalRadiusM':[float(old_radius),float(rad[1])],'candidateRadiusM':[float(new_radius),float(rad[1])],
                'actualPosteriorClothSamples':len(yy)}
    return {'method':'Actual skinned bloomers lower triangles over a 4 mm posterior xz grid, real 32-sided top footprint with .94 top-layer radius; near gap -8 to +12 mm and deep gap below -15 mm. Geometric support, not load simulation.','calibration':{'matureWidthThighRatio':.527,'matureSeatDropThighRatio':.53,'depthThighRatio':.52,'oldWidthThighRatio':.62,'oldSeatDropThighRatio':.23},'poses':results}
if __name__=='__main__':
    a=args();out=audit(a.repo,a.daily,a.read)
    text=json.dumps(out,indent=2,allow_nan=False)+'\n'
    if a.output:a.output.write_text(text,encoding='utf8')
    else:print(text,end='')
