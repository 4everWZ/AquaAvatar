"""One indexed shared-vertex glTF primitive. No split normals/UV seams or private source texture in file."""
import json,struct
import numpy as np
def write(path,v,f,c):
 v=np.asarray(v,'<f4');f=np.asarray(f,'<u4').ravel();c=np.clip(np.asarray(c,'<f4')[:,:3],0,1)
 chunks=[v.tobytes(),f.tobytes(),c.tobytes()];o=np.cumsum([0]+[len(b) for b in chunks])
 j={'asset':{'version':'2.0','generator':'Aqua bounded tail retopology'},'extensionsUsed':['KHR_materials_unlit'],'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0}], 'buffers':[{'byteLength':int(o[-1])}],'bufferViews':[{'buffer':0,'byteOffset':int(o[i]),'byteLength':len(b),'target':34963 if i==1 else 34962} for i,b in enumerate(chunks)],'accessors':[{'bufferView':0,'componentType':5126,'count':len(v),'type':'VEC3','min':v.min(0).tolist(),'max':v.max(0).tolist()},{'bufferView':1,'componentType':5125,'count':len(f),'type':'SCALAR'},{'bufferView':2,'componentType':5126,'count':len(c),'type':'VEC3'}],'meshes':[{'primitives':[{'attributes':{'POSITION':0,'COLOR_0':2},'indices':1,'mode':4,'material':0}]}],'materials':[{'extensions':{'KHR_materials_unlit':{}},'pbrMetallicRoughness':{'baseColorFactor':[1,1,1,1],'roughnessFactor':1,'metallicFactor':0},'doubleSided':False}]}
 jj=json.dumps(j,separators=(',',':')).encode();jj+=b' '*((-len(jj))%4);bb=b''.join(chunks);bb+=b'\x00'*((-len(bb))%4);path.write_bytes(struct.pack('<4sII',b'glTF',2,28+len(jj)+len(bb))+struct.pack('<I4s',len(jj),b'JSON')+jj+struct.pack('<I4s',len(bb),b'BIN\0')+bb)
