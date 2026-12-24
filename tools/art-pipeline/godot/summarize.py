import json,statistics
from pathlib import Path
from collections import defaultdict
P=Path('actual');results=[]
def dist(vals):
 z=sorted(x for x in vals if x is not None)
 return {'n':len(z),'p50':statistics.median(z),'p95':z[max(0,round(.95*len(z))-1)],'max':z[-1]} if z else None
def resources(p):
 d=json.loads(p.read_text());s=[x for x in d['samples']if x['phase']=='measured']
 wall=s[-1]['monotonic']-s[0]['monotonic'];cpu=(s[-1]['userSeconds']+s[-1]['kernelSeconds']-s[0]['userSeconds']-s[0]['kernelSeconds'])
 return {'samples':len(s),'elapsed':wall,'cpuOneLogicalCorePercent':100*cpu/wall,**{k:dist([x[k]/2**20 if x[k] is not None else None for x in s])for k in ['privateCommitBytes','sumPrivateWorkingSetBytes','sumMemberWorkingSetBytes']},'memoryUnit':'MiB','activeProcesses':dist([x['activeProcesses'] for x in s])}
for p in sorted(P.glob('*-report.json')):
 d=json.loads(p.read_text());r={k:v for k,v in d.items()if k not in ['frames','springDelta']};r['backend']='Godot Mobile Vulkan';r['process']=resources(Path(str(p).replace('-report.json','-process.json')))
 for phase in ['all','idle','turn','touch']:
  a=[x for x in d['frames']if phase=='all' or x['phase']==phase]
  r[phase]={k:dist([x[k]for x in a])for k in ['intervalMs','cpuRenderMs','gpuRenderMs','drawCalls']}
 results.append(r)
for f in ['chibi','mature']:
 p=P/('webgl-'+f);d=json.loads((p/'report.json').read_text());r={k:v for k,v in d.items()if k!='rows'};r['mode']='classic';r['backend']='Edge exact WebGL2 ANGLE D3D11';r['process']=resources(p/'process.json')
 for phase in ['all','idle','turn','touch']:
  a=[x for x in d['rows']if phase=='all' or x['phase']==phase]
  r[phase]={k:dist([x[k]for x in a if k!='intervalMs'or x['i']>0])for k in ['intervalMs','cpuSubmitMs','gpuDrawMs']}
 results.append(r)
Path('comparison-summary.json').write_text(json.dumps({'scope':'Single actual 6s measured replay per form/mode, 30Hz and 400px both; frame intervals vs GPU timestamps; no full-host parity, no independent power/Orin result.', 'results':results},indent=2),'utf8')
