"""Replay the measured isolated Mature tail experiment without modifying a rig or the avatar."""
import argparse,json,os,shutil,subprocess,sys
from pathlib import Path
from local_paths import CODE,WORK
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--raw-mesh',type=Path,required=True,help='The actual prior Pixal isolated-tail GLB, not a body mesh.')
p.add_argument('--views',type=Path,required=True,help='Three prepared source views and their local matted images.')
p.add_argument('--out',type=Path,default=WORK/'runs/tail-retopo')
p.add_argument('--blender',default=os.environ.get('BLENDER_EXE') or shutil.which('blender') or 'blender')
p.add_argument('--plan',action='store_true',help='Print commands and expected files only; no IO, GPU, or Blender.')
a=p.parse_args();g=a.raw_mesh.expanduser().resolve();s=a.views.expanduser().resolve();d=a.out.expanduser().resolve()
if not d.is_relative_to(WORK):p.error('--out must be in the private AQUA_3D_WORKSPACE.')
if not a.plan:
 for f in [g,*[s/(n+suffix) for n in ('front','left','back') for suffix in ('_mat.png','_gray.png')]]:
  if not f.is_file():p.error('Missing private input: '+str(f))
 if not shutil.which(a.blender) and not Path(a.blender).is_file():p.error('Blender executable not found. Set --blender or BLENDER_EXE.')
 d.mkdir(parents=True,exist_ok=True)
jobs=[]
def py(script,*args):jobs.append([sys.executable,str(CODE/'scripts'/script),*map(str,args)])
def blender(script):jobs.append([a.blender,'-b','-t','2','-noaudio','--factory-startup','--python-exit-code','1','--python',str(CODE/'scripts'/script),'--',str(d)])
def review(mesh,dst):py('review_tail.py','--mesh',mesh,'--source',s,'--out',dst)
def sections(mesh,dst):py('measure_tail_sections.py','--mesh',mesh,'--source',s,'--out',dst)
# Keep comparison review in this specific replay so previous-case receipts cannot be silently reused.
raw=d/'raw-review';review(g,raw);sections(g,raw);py('audit_tail_edges.py',g,raw/'raw-edge-audit.json')
py('prepare_tail_envelope.py',g,d);blender('tail_cdt_blender.py');py('build_tail_retopo.py',d,'--source',s)
# The correctly projected first-pass surface is checked as built; do not reconnect a clean boundary.
blender('blender_tail_fixture.py')
for name in ('source-envelope','tail-candidate','fixture-shaft_bend','fixture-right_leaf'):
    review(d/(name+'.glb'),d/(name+'-review'))
for name in ('source-envelope','tail-candidate'):
    m=d/(name+'.glb');q=d/(name+'-review');sections(m,q);py('audit_tail_edges.py',m,q/'edge-audit.json')
py('report_tail_retopo.py','--out',d,'--raw-review',raw,'--source',s,'--receipt',d/'mature-tail-retopo.json')
artifacts=['source-envelope.glb','tail-candidate.glb','Aqua-Mature-Tail.blend','retopo-comparison.jpg','fixture-comparison.jpg','tail-candidate-review/under-and-oblique.jpg','tail-candidate-review/sections.png','mature-tail-retopo.json']
if a.plan:
 print(json.dumps({'steps':jobs,'expected':artifacts,'scope':'isolated static tail; no promotion or GPU'},indent=2));raise SystemExit
env=dict(os.environ,OMP_NUM_THREADS='2',OPENBLAS_NUM_THREADS='2')
for cmd in jobs:subprocess.run(cmd,env=env,check=True)
absent=[n for n in artifacts if not (d/n).is_file()]
if absent:raise RuntimeError(f'Missing replay products: {absent}')
print('Reviewed static candidate:',d/'retopo-comparison.jpg')
