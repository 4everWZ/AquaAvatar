"""Q 34/35: unique local UV chart, exact source-pixel rebake, one authored root-to-tip repaint.
No placement, normal, animation, source-file or all-head material changes."""
from pathlib import Path
from io import BytesIO
import argparse,json,struct,copy,math
import numpy as np
from PIL import Image
from runtime_review_skin import RuntimeSkin

arg=argparse.ArgumentParser(description='Build one isolated Q rear hair 34/35 local UV variant. Place beside existing runtime_review_skin.py or set PYTHONPATH to its directory.')
arg.add_argument('--input-glb',required=True,type=Path)
arg.add_argument('--output-glb',required=True,type=Path)
arg.add_argument('--look',required=True,choices=['identity','painted'])
arg.add_argument('--report',type=Path)
arg.add_argument('--chart-png',type=Path,help='Optional selected chart only; local review.')
args=arg.parse_args()
source=args.input_glb.resolve(strict=True);dest=args.output_glb.resolve()
if dest.suffix.lower()!='.glb' or source.suffix.lower()!='.glb' or source==dest:raise ValueError('distinct source and new .glb destination required')
planned=[Path(q).resolve() for q in (dest,args.report,args.chart_png) if q is not None]
if len(planned)!=len(set(planned)) or source in planned:raise ValueError('source, output and optional reports must be distinct')
for q in [dest,args.report,args.chart_png]:
 if q is not None and Path(q).exists():raise FileExistsError(f'will not overwrite {Path(q).name}')
r=RuntimeSkin(source);g0=r.json
def sole(rows,which):
 if len(rows)!=1:raise ValueError(f'expected one {which}, got {len(rows)}')
 return rows[0]
mesh_index=sole([i for i,x in enumerate(g0['meshes']) if x.get('name')=='Original Body.asset mesh'],'Q source hair mesh')
mat_index=sole([i for i,x in enumerate(g0['materials']) if x.get('name')=='N00_000_Hair_00_HAIR_08'],'Q source hair_08')
primitive_index=sole([i for i,x in enumerate(g0['meshes'][mesh_index]['primitives']) if x.get('material')==mat_index],'Q source hair_08 primitive')
p0=g0['meshes'][mesh_index]['primitives'][primitive_index];mat0=g0['materials'][p0['material']];A=p0['attributes']
if mat0.get('alphaMode','OPAQUE')!='OPAQUE':raise ValueError('not the approved pure opaque hair material')
texture=g0['textures'][mat0['pbrMetallicRoughness']['baseColorTexture']['index']];image=g0['images'][texture['source']];v=g0['bufferViews'][image['bufferView']];b=v.get('byteOffset',0);colors=Image.open(BytesIO(r.bin[b:b+v['byteLength']])).convert('RGBA');im=np.asarray(colors);h,w=im.shape[:2];assert (w,h)==(768,768) and np.min(im[:,:,3])==255
U=r.a(A['TEXCOORD_0']);xyz=r.a(A['POSITION']);tri=r.a(p0['indices']).reshape(-1,3).astype(int)
# Recover the original selected position-welded components from original triangulation.
_,inv=np.unique(np.round(xyz,5),axis=0,return_inverse=True);parents=list(range(int(inv.max())+1))
def root(i):
 while parents[i]!=i:parents[i]=parents[parents[i]];i=parents[i]
 return i
for i,j in inv[tri][:,[0,1,1,2,2,0]].reshape(-1,2):parents[root(int(i))]=root(int(j))
lab=np.array([root(i) for i in range(len(parents))])[inv]
if len(np.unique(lab))!=17:raise ValueError('unexpected hair topology, re-register this asset rather than repaint blindly')
ids={}
for code,first,uvbounds in [(34,0,(.9552976,1.1841313)),(35,226,(.8204960,1.0718118))]:
 ii=np.where(lab==lab[first])[0];uu=U[ii]
 if len(ii)!=226 or int(ii.min())!=first or np.max(np.abs(np.array([uu[:,0].min(),uu[:,0].max()])-np.array(uvbounds)))>5e-4 or uu[:,1].min()>.025 or uu[:,1].max()<.98:
  raise ValueError('selected source strand topology changed; use new review registration')
 ids['id'+str(code)]=ii
charts=[];total=0
for strand in (34,35):
 I=ids['id'+str(strand)];lo,hi=U[I,0].min(),U[I,0].max();start=int(math.floor((float(lo)*w-16)/32)*32);stop=int(math.ceil((float(hi)*w+16)/32)*32);bw=stop-start;charts.append(dict(id=strand,umin=float(lo),umax=float(hi),sourceStart=start,offset=total,width=bw,ids=I));total+=bw
assert total<=512 and all(c['sourceStart']%32==0 and c['offset']%32==0 for c in charts)
atlas=np.empty((h,512,4),np.uint8);atlas[:,:,:]=im[:,[0],:];paint=atlas.copy()
def ss(a,b,x):t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
def smoothRows(q,sd=7):
 k=np.exp(-.5*(np.arange(-25,26)/sd)**2);k/=k.sum();return np.stack([np.convolve(np.pad(q[:,i],25,mode='edge'),k,mode='valid') for i in range(3)],axis=1)
for c in charts:
 off,start,bw=c['offset'],c['sourceStart'],c['width'];lo,hi=c['umin'],c['umax'];col=np.arange(bw)+start;old=im[:,col%w,:];atlas[:,off:off+bw]=old
 # Actual UV mapping: u0..u1/3 is interior face, u1/3..u1 is TWO real exterior faces.
 u=(col+.5)/w;s=((u-lo)/(hi-lo)-1/3)/(2/3);target=(s>=0)&(s<=1)
 real=old[:,target,:3].astype(float)
 # Use source palette PER STRAND and per real longitudinal row. Preserve native deep valley,
 # crown band and root-to-tip cyan progression; do not transfer the other clump's chroma.
 dark=smoothRows(np.quantile(real,.17,axis=1));mid=smoothRows(np.quantile(real,.48,axis=1));top=smoothRows(np.quantile(real,.77,axis=1))
 oldRGB=old[:,:,:3].astype(float);v=(np.arange(h)+.5)/h;v2=v[:,None];sx=s[None,:]
 crest=np.clip(np.sin(np.pi*np.clip(s,0,1)),0,1)**.86
 # Diagonal root-to-tip along actual strand UV centerline: the central crest stays the physical crest,
 # with a small side-specific bend, NOT a screen reflection rectangle.
 side=-1 if c['id']==34 else 1
 center=.50+side*(.065*np.sin((v-.12)*np.pi*2)+.025*np.sin((v-.06)*np.pi*4))
 sigma=.095+.070*ss(.16,.40,v)*(1-ss(.70,.95,v))
 ridge=np.exp(-.5*((sx-center[:,None])/sigma[:,None])**2)
 envelope=ss(.10,.26,v)*(1-ss(.78,.965,v))
 # author a connected visible 3–7 pixel-scale long highlight at normal desktop size, tapered toward ends.
 # Dark trough / blue body are explicitly separate, not row averaging of all five materials.
 body=dark[:,None,:]+(mid-dark)[:,None,:]*crest[None,:,None]
 # Inherit actual existing high palette with a limited cool-azure emphasis, never whitening the tips.
 highlight=np.maximum(top-mid,np.array([9.,20.,25.]))+np.array([2.,7.,12.])
 highlight[:,:]=np.minimum(highlight,np.array([18.,35.,44.]))
 # Keep tips deep/cyan by compressing extra highlight when source approaches saturation.
 highlight*=((1-.6*ss(.72,.92,v))[:,None])
 body+=ridge[:,:,None]*envelope[:,None,None]*highlight[:,None,:]
 # Preserve original exact paint near physical edges, inner face, head roots and tips.
 # Rest of the exterior is intentionally reauthored so arbitrary source-u seams cannot dictate the dark belts.
 blend=(ss(.02,.16,s)*(1-ss(.84,.98,s)))[None,:]*(ss(.07,.20,v)*(1-ss(.86,.995,v)))[:,None];blend*=target[None,:]
 candidate=np.rint(np.clip(oldRGB*(1-blend[:,:,None])+body*blend[:,:,None],0,255)).astype(np.uint8)
 new=old.copy();new[:,:,:3]=candidate;paint[:,off:off+bw]=new
 c['paintedPixels']=int(np.count_nonzero(np.max(np.abs(candidate.astype(int)-old[:,:,:3].astype(int)),axis=2)>2))
 c['profileSample']={str(vv):[dark[round(vv*(h-1))].round(1).tolist(),mid[round(vv*(h-1))].round(1).tolist(),highlight[round(vv*(h-1))].round(1).tolist()] for vv in [.25,.45,.65,.8]}
 if bw<512-off:paint[:,off+bw:]=new[:,-1:,:]
# last unused margin is extruded exactly in both, harmless to chart mips.
atlas[:,total:]=atlas[:,total-1:total]
paint[:,total:]=paint[:,total-1:total]

def bake_model(img):
 g=copy.deepcopy(g0);blob=bytearray(r.bin[:g['buffers'][0]['byteLength']]);mesh=g['meshes'][mesh_index];orig=mesh['primitives'][primitive_index];sels=np.concatenate([c['ids'] for c in charts]);lookup=np.full(len(U),-1,int);lookup[sels]=np.arange(len(sels));seltri=np.isin(tri,sels).all(1);assert np.all(seltri==np.any(np.isin(tri,sels),axis=1))
 def add(dat,typ,ctype,target=None,bounds=False):
  dat=np.ascontiguousarray(dat);blob.extend(b'\0'*(-len(blob)%4));bi=len(g['bufferViews']);k=len(g['accessors']);v={'buffer':0,'byteOffset':len(blob),'byteLength':dat.nbytes};v.update({'target':target} if target else {});g['bufferViews'].append(v);blob.extend(dat.tobytes());a={'bufferView':bi,'componentType':ctype,'count':len(dat),'type':typ}
  if bounds:a.update(min=dat.min(0).tolist(),max=dat.max(0).tolist())
  g['accessors'].append(a);return k
 orig['indices']=add(tri[~seltri].reshape(-1).astype('<u2'),'SCALAR',5123,34963)
 aa={}
 for key,access in A.items():
  old=g0['accessors'][access];ar=r.a(access)[sels].copy()
  if key=='TEXCOORD_0':
   for c in charts:
    ii=lookup[c['ids']];ar[ii,0]=(ar[ii,0]*w-c['sourceStart']+c['offset'])/512
  # original skin joint component uses uint16; preserve exact old material and skin data.
  if key=='JOINTS_0':ar=ar.astype('<u2');ctype=5123
  else:ar=ar.astype('<f4');ctype=5126
  aa[key]=add(ar,old['type'],ctype,34962,key=='POSITION')
 # All selected morph deltas are exactly zero on original identified strands.
 assert all(all(np.abs(r.a(v)[sels]).max()<1e-7 for v in z.values()) for z in orig['targets'])
 zero=add(np.zeros((len(sels),3),'<f4'),'VEC3',5126,34962)
 io=BytesIO();Image.fromarray(img).save(io,format='PNG',optimize=False);png=io.getvalue();blob.extend(b'\0'*(-len(blob)%4));bi=len(g['bufferViews']);g['bufferViews'].append({'buffer':0,'byteOffset':len(blob),'byteLength':len(png)});blob.extend(png)
 ti=len(g['textures']);ii=len(g['images']);g['images'].append({'bufferView':bi,'mimeType':'image/png','name':'Q34-35 independent strand charts'});sam=g0['textures'][mat0['pbrMetallicRoughness']['baseColorTexture']['index']].get('sampler');g['textures'].append({'source':ii,'sampler':sam})
 newmat=copy.deepcopy(mat0);newmat['name']='N00_000_Hair_00_HAIR_08 | Q34-35 local UV chart';newmat['pbrMetallicRoughness']['baseColorTexture']['index']=ti
 if 'emissiveTexture' in newmat:newmat['emissiveTexture']['index']=ti
 mi=len(g['materials']);g['materials'].append(newmat)
 mesh['primitives'].append({'attributes':aa,'indices':add(lookup[tri[seltri]].reshape(-1).astype('<u2'),'SCALAR',5123,34963),'mode':4,'material':mi,'targets':[{'POSITION':zero} for z in orig['targets']]})
 g['buffers'][0]['byteLength']=len(blob);js=json.dumps(g,separators=(',',':'),ensure_ascii=True).encode();js+=b' '*(-len(js)%4);blob.extend(b'\0'*(-len(blob)%4));out=dest;out.parent.mkdir(parents=True,exist_ok=True)
 with out.open('xb') as fd:
  fd.write(struct.pack('<4sII',b'glTF',2,28+len(js)+len(blob))+struct.pack('<II',len(js),0x4e4f534a)+js+struct.pack('<II',len(blob),0x004e4942)+blob)
 return dict(fileBytes=out.stat().st_size,texturePngBytes=len(png),newMaterialIndex=mi,newTextureIndex=ti,selectedTriangles=int(seltri.sum()),selectedVertices=len(sels),netTriangles=0,addedDraws=1)
chosen=atlas if args.look=='identity' else paint
if args.chart_png is not None:
 args.chart_png.parent.mkdir(parents=True,exist_ok=True)
 with args.chart_png.open('xb') as fd:Image.fromarray(chosen).save(fd,format='PNG',optimize=False)
receipt=bake_model(chosen)
for c in charts:c.pop('ids')
out={'look':args.look,'inputFilename':source.name,'sourceBytes':source.stat().st_size,'outputFilename':dest.name,'sourceMeshIndex':mesh_index,'sourcePrimitiveIndex':primitive_index,'sourceMaterialIndex':mat_index,'selectedStrands':[34,35],'addedPrimitiveIndex':len(g0['meshes'][mesh_index]['primitives']),'chartSize':[512,768],'charts':charts,'result':receipt,'rollback':'Use unchanged input GLB. No source write. Other model/form remains independent.'}
if args.report is not None:
 args.report.parent.mkdir(parents=True,exist_ok=True)
 with args.report.open('x',encoding='utf-8') as fd:json.dump(out,fd,indent=2)
print(json.dumps(out,indent=2))
