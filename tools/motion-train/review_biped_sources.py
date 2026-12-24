"""Measure independent converted CMU biped prior source coverage, offline.

Uses the existing BVH reader and the low/slow source proxy convention. Never
exports an Aqua pose track, modifies weights, or claims observed ground forces.
"""
import argparse, hashlib, json
from pathlib import Path
import numpy as np
from scipy.signal import savgol_filter
from fit_contact_phase import load_bvh, runs


def measure(path):
    names, parents, offsets, X, R, dt = load_bvh(path)
    index={name:i for i,name in enumerate(names)}
    # Hahne converted 120 Hz archive includes a converter-created T pose. Check
    # its documented compensated arm alignment; the 2010 converter uses nonzero rotations.
    arm_vec=[X[0,index[s+'Hand']]-X[0,index[s+'Arm']] for s in ('Left','Right')]
    arm_calibration=all(abs(np.arctan2(v[1],abs(v[0]))*180/np.pi+8)<.5 and abs(v[2])/max(np.linalg.norm(v),1e-8)<.001 for v in arm_vec)
    if abs(dt-.0083333)>1e-8 or len(X)<15 or not arm_calibration:
        raise ValueError('Expected Hahne 2010 120 Hz BVH with documented compensated T pose')
    length=float(np.mean([np.linalg.norm(offsets[index[s+'Leg']])+np.linalg.norm(offsets[index[s+'Foot']]) for s in ('Left','Right')]))
    if length<=0: raise ValueError('Invalid actor scale')
    X,R=X[1:]/length,R[1:]
    smooth=lambda v:savgol_filter(v,13,2,axis=0)
    velocity=np.gradient(smooth(X[:,0]),dt,axis=0)
    planar_speed=np.linalg.norm(velocity[:,[0,2]],axis=1)
    hip_right=X[:,index['RightUpLeg']]-X[:,index['LeftUpLeg']]
    forward=np.cross(hip_right,[0.,1.,0.]); forward[:,1]=0
    forward/=np.maximum(np.linalg.norm(forward,axis=1,keepdims=True),1e-8)
    root_direction=np.sum(velocity*forward,axis=1)
    # Anatomical sign can vary by BVH basis; report absolute turn magnitude,
    # and choose the observed predominant forward direction only for metrics.
    if np.median(root_direction[planar_speed>.15])<0: forward=-forward
    heading=np.unwrap(np.arctan2(forward[:,0],forward[:,2]))
    yaw_speed=np.abs(np.gradient(smooth(heading),dt))*180/np.pi
    contacts={}; ankles={}
    for side in ('Left','Right'):
        ankle=X[:,index[side+'Foot']]; toe=X[:,index[side+'ToeBase']]; tip=X[:,index[side+'ToeBase:Site']]
        floor=float(np.percentile(np.r_[toe[:,1],tip[:,1]],4))
        a_speed=np.linalg.norm(np.gradient(smooth(ankle),dt,axis=0),axis=1)
        t_speed=np.linalg.norm(np.gradient(smooth(tip),dt,axis=0),axis=1)
        toe_low=tip[:,1]<floor+.045
        ankle_low=ankle[:,1]<np.percentile(ankle[:,1],10)+.035
        d=tip[0]-ankle[0]; d[1]=0; d/=max(1e-8,np.linalg.norm(d)); ref=-d*.05; ref[1]=floor-ankle[0,1]
        heel=ankle+np.einsum('nij,j->ni',R[:,index[side+'Foot']],R[0,index[side+'Foot']].T@ref)
        h_speed=np.linalg.norm(np.gradient(smooth(heel),dt,axis=0),axis=1)
        c=((toe_low&(t_speed<.19))|(ankle_low&(a_speed<.14))|((heel[:,1]<floor+.035)&(h_speed<.20)))
        for lo,hi in runs(~c):
            if lo>0 and hi<len(c) and hi-lo<=5:c[lo:hi]=True
        for lo,hi in runs(c):
            if hi-lo<8:c[lo:hi]=False
        contacts[side]=c; ankles[side]=ankle
    swings=[]; rejected={'edgeOrDuration':0,'shortDisplacement':0,'oppositeUnsupported':0,'nonForward':0}
    for side,c in contacts.items():
        other='Right' if side=='Left' else 'Left'
        for first,last in runs(~c):
            if first<=0 or last>=len(c) or not .22<=(last-first+1)*dt<=.95:
                rejected['edgeOrDuration']+=1;continue
            i0,i1=first-1,last
            a=ankles[side]; diff=a[i1]-a[i0]; diff[1]=0
            if np.linalg.norm(diff)<.15:rejected['shortDisplacement']+=1;continue
            if not contacts[other][i0:i1+1].any():rejected['oppositeUnsupported']+=1;continue
            step=float(np.dot(a[i1]-ankles[other][i0],forward[i1]))
            if step<=.05:rejected['nonForward']+=1;continue
            u=np.linspace(0,1,i1-i0+1)
            lift=float(np.max(a[i0:i1+1,1]-((1-u)*a[i0,1]+u*a[i1,1])))
            root_delta=X[i1,0]-X[i0,0]; root_delta[1]=0
            swings.append(dict(side=side,start=round(i0*dt,4),end=round(i1*dt,4),duration=(i1-i0)*dt,stepL=step,
                                liftL=lift,rootSpeedLps=float(np.linalg.norm(root_delta)/(dt*(i1-i0))),turnDegrees=float(abs(heading[i1]-heading[i0])*180/np.pi)))
    return dict(realFrames=len(X),seconds=float((len(X)-1)*dt),legUnits=length,
                sourceRootPathL=float(np.sum(np.linalg.norm(np.diff(X[:,0][:,[0,2]],axis=0),axis=1))),
                medianMovingSpeedLps=float(np.median(planar_speed[planar_speed>.15])) if (planar_speed>.15).any() else None,
                yawTravelDeg=float(np.sum(np.abs(np.diff(heading)))*180/np.pi),quietFrames=int((planar_speed<.10).sum()),
                contactFractions={s:float(c.mean()) for s,c in contacts.items()},unknownContactForce=True,
                uncoveredProxyFrames=int((~(contacts['Left']|contacts['Right'])).sum()),swings=swings,rejections=rejected)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--sources',nargs='+',required=True);p.add_argument('--out',required=True);a=p.parse_args()
    records=[]; unique={}
    for source in a.sources:
        path=Path(source)
        with path.open('rb') as f: ident=hashlib.file_digest(f,'sha256').hexdigest()
        row=dict(file=path.name,identity=ident)
        if ident not in unique:
            unique[ident]=path.name
            try: row.update(measure(path))
            except (ValueError,KeyError) as error: row['rejectedSourceReason']=str(error)
        else: row['identicalTo']=unique[ident]
        records.append(row)
    result=dict(schema='independent-biped-source-diagnostic-v0',records=records,uniqueSources=len(unique),uniqueValidSources=sum("realFrames" in r for r in records),
        uniqueRealFrames=sum(r.get('realFrames',0) for r in records),acceptedSwingProxies=sum(len(r.get('swings',[])) for r in records),
        meaning='All clips held out from current controller fitting; separate normal and baby-style session groups. Duplicates never counted twice. Source floor contacts are inferred low/slow proxies; no force, tail, ear, clothing or Aqua target motion truth. Different swing eligibility and uncorrected ankle data than the source-specific 82_11 fit; descriptive coverage only.')
    with Path(a.out).open('x',encoding='utf-8') as f:json.dump(result,f,indent=2,allow_nan=False)
    print(json.dumps({k:v for k,v in result.items() if k!='records'},indent=2))
    for r in records:
        print(r['file'],r.get('identicalTo'),r.get('realFrames'),len(r.get('swings',[])),r.get('rejectedSourceReason',''))
if __name__=='__main__':main()
