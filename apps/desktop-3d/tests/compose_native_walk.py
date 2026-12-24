"""Compose only actual private RGBA window client frames on a fixed coordinate grid.
No OS screenshot, no movement interpolation, no fake alpha/matte.
"""
import argparse,pathlib as P,json,bisect,math,subprocess,shutil,statistics
from PIL import Image,ImageDraw
p=argparse.ArgumentParser();p.add_argument('a',type=P.Path);p.add_argument('b',type=P.Path);p.add_argument('out',type=P.Path);p.add_argument('--report',default='walk-report.json');p.add_argument('--pattern',default='walk-frame-%03d.png');p.add_argument('--fps',type=int,default=15);p.add_argument('--reverse',action='store_true');p.add_argument('--axis',choices=('mode','sourceSteps'),default='mode');p.add_argument('--keep-frames',action='store_true',help='Keep redundant composite PNGs only if explicitly needed');x=p.parse_args()
a,b=[x.b,x.a] if x.reverse else [x.a,x.b];o=x.out.resolve();assert not o.exists() or o.is_dir() and not any(o.iterdir());R=[json.loads((d/x.report).read_text(encoding='utf-8-sig'))for d in(a,b)]
for r in R:
 assert r['schema']=='private-native-walk-v1' and r['frames'] and r['actualReceipt']['outcome']=='arrived'
 assert all(a['t']<b['t'] for a,b in zip(r['frames'],r['frames'][1:]))
 assert all(a['sourceDraw']<b['sourceDraw'] for a,b in zip(r['frames'],r['frames'][1:]))
assert R[0]['cfg']['form']==R[1]['cfg']['form']
assert R[0]['cfg']['start']==R[1]['cfg']['start'] and R[0]['cfg']['target']==R[1]['cfg']['target']
modes={r['cfg'][x.axis]for r in R}
if x.axis=='sourceSteps':
 assert all(r['cfg']['mode']=='package' for r in R)
 assert all(type(r['cfg'][x.axis]) is bool for r in R) and modes=={True,False}
 assert len({r['cfg']['rafMode'] for r in R})==1
else:
 assert len(modes)==2 and modes <= {'baseline','scale','body','support','footfall','qslow','qstride','package'}
assert len({r['cfg'].get('seed',0) for r in R})==1
assert len({r.get('figureFinish','painted') for r in R})==1
assert len({r.get('rendererActual') for r in R})==1
scale=R[0].get('captureScale',1);assert all(abs(r.get('captureScale',1)-scale)<1e-6 for r in R) and 0<scale<=1
F=[r['frames'] for r in R];T=[[f['t']-r['acceptedAt'] for f in r['frames']]for r in R]
def native_box(f):
 x,y,w,h=f['native']['client'];return [x,y,x+w,y+h]
allframes=F[0]+F[1];work=allframes[0]['native']['work'];assert all(f['native']['work']==work and f['native']['dpi']==allframes[0]['native']['dpi'] for f in allframes)
# Crop fixed enclosing coordinates, not following subjects. Pixel dimensions unchanged.
bounds=[native_box(f)for f in allframes];left=math.floor(min(c[0]for c in bounds)/50)*50;top=math.floor(min(c[1]for c in bounds)/50)*50;right=math.ceil(max(c[2]for c in bounds)/50)*50;bottom=math.ceil(max(c[3]for c in bounds)/50)*50
w=round((right-left)*scale);h=round((bottom-top)*scale)+48;assert w>0 and h>0
tile=Image.new('RGB',(w,h),(246,247,250));d=ImageDraw.Draw(tile)
for a0 in range((left//50)*50,right+1,50):
 d.line((round((a0-left)*scale),48,round((a0-left)*scale),h),fill=(216,222,231),width=1);d.text((round((a0-left)*scale)+3,50),str(a0),fill=(120,132,144))
for b0 in range((top//50)*50,bottom+1,50):
 d.line((0,round((b0-top)*scale)+48,w,round((b0-top)*scale)+48),fill=(216,222,231),width=1)
 d.text((3,round((b0-top)*scale)+50),str(b0),fill=(120,132,144))
# Initial support reference line is measured material points (not arbitrary physical OS floor).
def initial_support(f):
 return [p['screen'][1] for v in f['points'].values() if v['planted'] for p in v['rows'] if p['nearFloor']]
samples=[initial_support(f[0]) for f in F]
sy=[statistics.median(q) if q else None for q in samples]
# New contact-bound gaits can start the capture during valid unweighted transfer.
# The stationary screen grid is always genuine; do not invent a shared sole line.
line=round(statistics.mean(sy)) if all(q is not None for q in sy) and abs(sy[0]-sy[1])<5 else None
if line is not None:d.line((0,round((line-top)*scale)+48,w,round((line-top)*scale)+48),fill=(98,142,169),width=1)
assert F[0][0]['native']['client']==F[1][0]['native']['client'],'starting client geometry does not match'
o.mkdir(parents=True,exist_ok=True)
# Actual same declared pose/geometry, source alpha required, no fake matte; never scale pixels.
cache=[{},{}]
def crop(i,index):
 if index not in cache[i]:
  f=F[i][index];im=Image.open((a,b)[i]/(x.pattern%index));assert im.mode=='RGBA' and tuple(f['rgba'])==im.size
  assert tuple(f.get('sourceCanvas',f['rgba']))==tuple(f['native']['client'][2:]),'actual captured source not same client pixel frame'
  assert all(abs(im.size[k]-f['native']['client'][2+k]*scale)<=1 for k in (0,1))
  assert im.getchannel('A').getextrema()[1]>0
  p=tile.copy();q=f['native']['client'];p.paste(im,(round((q[0]-left)*scale),round((q[1]-top)*scale)+48),im)
  cache[i][index]=p
  if len(cache[i])>3:cache[i].pop(next(iter(cache[i])))
 return cache[i][index].copy()
# Align latest real sample at each regular display timestamp, no interpolation. End-hold is labeled.
start=max(T[0][0],T[1][0]);end=max(T[0][-1],T[1][-1]);n=math.floor((end-start)*x.fps/1000)+1;assert 3<=n<=220
mapping=[]
ff=shutil.which('ffmpeg');probe=shutil.which('ffprobe');assert ff and probe
video=o/'native-walk-blind.mp4'
enc=subprocess.Popen([ff,'-hide_banner','-loglevel','error','-threads','1','-f','rawvideo','-pixel_format','rgb24','-video_size',f'{2*w}x{h}','-framerate',str(x.fps),'-i','-','-frames:v',str(n),'-an','-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-movflags','+faststart',str(video)],stdin=subprocess.PIPE)
for j in range(n):
 t=start+j*1000/x.fps;paper=Image.new('RGB',(2*w,h),(246,247,250));ds=[]
 for i in range(2):
  k=max(0,bisect.bisect_right(T[i],t)-1);p0=crop(i,k);dd=ImageDraw.Draw(p0);held=t>T[i][-1];dd.text((12,9),f'{"AB"[i]}  actual sample {T[i][k]/1000:+.2f}s'+('  [end held]'if held else ''),fill=(35,41,52));dd.text((12,25),f'actual sample age {t-T[i][k]:.0f}ms'+(' [capture gap, not display]' if t-T[i][k]>110 else ''),fill=(170,43,35) if t-T[i][k]>110 else (64,72,83));paper.paste(p0,(i*w,0));ds.append({'index':k,'actualMs':T[i][k],'held':held,'gapMs':t-T[i][k]})
 if x.keep_frames:paper.save(o/f'frame-{j:03}.png',compress_level=1)
 enc.stdin.write(paper.tobytes());mapping.append({'t':t,'tiles':ds})
enc.stdin.close();assert enc.wait()==0
v=json.loads(subprocess.check_output([probe,'-v','error','-count_frames','-show_streams','-of','json',str(video)]));assert int(v['streams'][0]['nb_read_frames'])==n
(o/'manifest.json').write_text(json.dumps({'schema':'private-native-walk-composition-v1','scope':'actual RGBA client and measured own HWND position; synthetic reference grid, sample age shown, no per-window presentation measurement', 'axis':x.axis,'modeMapping':{k:r['cfg'][x.axis]for k,r in zip('AB',R)},'fixedCrop':[left,top,right,bottom],'commonDisplayScale':scale, 'initialSoleY':sy,'sharedSoleReference':line,'fps':x.fps,'timeline':mapping,'videoProbe':v},indent=2))
print(video, n, w*2,h)
