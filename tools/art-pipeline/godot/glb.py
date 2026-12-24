from pathlib import Path
import json,struct,hashlib
import numpy as np
DTS={5126:'<f4',5125:'<u4',5123:'<u2',5122:'<i2',5121:'u1',5120:'i1'};N={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
class GLB:
 def __init__(self,path):
  self.path=Path(path);raw=path.read_bytes();self.sha=hashlib.sha256(raw).hexdigest();magic,ver,size=struct.unpack_from('<4sII',raw)
  assert magic==b'glTF' and ver==2 and size==len(raw)
  n,tag=struct.unpack_from('<I4s',raw,12);assert tag==b'JSON';self.j=json.loads(raw[20:20+n]);bl,tag=struct.unpack_from('<I4s',raw,20+n);assert tag==b'BIN\x00'
  self.bin=bytearray(raw[28+n:28+n+bl]);assert len(self.bin)==bl and 28+n+bl==len(raw)
 def array(self,i):
  a=self.j['accessors'][i];assert 'sparse'not in a;v=self.j['bufferViews'][a['bufferView']];assert v.get('buffer',0)==0
  dt=np.dtype(DTS[a['componentType']]);n=N[a['type']];return np.ndarray((a['count'],n),dt,buffer=self.bin,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',dt.itemsize*n),dt.itemsize))
 def write(self,p):
  js=json.dumps(self.j,ensure_ascii=False,separators=(',',':')).encode();js+=b' '*((-len(js))%4);bb=self.bin+b'\0'*((-len(self.bin))%4)
  with p.open('xb') as f:f.write(struct.pack('<4sII',b'glTF',2,28+len(js)+len(bb)));f.write(struct.pack('<I4s',len(js),b'JSON'));f.write(js);f.write(struct.pack('<I4s',len(bb),b'BIN\0'));f.write(bb)
