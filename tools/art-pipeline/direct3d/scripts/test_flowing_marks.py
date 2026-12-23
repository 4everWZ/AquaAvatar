"""Check that swapping one late GLB buffer view did not alter any other dressed character data."""
from pathlib import Path
import io, unittest
import numpy as np
from PIL import Image
from runtime_review_skin import RuntimeSkin
from bake_flowing_marks import pigment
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
if __name__=='__main__':unittest.main()
