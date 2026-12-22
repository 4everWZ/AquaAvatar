"""Review one matched Chibi inference pair already on disk; do not launch a model, alter assets or register a rig."""
from pathlib import Path
import argparse
import copy
import json
import os
import subprocess
import sys

CODE=Path(__file__).resolve().parent


def inputs(runs,label,cond):
    receipt=json.loads((runs/(label+'-result.json')).read_text())
    graph=json.loads((runs/(label+'-api.json')).read_text())
    if (receipt.get('asset'),receipt.get('condition'),receipt.get('profile'))!=('chibi-fullbody',cond,'colored1024'):
        raise ValueError('Expected Chibi coloured fullbody output and matching camera condition.')
    if receipt.get('status',{}).get('status_str')!='success':raise ValueError('Inference did not succeed.')
    items=receipt['outputs']['372']['3d']
    if len(items)!=1 or items[0]['type']!='output':raise ValueError('Expected one authentic GLB from Save3D.')
    m=(runs/items[0]['subfolder']/items[0]['filename']).resolve()
    if not m.is_relative_to(runs) or not m.is_file():raise ValueError('Missing GLB in the selected private run directory.')
    c=copy.deepcopy(graph);cams=c['324']['inputs']
    expected={'front'} if cond=='front-only' else {'front','left','back'}
    if set(cams)&{'front','left','back','right'}!=expected:raise ValueError('Camera slots do not match the actual condition.')
    for cam in expected:
        node,slot=cams[cam]; loader=c[node]
        if slot!=0 or loader.get('class_type')!='LoadImage' or loader['inputs'].get('image')!=cam+'.png':
            raise ValueError('A named camera is not bound to its registered input.')
    for cam in expected-{'front'}:
        node,_=cams.pop(cam);del c[node]
    c['372']['inputs']['filename_prefix']='matched-pair'
    return m,c,receipt


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--runs',type=Path,required=True,help='Private pixal-chibi run directory, containing both result/API JSON and actual GLBs.')
    p.add_argument('--views',type=Path,required=True)
    p.add_argument('--out',type=Path,help='Default: analysis inside the private run directory.')
    p.add_argument('--device-label',help='Actual device from this run, if separately recorded.')
    p.add_argument('--plan',action='store_true',help='Verify paired input manifests and print CPU review steps without loading or rasterizing meshes.')
    a=p.parse_args();runs=a.runs.resolve();out=(a.out or runs/'analysis').resolve();view=a.views.resolve()
    if out==runs or not out.is_relative_to(runs):p.error('Use a dedicated review directory inside the private run directory.')
    singles,g1,r1=inputs(runs,'colored1024-front-only','front-only')
    multi,g3,r3=inputs(runs,'colored1024','front-left-back')
    if g1!=g3:raise ValueError('The models, seeds, steps or other non-camera settings differ.')
    steps=[]
    for key,mesh in [('single',singles),('multi',multi)]:
        for keydir,kind,elevation in [('colour','colour',0),('clay','clay',0),('under','clay',-28)]:
            steps.append([sys.executable,str(CODE/'review_mesh.py'),'--mesh',str(mesh),'--out',str(out/key/keydir),
                          '--views',str(view),'--render',kind,'--up','y','--elevation',str(elevation)])
    steps.append([sys.executable,str(CODE/'audit_chibi_shape.py'),'--views',str(view),
                  '--single-mesh',str(singles),'--single-review',str(out/'single'),
                  '--multi-mesh',str(multi),'--multi-review',str(out/'multi'),'--out',str(out)])
    if a.plan:
        print(json.dumps({'matched_non_camera_settings':True,'steps':steps},indent=2));return
    env=dict(os.environ,CUDA_VISIBLE_DEVICES='',OPENBLAS_NUM_THREADS='2',OMP_NUM_THREADS='2')
    for cmd in steps:subprocess.run(cmd,env=env,check=True)
    q=out/'chibi-shape-receipt.json';data=json.loads(q.read_text())
    def info(r):
        return {'condition':r['condition'],'elapsed_s':r['elapsed_s'],'physical_gpu':r.get('physical_gpu',1 if 'gpu1_total_smi_sampled_peak_mib' in r else None),
                'sampled_initial_card_MiB':r.get('gpu_total_smi_initial_mib',r.get('gpu1_total_smi_initial_mib')),
                'sampled_peak_card_MiB':r.get('gpu_total_smi_sampled_peak_mib',r.get('gpu1_total_smi_sampled_peak_mib'))}
    data['generation']={'matched_non_camera_settings':True,'hardware_label':a.device_label,
                        'time_definition':'seconds from local queue submission through saved confirmed GLB, excluding cold server startup; GPU memory whole-card peak sampled about every 2 seconds.',
                        'conditions':{name:info(r)
                                      for name,r in [('single',r1),('multi',r3)]},
                        'verified_stage_seeds':[g1[k]['inputs']['seed'] for k in ('3','18','23','12')],
                        'verified_stage_steps':[g1[k]['inputs']['steps'] for k in ('3','18','23','12')]}
    q.write_text(json.dumps(data,indent=2)+'\n');print('Private measured comparison:',q)


if __name__=='__main__':main()
