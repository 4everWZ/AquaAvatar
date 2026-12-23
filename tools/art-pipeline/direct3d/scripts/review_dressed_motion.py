"""Measure exact recorded desktop motion: dressed skin, both shoes, and the actual seat prop."""
import argparse
import json
import re
from pathlib import Path
import sys
import numpy as np
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from outer_sweep import by_mesh, intersections
from runtime_review_skin import RuntimeSkin
from study_outer_pivot import ROOT, FORMS
from waist_geometry import contacts

def leaf_weights(r,name):
    j=r.json;node=next(n for n in j['nodes'] if n.get('name')==name);parts=[]
    for prim in j['meshes'][node['mesh']]['primitives']:
        a=prim['attributes'];weights=r.a(a['WEIGHTS_0']).astype(float);ii=r.a(a['JOINTS_0'])
        gl_joints=np.asarray(j['skins'][node['skin']]['joints']);names=np.asarray([n.get('name','') for n in j['nodes']])
        leaf=np.isin(names[gl_joints[ii]],('Q fluke.L','Q fluke.R','Aqua_fluke.L','Aqua_fluke.R'))
        parts.append((weights*leaf).sum(1)>=.5*np.maximum(weights.sum(1),1e-10))
    return np.concatenate(parts)

def shoe_projector(s):
    j=s.json;names=np.array([n.get('name','') for n in j['nodes']]);parts={'L':[],'R':[]}
    for node in j['nodes']:
        if 'mesh' not in node or 'skin' not in node:continue
        sk=j['skins'][node['skin']];joint=np.array(sk['joints']);ib=s.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
        for pr in j['meshes'][node['mesh']]['primitives']:
            mi=pr.get('material');mat=j['materials'][mi].get('name','') if mi is not None else ''
            if not re.search('patent shoes|Shoes_01_CLOTH',mat,re.I):continue
            a=pr['attributes'];v=s.a(a['POSITION']);ii=s.a(a['JOINTS_0']);w=s.a(a['WEIGHTS_0']).astype(float)
            w/=np.maximum(w.sum(1,keepdims=True),1e-10);used=np.unique(s.a(pr['indices']));jia=names[joint[ii]]
            for side in parts:
                allowed=np.isin(jia,['J_Bip_'+side+'_Foot','J_Bip_'+side+'_ToeBase','foot.'+side,'toe.'+side,'toes.'+side])
                chosen=used[(w[used]*allowed[used]).sum(1)>.5]
                if len(chosen):parts[side].append((joint,ib,ii[chosen],w[chosen],v[chosen]))
    if not all(parts.values()):raise ValueError('both independently identified original shoe materials required')
    def project(world):
        out={}
        for side,group in parts.items():
            low=float('inf')
            for joint,ib,ii,w,v in group:
                pal=world[joint]@ib;y=np.zeros(len(v))
                for k in range(4):
                    m=pal[ii[:,k],1,:];y+=(np.einsum('ni,ni->n',v,m[:,:3])+m[:,3])*w[:,k]
                low=min(low,float(y.min()))
            out[side]=low
        return out
    return project

def run(form,meta_path):
    meta=json.loads(meta_path.read_text(encoding='utf8'));s=meta['sweep'];model=ROOT/form/'water-silk'/'Aqua.glb';r=RuntimeSkin(model)
    names=[n.get('name',f'Node_{i}') for i,n in enumerate(r.json['nodes'])]
    if meta['nodeNames']!=names or s['tickRate']!=60:raise ValueError('wrong skeleton or clock')
    aa=np.memmap(meta_path.parent/s['bin'],dtype='<f4',mode='r',shape=(s['frames'],s['nodes'],4,4)).transpose(0,1,3,2)
    fn=FORMS[form][0];body=by_mesh(r,aa[0],all_layers=True);mask=leaf_weights(r,fn);hip=names.index('J_Bip_C_Hips' if form=='chibi' else 'hips')
    if mask.sum()<100:raise ValueError('missing weighted fluke surface')
    shoes=shoe_projector(r);ref=shoes(aa[0]);rows=[]
    for tick,world in enumerate(aa):
        gg=body(world);leaves=gg[fn][1][mask];sole=shoes(world)
        rows.append({'tick':tick,'hipToHighestLeafMm':round(float(world[hip,1,3]-leaves[:,1].max())*1000,2),
              'lowestLeafYMm':round(float(leaves[:,1].min())*1000,2),'absoluteSoleYMm':{k:round(v*1000,2) for k,v in sole.items()},'soleRelativeToStandingMm':{k:round((v-ref[k])*1000,2) for k,v in sole.items()},
              'tailVsClothTriangles':intersections(gg,fn)})
    seat={}
    for k,p in meta.get('poses',{}).items():
        if not p.get('support'):continue
        full=r.project(p['world']);_,hit=contacts(full,p['support']);seat[k]={'tailVsSeatTriangles':sum(q['touchedMeshTriangles'] for q in hit.values() if q['role']=='tail'),'garmentVsSeatTriangles':{name:q['touchedMeshTriangles'] for name,q in hit.items() if q['role']!='tail'}}
    categories=rows[0]['tailVsClothTriangles']
    summary={'form':form,'frames':len(rows),'clockHz':s['tickRate'],'weightedLeafVertices':int(mask.sum()),
             'minHipAboveHighestLeafMm':min(q['hipToHighestLeafMm'] for q in rows),
             'lowestLeafYRangeMm':[min(q['lowestLeafYMm'] for q in rows),max(q['lowestLeafYMm'] for q in rows)],
             'relativeSoleRangeMm':{k:[min(q['soleRelativeToStandingMm'][k] for q in rows),max(q['soleRelativeToStandingMm'][k] for q in rows)] for k in ref},
             'absoluteSoleRangeMm':{k:[min(q['absoluteSoleYMm'][k] for q in rows),max(q['absoluteSoleYMm'][k] for q in rows)] for k in ref},
             'contacts':{k:{'frames':sum(q['tailVsClothTriangles'][k]>0 for q in rows),'maxTriangles':max(q['tailVsClothTriangles'][k] for q in rows)} for k in categories},'renderedSeat':seat}
    (meta_path.parent/'dressed-motion.json').write_text(json.dumps({'summary':summary,'frames':rows},indent=2)+'\n',encoding='utf8')
    print('AQUA_DAILY_DRESSED',json.dumps(summary,ensure_ascii=True),flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--form',choices=FORMS,required=True);p.add_argument('--capture',type=Path,required=True);a=p.parse_args(sys.argv[sys.argv.index('--')+1:]);run(a.form,a.capture)
