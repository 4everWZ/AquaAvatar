"""CPU-only comparison cameras for an accepted standing Chibi and generated Chibi surfaces.

Whole bodies share standing frame/height. Detached forms use a rigid local leaf basis and span;
no translation/skin warp can turn one pose into the other. Pigment views are unlit COLOR_0 only.
"""
import argparse, ctypes, json, math, subprocess
from pathlib import Path
import numpy as np
import read_glb
from local_paths import qadir

BODY_CAMERAS = (("side", 90, 0), ("rear3q", 135, 0), ("under", 135, -28))
LEAF_CAMERAS = (("side", 90, 0), ("tip3q", -35, 18), ("under", -35, -32))

def axes(azimuth, elevation):
    az, el = np.deg2rad([azimuth, elevation]); sa, ca = math.sin(az), math.cos(az)
    forward = np.array([sa*math.cos(el), math.sin(el), ca*math.cos(el)])
    right = np.array([ca, 0., -sa])
    return right, np.cross(forward, right), forward

def rasterizer():
    qa = qadir(); qa.mkdir(parents=True, exist_ok=True)
    lib = qa/'libreview.so'; src = Path(read_glb.__file__).parent/'mesh_raster.cpp'
    if not lib.exists() or lib.stat().st_mtime < src.stat().st_mtime:
        subprocess.run(['c++','-O3','-std=c++17','-shared','-fPIC',str(src),'-o',str(lib)],check=True)
    draw = ctypes.CDLL(str(lib)).draw
    draw.argtypes = [ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*4; draw.restype = None
    return draw

def review(mesh, out, sections=None, pigment=False, size=512):
    from PIL import Image
    out.mkdir(parents=True, exist_ok=True)
    v, triangles, colors, normals = read_glb.arrays(mesh)
    normals = read_glb.normals(v, triangles) if normals is None else np.asarray(normals)
    tri = np.ascontiguousarray(triangles, np.int32)
    if sections:
        s = json.loads(sections.read_text())
        basis = np.array(s['orthonormal_frame_xyz_columns'])
        if not np.allclose(basis.T@basis, np.eye(3), atol=1e-6) or np.linalg.det(basis)<.99999:
            raise ValueError("Need a proper rigid orientation; do not reflect to match a pose.")
        center = np.asarray(s['local_focus'])
        span = s['full_fluke_span_source_units']; fraction = .76; cameras = LEAF_CAMERAS
    else:
        hi, lo = v.max(0), v.min(0); center = (hi+lo)/2
        span = float(hi[1]-lo[1]); fraction = .86; basis = np.eye(3); cameras = BODY_CAMERAS
    local = (np.asarray(v, np.float32)-center.astype('f4')) @ basis.astype('f4')
    ns = normals @ basis.astype('f4'); scale = fraction*size/span
    draw = rasterizer()
    if pigment:
        if colors is None: raise ValueError("The source has no COLOR_0; do not invent pigment.")
        c = np.array(colors[:,:3],np.float32)
        if np.issubdtype(colors.dtype,np.integer): c /= np.iinfo(colors.dtype).max
        c = np.where(c<=.0031308, 12.92*c, 1.055*np.maximum(c,0.)**(1/2.4)-.055)
        pigment_rgba = np.full((len(v),4),255,np.uint8)
        pigment_rgba[:,:3] = np.round(np.clip(c,0.,1.)*255.).astype(np.uint8)
    for name,az,el in cameras:
        right,up,forward=axes(az,el)
        basis2=np.column_stack([right,up,forward]).astype('f4')
        buf=local @ basis2; buf[:,0]=size/2+scale*buf[:,0]; buf[:,1]=size/2-scale*buf[:,1]
        buf=np.ascontiguousarray(buf,np.float32)
        si,co=np.sin(np.deg2rad(az)),np.cos(np.deg2rad(az))
        light=np.array([.8*si-.35*co,.8,.8*co+.35*si],np.float32);light/=np.linalg.norm(light)
        val=.37+.57*np.maximum(0,(ns@light)*np.where(ns@forward.astype('f4')>=0,1.,-1.))
        shade=np.full((len(v),4),255,np.uint8);shade[:,:3]=np.clip(val[:,None]*[216.,211.,201.],0,255)
        for typ,rgba in ([('clay',shade),('pigment',pigment_rgba)] if pigment else [('clay',shade)]):
            viewport=np.zeros((size,size,4),np.uint8)
            draw(size,len(tri),*(a.ctypes.data for a in (buf,tri,rgba,viewport)))
            p=out/typ;p.mkdir(exist_ok=True);Image.fromarray(viewport).save(p/(name+'.png'))
    (out/'camera.json').write_text(json.dumps({'size':size,'fields':dict((n,[a,b]) for n,a,b in cameras),
        'unit':'full_transverse_fluke_span' if sections else 'standing_body_height','unit_size':span,
        'fraction':fraction,'focus':center.tolist(),'basis':basis.tolist()},indent=2)+'\n')

def panel(rows, names, out):
    """A private reviewer sheet. Every row uses its original transparent PNG, no panel-level refit."""
    from PIL import Image, ImageDraw
    w=250; h=254; label=147; sheet=Image.new('RGB',(label+len(names)*w,22+h*len(rows)),(58,62,68));d=ImageDraw.Draw(sheet)
    for ix,name in enumerate(names): d.text((label+w*ix+8,4),name, fill='white')
    for iy,(title,path) in enumerate(rows):
        d.multiline_text((8,32+h*iy),title.replace('|','\n'),fill='white',spacing=4)
        for ix,name in enumerate(names):
            src=Image.open(path/(name+'.png')).convert('RGBA').resize((w,w),Image.Resampling.LANCZOS)
            bg=Image.new('RGBA',src.size,(123,126,130,255));bg.alpha_composite(src)
            sheet.paste(bg.convert('RGB'),(label+w*ix,22+h*iy))
    sheet.save(out)

def paired_review(old, dec, out):
    from PIL import Image
    out.mkdir(exist_ok=True,parents=True)
    panel([('NOV | Original shader',old/'old-body-original-material'),('DEC | Actual pigment',dec/'body/pigment'),
           ('NOV | Opacity clay',old/'old-body-opacity-clay'),('DEC | Geometry clay',dec/'body/clay')],
          [c[0] for c in BODY_CAMERAS],out/'body-pair.png')
    panel([('NOV | Original shader',old/'old-tail-local-material'),('DEC | Actual pigment',dec/'leaf/pigment'),
           ('NOV | Geometry clay',old/'leaf/clay'),('DEC | Geometry clay',dec/'leaf/clay')],
          [c[0] for c in LEAF_CAMERAS],out/'leaf-pair.png')
    span={}
    for key,p in [('old_actual_shader',old/'old-body-original-material'),('old_transparency_preserving_clay',old/'old-body-opacity-clay'),('raw_clay',dec/'body/clay')]:
        span[key]=[]
        for name in ['side','rear3q']:
            y=np.nonzero(np.asarray(Image.open(p/(name+'.png')))[:,:,3]>=16)[0]
            if not len(y):raise ValueError('No visible body: '+key+'/'+name)
            span[key].append(int(np.ptp(y))+1)
    (out/'paired-views.json').write_text(json.dumps({'standing_upright_view_order':['side','rear3q'],'alpha_threshold_out_of_255':16,
       'standing_visible_height_pixels':span,'note':'Body height and the independent local specimen span are separate denominators.'},indent=2)+chr(10))

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    g=p.add_mutually_exclusive_group(required=True);g.add_argument('--mesh',type=Path)
    g.add_argument('--pair',type=Path,nargs=2,metavar=('ACCEPTED_RUN','DECEMBER_RUN'),help='Assemble the actual and neutral views from two private run folders.')
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--sections',type=Path,help='Section JSON for THIS exact detached mesh; omit for standing full body.')
    p.add_argument('--pigment',action='store_true',help='Render actual unlit COLOR_0; original .blend material must be rendered by Blender.')
    a=p.parse_args()
    if a.pair:paired_review(*a.pair,a.out)
    else:review(a.mesh,a.out,a.sections,a.pigment)
