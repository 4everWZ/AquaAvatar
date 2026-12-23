"""Measure visible collar strain and pelvis-relative mounting drift using the same runtime samples as the triangle audit."""
from pathlib import Path
import json
import sys
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parent))
from runtime_review_skin import RuntimeSkin

ROOT=Path(__file__).resolve().parents[4]/'.local/reviews/volume-graft'

def audit(path,form,states):
    s=RuntimeSkin(path);j=s.json;name='Aqua Q reference caudal skin' if form=='chibi' else 'Aqua Mature | Pelvis-to-flukes'
    n=next(n for n in j['nodes'] if n.get('name')==name);sk=j['skins'][n['skin']];ns=[j['nodes'][i]['name'] for i in sk['joints']]
    ih=ns.index('J_Bip_C_Hips' if form=='chibi' else 'hips');a=j['meshes'][n['mesh']]['primitives'][0]['attributes']
    joint=s.a(a['JOINTS_0']);wv=s.a(a['WEIGHTS_0']);pinned=((joint==ih)*wv).sum(1)>.99999
    pts={};local={}
    for key,pose in states.items():
        pts[key],ff,_=s.project(pose['world'])[name];m=np.array(pose['world'][sk['joints'][ih]]).reshape(4,4).T
        local[key]=(pts[key]-m[:3,3])@np.linalg.inv(m[:3,:3]).T
    v=pts['neutral'];e=np.unique(np.sort(np.vstack([ff[:,[0,1]],ff[:,[1,2]],ff[:,[2,0]]]),axis=1),axis=0)
    length=np.linalg.norm(v[e[:,1]]-v[e[:,0]],axis=1);ceiling=.2 if form=='chibi' else .54
    mask=(length>.001)&(v[e].mean(1)[:,1]>ceiling);e=e[mask];length=length[mask]
    area=lambda p:np.linalg.norm(np.cross(p[ff[:,1]]-p[ff[:,0]],p[ff[:,2]]-p[ff[:,0]]),axis=1)
    a0=area(v);sel=(a0>1e-8)&(v[ff].mean(1)[:,1]>ceiling)
    out={'pelvisOnlyVertices':int(pinned.sum()),'upperEdgesLongerThan1Mm':len(e),'upperTriangleCount':int(sel.sum()),'poses':{}}
    for k,x in pts.items():
        ra=np.linalg.norm(x[e[:,1]]-x[e[:,0]],axis=1)/length
        drift=np.linalg.norm(local[k][pinned]-local['neutral'][pinned],axis=1)
        out['poses'][k]={'maxPelvisRelativeDriftMm':round(1000*float(drift.max()),4) if len(drift) else None,
          'shaftEdgeP01P50P99':np.round(np.quantile(ra,[.01,.5,.99]),3).tolist(),
          'upperFractionTrianglesBelowHalfNeutralArea':round(float(np.mean(area(x)[sel]/a0[sel]<.5)),4),
          'tailTravelMaxMm':round(float(np.linalg.norm(x-v,axis=1).max()*1000),2),'lowestWorldMm':round(float(x[:,1].min()*1000),2)}
    return out

if __name__=='__main__':
    for f in ['chibi','mature']:
        base=ROOT/f;d=base/'waist-fit';res={}
        for what,p in [('original',base/'Aqua.glb'),('guide',d/'Aqua.glb')]:
            poses=json.loads((d/f'{what}-review-poses.json').read_text())['poses'];res[what]=audit(p,f,poses)
        (d/'kinematics.json').write_text(json.dumps(res,indent=2)+'\n',encoding='utf8')
        print(f,{w:(x['pelvisOnlyVertices'],x['poses']['midlift']) for w,x in res.items()})
