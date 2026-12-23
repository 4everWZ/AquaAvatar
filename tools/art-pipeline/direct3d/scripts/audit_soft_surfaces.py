"""Inspect local surface motion in a matched Aqua take, separating rigid translations from changes of shape.

Inputs: actual private GLB and runtime camera trace folder for one form. A reconstruction from FK alone
cannot include a post-skin shader. For supported Aqua takes, replay the exact recorded runtime material
field at triangle vertices; alternatively supply matching independently exported evaluated markers. The optional Lida path executes the installed reference's public numeric
chain_metrics on these same marker trajectories; no Blender scene, asset or remote service is modified.
"""
import argparse
import importlib.util
import json
import subprocess
from pathlib import Path
import numpy as np
from runtime_review_skin import RuntimeSkin, classify


def rigid_residual(a, b):
    a = a - a.mean(axis=0)
    b = b - b.mean(axis=0)
    u, _, vt = np.linalg.svd(a.T @ b)
    d = np.eye(3)
    d[-1, -1] = np.linalg.det(u @ vt)
    return 1000 * np.sqrt(np.sum((a @ u @ d @ vt - b) ** 2, axis=1).mean())


def chain_reference(path):
    if not path:
        return None
    source = Path(path).resolve(strict=True)
    if source.name != 'lida_spring_check.py':
        raise ValueError('Supply the installed Lida lida_spring_check.py reference implementation.')
    spec = importlib.util.spec_from_file_location("aqua_reference_spring_check", source)
    ref = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ref)
    return ref.chain_metrics


def read_parts(r, node_index, count):
    n = r.json['nodes'][node_index]
    skin = r.json['skins'][n['skin']] if 'skin' in n else None
    names = [q.get('name', '') for q in r.json['nodes']]
    if skin:
        joints = np.asarray(skin['joints'])
        ib = r.a(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
    pieces = []
    for p in r.json['meshes'][n['mesh']]['primitives']:
        a = p['attributes']
        v = r.a(a['POSITION'])
        tri = np.asarray(r.a(p['indices']), dtype=int).reshape(-1, 3)
        corners = v[tri]
        area = np.linalg.norm(np.cross(corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0]), axis=1)
        pieces.append((p, a, v, tri, area))
    total_area = sum(float(q[-1].sum()) for q in pieces)
    if total_area <= 0:
        raise ValueError(f"Empty surface {n['name']}")
    out = []
    for pi, (p, a, v, tri, area) in enumerate(pieces):
        if area.sum() < 1e-12:
            continue
        c = max(1, round(count * float(area.sum()) / total_area))
        cumulative = area.cumsum()
        fidx = np.searchsorted(cumulative, (.5+np.arange(c))*cumulative[-1]/c)
        vi = tri[fidx].ravel()
        h = np.c_[v[vi], np.ones(len(vi))]
        evidence = {'primitive': pi, 'faces': fidx.tolist()}
        leaf = np.zeros((c, 2))
        if skin and 'JOINTS_0' in a:
            ii = r.a(a['JOINTS_0'])[vi]
            w = r.a(a['WEIGHTS_0'])[vi].astype(float)
            w /= np.maximum(w.sum(1, keepdims=True), 1e-14)
            pre = np.einsum('nkij,nj,nk->nki', ib[ii], h, w)
            ji = joints[ii]
            for k, side in enumerate(('L', 'R')):
                is_leaf = np.isin(np.asarray(names)[ji], ['Aqua_fluke.' + side, 'Q fluke.' + side])
                leaf[:, k] = (w * is_leaf).sum(1).reshape(-1, 3).mean(1)
            def project(frame, ji=ji, pre=pre):
                return np.einsum('nkij,nkj->ni', frame[ji, :3], pre).reshape(-1, 3, 3).mean(1)
        else:
            def project(frame, node_index=node_index, h=h):
                return (h @ frame[node_index,:3].T).reshape(-1,3,3).mean(1)
        out.append((project, leaf, evidence))
    return out


def process(glb, folder, stride, points, lida=None, evaluated=None):
    mesh = RuntimeSkin(glb)
    meta = json.loads((folder/'daily-review-poses.json').read_text(encoding='utf8'))
    names = [n.get('name', f'Node_{i}') for i,n in enumerate(mesh.json['nodes'])]
    if names != meta['nodeNames']:
        raise ValueError('Wrong skeleton')
    sweep = meta['sweep']
    matrices = np.memmap(folder/sweep['bin'], dtype='<f4', mode='r',
                         shape=(sweep['frames'], sweep['nodes'], 4, 4)).transpose(0,1,3,2)
    source = None if not evaluated else np.load(evaluated, allow_pickle=False)
    post = meta.get('surfaceEvaluation') == 'post-skin'
    if post and (len(meta.get('blendFrames', [])) != sweep['frames'] or not any(q.get('surface') for q in meta['blendFrames'])):
        raise ValueError('Missing the material field actually used in the recorded frames.')
    motions = [(q['tick'], q['action']) for q in meta.get('events', [])]
    if not motions:  # Published 8 s predecessor.
        motions = [(90,'touch'),(200,'release'),(240,'turn and step'),(345,'sit')]
    events = sorted([(0,'rest'), *motions])
    hip = next(i for i,n in enumerate(names) if n in ('J_Bip_C_Hips','hips'))
    ts = np.unique(np.r_[np.arange(0,len(matrices),stride), [k for k,_ in events],len(matrices)-1])
    phases = [(t, events[i+1][0] if i+1<len(events) else len(matrices), label)
              for i,(t,label) in enumerate(events)]
    worlds = np.asarray(matrices[ts,hip])
    evidence = {'form':meta['form'],'ticks':len(matrices),'clockHz':sweep['tickRate'],
                'sampledTicks':ts.tolist(),'samplesPerSurface':points,'source':('evaluated render' if source is not None else 'recorded post-skin field and FK' if post else 'linear blend skin'),
                'units':'millimetres','regions':{}}
    for i,n in enumerate(mesh.json['nodes']):
        if 'mesh' not in n:continue
        role = classify(n.get('name',''))
        if role not in {'tail','bloomers','rim','overskirt','lining','tier 1','tier 2','inner flounce','outer flounce','edge trim'}:continue
        parts = read_parts(mesh,i,points)
        leaf = np.vstack([x[1] for x in parts])
        X = np.stack([np.vstack([q[0](matrices[t]) for q in parts]) for t in ts])
        if source is not None:
            key = f'node_{i}'
            if key not in source or not np.array_equal(source['ticks'], ts) or source[key].shape != X.shape:
                raise ValueError('Missing or mismatched evaluated samples: '+key)
            X = source[key]  # exact renderer positions for the identical material-triangle samples
        elif post and role=='tail':
            # The shader changes only this known caudal primitive. Its per-vertex warp
            # is nonlinear: transform all three corners, then average, exactly as rendered.
            req = json.dumps({'node':i,'parts':[q[2] for q in parts],'ticks':ts.tolist()}).encode()
            packet = subprocess.run(['node',str(Path(__file__).with_name('evaluated_tail_markers.mjs')),str(glb),str(folder)],
                                    input=req,stdout=subprocess.PIPE,check=True).stdout
            exact=np.frombuffer(packet,dtype='<f4')
            if exact.size!=X.size or not np.isfinite(exact).all():raise ValueError('Incomplete evaluated material marker data.')
            X=exact.reshape(X.shape)
        work = {'whole':np.ones(X.shape[1],dtype=bool)}
        if role=='tail':
            for k,side in enumerate(('L','R')):work['leafBone.'+side] = leaf[:,k]>=.5
        out = {}
        for label,mask in work.items():
            if mask.sum()<8:continue
            coords=X[:,mask]
            rms = np.array([rigid_residual(coords[0],v) for v in coords])
            centre = coords.mean(axis=1)
            pos = np.r_[centre[0],1.]
            fixed = np.einsum('nij,j->ni',worlds,np.linalg.solve(worlds[0],pos))[:,:3]
            sub={'samples':int(mask.sum()),'phases':{}}
            for a,b,stage in phases:
                inside=(ts>=a)&(ts<b);peak=int(np.argmax(np.where(inside,rms,-1)))
                sub['phases'][stage]={'rigidResidualRmsMaxMm':round(float(rms[peak]),4),'observedTick':int(ts[peak])}
            if lida:
                rest=np.searchsorted(ts,motions[0][0]) if motions else 1
                q=lida(centre,fixed,rest_frames=rest,motion=(rest,len(ts)))
                sub['lidaRelativeToHips']={k:(round(1000*v,4) if k!='finite' else v) for k,v in q.items()}
            out[label]=sub
        evidence['regions'][n['name']]={'role':role,'observations':out}
    return evidence


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--glb',type=Path,required=True);p.add_argument('--capture',type=Path,required=True)
    p.add_argument('--out',type=Path,required=True);p.add_argument('--every',type=int,default=3)
    p.add_argument('--samples',type=int,default=400);p.add_argument('--lida-spring-check',type=Path)
    p.add_argument('--evaluated',type=Path,help='Matching evaluated material triangle positions: NPZ ticks, node_<index> [sampledTick,point,xyz].')
    a=p.parse_args()
    if not 1<=a.every<=6 or not 100<=a.samples<=3000:
        p.error('Use --every 1..6 and --samples 100..3000.')
    result=process(a.glb,a.capture,a.every,a.samples,chain_reference(a.lida_spring_check),a.evaluated)
    # Results are private project records. An accidental overwrite must be explicit at the workflow level.
    with a.out.open('x',encoding='utf8') as f:json.dump(result,f,ensure_ascii=False,indent=2);f.write('\n')
    print(f"{result['form']}: {len(result['regions'])} surfaces / {len(result['sampledTicks'])} actual samples in time -> {a.out}")
