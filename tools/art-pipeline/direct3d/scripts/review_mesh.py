"""Rotate the actual coloured mesh under one fixed orthographic camera family (no diffusion re-render)."""
import argparse,ctypes,math,subprocess
from pathlib import Path
from local_paths import qadir
import numpy as np,trimesh
from PIL import Image,ImageDraw
R=Path(__file__).resolve().parents[1]; p=argparse.ArgumentParser()
p.add_argument('--mesh',type=Path,required=True);p.add_argument('--out',type=Path,required=True)
p.add_argument('--views',type=Path,required=True);p.add_argument('--size',type=int,default=512)
p.add_argument('--colour-space',choices=['auto','srgb','linear'],default='auto');p.add_argument('--render',choices=['colour','clay'],default='colour');p.add_argument('--up',choices=['z','y'],default='z');p.add_argument('--azimuth-offset',type=float,default=0)
p.add_argument('--elevation',type=float,default=0.,help='Optional diagnostic camera elevation in degrees; nonzero views are not drawn reference cameras.')
a=p.parse_args();a.out.mkdir(exist_ok=True,parents=True)
libdir=qadir();libdir.mkdir(exist_ok=True,parents=True); lib=libdir/'libreview.so'
src=R/'scripts/mesh_raster.cpp'
if not lib.is_file() or lib.stat().st_mtime<src.stat().st_mtime:subprocess.run(['c++','-O3','-std=c++17','-shared','-fPIC',str(src),'-o',str(lib)],check=True)
draw=ctypes.CDLL(str(lib)).draw;draw.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*4;draw.restype=None
if a.mesh.suffix.lower()=='.glb':
 from read_glb import arrays,normals as vertex_normals
 pos,faces,vc,nr=arrays(a.mesh);v=np.array(pos,np.float32)
 if vc is None:vc=np.full((len(v),3),.65,dtype=np.float32)
 linear=a.colour_space!='srgb'
 normals=(np.asarray(nr) if nr is not None else vertex_normals(pos,faces)) if a.render=='clay' else None
else:
 m=trimesh.load(a.mesh,process=False,force='mesh');v=np.array(m.vertices,np.float32);faces=m.faces
 normals=np.asarray(m.vertex_normals) if a.render=='clay' else None
 vc=m.visual.to_color().vertex_colors if m.visual.kind=='texture' else m.visual.vertex_colors;linear=a.colour_space=='linear'
if a.up=='y' and normals is not None:normals=normals[:,[2,0,1]]
if a.up=='y':v=v[:,[2,0,1]] # +Z forward / +Y up in glTF
lo,hi=v.min(axis=0),v.max(axis=0);center=(lo+hi)*.5;v-=center
n=a.size;scale=.86*n/(hi[2]-lo[2]);faces=np.ascontiguousarray(faces,np.int32)
col=np.full((len(v),4),255,dtype=np.uint8)
if a.render=='colour':
 x=np.asarray(vc[:,:3],dtype=np.float32)
 if np.issubdtype(vc.dtype,np.integer):x/=float(np.iinfo(vc.dtype).max)
 if linear:x=np.where(x<=.0031308,12.92*x,1.055*np.maximum(0,x)**(1/2.4)-.055)
 col[:,:3]=np.round(np.clip(x,0,1)*255.).astype(np.uint8)
tilted=abs(a.elevation)>1e-8
contact=Image.new('RGB',(n*5,n+28 if tilted else n*2+56),(66,66,72));dr=ImageDraw.Draw(contact)
names=['front','front_three_quarter','left','rear_three_quarter','back']
for i,logical in enumerate(range(0,360,45)):
 az=math.radians(logical+a.azimuth_offset);co,si=math.cos(az),math.sin(az)
 e=math.radians(a.elevation); ce,se=math.cos(e),math.sin(e)
 dep=co*v[:,0]+si*v[:,1]; up=ce*v[:,2]-se*dep
 proj=np.array([n*.5+scale*(-si*v[:,0]+co*v[:,1]),n*.5-scale*up,ce*dep+se*v[:,2]],np.float32).T.copy(order='C')
 if a.render=='clay':
  light=np.array([co*.8+si*.35,si*.8-co*.35,.8]);light/=np.linalg.norm(light)
  # glTF's doubleSided surface shades the visible side. Face-forward so reversed local winding does not turn geometry black.
  facing=np.where(ce*(co*normals[:,0]+si*normals[:,1])+se*normals[:,2]>=0.,1.,-1.)
  lum=(.37+.57*np.maximum(0,(normals@light)*facing))
  base=np.array([216.,211.,201.]);col=np.ascontiguousarray(np.column_stack([np.clip(lum[:,None]*base,0,255),np.ones(len(v))*255]),dtype=np.uint8)
 out=np.zeros((n,n,4),np.uint8);args=[x.ctypes.data for x in (proj,faces,col,out)];draw(n,len(faces),*args)
 im=Image.fromarray(out);im.save(a.out/f'az{logical:03}.png')
 if i<5:
  bg=Image.new('RGB',(n,n),(128,128,128));bg.paste(im,mask=im.getchannel('A'));contact.paste(bg,(i*n,28 if tilted else n+28))
  if not tilted:
   src=a.views/(names[i]+'.png')
   if src.is_file():
    with Image.open(src) as original:
     rgba=original.convert('RGBA');ref=Image.new('RGB',rgba.size,(128,128,128));ref.paste(rgba,mask=rgba.getchannel('A'))
   else:
    with Image.open(a.views/(names[i]+'_gray.png')) as original:ref=original.convert('RGB')
   contact.paste(ref.resize((n,n),Image.Resampling.LANCZOS),(i*n,0))
  label=('Diagnostic: no matching drawn camera | ' if tilted else names[i]+' | ')+'actual mesh '+str(logical)+' deg / elev '+str(a.elevation)+' '+a.render
  dr.text((i*n+5,2 if tilted else n+2),label,fill='white')
contact.thumbnail((1500,850));contact.save(a.out/'comparison.jpg',quality=89)
