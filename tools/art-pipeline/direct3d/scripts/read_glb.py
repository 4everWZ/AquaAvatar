"""Read the actual single-primitive, untransformed, vertex-colour GLB emitted by ComfyUI. Preserve float COLOR_0."""
import json,struct
import numpy as np
def arrays(path):
 with open(path,'rb') as fh:
  magic,ver,_=struct.unpack('<4sII',fh.read(12));assert magic==b'glTF' and ver==2
  n,k=struct.unpack('<I4s',fh.read(8));assert k==b'JSON';j=json.loads(fh.read(n))
  n,k=struct.unpack('<I4s',fh.read(8));assert k==b'BIN\0';base=fh.tell()
 geom=[node for node in j['nodes'] if 'mesh' in node]
 if len(geom)!=1 or any(k in geom[0] for k in ('matrix','rotation','scale','translation')):raise ValueError('Need flattened, single identity-transformed GLB; do not guess vertex order.')
 ps=j['meshes'][geom[0]['mesh']]['primitives'];assert len(ps)==1 and ps[0].get('mode',4)==4
 pr=ps[0]
 def read(i):
  a=j['accessors'][i];b=j['bufferViews'][a['bufferView']];assert b.get('buffer',0)==0
  dt=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[a['componentType']]);nu={'VEC2':2,'VEC3':3,'VEC4':4,'SCALAR':1}[a['type']]
  stride=b.get('byteStride',dt.itemsize*nu);offset=base+b.get('byteOffset',0)+a.get('byteOffset',0);assert stride==dt.itemsize*nu
  return np.memmap(path,mode='r',dtype=dt,offset=offset,shape=(a['count'],nu))
 a=pr['attributes'];return read(a['POSITION']),read(pr['indices']).reshape(-1,3),read(a['COLOR_0']) if 'COLOR_0' in a else None,read(a['NORMAL']) if 'NORMAL' in a else None
def normals(vertices,faces):
 ns=np.zeros(vertices.shape,dtype=np.float32)
 for i in range(0,len(faces),150000):
  f=faces[i:i+150000];a,b,c=(vertices[f[:,k]] for k in range(3));n=np.cross(b-a,c-a)
  for k in range(3):np.add.at(ns,f[:,k],n)
 # Normalize in the same fixed-size blocks; avoid a mesh-wide squared
 # temporary array on multi-million-vertex outputs.
 for i in range(0,len(ns),150000):
  n=ns[i:i+150000]
  n/=np.maximum(1e-16,np.linalg.norm(n,axis=1,keepdims=True))
 return ns
