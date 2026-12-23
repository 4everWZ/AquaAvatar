"""Bake the desktop renderer's joint matrices for review, preserving the original glTF materials and UVs."""
import json
import struct
from pathlib import Path
import numpy as np

TYPES={5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}
SIZE={'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16,'SCALAR':1}

class RuntimeSkin:
    def __init__(self,path):
        raw=Path(path).read_bytes();n,tag=struct.unpack_from('<I4s',raw,12)
        if tag!=b'JSON':raise ValueError('expected GLB JSON header')
        self.json=json.loads(raw[20:20+n]);sz,tag=struct.unpack_from('<I4s',raw,20+n)
        if tag!=b'BIN\0':raise ValueError('missing binary chunk')
        self.bin=raw[28+n:28+n+sz]
    def a(self,index):
        a=self.json['accessors'][index];v=self.json['bufferViews'][a['bufferView']]
        dtype=np.dtype(TYPES[a['componentType']]);width=SIZE[a['type']]
        out=np.ndarray((a['count'],width),dtype=dtype,buffer=self.bin,
            offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',dtype.itemsize*width),dtype.itemsize))
        return out.astype(np.float64)/np.iinfo(dtype).max if a.get('normalized') and dtype.kind=='u' else out
    def project(self,world,write=None):
        # Exact vertex shader convention: world[joint] @ inverseBind[joint], normalized four weights.
        world=np.asarray(world).reshape(-1,4,4).transpose(0,2,1)
        palettes=[world[skin['joints']] @ self.a(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1) for skin in self.json['skins']]
        b=bytearray(self.bin[:self.json['buffers'][0]['byteLength']]) if write else None
        j=self.json.copy();j['bufferViews']=list(j['bufferViews']);j['accessors']=list(j['accessors'])
        j['nodes']=[];j['meshes']=[];j.pop('skins',None);j.pop('animations',None);parts={}
        def add(arr,bounds=False):
            data=np.ascontiguousarray(arr,dtype='<f4');b.extend(b'\0'*(-len(b)%4));idx=len(j['bufferViews'])
            j['bufferViews'].append({'buffer':0,'byteOffset':len(b),'byteLength':data.nbytes,'target':34962});b.extend(data.tobytes())
            a={'bufferView':idx,'componentType':5126,'count':len(data),'type':'VEC3'}
            if bounds:a.update(min=data.min(0).tolist(),max=data.max(0).tolist())
            j['accessors'].append(a);return len(j['accessors'])-1
        for i,node in enumerate(self.json['nodes']):
            if 'mesh' not in node:continue
            mesh=self.json['meshes'][node['mesh']];name=node.get('name','');new=[];allv=[];allf=[];size=0
            if not write and not classify(name) and not (name.startswith('Mzkagami | Original full body') or name=='Body'):continue
            for p in mesh['primitives']:
                matname=self.json['materials'][p['material']].get('name','') if 'material' in p else ''
                historical=('base onepiece' if name.startswith('Mzkagami | Original full body') and '_Onepiece_' in matname else 'base upper atlas' if name=='Body' and matname=='Material_upper_body' else None)
                if not write and not classify(name) and not historical:continue
                attrs=dict(p['attributes']);points=self.a(attrs['POSITION']);norm=self.a(attrs['NORMAL']) if write and 'NORMAL' in attrs else None
                indices=self.a(p['indices']).reshape(-1,3) if 'indices' in p else np.arange(len(points)).reshape(-1,3)
                if 'skin' in node and 'JOINTS_0' in attrs:
                    ids=self.a(attrs['JOINTS_0']);weights=self.a(attrs['WEIGHTS_0']).astype(np.float64);s=weights.sum(axis=1);on=s>.0001
                    weights/=np.where(on,s,1)[:,None];palette=palettes[node['skin']]
                    mat=sum(palette[ids[:,k],:3,:]*weights[:,k,None,None] for k in range(4))
                    mat[~on]=world[i][:3,:];posed=np.einsum('ijk,ik->ij',mat[:,:,:3],points)+mat[:,:,3]
                    if norm is not None:norm=np.einsum('ijk,ik->ij',mat[:,:,:3],norm)
                else:
                    posed=points@world[i][:3,:3].T+world[i][:3,3]
                    if norm is not None:norm=norm@world[i][:3,:3].T
                if classify(name):allv.append(posed.copy());allf.append(indices.astype(np.int32)+size);size+=len(posed)
                if historical:parts[name+' / '+matname]=(posed.copy(),indices.astype(np.int32),historical)
                if write:
                    attrs.pop('JOINTS_0',None);attrs.pop('WEIGHTS_0',None);attrs['POSITION']=add(posed,True)
                    if norm is not None:attrs['NORMAL']=add(norm/np.maximum(np.linalg.norm(norm,axis=1,keepdims=True),1.e-9))
                    q=p.copy();q['attributes']=attrs;q.pop('targets',None);new.append(q)
            if allv:parts[name]=(np.vstack(allv),np.vstack(allf),classify(name))
            if write:
                j['nodes'].append({'name':name,'mesh':len(j['meshes'])});j['meshes'].append({'name':name,'primitives':new})
        if write:
            j['scenes']=[{'nodes':list(range(len(j['nodes'])))}];j['scene']=0;j['buffers']=[{'byteLength':len(b)}]
            js=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode();js+=b' '*(-len(js)%4);b.extend(b'\0'*(-len(b)%4))
            with open(write,'wb') as fp:
                fp.write(struct.pack('<4sII',b'glTF',2,28+len(js)+len(b))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(b),b'BIN\0'));fp.write(b)
        return parts

def classify(name):
    if name in ('Aqua Q reference caudal skin','Aqua Mature | Pelvis-to-flukes'):return 'tail'
    if 'Under-skirt bloomers' in name:return 'bloomers'
    if 'Tail-hole ruffle' in name:return 'rim'
    if name.startswith('Pleated navy overskirt') or name in ('Aqua | Draped skirt left','Aqua | Draped skirt right'):return 'overskirt'
    if name.startswith('Ruffled gathered petticoat'):return name.split('petticoat ')[1]
    if name in ('Q05 pleated underskirt','Q05 skirt lining','06 | Pleated rear lining'):return 'lining'
    if 'inner gathered lavender' in name:return 'inner flounce'
    if 'outer gathered ivory' in name:return 'outer flounce'
    if name.startswith(('Continuous hem border','Rounded ruffle piping')):return 'edge trim'
    return None
