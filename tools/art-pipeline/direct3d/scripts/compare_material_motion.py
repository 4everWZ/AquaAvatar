"""Compare genuine matched captures: full-speed and slow-motion films, or native-pixel contact stills."""
import argparse
import json
import os
from pathlib import Path
import subprocess


def run(command):
    subprocess.run(command, stdin=subprocess.DEVNULL, check=True)


def read(folder):
    p=folder/'capture.json'
    data=json.loads(p.read_text(encoding='utf8'))
    if data.get('mode')!='matched-deformation' or data.get('fps')!=60 or not data.get('decoded'):
        raise ValueError(f'Use a complete 60 fps matched-deformation take: {folder}')
    video=folder/'Aqua-material-motion.mp4'
    if not video.is_file(): raise FileNotFoundError(video)
    return data,video


def event_times(report):
    by={e['action']:e['tick']/report['fps'] for e in report['events']}
    return by['release + ask to rest on the floor'],by['one tail touch'],by['brake']


def contact_stills(control, candidate, out):
    """Compare corresponding real PNGs from the quiet-body, same-point A/B. No motion judgment."""
    import numpy as np
    from PIL import Image
    def load(folder):
        meta=json.loads((folder/'capture.json').read_text(encoding='utf8'))
        if (meta.get('mode')!='matched-material-only-press' or meta.get('ticks')!=210 or
            meta.get('fps')!=60 or meta.get('recording')!='selected frames only; no animation supplied'):
            raise ValueError(f'Expected a selected-frame, quiet-body contact replay: {folder}')
        poses=json.loads((folder/meta['form']/'daily-review-poses.json').read_text(encoding='utf8'))
        return meta,poses
    a,p=load(control); b,q=load(candidate)
    for key in ('form','fps','width','height','ticks','frames','renderedPhysicsTicks','cameras','events','source','candidate'):
        if a[key]!=b[key]:raise ValueError(f'Unmatched contact control: {key}')
    if (p['response'],q['response'])!=('off','on'):raise ValueError('Supply the response-off control first and the response-on candidate second.')
    if len(p['hitWitnesses'])!=2 or len(q['hitWitnesses'])!=2:raise ValueError('Missing independent contact sites.')
    for first,second in zip(p['hitWitnesses'],q['hitWitnesses']):
        for key in ('tick','inputYaw','site','triangle','materialTriangle'):
            if first[key]!=second[key]:raise ValueError(f'Unmatched actual point: {key}')
        for key in ('barycentric','point','screen'):
            if not np.allclose(first[key],second[key],rtol=0,atol=1e-6):raise ValueError(f'Unmatched actual point: {key}')
    threshold=12; rows=[]
    panels=[('whole_front_oblique',54,448),('side_91',455,783),('rear_180',790,1118)]
    if a['height']!=1152 or a['width']!=864:raise ValueError('Recalibrate native camera-panel boundaries.')
    for tick in a['renderedPhysicsTicks']:
        key=f'frames/frame-{tick:03d}.png'; imgs=[]
        for folder in (control,candidate):
            with Image.open(folder/key) as im:
                if im.size!=(a['width'],a['height']):raise ValueError(f'Unexpected native dimensions: {key}')
                imgs.append(np.asarray(im.convert('RGB'),dtype=np.int16))
        mask=np.abs(imgs[0]-imgs[1]).max(axis=2)>threshold
        row={'tick':tick}
        for name,y0,y1 in panels:
            ys,xs=np.nonzero(mask[y0:y1]); row[name]={'pixels':int(xs.size),
                'bbox':None if not xs.size else [int(xs.min()),int(ys.min())+y0,int(xs.max())+1,int(ys.max())+y0+1]}
        rows.append(row)
    report={'form':a['form'],'thresholdMaxChannel8bitExclusive':threshold,'fullDimensions':[a['width'],a['height']],
            'physicsHz':a['fps'],'ticks':a['ticks'],'materialContacts':p['hitWitnesses'],'samples':rows,
            'meaning':'Fixed-pose contact visibility at selected instants. Assess motion from separate uninterrupted footage.'}
    with out.open('x',encoding='utf8') as f:json.dump(report,f,indent=2);f.write('\n')
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('control',type=Path);p.add_argument('candidate',type=Path);p.add_argument('output',type=Path)
    p.add_argument('--control-on',choices=('left','right'),help='Side of the control in a film.')
    p.add_argument('--contact-stills',action='store_true',help='Write native-pixel contact diagnostics to a new JSON file; no film is made.')
    p.add_argument('--reveal',action='store_true',help='Label control/candidate; default is a blind A/B review.')
    a=p.parse_args()
    if a.contact_stills:
        if a.reveal or a.control_on:p.error('A numeric contact report has no display order or reveal option.')
        contact_stills(a.control,a.candidate,a.output);return
    if not a.control_on:p.error('--control-on left|right is required for films.')
    d0,v0=read(a.control);d1,v1=read(a.candidate)
    for key in ('form','fps','ticks','events','width','height'):
        if d0[key]!=d1[key]:raise ValueError(f'Unmatched comparison: {key}')
    if d0['source']==d1['source'] and d0['candidate']==d1['candidate']:raise ValueError('Identical source and mesh tags; no independent control.')
    if a.output.exists():raise FileExistsError(a.output)
    chosen=(v0,v1) if a.control_on=='left' else (v1,v0)
    left='CONTROL' if a.control_on=='left' else 'CANDIDATE'
    right='CANDIDATE' if a.control_on=='left' else 'CONTROL'
    if not a.reveal: left,right='A','B'
    land,touch,brake=event_times(d0)
    def slow(label,end,start,zoom):
        # 0.5x preserves thirty independently rendered temporal samples per displayed second.
        return f'trim=start={start}:end={end},setpts=2*(PTS-STARTPTS),fps=30,{zoom},drawbox=x=0:y=0:w=iw:h=37:color=black@0.72:t=fill,drawtext=text={label}:x=22:y=7:fontsize=22:fontcolor=white'
    title='  |  '.join([left+' / '+right,d0['form'].title()])
    # Both columns retain the two fixed zooms at normal speed. In the two slow sections, crop to
    # original side/rear pixels exactly; a local shape change is never made by changing one camera.
    src=('hstack=inputs=2,setsar=1,split=4[n][l][t][b];'
         '[n]setpts=PTS-STARTPTS,fps=30,drawbox=x=0:y=0:w=iw:h=32:color=black@0.72:t=fill,'
         f'drawtext=text={title}  /  1x:x=22:y=4:fontsize=23:fontcolor=white[nn];')
    zoom='crop=iw:666:0:455,scale=1728:666,pad=1728:1152:0:230:color=0xe6ece9'
    src+='[l]'+slow(title+'  /  landing 0.5x',min(touch,land+1.75),max(.0,land-.2),zoom)+'[ll];'
    src+='[t]'+slow(title+'  /  single touch 0.5x',min(brake,touch+.72),max(.0,touch-.1),zoom)+'[tt];'
    src+='[b]'+slow(title+'  /  stop and settle 0.5x',min(d0['ticks']/60,brake+.8),max(.0,brake-.38),zoom)+'[bb];'
    src+='[nn][ll][tt][bb]concat=n=4:v=1:a=0,format=yuv420p[out]'
    ff=os.environ.get('FFMPEG','ffmpeg')
    run([ff,'-v','error','-nostdin','-n','-i',str(chosen[0]),'-i',str(chosen[1]),'-filter_complex_threads','2',
         '-filter_complex','[0:v][1:v]'+src,'-map','[out]','-an','-c:v','libx264','-crf','17','-preset','medium',
         '-threads','3','-movflags','+faststart',str(a.output)])
    run([ff,'-v','error','-nostdin','-i',str(a.output),'-f','null','-'])
    print(f'{d0["form"]}: verified {a.output}. Revealed: {a.reveal}')


if __name__=='__main__':
    main()
