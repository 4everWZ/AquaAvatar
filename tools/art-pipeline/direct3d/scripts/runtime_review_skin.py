"""Bake the desktop renderer's joint matrices for review, preserving the original glTF materials and UVs."""
import json
import struct
from pathlib import Path
import numpy as np

TYPES={5126:'<f4',5125:'<u4',5123:'<u2',5122:'<i2',5121:'u1',5120:'i1'}
SIZE={'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16,'SCALAR':1}

class RuntimeSkin:
    def __init__(self,path):
        raw=Path(path).read_bytes();n,tag=struct.unpack_from('<I4s',raw,12)
        if tag!=b'JSON':raise ValueError('expected GLB JSON header')
        self.json=json.loads(raw[20:20+n]);sz,tag=struct.unpack_from('<I4s',raw,20+n)
        if tag!=b'BIN\0':raise ValueError('missing binary chunk')
        self.bin=raw[28+n:28+n+sz]
    def a(self,index):
        # Sparse glTF accessors can have an interleaved base, or an implicit all-zero base.
        a=self.json['accessors'][index]
        dtype=np.dtype(TYPES[a['componentType']]);width=SIZE[a['type']];count=a['count']
        def view(ref,relative,n,w,dt,tight=False):
            v=self.json['bufferViews'][ref];step=dt.itemsize*w
            stride=step if tight else v.get('byteStride',step)
            if relative<0 or n<0 or stride<step or (n and relative+(n-1)*stride+step>v['byteLength']):
                raise ValueError('accessor outside its buffer view')
            return np.ndarray((n,w),dtype=dt,buffer=self.bin,offset=v.get('byteOffset',0)+relative,
                              strides=(stride,dt.itemsize))
        out=(view(a['bufferView'],a.get('byteOffset',0),count,width,dtype)
             if 'bufferView' in a else np.zeros((count,width),dtype=dtype))
        sparse=a.get('sparse')
        if sparse:
            n=sparse['count'];ind=sparse['indices'];value=sparse['values']
            if ind['componentType'] not in (5121,5123,5125):raise ValueError('invalid sparse index type')
            ids=view(ind['bufferView'],ind.get('byteOffset',0),n,1,np.dtype(TYPES[ind['componentType']]),True).ravel()
            if n and (ids[-1]>=count or np.any(ids[1:]<=ids[:-1])):raise ValueError('invalid sparse indices')
            out=out.copy()
            out[ids]=view(value['bufferView'],value.get('byteOffset',0),n,width,dtype,True)
        if a.get('normalized') and dtype.kind in ('i','u'):
            out=out.astype(np.float64)/np.iinfo(dtype).max
            if dtype.kind=='i':np.maximum(out,-1,out=out)
        return out

    def _skin_palette(self,world,skin):
        joints=world[skin['joints']]
        ib=skin.get('inverseBindMatrices')
        return joints if ib is None else joints@self.a(ib).reshape(-1,4,4).transpose(0,2,1)

    def _surface(self,prim,model,palette,weights,with_normals):
        attrs=prim['attributes'];points=self.a(attrs['POSITION'])
        norm=self.a(attrs['NORMAL']) if with_normals and 'NORMAL' in attrs else None
        if weights is not None:
            targets=prim.get('targets',[]);weights=np.asarray(weights,dtype=float)
            if weights.shape!=(len(targets),) or not np.all(np.isfinite(weights)):
                raise ValueError('expected one finite effective weight per target on this primitive')
            # Match the WebGL upload cutoff. The reader supplies the weights actually applied
            # per primitive; requested expression names alone cannot identify a cached draw.
            for w,target in zip(weights,targets):
                if w<.001:continue
                if 'POSITION' in target:points=points+w*self.a(target['POSITION'])
                if norm is not None and 'NORMAL' in target:norm=norm+w*self.a(target['NORMAL'])
        if palette is not None and 'JOINTS_0' in attrs:
            ids=self.a(attrs['JOINTS_0']);joint_weights=self.a(attrs['WEIGHTS_0']).astype(np.float64)
            sums=joint_weights.sum(axis=1);on=sums>.0001
            joint_weights/=np.where(on,sums,1)[:,None]
            mat=sum(palette[ids[:,k],:3,:]*joint_weights[:,k,None,None] for k in range(4))
            mat[~on]=model[:3,:]
            posed=np.einsum('ijk,ik->ij',mat[:,:,:3],points)+mat[:,:,3]
            if norm is not None:norm=np.einsum('ijk,ik->ij',mat[:,:,:3],norm)
        else:
            posed=points@model[:3,:3].T+model[:3,3]
            if norm is not None:norm=norm@model[:3,:3].T
        if norm is not None:norm=norm/np.maximum(np.linalg.norm(norm,axis=1,keepdims=True),1.e-9)
        return posed,norm

    def primitive_surface(self,node_index,primitive_index,world,*,weights=None,joint_palette=None,with_normals=False):
        """Project one actual draw primitive. Matrices use the renderer's flat column-major order.

        weights=None evaluates the unmorphed basis. For a posed draw pass its full resolved weight
        array, including zeros, and its actual joint_palette if surface-specific (e.g. rear skirt).
        Additional shader warps, outlines, camera and attached props are not part of this surface.
        """
        matrices=np.asarray(world).reshape(-1,4,4).transpose(0,2,1);node=self.json['nodes'][node_index]
        prim=self.json['meshes'][node['mesh']]['primitives'][primitive_index]
        pal=None
        if joint_palette is not None:
            if 'skin' not in node:raise ValueError('joint palette supplied for an unskinned node')
            pal=np.asarray(joint_palette).reshape(-1,4,4).transpose(0,2,1)
        elif 'skin' in node:
            sk=self.json['skins'][node['skin']]
            pal=self._skin_palette(matrices,sk)
        return self._surface(prim,matrices[node_index],pal,weights,with_normals)

    def project(self,world,write=None):
        # Legacy whole-figure basis review: ordinary skinning, no expression or corrective layers.
        world=np.asarray(world).reshape(-1,4,4).transpose(0,2,1)
        palettes=[self._skin_palette(world,skin) for skin in self.json.get('skins',[])]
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
                attrs=dict(p['attributes']);palette=palettes[node['skin']] if 'skin' in node else None
                posed,norm=self._surface(p,world[i],palette,None,bool(write))
                indices=self.a(p['indices']).reshape(-1,3) if 'indices' in p else np.arange(len(posed)).reshape(-1,3)
                if classify(name):allv.append(posed.copy());allf.append(indices.astype(np.int32)+size);size+=len(posed)
                if historical:parts[name+' / '+matname]=(posed.copy(),indices.astype(np.int32),historical)
                if write:
                    attrs.pop('JOINTS_0',None);attrs.pop('WEIGHTS_0',None);attrs['POSITION']=add(posed,True)
                    if norm is not None:attrs['NORMAL']=add(norm)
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
