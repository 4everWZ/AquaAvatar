"""Check that swapping one late GLB buffer view did not alter any other dressed character data."""
from pathlib import Path
import io, unittest
import numpy as np
from PIL import Image
from runtime_review_skin import RuntimeSkin
from bake_flowing_marks import pigment, retained_mature_paint
from caudal_pigment import opposed_leaf_paint
ROOT=Path(__file__).resolve().parents[4]/'.local'/'reviews'/'volume-graft'

class FlowingMarksCheck(unittest.TestCase):
 def test_actual_dressed_buffers(self):
  for form in ('chibi','mature'):
   result=ROOT/form/'flowing-marks'/'Aqua.glb'
   if not result.is_file():self.skipTest('Private dressed source and baked texture are required')
   base=RuntimeSkin(ROOT/form/'water-silk'/'Aqua.glb');new=RuntimeSkin(result);j=base.json;k=new.json
   for field in ['nodes','skins','meshes','materials','images','textures','accessors','animations']:
    self.assertEqual(j.get(field),k.get(field),field)
   material=next(m for m in j['materials'] if 'caudal cobalt' in m.get('name',''))
   tex=material['pbrMetallicRoughness']['baseColorTexture']['index'];view=j['images'][j['textures'][tex]['source']]['bufferView']
   def raw(res,v):return memoryview(res.bin)[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]
   self.assertEqual(len(j['bufferViews']),len(k['bufferViews']))
   for i,(old,cur) in enumerate(zip(j['bufferViews'],k['bufferViews'])):
    if i!=view:self.assertEqual(raw(base,old),raw(new,cur),f'{form} unrelated view {i}')
   im=Image.open(io.BytesIO(raw(new,k['bufferViews'][view])));self.assertEqual(im.size,(1024,1024));im.load()
 def test_shaft_has_no_repeated_geometric_light_marks(self):
  # On a continuously sampled uniform dorsal strip, either end of a broad gradient may turn once.
  v=np.zeros((256,9));v[:,3]=1;v[:,5]=np.linspace(.12,.95,256);v[:,7]=1
  cols={'quartile':[[20,40,100],[30,60,155],[92,149,217],[170,215,250]]}
  for form in ['chibi','mature']:
   a=pigment(v,{'form':form,'shaft':cols,'blade':cols}).astype(float)[:,1]
   signs=np.sign(np.diff(a));signs=signs[signs!=0]
   self.assertLessEqual(np.count_nonzero(np.diff(signs)),1)

 def test_opposed_chart_uses_unequal_outer_paint_and_preserves_shaft(self):
  class Chart:
   h=1.
   def sample(self,p):
    return p[:,0],np.abs(p[:,0]),p[:,2],np.ones(len(p)),np.tile([0.,1.,0.,1.],(len(p),1))
  class Rear:
   def sample(self,u,side,vertical):
    return np.repeat([[33.,88.,160.]],len(u),axis=0)+((side>0)*12)[:,None]
  front=np.empty((1536,1024,3),dtype=np.uint8);front[:]=255
  front[1300:1420,:511]=[29,109,199];front[1300:1420,511:]=[78,125,218]
  p=np.array([[-.81,.48,.02],[.81,.48,.02],[-.81,.48,.99],[.81,.48,.99],[0.,.48,.2]])
  old=np.repeat([[23.,66.,117.]],len(p),axis=0)
  rgb,g=opposed_leaf_paint(p,old,Chart(),front,Rear())
  np.testing.assert_allclose(rgb[0],.96*np.array([29.,109.,199.])+.04*np.array([36.,77.,155.]))
  np.testing.assert_allclose(rgb[1],.96*np.array([78.,125.,218.])+.04*np.array([36.,77.,155.]))
  self.assertGreater(rgb[2,0],rgb[3,0]);self.assertEqual(g[-1],0);np.testing.assert_array_equal(rgb[-1],old[-1])
  with self.assertRaisesRegex(ValueError,'silhouette'):
   opposed_leaf_paint(p,old,Chart(),np.full_like(front,255),Rear())

 def test_manifest_refuses_rejected_front(self):
  import tempfile,json
  with tempfile.TemporaryDirectory() as d:
   slots=Path(d)/'slots.json';slots.write_text(json.dumps({'forms':{'mature':[
     {'category':'turnaround','review':'owner-rejected','yaw':0,'source':'wrong.png'}]}}))
   with self.assertRaisesRegex(ValueError,'retained Mature'):
    retained_mature_paint(slots)


class AcceptedLeafReplayCheck(unittest.TestCase):
 def test_sparse_delta_schema_and_identity(self):
  import tempfile
  from unittest.mock import patch
  import bake_flowing_marks as bake
  n=bake.ACCEPTED_Q_ROWS
  ids=np.arange(n,dtype='<u4')
  before=np.tile(np.array([.2,.4,.6,1.],dtype='<f4'),(n,1))
  after=before.copy();after[:,1]+=.05
  original={'vertex_count':np.array([bake.ACCEPTED_Q_VERTICES],dtype='<u4'),
            'vertices':ids,'rgba_before':before,'rgba_after':after}
  expected=bake.sparse_pigment_digest(ids,before,after)
  with tempfile.TemporaryDirectory() as d:
   path=Path(d)/'pigment.npz'
   def save(**changes):np.savez(path,**{**original,**changes})
   with patch.object(bake,'ACCEPTED_Q_PIGMENT',expected):
    # Different ZIP/row ordering with exactly the reviewed row contents.
    save(vertices=ids[::-1],rgba_before=before[::-1],rgba_after=after[::-1])
    got=bake.read_accepted_leaf_delta(path)
    np.testing.assert_array_equal(got[0],ids[::-1]);np.testing.assert_array_equal(got[2],after[::-1])
    for field,bad,error in [
      ('vertices',np.r_[ids[:-1],ids[0]].astype('<u4'),'Duplicate or out-of-range'),
      ('vertices',np.r_[ids[:-1],bake.ACCEPTED_Q_VERTICES].astype('<u4'),'Duplicate or out-of-range'),
      ('vertices',ids.astype('<u2'),'dimensions or dtypes'),
      ('rgba_before',np.where(np.indices(before.shape)[0]==0,np.nan,before).astype('<f4'),'Nonfinite'),
      ('rgba_after',np.where(np.indices(after.shape)[0]==0,1.1,after).astype('<f4'),'out-of-range'),
      ('rgba_after',np.c_[after[:,:3],np.zeros(n,dtype='<f4')],'RGB only'),
      ('rgba_after',before,'RGB only'),
      ('rgba_after',after+np.array([.001,0,0,0],dtype='<f4'),'not the reviewed')]:
     with self.subTest(field=field,error=error):
      save(**{field:bad})
      with self.assertRaisesRegex(ValueError,error):bake.read_accepted_leaf_delta(path)
   np.savez(path,**original,unexpected=np.array([1]))
   with self.assertRaisesRegex(ValueError,'fields'):bake.read_accepted_leaf_delta(path)

 def test_owned_vertex_color_range_rejects_other_users_and_overlaps(self):
  import tempfile,json,struct,copy
  from bake_flowing_marks import chibi_color_storage
  arrays=[np.zeros((3,3),dtype='<f4'),np.ones((3,3),dtype='<f4'),
          np.zeros((3,2),dtype='<f4'),np.zeros((3,4),dtype='<u2'),
          np.tile(np.array([1,0,0,0],dtype='<f4'),(3,1)),
          np.tile(np.array([.2,.4,.6,1.],dtype='<f4'),(3,1)),
          np.array([0,1,2],dtype='<u4')]
  binary=bytearray();views=[];accessors=[]
  for i,(arr,ty) in enumerate(zip(arrays,['VEC3','VEC3','VEC2','VEC4','VEC4','VEC4','SCALAR'])):
   views.append({'buffer':0,'byteOffset':len(binary),'byteLength':arr.nbytes});binary.extend(arr.tobytes())
   accessors.append({'bufferView':i,'type':ty,'componentType':5126 if arr.dtype.kind=='f' else 5123 if arr.dtype.itemsize==2 else 5125,'count':len(arr)})
  attrs=dict(zip(['POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0','COLOR_0'],range(6)))
  j={'asset':{'version':'2.0'},'nodes':[{'name':'Aqua Q reference caudal skin','mesh':0,'skin':0}],
     'meshes':[{'primitives':[{'attributes':attrs,'indices':6,'material':0}]}],
     'skins':[{'joints':[0]}],'materials':[{'name':'Aqua | caudal cobalt','pbrMetallicRoughness':{}}],
     'bufferViews':views,'accessors':accessors,'buffers':[{'byteLength':len(binary)}]}
  with tempfile.TemporaryDirectory() as d:
   path=Path(d)/'synthetic.glb'
   def save(q):
    h=json.dumps(q,separators=(',',':')).encode();h+=b' '*(-len(h)%4)
    path.write_bytes(struct.pack('<4sII',b'glTF',2,28+len(h)+len(binary))+
                     struct.pack('<I4s',len(h),b'JSON')+h+struct.pack('<I4s',len(binary),b'BIN\0')+binary)
   save(j)
   _,_,_,old,raw,start,end=chibi_color_storage(path)
   np.testing.assert_array_equal(old,arrays[5]);self.assertEqual(raw[start:end],arrays[5].tobytes())
   shared=copy.deepcopy(j);shared['accessors'][4]['bufferView']=5
   image=copy.deepcopy(j);image['images']=[{'bufferView':5,'mimeType':'image/png'}]
   overlap=copy.deepcopy(j);overlap['bufferViews'][4]['byteOffset']=views[5]['byteOffset']
   another=copy.deepcopy(j);another['meshes'].append({'primitives':[{'attributes':{'COLOR_0':5}}]})
   for q,error in [(shared,'shared'),(image,'shared'),(overlap,'overlaps'),(another,'shared')]:
    with self.subTest(error=error):
     save(q)
     with self.assertRaisesRegex(ValueError,error):chibi_color_storage(path)

if __name__=='__main__':unittest.main()
