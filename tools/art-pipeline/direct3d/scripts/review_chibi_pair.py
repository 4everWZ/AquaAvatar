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


def generation_info(receipt):
    return {'elapsed_s':receipt['elapsed_s'],'physical_gpu':receipt.get('physical_gpu',1 if 'gpu1_total_smi_sampled_peak_mib' in receipt else None),
            'sampled_peak_card_MiB':receipt.get('gpu_total_smi_sampled_peak_mib',receipt.get('gpu1_total_smi_sampled_peak_mib')),
            'sampled_initial_card_MiB':receipt.get('gpu_total_smi_initial_mib',receipt.get('gpu1_total_smi_initial_mib'))}

def shadow_pair(args):
    base=args.runs.resolve();trial=args.shadow_runs.resolve();views=args.views.resolve()
    if base==trial:raise ValueError('Store the counterfactual away from the original result.')
    out=(args.out or trial/'analysis').resolve()
    if out==trial or not out.is_relative_to(trial):raise ValueError('Use a dedicated review directory inside the counterfactual run.')
    edit=args.shadow_views.resolve()
    from PIL import Image
    import numpy as np
    changes=json.loads((edit/'contact-shadow-change.json').read_text())
    reg=json.loads((views/'viewbook.json').read_text())
    landmarks={'front':{'keep':[(233,340),(303,344)],'remove':[(178,350),(251,352)]},
               'left':{'keep':[(492,339)],'remove':[(484,352)]},
               'back':{'keep':[(603,342),(689,342)],'remove':[(693,352)]}}
    for tag in ('front','left','back'):
        x=np.array(Image.open(views/(tag+'.png')).convert('RGBA'));y=np.array(Image.open(edit/(tag+'.png')).convert('RGBA'))
        if x.shape!=y.shape:raise ValueError('Reframing confounds the matte contrast.')
        changed=np.any(x!=y,axis=2);yy,xx=np.where(changed)
        if not len(yy) or [int(xx.min()),int(yy.min()),int(xx.max()+1),int(yy.max()+1)]!=changes['panels'][tag]['changed_bbox_xyxy'] or len(yy)!=changes['panels'][tag]['changed_pixels'] or yy.min()<.86*x.shape[0]:
            raise ValueError('Actual changed pixels do not match the ground-only review.')
        ox,oy,tx,ty=reg['panels'][tag]['sheet_frame_crop'];scale=x.shape[1]/(tx-ox)
        for meaning,spots in landmarks[tag].items():
            for px,py in spots:
                cx=int(np.floor((px-ox+.5)*scale));cy=int(np.floor((py-oy+.5)*scale))
                a=x[cy-1:cy+2,cx-1:cx+2];b=y[cy-1:cy+2,cx-1:cx+2]
                if meaning=='keep' and (not np.array_equal(a,b) or x[cy,cx,3]<127):raise ValueError('The shoe/leaf preservation landmark changed.')
                if meaning=='remove' and (x[cy,cx,3]<127 or y[cy,cx].any()):raise ValueError('An agreed ground-shadow landmark remains in RGB or alpha.')
    changes['checked_native_landmarks']=landmarks
    old,_,r0=inputs(base,'colored1024','front-left-back');new,_,r1=inputs(trial,'colored1024','front-left-back')
    if r1.get('matte')!='shadow-separated':raise ValueError('Missing counterfactual provenance.')
    g0=json.loads((base/'colored1024-api.json').read_text());g1=json.loads((trial/'colored1024-api.json').read_text())
    if g0!=g1:raise ValueError('Three-view graph, camera inputs, settings, or output prefix changed.')
    old_review=base/'analysis'/'multi';new_review=out/'separated';steps=[]
    for directory,mesh,reuse in [(old_review,old,True),(new_review,new,False)]:
        for sub,kind,elev in [('colour','colour',0),('clay','clay',0),('under','clay',-28)]:
            valid=reuse and all((directory/sub/f'az{v:03}.png').is_file() for v in range(0,360,45))
            if not valid:steps.append([sys.executable,str(CODE/'review_mesh.py'),'--mesh',str(mesh),'--out',str(directory/sub),'--views',str(views),'--render',kind,'--up','y','--elevation',str(elev)])
    steps.append([sys.executable,str(CODE/'audit_chibi_shape.py'),'--views',str(views),'--single-mesh',str(old),'--single-review',str(old_review),
                  '--multi-mesh',str(new),'--multi-review',str(new_review),'--out',str(out),'--shadow-contrast'])
    if args.plan:
        print(json.dumps({'graphs_identical':True,'changed_inputs':changes,'steps':steps},indent=2));return
    env=dict(os.environ,CUDA_VISIBLE_DEVICES='',OPENBLAS_NUM_THREADS='2',OMP_NUM_THREADS='2')
    for cmd in steps:subprocess.run(cmd,env=env,check=True)
    q=out/'chibi-shadow-receipt.json';j=json.loads(q.read_text())
    j['matte_change']=changes;j['generation']={'graphs_identical':True,'hardware_label':args.device_label,
      'conditions':{'illustrated':generation_info(r0),'separated':generation_info(r1)},
      'seeds':[g0[k]['inputs']['seed'] for k in ('3','18','23','12')],'steps':[g0[k]['inputs']['steps'] for k in ('3','18','23','12')]}
    q.write_text(json.dumps(j,indent=2)+'\n');print('Private measured ground contrast:',q)

def current_pair(a):
    old=a.runs.resolve();new=a.current_runs.resolve();view=a.views.resolve()
    out=(a.out or new/'analysis').resolve()
    if old==new or out==new or not out.is_relative_to(new):raise ValueError('Keep the current review inside its own run, away from the legacy result.')
    sys.path.insert(0,str(CODE.parents[1]/'harness'))
    from art_sources import check_current_book
    reg=check_current_book(view,'chibi-fullbody','front-left-back')
    m0,_,r0=inputs(old,'colored1024','front-left-back');m1,_,r1=inputs(new,'colored1024','front-left-back')
    g0=json.loads((old/'colored1024-api.json').read_text());g1=json.loads((new/'colored1024-api.json').read_text())
    if g0!=g1 or r0.get('matte')!='shadow-separated' or r1.get('art_source')!='current' or r1.get('input_reference')!=reg:
        raise ValueError('Expected the same complete three-camera graph, historical shadow-separated control, and exact current-art input receipt.')
    old_review=old/'analysis/separated';current_review=out/'current';steps=[]
    for mode,kind,elevation in [('colour','colour',0),('clay','clay',0),('under','clay',-28)]:
        if not all((old_review/mode/f'az{v:03}.png').is_file() for v in (0,45,90,135,180,225,270,315)):
            raise ValueError('Missing the actual fixed-camera legacy control; replay its historical review first.')
        steps.append([sys.executable,str(CODE/'review_mesh.py'),'--mesh',str(m1),'--out',str(current_review/mode),'--views',str(view),
                      '--render',kind,'--up','y','--elevation',str(elevation)])
    steps.append([sys.executable,str(CODE/'review_mesh.py'),'--mesh',str(m1),'--out',str(current_review/'under-colour'),'--views',str(view),
                  '--render','colour','--up','y','--elevation','-28'])
    steps.append([sys.executable,str(CODE/'audit_chibi_shape.py'),'--views',str(view),'--single-mesh',str(m0),'--single-review',str(old_review),
                  '--multi-mesh',str(m1),'--multi-review',str(current_review),'--out',str(out),'--current-vs-legacy'])
    if a.plan:
        print(json.dumps({'art_source':reg['set_id'],'matched_graph':True,'steps':steps},indent=2));return
    env=dict(os.environ,CUDA_VISIBLE_DEVICES='',OPENBLAS_NUM_THREADS='2',OMP_NUM_THREADS='2')
    for cmd in steps:subprocess.run(cmd,env=env,check=True)
    receipt=out/'current-art-receipt.json';data=json.loads(receipt.read_text())
    data['generation']={'matched_graph':True,'physical_device':a.device_label,'queue_to_saved_seconds_and_whole_card_MiB':{'legacy':generation_info(r0),'current':generation_info(r1)},
                        'stages':{k:{'seed':g1[k]['inputs']['seed'],'steps':g1[k]['inputs']['steps']} for k in ('3','18','23','12')},'fov_deg':g1['324']['inputs']['fov']}
    receipt.write_text(json.dumps(data,indent=2)+'\n');print('Measured frozen 4K source comparison:',receipt)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--runs',type=Path,required=True,help='Private pixal-chibi run directory, containing both result/API JSON and actual GLBs.')
    p.add_argument('--views',type=Path,required=True)
    p.add_argument('--out',type=Path,help='Default: analysis inside the private run directory.')
    p.add_argument('--device-label',help='Actual device from this run, if separately recorded.')
    p.add_argument('--plan',action='store_true',help='Verify paired input manifests and print CPU review steps without loading or rasterizing meshes.')
    p.add_argument('--shadow-runs',type=Path,help='Alternative comparison: same three cameras with shadow-separated input. --runs remains the original three-view result.')
    p.add_argument('--current-runs',type=Path,help='Compare this current full-body candidate against --runs historical shadow-separated output. --views must be the current five-panel set.')
    p.add_argument('--shadow-views',type=Path,help='Registered edited input and ground change receipt for --shadow-runs.')
    a=p.parse_args()
    if a.current_runs:
        if a.shadow_runs or a.shadow_views:p.error('Choose exactly one comparison.')
        current_pair(a);return
    if bool(a.shadow_runs)!=bool(a.shadow_views):p.error('Use --shadow-runs and --shadow-views together.')
    if a.shadow_runs:
        shadow_pair(a);return
    runs=a.runs.resolve();out=(a.out or runs/'analysis').resolve();view=a.views.resolve()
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
