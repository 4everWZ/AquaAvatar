"""Compose matched full-speed and local slow-motion review films from two genuine 60 Hz runtime captures."""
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


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('control',type=Path);p.add_argument('candidate',type=Path);p.add_argument('output',type=Path)
    p.add_argument('--control-on',choices=('left','right'),required=True)
    p.add_argument('--reveal',action='store_true',help='Label control/candidate; default is a blind A/B review.')
    a=p.parse_args()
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
