"""Orthographic turntable on the true GLB, with isolated-tail local axes and additional under-fluke views."""
from pathlib import Path
from local_paths import qadir
import argparse,ctypes,math,subprocess,sys,json
import numpy as np
from PIL import Image,ImageDraw
from read_glb import arrays,normals
R=Path(__file__).resolve().parents[1];p=argparse.ArgumentParser();p.add_argument('--mesh',type=Path,required=True);p.add_argument('--source',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--frame-mesh',type=Path,help='Use a fixed reference mesh box for paired pose review.');p.add_argument('--extra-return-views',action='store_true',help='Render the opposite blade at fixed -X and lower oblique angles as diagnostic views, not additional artist reference.');p.add_argument('--registered-source-frame',action='store_true',help='Use the true dorsal height and dorsal/lateral root-axis landmarks for a common physical frame; no per-view fitting.');p.add_argument('--shaft-span',metavar=('START','END'),type=float,nargs=2,help='Partial shaft in units of FULL dorsal specimen height, never stretch the segment to fit the whole reference.');p.add_argument('--raw-review',type=Path,help='Existing registered FULL raw analysis for the paired partial-shaft view.');a=p.parse_args()
if a.shaft_span and (not a.registered_source_frame or not (0<=a.shaft_span[0]<=.08 and .54<=a.shaft_span[1]<=1)):p.error('--shaft-span requires source registration and must cover 8–54% of the full specimen for the measured bands')
if a.raw_review and (not a.shaft_span or a.frame_mesh):p.error('--raw-review is for a neutral partial shaft')
a.out.mkdir(parents=True,exist_ok=True)
pos,faces,vc,nr=arrays(a.mesh);v=np.array(pos,np.float32);faces=np.ascontiguousarray(faces,np.int32);nrm=normals(v,faces) if nr is None else np.asarray(nr)
frame=np.asarray(arrays(a.frame_mesh)[0]) if a.frame_mesh else v;lo=frame.min(0);hi=frame.max(0);n=512;origin=(lo+hi)*.5;scale=.89*n/(hi-lo).max()
if a.registered_source_frame:
 def root_position(tag):
  im=Image.open(a.source/(tag+'_mat.png')).convert('RGBA');mask=np.asarray(im)[:,:,3]>=128
  yy,xx=np.where(mask);top=int(yy.min());H=int(np.ptp(yy)+1);row=np.flatnonzero(mask[round(top+.08*(H-1))])
  if len(row)<2:raise ValueError('Upper shaft is missing in an actual registered drawing.')
  return (top+.5)/im.height,H/im.height,(row[0]+row[-1]+1)/(2*im.width)
 ty,relative_height,fx=root_position('front');_,_,sx=root_position('left')
 start,end=a.shaft_span or (0.,1.);mh=float(hi[1]-lo[1])/(end-start);full_top=hi[1]+start*mh;scale=n*relative_height/mh
 ring=frame[abs(frame[:,1]-(full_top-.08*mh))<=.002*mh]
 if len(ring)<4:raise ValueError('Not enough real geometry near the upper shaft to register this shape.')
 rx,_,rz=(ring.max(0)+ring.min(0))*.5
 origin=np.array([rx-(fx-.5)*n/scale,full_top+(ty-.5)*n/scale,rz+(sx-.5)*n/scale],np.float32)
 (a.out/'registration.json').write_text(json.dumps({'dorsal_reference_height_in_frame':float(relative_height),
  'reference_dorsal_root_y':float(ty),'source_dorsal_and_side_upper_centers':[float(fx),float(sx)],
  'mesh_origin_xyz':origin.tolist(),'pixels_per_mesh_height':float(scale*mh),
  'partial_shaft_range':a.shaft_span,'definition':'Same scale and rigid translation at all azimuths. Height from dorsal-root top to lower tip and dorsal/lateral centers at 8% down; no warping or pose alignment.'},indent=2)+'\n')
v-=origin
if vc is None:raise RuntimeError('Missing generated colour; do not present a textured turntable.')
x=np.asarray(vc[:,:3],dtype=np.float32);x=np.where(x<=.0031308,12.92*x,1.055*np.maximum(0,x)**(1/2.4)-.055)
col=np.full((len(v),4),255,np.uint8);col[:,:3]=np.rint(np.clip(x,0,1)*255).astype(np.uint8)
lib=qadir()/'libreview.so';lib.parent.mkdir(exist_ok=True,parents=True);src=R/'scripts/mesh_raster.cpp'
if not lib.exists() or lib.stat().st_mtime<src.stat().st_mtime:subprocess.run(['c++','-O3','-std=c++17','-shared','-fPIC',str(src),'-o',str(lib)],check=True)
render=ctypes.CDLL(str(lib)).draw;render.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*4
def bg(im):
 g=Image.new('RGB',im.size,(130,130,134));g.paste(im,mask=im.getchannel('A'));return g
def frame(tag,az,el):
 a0,e0=np.deg2rad([az,el]);s,c=np.sin(a0),np.cos(a0);se,ce=np.sin(e0),np.cos(e0)
 forward=np.array([s*ce,se,c*ce],np.float32);right=np.array([c,0.,-s],np.float32);up=np.cross(forward,right)
 proj=np.ascontiguousarray(np.stack([n*.5+scale*(v@right),n*.5-scale*(v@up),v@forward],1),np.float32)
 light=.83*forward-.32*right+.61*up;light/=np.linalg.norm(light);facing=np.sign(nrm@forward);lum=.36+.61*np.maximum(0,(nrm@light)*facing)
 clay=np.full_like(col,255);clay[:,:3]=np.rint(np.array([213,207,199])*lum[:,None]).astype(np.uint8)
 for kind,pal in [('colour',col),('clay',clay)]:
  out=np.zeros((n,n,4),np.uint8);render(n,len(faces),*[x.ctypes.data for x in (proj,faces,pal,out)]);Image.fromarray(out).save(a.out/f'{tag}-{kind}.png')
views=[('front',0,0),('left',90,0),('back',180,0),('quarter',45,0),('rear-quarter',135,0),('right',270,0),('under-front',30,-40),('under-rear',135,-40),('under',0,-70),('above',225,35)]
if a.extra_return_views:views += [('opposite-above',-75,22),('opposite-below',-115,-24)]
if a.shaft_span:views=[('front',0,0),('left',90,0)] if a.frame_mesh else [('front',0,0),('left',90,0),('back',180,0),('quarter',45,0)]
for tag,az,el in views:frame(tag,az,el)
if a.shaft_span:
 if not a.frame_mesh:
  # Fixed drawing scale and just one translation per actual sheet panel. All candidates use the existing raw frame.
  def rowstat(m,y):
   xs=np.flatnonzero(m[y])
   if len(xs)<2:raise ValueError('Missing shaft in a measured row')
   return xs
  y8=(ty+.08*relative_height)*n;hh=relative_height*n
  box=(24,max(0,round(y8-.035*hh)),n-24,min(n,round(y8+(end-.08+.035)*hh)))
  iw,ih=310,round(310*(box[3]-box[1])/(box[2]-box[0]))
  names=['source']+(['raw'] if a.raw_review else [])+['shaft','clay']
  sheet=Image.new('RGB',(iw*3,(ih+17)*len(names)),(44,44,48));d=ImageDraw.Draw(sheet);checks={}
  if a.raw_review:
   previous=json.loads((a.raw_review/'registration.json').read_text())
   if (previous.get('partial_shaft_range') is not None or abs(previous['pixels_per_mesh_height']-hh)>.01 or abs(previous['reference_dorsal_root_y']-ty)>1/n or not np.allclose(previous['source_dorsal_and_side_upper_centers'],[fx,sx],rtol=0,atol=1/n)):raise ValueError('Raw output is not registered to this full reference frame')
  for j,(tag,target8) in enumerate([('front',fx*n),('left',sx*n),('back',(1-fx)*n)]):
   rr=Image.open(a.source/(tag+'_mat.png')).convert('RGBA').resize((n,n),Image.Resampling.LANCZOS)
   mm=np.asarray(rr)[:,:,3]>127;yy=np.where(mm)[0];land=int(round(yy.min()+.08*np.ptp(yy)))
   r8=rowstat(mm,land);shift=(round(target8-(r8[0]+r8[-1]+1)/2),round(y8-land))
   ri=Image.new('RGBA',(n,n));ri.paste(rr,shift)
   items={'source':ri,'shaft':Image.open(a.out/(tag+'-colour.png')).convert('RGBA'),'clay':Image.open(a.out/(tag+'-clay.png')).convert('RGBA')}
   if a.raw_review:items['raw']=Image.open(a.raw_review/(tag+'-colour.png')).convert('RGBA')
   stats={}; ylo=round(y8+(.23-.08)*hh);yhi=round(y8+(.53-.08)*hh); silhouette=slice(round(y8+(.10-.08)*hh),round(y8+(.54-.08)*hh))
   ref=(np.asarray(ri)[:,:,3]>=128)[silhouette]
   for i,kind in enumerate(names):
    im=items[kind];tile=bg(im).crop(box).resize((iw,ih),Image.Resampling.LANCZOS);sheet.paste(tile,(j*iw,i*(ih+17)));d.text((j*iw+3,i*(ih+17)+ih),f'{tag} / {kind}',fill='white')
    if kind=='clay':continue
    z=np.asarray(im);patch=z[ylo:yhi];pix=patch[:,:,:3][patch[:,:,3]>=128];m=(z[:,:,3]>=128)[silhouette]
    err=[]
    for yr in range(m.shape[0]):
     a0=rowstat(m,yr);b0=rowstat(ref,yr);err.extend([abs(int(a0[0])-int(b0[0])),abs(int(a0[-1])-int(b0[-1]))])
    stats[kind]={'median_sRGB':np.rint(np.median(pix,axis=0)).astype(int).tolist(),'median_display_luma':round(float(np.median(pix@np.array([.2126,.7152,.0722])/255)),4),'band_mask_IoU_vs_source':round(np.sum(m&ref)/np.sum(m|ref),4),'outline_abs_error_fullHeight_median_p95':np.round(np.percentile(err,[50,95])/hh,5).tolist()}
   checks[tag]={'source_rigid_translation_at_512px':shift,'data':stats}
  sheet.save(a.out/'registered-shaft-comparison.jpg',quality=92)
  (a.out/'shaft-appearance.json').write_text(json.dumps({'unit':'full root-to-tip H','sample':'Shared 512px frame, each drawing aligned once at its upper shaft. Unlit median sRGB/luma: 23–53% H; silhouette and edge errors: 10–54% H. Input drawings fitted by the loft are agreement checks, not held-out validation.','views':checks},indent=2)+'\n')
 print('Rendered partial shaft only, in full-specimen units:',a.shaft_span,len(views),'paired material/clay views');sys.exit(0)
w=330;sheet=Image.new('RGB',(3*w,3*(w+24)),(50,49,53));d=ImageDraw.Draw(sheet)
for ci,(tag,label) in enumerate([('front','Dorsal'),('left','Lateral'),('back','Ventral')]):
 for row,code in enumerate(['artist','colour','clay']):
  y0=row*(w+24);im=Image.open(a.source/(tag+'_gray.png')).convert('RGB') if code=='artist' else bg(Image.open(a.out/(tag+'-'+code+'.png')).convert('RGBA'))
  sheet.paste(im.resize((w,w),Image.Resampling.LANCZOS),(ci*w,y0));d.text((ci*w+5,y0+w+4),label+' / '+code,fill='white')
sheet.save(a.out/'three-view-comparison.jpg',quality=90)
more=Image.new('RGB',(w*5,2*(w+24)),(50,49,53));d=ImageDraw.Draw(more)
for col_i,tag in enumerate(['quarter','rear-quarter','under-front','under-rear','under']):
 for row,code in enumerate(['colour','clay']):
  y0=row*(w+24);im=bg(Image.open(a.out/(tag+'-'+code+'.png')).convert('RGBA'));more.paste(im.resize((w,w),Image.Resampling.LANCZOS),(col_i*w,y0));d.text((col_i*w+5,y0+w+4),tag+' / '+code,fill='white')
more.save(a.out/'under-and-oblique.jpg',quality=90)
print(len(v),len(faces),lo,hi,'rendered',len(views)*2)
