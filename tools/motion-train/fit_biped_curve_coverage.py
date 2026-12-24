"""CPU fit of three horizontal/three vertical coefficients on independent source takes.

Current one-source prior, analytic baseline and pooled candidate scored on identical
raw, ankle-path swing proxies. No runtime mutation, retarget or source 3D replay.
"""
import argparse,json,re
from pathlib import Path
import numpy as np
from scipy.optimize import lsq_linear
from fit_contact_phase import load_bvh


def basis(u):
    r=(u*(1-u))**2; v=2*u-1
    return np.stack([r,r*v,r*v*v],axis=-1)


def bernstein(u):
    return np.sin(np.pi*u)[:,None]*np.stack([(1-u)**2,2*u*(1-u),u*u],axis=-1)


def fit_curves(rows):
    u=np.linspace(0,1,33); n=len(rows); assert n>0
    groups={r['group']for r in rows}; count={g:sum(r['group']==g for r in rows)for g in groups}
    weight=np.repeat([np.sqrt(n/(len(groups)*count[r['group']])) for r in rows],len(u))
    B=np.tile(basis(u),(n,1)); base=u*u*(3-2*u)
    V=np.concatenate([r['horizontal']-base for r in rows]); A=B*weight[:,None]
    C=np.linalg.solve(A.T@A+np.eye(3)*1e-4,A.T@(V*weight))
    grid=np.linspace(0,1,257); gb=grid*grid*(3-2*grid)
    lo,hi=0.,1.
    for _ in range(24):
        mid=(lo+hi)/2
        if np.min(np.diff(gb+basis(grid)@(C*mid)))>=-1e-9:lo=mid
        else:hi=mid
    C*=lo
    V=np.concatenate([r['vertical'] for r in rows]); W=np.tile(bernstein(u),(n,1))*weight[:,None]
    fit=lsq_linear(W,V*weight,bounds=(.12,np.inf))
    if not fit.success:raise ValueError('Constrained curve fit failed')
    b=fit.x; vertical=np.array([.25*b[0]+.5*b[1]+.25*b[2],.5*(b[2]-b[0]),.25*b[0]-.5*b[1]+.25*b[2]])
    vg=np.sin(np.pi*grid)*(vertical[0]+vertical[1]*(2*grid-1)+vertical[2]*(2*grid-1)**2)
    vertical/=max(1e-7,vg.max())
    return C,vertical


def predictions(coeff):
    u=np.linspace(0,1,33);v=2*u-1;h=u*u*(3-2*u)+basis(u)@coeff[0]
    z=np.maximum(0,np.sin(np.pi*u)*(coeff[1][0]+coeff[1][1]*v+coeff[1][2]*v*v))
    return h,z


def evaluate(rows,coefs):
    report={}
    for name,coeff in coefs.items():
        h,z=predictions(coeff);groups={}
        for row in rows:
            err=[np.sqrt(np.mean((h-row['horizontal'])**2)),np.sqrt(np.mean((z-row['vertical'])**2))]
            groups.setdefault(row['group'],[]).append(err)
        means=[np.mean(v,axis=0)for v in groups.values()]
        report[name]=dict(groupBalancedRMSE=(np.mean(means,axis=0).tolist() if means else None),
           byGroup={str(k):dict(swings=len(v),horizontalRMSE=float(np.mean(v,axis=0)[0]),verticalRMSE=float(np.mean(v,axis=0)[1])) for k,v in sorted(groups.items())})
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--coverage',required=True);p.add_argument('--directory',required=True);p.add_argument('--baseline',required=True);p.add_argument('--out',required=True);a=p.parse_args()
    records=json.loads(Path(a.coverage).read_text())['records']; root=Path(a.directory); rows=[]; excluded=[]
    # Source-family split fixed before fitting: subjects 91 and 105 are known identical,
    # 133-style entirely held out. Session ID does not certify a unique person.
    train={7,8,16,91,105}; holdout_normal={38,47,56,17}; style={133}
    for record in records:
        if 'realFrames' not in record:continue
        group=int(record['file'].split('_')[0]); group=91 if group==105 else group
        split='train' if group in train else ('stylized-holdout' if group in style else 'ordinary-holdout' if group in holdout_normal else 'unused')
        if split=='unused':continue
        names,_,_,X,_,dt=load_bvh(root/record['file']); X=X[1:]/record['legUnits'];u=np.linspace(0,1,33)
        for swing in record['swings']:
            if swing['turnDegrees']>25 or swing['liftL']<.025:
                excluded.append({'file':record['file'],'reason':'turn or little vertical lift'});continue
            t0=round(swing['start']/dt);t1=round(swing['end']/dt);ankle=X[t0:t1+1,names.index(swing['side']+'Foot')];assert len(ankle)>=3
            phase=np.linspace(0,1,len(ankle));delta=ankle[-1]-ankle[0];delta[1]=0
            raw=(ankle-ankle[0])@delta/(delta@delta)
            y=ankle[:,1]-((1-phase)*ankle[0,1]+phase*ankle[-1,1]); vertical=np.maximum(0,y)/max(.025,float(y.max()))
            rows.append(dict(group=group,split=split,horizontal=np.interp(u,phase,raw),vertical=np.interp(u,phase,vertical)))
    old=json.loads(re.search(r'export const contactPhaseCoefficients=(\{.*\});',Path(a.baseline).read_text()).group(1))
    selected=[r for r in rows if r['split']=='train']; assert len(set(r['group'] for r in selected))>=3
    coefs={'existing-one-session':(np.asarray(old['swingHorizontalResidual']),np.asarray(old['swingVerticalPolynomial'])),
           'analytic':(np.zeros(3),np.asarray([1.,0,0])),'group-balanced-pooled':fit_curves(selected)}
    result=dict(counts={s:sum(r['split']==s for r in rows)for s in ('train','ordinary-holdout','stylized-holdout')},
        excluded=len(excluded),coefficients={k:[v[0].tolist(),v[1].tolist()]for k,v in coefs.items()},
        evaluations={s:evaluate([r for r in rows if r['split']==s],coefs)for s in ('train','ordinary-holdout','stylized-holdout')},
        interpretation='Normalized phase path fit only, with equally weighted source sessions. Both candidate and old prior scored against same raw trajectories. Current prior was fitted with source-specific corrections; this different proxy tests descriptive transfer, not visual acceptability. No runtime changes.')
    with Path(a.out).open('x',encoding='utf-8')as f:json.dump(result,f,indent=2,allow_nan=False)
    print(json.dumps({s:{k:v['groupBalancedRMSE']for k,v in score.items()} for s,score in result['evaluations'].items()},indent=2));print(result['counts'],result['excluded'])
if __name__=='__main__':main()
