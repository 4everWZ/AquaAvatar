"""Private Godot 4.5.1 import adapter: lossless decoded JPEG -> PNG.
Original approved GLB unchanged; only image references and appended bytes in private carrier.
"""
from pathlib import Path
import io,sys,json,hashlib
from PIL import Image
import numpy as np
sys.dont_write_bytecode=True
P=Path(__file__).resolve().parent
from glb import GLB
def make(src,dst):
 a=GLB(src);rows=[]
 for i,img in enumerate(a.j['images']):
  if img['mimeType']!='image/jpeg':continue
  bv=a.j['bufferViews'][img['bufferView']]
  off=bv.get('byteOffset',0);old=bytes(a.bin[off:off+bv['byteLength']])
  im=Image.open(io.BytesIO(old)).convert('RGB');out=io.BytesIO();im.save(out,format='PNG',compress_level=2)
  png=out.getvalue();assert np.array_equal(np.asarray(im),np.asarray(Image.open(io.BytesIO(png))))
  a.bin.extend(b'\0'*((-len(a.bin))%4));offset=len(a.bin);a.bin.extend(png)
  # Keep old bytes and every original mesh/accessor position. Image points to new data only.
  img['bufferView']=len(a.j['bufferViews']);img['mimeType']='image/png';a.j['bufferViews'].append({'buffer':0,'byteOffset':offset,'byteLength':len(png)})
  rows.append({'i':i,'sourceBytes':len(old),'pngBytes':len(png),'width':im.width,'height':im.height})
 a.bin.extend(b'\x00'*((-len(a.bin))%4));a.j['buffers'][0]['byteLength']=len(a.bin)
 a.write(dst);b=GLB(dst);return {'source':str(src),'sourceSha':a.sha,'transportSha':b.sha,'decodedJpegCount':len(rows),'rows':rows,'sizeBytes':dst.stat().st_size,'scope':'Decoded RGB samples identical to Pillow JPEG decode; original image bytes retained, appended PNG referenced only. Browser JPEG color management may differ.'}
if __name__=='__main__':
 S=Path(sys.argv[1]);report={f:make(S/(f+'.glb'),P/(f+'-png-transport.glb')) for f in ['chibi','mature']};(P/'transport-receipt.json').write_text(json.dumps(report,indent=2),'utf8')
