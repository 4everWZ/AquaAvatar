from pathlib import Path
import json,numpy as np
P=Path(__file__).resolve().parent
for form in ('chibi','mature'):
 d=json.loads((P/(form+'-trace.json')).read_text());frames=d.pop('frames');np.asarray([r['ms']for r in frames],dtype='<f4').tofile(P/(form+'-mat.f32'))
 morphs=frames[0]['morphs'];names={m:list(vals)for m,vals in morphs.items()};columns=[(m,k)for m,ks in names.items()for k in ks]
 np.asarray([[r['morphs'][m][k]for m,k in columns]for r in frames],dtype='<f4').tofile(P/(form+'-morph.f32'))
 d['morphColumns']=columns;d['frames']=[{'i':r['i'],'phase':r['phase'],'rootYaw':r['pose']['rootYaw']}for r in frames];d['cameraYaw']=35.
 (P/(form+'-meta.json')).write_text(json.dumps(d,separators=(',',':')),'utf8')
