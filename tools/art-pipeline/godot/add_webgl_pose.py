import json
from pathlib import Path
P=Path(__file__).resolve().parent
for form in ('chibi','mature'):
 old=json.loads((P/(form+'-trace.json')).read_text());d=json.loads((P/(form+'-meta.json')).read_text())
 for row,src in zip(d['frames'],old['frames']):
  p=src['pose'];row['pose']={k:p[k] for k in ['rootPosition','rootVelocity','rootYaw','blendShapes','activityPose','locomotion'] if k in p}
 (P/(form+'-meta.json')).write_text(json.dumps(d,separators=(',',':')),'utf8')
