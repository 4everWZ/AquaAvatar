"""Bake separately sampled Aqua surface colors and tapered flowing marks into an existing, weighted private review GLB.

python bake_flowing_marks.py --form chibi --slots <ImageGen>/output/imagegen/aqua-turnaround/slots.json
The default palette atlas samples each form's retained 180-degree master. For the organic Chibi Y-tail,
--method opposed-painted-surfaces maps Mature's retained 0/180 paint to the two sides of the true
leaf and writes a private vertex-colour GLB. Rejected profile artwork is never read.
"""
import argparse, io, json, os, struct, tempfile
from pathlib import Path
import numpy as np
from PIL import Image
from runtime_review_skin import RuntimeSkin
from caudal_pigment import CaudalFrame, PaintedFlukes, fields, smooth, mix, opposed_leaf_paint
from caudal_uv_atlas import raster

def unit(v):
 return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-12)

def palette_from_master(slots,form):
 slot = next(q for q in json.loads(slots.read_text(encoding='utf8'))['forms'][form] if q['yaw']==180)
 p=(slots.parent/slot['source']).resolve(strict=True)
 # The existing sources may be either alongside slots or in its sibling aqua-assets directory.
 if not p.is_relative_to(slots.parent.parent.resolve()) or p.suffix.lower()!='.png':raise ValueError('Expected a selected local art PNG')
 with Image.open(p) as im: a=np.asarray(im.convert('RGBA'))
 H,W=a.shape[:2]
 regions = {'shaft':(.455,.65,.545,.83),'blade':(.15,.901,.85,.958)} if form=='chibi' else {'shaft':(.472,.53,.529,.86),'blade':(.16,.915,.84,.956)}
 result={'form':form}
 for part,(x0,y0,x1,y1) in regions.items():
  r=a[round(y0*H):round(y1*H),round(x0*W):round(x1*W)].reshape(-1,4).astype(float)
  R,G,B,A=r.T;threshold=42 if part=='shaft' else 28
  samples=r[(A>=224)&(B>R+threshold)&(B>G+3)&(G>R+3),:3]
  if len(samples)<500:raise ValueError('Master has too few blue material samples: '+part)
  Y=samples@np.array([.2126,.7152,.0722])
  cols=[np.median(samples[np.abs(Y-np.quantile(Y,q))<4],axis=0).tolist() for q in [.25,.50,.80,.95]]
  if not np.isfinite(cols).all():raise ValueError('Invalid reference palette')
  result[part]={'count':len(samples),'quartile':cols,'region':list(regions[part])}
 return result,slot['source']

def pigment(info,palette):
 u,c,leaf,dorsal,up,along,lat,side,vertical=info.T
 u=np.clip(u,0,1);c=np.clip(c,0,1)
 base=np.asarray(palette['blade']['quartile'][1]);deep=np.asarray(palette['blade']['quartile'][0]);mid=np.asarray(palette['blade']['quartile'][2]);bright=np.asarray(palette['blade']['quartile'][3]);shaftbase=np.asarray(palette['shaft']['quartile'][1]);shaftdeep=np.asarray(palette['shaft']['quartile'][0]);pearl=np.array([221,225,243.])
 # Broad pigment transition is a material pattern, not screen/normal illumination; normal only identifies dorsal versus ventral.
 body=mix(np.broadcast_to(shaftdeep,(len(u),3)),base,.40+.40*smooth(.14,.86,u)+.18*smooth(.35,.85,c))
 body=mix(body,mid,.40*smooth(.48,.97,c))
 # Soft continuous free edge, narrow pastel-blue surf line on both leaves and shorter leading rim. No painted scalloped cells.
 edge=np.maximum(smooth(.58,.985,c),smooth(.87,1.,u)*.45)*smooth(.035,.30,u)
 body=mix(body,bright,.78*edge)
 body=mix(body,np.array([201,228,251]),.51*edge**2.6)
 # Deliberately different flow density for Q/M; continuous tapered threads inherit Mature's fine flowing design, without star spots.
 f=palette['form'];count=9 if f=='mature' else 6
 threads=np.zeros_like(u)
 for k in range(count):
  seed=(k+.5)/count
  # asymmetric curved streams starting near the rear half of the leaf, expanding outward
  start=.16+.42*((k*.618+.19*(side>0))%1)
  finish=.73+.26*((k*.381+.07*(side<0))%1)
  tt=np.clip((c-start)/(finish-start),0,1)
  # Nonuniform fan-out from a gently curved central ray toward the free edge.
  seed0=.11+.54*seed+.047*np.sin(k*4.12+side)
  seed1=.07+.88*seed+.025*np.sin(k*2.17+side)
  center=seed0+(seed1-seed0)*(tt**1.37)+.036*np.sin(np.pi*tt+k*.92)*np.sin(np.pi*tt)
  taper=(.55+.45*np.sin(np.pi*tt)**.45)
  wid=(.007+.004*((k*.53)%1))*taper
  amp=smooth(start,start+.10,c)*(1-smooth(finish-.11,finish,c))*(.53+.47*np.sin(k*2.1+1.3)**2)
  core=amp*np.exp(-((u-center)/wid)**2)
  halo=.38*amp*np.exp(-((u-center)/(wid*3.6))**2)
  threads=np.maximum(threads,core+halo)
 body=mix(body,np.array([168,225,252]),np.clip(threads*.56,0,.63))
 # Preserve pale underside, concentrated proximally rather than diffuse painted lighting.
 belly=smooth(.37,-.44,dorsal)
 shaft=mix(np.broadcast_to(shaftdeep,(len(u),3)),shaftbase,.6+.22*np.abs(lat))
 shaft=mix(shaft,pearl,.94*belly)
 # Both selected rear masters show a continuous deep-blue shaft. Keep the central gradient broad and quiet.
 stripe=np.exp(-((lat+.025)/.16)**2)*smooth(.12,.64,dorsal)*smooth(.15,.45,along)*(1-smooth(.72,.98,along))
 shaft=mix(shaft,shaftbase+(mid-shaftbase)*.35,.12*stripe)
 return np.uint8(np.clip(np.rint(mix(shaft,body,leaf)),0,255))

def patch_png(r,material,png):
 j=r.json;tex=j['materials'][material]['pbrMetallicRoughness']['baseColorTexture']['index']
 image=j['textures'][tex]['source'];img=j['images'][image];index=img['bufferView'];v=j['bufferViews'][index]
 def linked(o):
  if isinstance(o,dict):return any((k.endswith('Texture') and isinstance(z,dict) and z.get('index')==tex) or linked(z) for k,z in o.items())
  return isinstance(o,list) and any(linked(z) for z in o)
 if any(i!=tex and t.get('source')==image for i,t in enumerate(j['textures'])) or any(i!=material and linked(m) for i,m in enumerate(j['materials'])):raise ValueError('Texture is used on another material')
 if img['mimeType']!='image/png' or 'byteStride' in v or v['buffer']!=0:raise ValueError('Expected one embedded PNG')
 if any(k!=image and z.get('bufferView')==index for k,z in enumerate(j['images'])) or any(a.get('bufferView')==index for a in j['accessors']):raise ValueError('Texture bytes are shared with another asset')
 start=v.get('byteOffset',0);end=(start+v['byteLength']+3)//4*4
 for k,o in enumerate(j['bufferViews']):
  if k!=index and o.get('byteOffset',0)<end and o.get('byteOffset',0)+o['byteLength']>start:raise ValueError('Overlapping buffer views')
 binary=r.bin[:start]+png+b'\0'*(-len(png)%4)+r.bin[end:];shift=len(binary)-len(r.bin)
 for k,o in enumerate(j['bufferViews']):
  if k!=index and o.get('byteOffset',0)>=end:o['byteOffset']+=shift
 v['byteLength']=len(png);j['buffers'][0]['byteLength']=len(binary)
 h=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode();h+=b' '*(-len(h)%4)
 return struct.pack('<4sII',b'glTF',2,28+len(h)+len(binary))+struct.pack('<I4s',len(h),b'JSON')+h+struct.pack('<I4s',len(binary),b'BIN\0')+binary

def save_atomic(out,name,data):
 with tempfile.NamedTemporaryFile(dir=out,delete=False) as f:
  tmp=Path(f.name);f.write(data)
 try:os.replace(tmp,out/name)
 finally:tmp.unlink(missing_ok=True)

def run(form,slots,source,refresh=False):
 root=Path(__file__).resolve().parents[4]/'.local'/'reviews'/'volume-graft'/form
 inp=root/source;out=root/'flowing-marks'
 if inp.resolve().parent!=root.resolve() or not inp.is_dir() or not (inp/'Aqua.glb').is_file():raise ValueError('Missing private source variant')
 if out.exists():
  if not refresh or out.is_symlink() or out.resolve().parent!=root.resolve():raise FileExistsError(out)
  record=json.loads((out/'pigment.json').read_text(encoding='utf8'))
  if record.get('form')!=form or record.get('sourceVariant')!=source:raise ValueError('Refusing to replace a different material experiment')
 raw=RuntimeSkin(inp/'Aqua.glb');j=raw.json
 matches=[(nd,pr) for nd in j['nodes'] if 'mesh'in nd for pr in j['meshes'][nd['mesh']]['primitives'] if 'caudal cobalt' in j['materials'][pr['material']].get('name','')]
 if len(matches)!=1:raise ValueError('Expected exactly one known tail material')
 node,pr=matches[0];a=pr['attributes'];p=raw.a(a['POSITION']).astype(float);normal=raw.a(a['NORMAL']).astype(float);f=raw.a(pr['indices']).reshape(-1,3)
 uv=raw.a(a['TEXCOORD_0']);w=raw.a(a['WEIGHTS_0']).astype(float);w/=w.sum(1)[:,None];ids=raw.a(a['JOINTS_0'])
 pose=json.loads((inp/'guide-review-poses.json').read_text(encoding='utf8'))
 world=np.asarray(pose['poses']['neutral']['world']).reshape(-1,4,4).transpose(0,2,1)
 sk=j['skins'][node['skin']];pal=world[sk['joints']]@raw.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 m=sum(pal[ids[:,k],:3,:]*w[:,k,None,None] for k in range(4))
 p=np.einsum('nij,nj->ni',m[:,:,:3],p)+m[:,:,3];normal=unit(np.einsum('nij,nj->ni',m[:,:,:3],normal))
 names=[n.get('name','') for n in j['nodes']]
 blades=['Q fluke.L','Q fluke.R'] if form=='chibi' else ['Aqua_fluke.L','Aqua_fluke.R']
 spine=[f'J_Opt_C_FoxTail{k}_01' for k in range(1,6)]+['J_Opt_C_FoxTail5_end_01'] if form=='chibi' else [f'Aqua_caudal_{k:02}' for k in range(1,8)]
 fork=world[[names.index(k) for k in blades],:3,3].mean(0);chain=world[[names.index(k) for k in spine],:3,3]
 if np.linalg.norm(chain[-1]-fork)>.01:chain=np.vstack([chain,fork])
 palette,master=palette_from_master(slots,form);info=fields(p,normal,CaudalFrame(p,fork),chain)
 rgb,count=raster(uv[f],f,info,1024,palette,pigment);buf=io.BytesIO();Image.fromarray(rgb).save(buf,format='PNG');data=buf.getvalue()
 result=patch_png(raw,pr['material'],data);out.mkdir(exist_ok=refresh)
 record={'form':form,'sourceVariant':source,'masterView':master,'masterYaw':180,'palette':palette,'duration':'static pigment only','surfacePixels':count,'imageBytes':len(data),'triangles':len(f)}
 save_atomic(out,'caudal-pigment.png',data);save_atomic(out,'pigment.json',(json.dumps(record,indent=2,ensure_ascii=False)+'\n').encode('utf8'));save_atomic(out,'Aqua.glb',result)
 print(json.dumps(record,ensure_ascii=False),flush=True)

def retained_mature_paint(slots):
    rows=json.loads(slots.read_text(encoding='utf-8'))['forms']['mature']
    images={};names={}
    for yaw in (0,180):
        chosen=[r for r in rows if r.get('yaw')==yaw and r.get('category')=='turnaround' and r.get('review')=='retained']
        if len(chosen)!=1:raise ValueError(f'Expected one retained Mature turnaround at {yaw} degrees')
        path=(slots.parent/chosen[0]['source']).resolve(strict=True)
        if not path.is_relative_to(slots.parent.parent.resolve()) or path.suffix.lower()!='.png':
            raise ValueError('Expected selected local art in its own collection')
        with Image.open(path) as im:images[yaw]=np.array(im.convert('RGB'))
        names[yaw]=chosen[0]['source']
    return images,names


def paint_organic_chibi(slots,source,poses,out):
    """Patch only the private skinned Y-tail's vertex RGB. The existing garment recipe and mesh bytes stay in place."""
    root=Path(__file__).resolve().parents[4];source=source.resolve(strict=True);out=out.resolve()
    if out.exists() or out.suffix.lower()!='.glb' or (out.is_relative_to(root) and not out.is_relative_to(root/'.local')):
        raise ValueError('Choose a new private GLB, away from installed and tracked assets')
    art,names=retained_mature_paint(slots.resolve(strict=True));skin=RuntimeSkin(source);j=skin.json
    nodes=[n.get('name',f'Node_{i}') for i,n in enumerate(j['nodes'])]
    meta=json.loads(poses.read_text(encoding='utf-8'))
    if meta.get('form')!='chibi' or meta.get('nodeNames')!=nodes:raise ValueError('Pose and Chibi rig differ')
    worlds=np.asarray(meta['poses']['neutral']['world'],dtype=float)
    if worlds.shape!=(len(nodes),16) or not np.isfinite(worlds).all():raise ValueError('Invalid neutral matrices')
    if nodes.count('Aqua Q reference caudal skin')!=1:raise ValueError('Expected one Chibi caudal surface')
    node=j['nodes'][nodes.index('Aqua Q reference caudal skin')];prims=j['meshes'][node['mesh']]['primitives']
    if len(prims)!=1 or 'skin' not in node or 'COLOR_0' not in prims[0]['attributes']:
        raise ValueError('Expected one organic vertex-coloured weighted Chibi tail primitive')
    pr=prims[0];mat=j['materials'][pr['material']]
    if 'caudal cobalt' not in mat.get('name','') or 'baseColorTexture' in mat['pbrMetallicRoughness']:
        raise ValueError('Unexpected tail material')
    idx=pr['attributes']['COLOR_0'];acc=j['accessors'][idx];view=j['bufferViews'][acc['bufferView']]
    if (acc.get('type')!='VEC4' or acc.get('componentType')!=5126 or acc.get('sparse') or
            view.get('buffer')!=0 or view.get('byteStride',16)!=16):
        raise ValueError('Unexpected tail vertex colour storage')
    users=[(mi,pi,k) for mi,m in enumerate(j['meshes']) for pi,p in enumerate(m['primitives'])
           for k,v in p['attributes'].items() if v==idx]
    if users!=[(node['mesh'],0,'COLOR_0')] or any(a.get('bufferView')==acc['bufferView'] for i,a in enumerate(j['accessors']) if i!=idx):
        raise ValueError('Tail colour storage is shared')
    old=skin.a(idx).astype('<f4');p=skin.project(worlds)[node['name']][0]
    world=worlds.reshape(-1,4,4).transpose(0,2,1)
    fork=world[[nodes.index('Q fluke.L'),nodes.index('Q fluke.R')],:3,3].mean(0)
    chart=CaudalFrame(np.unique(np.round(p,7),axis=0),fork)
    rgb,weight=opposed_leaf_paint(p,old[:,:3].astype(float)*255,chart,art[0],PaintedFlukes(art[180]))
    fresh=old.copy();fresh[:,:3]=np.clip(rgb/255,0,1);fresh[weight<1e-5]=old[weight<1e-5]
    raw=source.read_bytes();n=struct.unpack_from('<I',raw,12)[0]
    start=28+n+view.get('byteOffset',0)+acc.get('byteOffset',0);end=start+fresh.nbytes
    if raw[start:end]!=old.tobytes():raise ValueError('Source range does not match the colour accessor')
    out.parent.mkdir(parents=True,exist_ok=True)
    with out.open('xb') as f:f.write(raw[:start]);f.write(fresh.tobytes());f.write(raw[end:])
    return {'form':'chibi','art':names,'renderVertices':len(old),'painted':int(np.any(fresh!=old,axis=1).sum()),
            'protected':int(np.count_nonzero(weight<1e-5)),'material':'local two-sided pigment; no change to normals, geometry, skin or live lighting'}

if __name__=='__main__':
 ap=argparse.ArgumentParser();ap.add_argument('--form',choices=['chibi','mature'],required=True);ap.add_argument('--slots',type=Path,required=True);ap.add_argument('--source',default='water-silk',choices=['water-silk','cloth-lining'])
 ap.add_argument('--refresh',action='store_true',help='Update these three known files in the same private experiment in place')
 ap.add_argument('--method',choices=['palette-atlas','opposed-painted-surfaces'],default='palette-atlas')
 ap.add_argument('--input-glb',type=Path);ap.add_argument('--pose-file',type=Path);ap.add_argument('--output-glb',type=Path)
 args=ap.parse_args()
 if args.method=='opposed-painted-surfaces':
  if args.form!='chibi' or args.refresh or not all([args.input_glb,args.pose_file,args.output_glb]):
   ap.error('The two-sided method takes --form chibi, --input-glb, --pose-file and a new --output-glb')
  print(json.dumps(paint_organic_chibi(args.slots,args.input_glb,args.pose_file,args.output_glb),ensure_ascii=False))
 elif any([args.input_glb,args.pose_file,args.output_glb]):
  ap.error('Private GLB/pose arguments belong to --method opposed-painted-surfaces')
 else:run(args.form,args.slots.resolve(strict=True),args.source,args.refresh)
