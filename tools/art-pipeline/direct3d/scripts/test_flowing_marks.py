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

if __name__=='__main__':unittest.main()
