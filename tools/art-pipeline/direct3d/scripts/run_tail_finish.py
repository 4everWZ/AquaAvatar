"""Reproduce the Mature static tail finish and, optionally, the rejected local return. CPU only."""
from pathlib import Path
import argparse
import json
import os
import shutil
import subprocess
import sys

SCRIPTS=Path(__file__).resolve().parent
from local_paths import WORK


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--baseline',type=Path,default=WORK/'runs/tail-retopo',
                   help='Corrected 7,152-triangle tail-candidate.glb and candidate-array.npz.')
    p.add_argument('--views',type=Path,default=WORK/'calibration/mature-tail')
    p.add_argument('--out',type=Path,default=WORK/'runs/tail-local-finish')
    p.add_argument('--blender',default=os.environ.get('BLENDER_EXE') or shutil.which('blender') or 'blender')
    p.add_argument('--include-return',action='store_true',
                   help='Reproduce the rejected five-edge test and document why it failed; never replace the retained result.')
    p.add_argument('--raw-mesh',type=Path,help='Original isolated Pixal tail GLB. Needed only for --include-return.')
    p.add_argument('--plan',action='store_true',help='Print subprocesses and marked outputs without reading inputs or running anything.')
    a=p.parse_args()
    base,views,out=[q.expanduser().resolve() for q in (a.baseline,a.views,a.out)]
    if not out.is_relative_to(WORK) or out==WORK or out.is_relative_to(base) or out.is_relative_to(views) or base.is_relative_to(out) or views.is_relative_to(out):
        p.error('--out must be a dedicated private directory below AQUA_3D_WORKSPACE, separate from the inputs.')
    if a.include_return and not a.raw_mesh:p.error('--include-return requires the actual --raw-mesh.')
    raw=a.raw_mesh.expanduser().resolve() if a.raw_mesh else None
    if not a.plan:
        needed=[base/'candidate-array.npz',base/'tail-candidate.glb']
        needed += [views/(name+suf) for name in ('front','left','back') for suf in ('_mat.png','_gray.png')]
        if a.include_return:needed.append(raw)
        for item in needed:
            if not item.is_file():p.error('Missing private input: '+str(item))
        if not shutil.which(a.blender) and not Path(a.blender).is_file():
            p.error('Set --blender or BLENDER_EXE to Blender 5.3.1.')
        out.mkdir(parents=True,exist_ok=True)

    steps=[]
    def py(name,*args):
        steps.append([sys.executable,str(SCRIPTS/name),*map(str,args)])
    def fixture(where,extra):
        steps.append([a.blender,'-b','-t','2','-noaudio','--factory-startup','--python-exit-code','1',
                      '--python',str(SCRIPTS/'blender_tail_fixture.py'),'--',str(where),*map(str,extra)])
    def review(mesh,dst,fixed=False,opposite=False):
        extra=['--frame-mesh',out/'pigment-only.glb'] if fixed else []
        if opposite:extra+=['--extra-return-views']
        py('review_tail.py','--mesh',mesh,'--source',views,'--out',dst,*extra)
    def sections(mesh,dst):
        py('measure_tail_sections.py','--mesh',mesh,'--source',views,'--out',dst)
        py('audit_tail_edges.py',mesh,dst/'edge-audit.json')

    py('finish_tail_surface.py','--baseline',base,'--views',views,'--out',out)
    for mesh,dst in ((base/'tail-candidate.glb',out/'baseline-review'),
                     (out/'pigment-only.glb',out/'pigment-only-review'),
                     (out/'edge-trial.glb',out/'edge-trial-review')):
        review(mesh,dst);sections(mesh,dst)
    for mode in ('legacy','right_span'):
        extra=['--weights',mode,'--probe-dir',out/mode]
        if mode=='right_span':extra.append('--reuse-saved-static')
        fixture(out/'pigment-fit',extra)
        review(out/mode/'fixture-right_leaf.glb',out/mode/'pose-review',fixed=True)
    receipt=out/'finish-receipt.json'
    py('audit_tail_finish.py','--baseline',base,'--baseline-review',out/'baseline-review',
       '--views',views,'--out',out,'--receipt',receipt)
    expected=['pigment-only.glb','pigment-fit/Aqua-Mature-Tail.blend','pigment-review.jpg',
              'weights-review.jpg','edge-trial.jpg','finish-receipt.json']
    if a.include_return:
        local=out/'return-strip';trial=local/'trial'
        py('trace_tail_return.py','--baseline',base,'--views',views,'--raw',raw,'--out',local)
        py('fit_tail_return.py','--baseline',base,'--pigment',out/'pigment-only.glb','--raw',raw,'--out',trial)
        fixture(trial,['--weights','right_span','--rest-bones-from',out/'right_span/blender-audit.json','--record-collision-examples'])
        for name,mesh in (('baseline',out/'pigment-only.glb'),('rounded',out/'edge-trial.glb'),
                          ('local',trial/'return-trial.glb'),('baseline_pose',out/'right_span/fixture-right_leaf.glb'),
                          ('local_pose',trial/'fixture-right_leaf.glb')):
            review(mesh,local/('review-'+name),fixed=True,opposite=True)
        sections(trial/'return-trial.glb',local/'review-local')
        py('report_tail_return.py','--raw',raw,'--finish',out,'--merge',receipt)
        expected+=['return-strip/return-registration.png','return-strip/return-clay-review.jpg','return-strip/return-decision.json']
    if a.plan:
        print(json.dumps({'steps':steps,'expected':expected,'retained_static':'pigment-only.glb',
                          'rejected_geometry':['edge-trial.glb']+(['return-strip/trial/return-trial.glb'] if a.include_return else []),
                          'scope':'One private, isolated static tail; no model inference or runtime promotion.'},indent=2))
        return
    env=dict(os.environ,CUDA_VISIBLE_DEVICES='',OPENBLAS_NUM_THREADS='2',OMP_NUM_THREADS='2')
    for cmd in steps:subprocess.run(cmd,env=env,check=True)
    missing=[item for item in expected if not (out/item).is_file()]
    if missing:raise RuntimeError(f'Missing {missing}')
    print('Private result:',receipt)


if __name__=='__main__':
    main()
