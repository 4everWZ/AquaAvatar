"""Orthographic turntable on the true GLB, with isolated-tail local axes and additional under-fluke views."""
from pathlib import Path
from local_paths import qadir
import argparse,ctypes,math,subprocess,sys,json
import numpy as np
from PIL import Image,ImageDraw
from read_glb import arrays,normals
R=Path(__file__).resolve().parents[1];p=argparse.ArgumentParser();p.add_argument('--mesh',type=Path,required=True);p.add_argument('--source',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--frame-mesh',type=Path,help='Use a fixed reference mesh box for paired pose review.');p.add_argument('--extra-return-views',action='store_true',help='Render the opposite blade at fixed -X and lower oblique angles as diagnostic views, not additional artist reference.');p.add_argument('--registered-source-frame',action='store_true',help='Use the true dorsal height and dorsal/lateral root-axis landmarks for a common physical frame; no per-view fitting.');a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
pos,faces,vc,nr=arrays(a.mesh);v=np.array(pos,np.float32);faces=np.ascontiguousarray(faces,np.int32);nrm=normals(v,faces) if nr is None else np.asarray(nr)
frame=np.asarray(arrays(a.frame_mesh)[0]) if a.frame_mesh else v;lo=frame.min(0);hi=frame.max(0);n=512;origin=(lo+hi)*.5;scale=.89*n/(hi-lo).max()
if a.registered_source_frame:
 def root_position(tag):
  im=Image.open(a.source/(tag+'_mat.png')).convert('RGBA');mask=np.asarray(im)[:,:,3]>=128
  yy,xx=np.where(mask);top=int(yy.min());H=int(np.ptp(yy)+1);row=np.flatnonzero(mask[round(top+.08*(H-1))])
  if len(row)<2:raise ValueError('Upper shaft is missing in an actual registered drawing.')
  return (top+.5)/im.height,H/im.height,(row[0]+row[-1]+1)/(2*im.width)
 ty,relative_height,fx=root_position('front');_,_,sx=root_position('left');mh=float(hi[1]-lo[1]);scale=n*relative_height/mh
 ring=frame[abs(frame[:,1]-(hi[1]-.08*mh))<=.002*mh]
 if len(ring)<4:raise ValueError('Not enough real geometry near the upper shaft to register this shape.')
 rx,_,rz=(ring.max(0)+ring.min(0))*.5
 origin=np.array([rx-(fx-.5)*n/scale,hi[1]+(ty-.5)*n/scale,rz+(sx-.5)*n/scale],np.float32)
 (a.out/'registration.json').write_text(json.dumps({'dorsal_reference_height_in_frame':float(relative_height),
  'reference_dorsal_root_y':float(ty),'source_dorsal_and_side_upper_centers':[float(fx),float(sx)],
  'mesh_origin_xyz':origin.tolist(),'pixels_per_mesh_height':float(scale*mh),
  'definition':'Same scale and rigid translation at all azimuths. Height from dorsal-root top to lower tip and dorsal/lateral centers at 8% down; no warping or pose alignment.'},indent=2)+'\n')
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
for tag,az,el in views:frame(tag,az,el)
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
