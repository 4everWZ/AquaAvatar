"""Offline actual submitted-tail palette reviewer; no device or renderer access."""
from __future__ import annotations
import base64
import hashlib
import json
import math
import struct
from pathlib import Path

from rear_hair_review import M_ROUNDED as MODEL, M_HEEL
MAX_STEP_MM = 25.
MIN_Y_MM = -1.

def review_tail_palettes(model: Path, receipt: dict, *, expected_model=MODEL) -> dict:
    import numpy as np
    raw = model.read_bytes()
    if expected_model not in (MODEL,M_HEEL) or hashlib.sha256(raw).hexdigest() != expected_model or receipt.get('model') != expected_model:
        raise ValueError('not the exact requested floor asset')
    magic, version, size, jsize, jtype = struct.unpack_from('<5I', raw, 0)
    if magic != 0x46546c67 or version != 2 or size != len(raw) or jtype != 0x4e4f534a:
        raise ValueError('unsupported GLB')
    doc = json.loads(raw[20:20+jsize])
    bsize, btype = struct.unpack_from('<2I',raw,20+jsize)
    data = memoryview(raw)[28+jsize:28+jsize+bsize]
    if btype != 0x004e4942 or len(doc['buffers']) != 1:
        raise ValueError('unsupported BIN')
    node = doc['nodes'][246]; primitive = doc['meshes'][0]['primitives'][0]
    if node.get('mesh') != 0 or node.get('skin') != 0 or primitive.get('targets') or receipt.get('owner') != 246 or receipt.get('mesh') != 0 or receipt.get('primitive') != 0:
        raise ValueError('wrong actual tail binding')
    def accessor(i, kind, typ):
        a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']]
        if a.get('sparse') or a.get('normalized') or v['buffer']!=0 or a['type']!=kind or a['componentType']!=typ:
            raise ValueError('unsupported accessor')
        dt={5121:'u1',5123:'<u2',5126:'<f4'}[typ]
        width={'SCALAR':1,'VEC3':3,'VEC4':4}[kind]
        item=np.dtype(dt).itemsize
        stride=v.get('byteStride',item*width)
        start=v.get('byteOffset',0)+a.get('byteOffset',0)
        if stride < width*item or start+(a['count']-1)*stride+width*item>v.get('byteOffset',0)+v['byteLength']:
            raise ValueError('accessor outside view')
        return np.ndarray((a['count'],width),dtype=dt,buffer=data,offset=start,strides=(stride,item))
    attrs=primitive['attributes']
    pos=accessor(attrs['POSITION'],'VEC3',5126)
    idx=np.unique(accessor(primitive['indices'],'SCALAR',5123))
    joints=accessor(attrs['JOINTS_0'],'VEC4',5121)[idx]
    weights=accessor(attrs['WEIGHTS_0'],'VEC4',5126)[idx].astype(np.float64)
    if len(pos)!=18914 or len(idx)!=18914 or receipt.get('vertices')!=len(idx) or receipt.get('indices')!=111168 or np.any(weights<0) or np.any(weights.sum(axis=1)<=.0001):
        raise ValueError('wrong actual index/weight domain')
    weights/=weights.sum(axis=1,keepdims=True)
    used=sorted(set(joints[weights>0].tolist()))
    if receipt.get('paletteJoints')!=used:
        raise ValueError('actual tail palette joint mismatch')
    # Static material points, grouped by consuming joint. No interpolation of
    # unrelated poses or hidden source. Palette is already actual renderer W*IBM.
    terms=[]
    points=np.column_stack([pos[idx],np.ones(len(idx),dtype=np.float32)]).astype(np.float64)
    for j in used:
        w=np.sum(np.where(joints==j,weights,0.),axis=1);sel=np.flatnonzero(w>0)
        terms.append((sel,points[sel]*w[sel,None]))
    def skin(palette):
        m=palette.reshape((-1,4,4)).transpose(0,2,1)[:,:3,:]
        output=np.zeros((len(idx),3),dtype=np.float64)
        for k,(sel,mat) in enumerate(terms):
            output[sel]+=np.einsum('ij,kj->ik',mat,m[k],optimize=False)
        if not np.isfinite(output).all(): raise ValueError('nonfinite reconstructed surface')
        return output
    result=[]
    for t in receipt.get('transitions',[]):
        frames=t['frames'];palette=np.frombuffer(base64.b64decode(t['paletteF32LE'],validate=True),dtype='<f4')
        if len(frames)!=t['count']+1 or not 4<=len(frames)<=1001 or palette.size!=len(frames)*len(used)*16 or not np.isfinite(palette).all():
            raise ValueError('wrong actual palette/frame count')
        palette=palette.reshape((len(frames),len(used),16))
        prior=None;minimum=(math.inf,None,None);worst=None;first=None;gaps=[];details=[];checks=0;max_fixed_error=0.;violations=[]
        checkpoints=[t['start']['from'],t['start']['at'],*t.get('selected',[]),t['end']]
        for n,(meta,pal) in enumerate(zip(frames,palette)):
            xyz=skin(pal)*1000.
            min_i=int(np.argmin(xyz[:,1]));low=float(xyz[min_i,1]);draw=meta['draw']
            if low<minimum[0]:minimum=(low,int(idx[min_i]),draw)
            for check in checkpoints:
                if check['draw']!=draw:continue
                for item in check['fixed']:
                    index=int(item['vertex'])
                    k=int(np.searchsorted(idx,index))
                    if k>=len(idx) or int(idx[k])!=index:raise ValueError('missing fixed material')
                    error=float(np.linalg.norm(xyz[k]-item['worldMm']))
                    checks+=1;max_fixed_error=max(max_fixed_error,error)
            if prior is not None:
                before=frames[n-1];delta=xyz-prior;hip=np.asarray(meta['hip'])-np.asarray(before['hip'])
                absolute=np.linalg.norm(delta,axis=1);relative=np.linalg.norm(delta-hip,axis=1)
                k=int(np.argmax(relative));q=int(np.argmax(absolute));steps=meta['ticks']-before['ticks']
                row={'fromDraw':before['draw'],'draw':draw,'bodyDtMs':meta['body']-before['body'],'wallDtMs':meta['wall']-before['wall'],
                     'steps':steps,'maxExtraMm':float(relative[k]),'extraVertex':int(idx[k]),'maxAbsoluteMm':float(absolute[q]),'absoluteVertex':int(idx[q]),'hipMm':float(np.linalg.norm(hip)),
                     'minYmm':low,'minVertex':int(idx[min_i])}
                if worst is None or row['maxExtraMm']>worst['maxExtraMm']:worst=row
                if n==1:first=row
                if steps>1 or steps<0 or row['bodyDtMs']>45 or row['wallDtMs']>100:
                    gaps.append(row)
                if (steps==1 and row['maxExtraMm']>MAX_STEP_MM) or (steps==0 and row['maxAbsoluteMm']>.05):
                    violations.append(row)
                if n==1 or meta['body']-frames[1]['body']<=200.001 or n==len(frames)-1:details.append(row)
            prior=xyz
        rest=t.get('jRest') or {}
        j_ok=t['kind']!='entry' or (rest.get('authoredRest') is True and len(rest.get('segments',[]))==7 and rest.get('elapsedMs',0)>=6000 and rest.get('elapsedBodyMs',0)>=6000 and rest.get('stableSpanMs',0)>=250 and rest.get('stableDraws',0)>=4 and rest.get('maxSegmentRad',1)<=.015 and rest.get('maxFixedMm',100)<=5 and len(rest.get('leafMinMm',[]))==2 and all(0<=y<=30 for y in rest['leafMinMm']))
        valid=bool(j_ok and t.get('passed') and first and first['steps']==1 and not gaps and not violations and minimum[0]>=MIN_Y_MM and checks>=19*3 and max_fixed_error<.02)
        result.append({'kind':t['kind'],'passed':valid,'first':first,'maximum':worst,'minimum':{'yMm':minimum[0],'vertex':minimum[1],'draw':minimum[2]},
                       'gaps':gaps,'stepViolations':violations,'fixedChecks':checks,'maxFixedErrorMm':max_fixed_error,'first200AndFinal':details,'wholeTailFrames':len(frames)})
    return {'passed':receipt.get('passed') is True and len(result)==2 and {x['kind'] for x in result}=={'entry','wake'} and all(x['passed'] for x in result),
            'maxExtraPerBodyStepMm':MAX_STEP_MM,'groundMinimumMm':MIN_Y_MM,
            'scope':'offline complete actual indexed tail reconstructed from submitted Float32 GPU joint palettes; missing body-step draw remains unknown; not exact between-display swept geometry', 'transitions':result}

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('glb',type=Path)
    parser.add_argument('report',type=Path)
    args=parser.parse_args()
    record=json.loads(args.report.read_text(encoding='utf-8'))
    print(json.dumps(review_tail_palettes(args.glb,record.get('tailContinuity',record)),ensure_ascii=False,indent=2))
