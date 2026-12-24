"""Shape the selected Mature GLB external fluke sheet. Its rig/UVs and input file are preserved.
Run rebuild_mature_fluke.ps1 for the separable final cap repair; this first stage is not the finished candidate.
"""
from pathlib import Path
import argparse, hashlib, io, json, struct
import numpy as np
from PIL import Image, ImageDraw
SOURCE="95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe"
DTS={5126:'<f4',5125:'<u4',5123:'<u2',5122:'<i2',5121:'u1',5120:'i1'};N={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
class GLB:
 def __init__(self,path):
  self.path=Path(path);raw=path.read_bytes();self.sha=hashlib.sha256(raw).hexdigest();magic,ver,size=struct.unpack_from('<4sII',raw)
  assert magic==b'glTF' and ver==2 and size==len(raw)
  n,tag=struct.unpack_from('<I4s',raw,12);assert tag==b'JSON';self.j=json.loads(raw[20:20+n]);bl,tag=struct.unpack_from('<I4s',raw,20+n);assert tag==b'BIN\x00'
  self.bin=bytearray(raw[28+n:28+n+bl]);assert len(self.bin)==bl and 28+n+bl==len(raw)
 def array(self,i):
  a=self.j['accessors'][i];assert 'sparse'not in a;v=self.j['bufferViews'][a['bufferView']];assert v.get('buffer',0)==0
  dt=np.dtype(DTS[a['componentType']]);n=N[a['type']];return np.ndarray((a['count'],n),dt,buffer=self.bin,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',dt.itemsize*n),dt.itemsize))
 def write(self,p):
  js=json.dumps(self.j,ensure_ascii=False,separators=(',',':')).encode();js+=b' '*((-len(js))%4);bb=self.bin+b'\0'*((-len(self.bin))%4)
  with p.open('xb') as f:f.write(struct.pack('<4sII',b'glTF',2,28+len(js)+len(bb)));f.write(struct.pack('<I4s',len(js),b'JSON'));f.write(js);f.write(struct.pack('<I4s',len(bb),b'BIN\0'));f.write(bb)
def rgba(g,p):
 mat=g.j['materials'][p['material']];pbr=mat.get('pbrMetallicRoughness',{});factor=np.asarray(pbr.get('baseColorFactor',[1,1,1,1]))[:3]
 if 'COLOR_0'in p['attributes']:
  c=g.array(p['attributes']['COLOR_0'])[:,:3].astype('f8');a=g.j['accessors'][p['attributes']['COLOR_0']]
  if a.get('normalized'):c/=np.iinfo(g.array(p['attributes']['COLOR_0']).dtype).max
 else:
  t=g.j['textures'][pbr['baseColorTexture']['index']];im=g.j['images'][t['source']];v=g.j['bufferViews'][im['bufferView']];i=v.get('byteOffset',0)
  img=np.asarray(Image.open(io.BytesIO(g.bin[i:i+v['byteLength']])).convert('RGB'),dtype='f8')/255
  uv=g.array(p['attributes']['TEXCOORD_0']);h,w=img.shape[:2];x=(uv[:,0]%1)*w-.5;y=(uv[:,1]%1)*h-.5;X=np.floor(x).astype(int);Y=np.floor(y).astype(int);dx=x-X;dy=y-Y
  c=(img[Y%h,X%w]*(1-dx[:,None])+img[Y%h,(X+1)%w]*dx[:,None])*(1-dy[:,None])+(img[(Y+1)%h,X%w]*(1-dx[:,None])+img[(Y+1)%h,(X+1)%w]*dx[:,None])*dy[:,None]
 return c*factor
def metrics(v,n,f,colors,onset):
 edges=np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]);edge=np.unique(np.sort(edges,axis=1),axis=0)
 out={}
 for s in [-1,1]:
  x=v[:,0]*s;mx=x.max();part=x>=mx*onset;eg=edge[part[edge].all(1)]
  lengths=np.linalg.norm(v[eg[:,0]]-v[eg[:,1]],axis=1)*1000;normaldot=(n[eg[:,0]]*n[eg[:,1]]).sum(1)/(np.linalg.norm(n[eg[:,0]],axis=1)*np.linalg.norm(n[eg[:,1]],axis=1))
  diff=np.max(abs(colors[eg[:,0]]-colors[eg[:,1]]),axis=1)*255
  out[str(s)]={'tip_xyz_mm':(1000*v[x.argmax()]).tolist(),'outer_vertex_count':int(part.sum()),'outer_EdgeMmP50P95Max':np.percentile(lengths,[50,95,100]).tolist(),'adjacentNormalAngleDegP50P95Max':np.percentile(np.degrees(np.arccos(np.clip(normaldot,-1,1))),[50,95,100]).tolist(),'vertexSampleMaterialRGBMaxDifferenceP50P95Max':np.percentile(diff,[50,95,100]).tolist(),'nearTerminal1PctYZSpanMm':(np.ptp(v[x>=mx*.99,1:],axis=0)*1000).tolist()}
 return out

def smooth(t):
 t=np.clip(t,0,1);return t*t*t*(10+t*(-15+6*t))
def section(v,f,side,q):
 x=side*v[:,0];cut=x.max()*q;ind=f[(x[f].min(1)<cut)&(x[f].max(1)>=cut)];px=x[ind];p=v[ind];ends=[]
 for i,j in [(0,1),(1,2),(2,0)]:
  ok=(px[:,i]>=cut)!=(px[:,j]>=cut)
  t=(cut-px[ok,i])/(px[ok,j]-px[ok,i]);ends.append(p[ok,i,1:]+(p[ok,j,1:]-p[ok,i,1:])*t[:,None])
 z=np.concatenate(ends);assert len(z)>=3,(side,q,len(z))
 return np.r_[z.min(0),z.max(0)]
def curve(ctrl,x):
 t=np.linspace(0,1,32769);u=1-t
 y=u[:,None]**3*ctrl[0]+(3*t*u*u)[:,None]*ctrl[1]+(3*t*t*u)[:,None]*ctrl[2]+(t**3)[:,None]*ctrl[3]
 return np.interp(x,y[:,0],y[:,1])
def normals(v,f,original,old,w):
 _,inverse=np.unique(np.round(old/1e-6).astype(np.int64),axis=0,return_inverse=True);inverse=inverse.ravel()
 n=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]);s=np.zeros((inverse.max()+1,3))
 for j in range(3):np.add.at(s,inverse[f[:,j]],n)
 n=s[inverse];length=np.linalg.norm(n,axis=1);good=length>1e-14;n[good]/=length[good,None]
 good&=(n*original).sum(1)>.01
 w=np.where(good,w,0);n=original*(1-w[:,None])+w[:,None]*n;n/=np.maximum(np.linalg.norm(n,axis=1)[:,None],1e-12)
 return np.where((w>0)[:,None],n,original).astype('f4')
def faces(v0,v,f):
 a=np.cross(v0[f[:,1]]-v0[f[:,0]],v0[f[:,2]]-v0[f[:,0]]);b=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]])
 la=np.linalg.norm(a,axis=1);lb=np.linalg.norm(b,axis=1);use=la>1e-10;ratio=lb[use]/la[use];dot=(a[use]*b[use]).sum(1)/np.maximum(la[use]*lb[use],1e-30)
 return {'flipped':int((dot<=0).sum()),'collapsed':int((ratio<=.05).sum()),'minDot':float(dot.min()),'areaRatioMin':float(ratio.min()),'areaRatioP01':float(np.percentile(ratio,1)),'areaRatioP99':float(np.percentile(ratio,99)),'totalAreaRatio':float(lb.sum()/la.sum())}
def volume(v,f):
 return float(np.einsum('ij,ij->i',v[f[:,0]],np.cross(v[f[:,1]],v[f[:,2]])).sum()/6.)
def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument("source",type=Path,help="directory containing the selected mature.glb")
 parser.add_argument("output",type=Path,help="new empty directory")
 a=parser.parse_args()
 a.output.mkdir(parents=True,exist_ok=True)
 if any(a.output.iterdir()):raise SystemExit("output must be empty")
 report={};sheet=Image.new('RGB',(1240,1000),'white');draw=ImageDraw.Draw(sheet)
 for row,(form,mi,mat,sha) in enumerate([('mature',0,0,SOURCE)]):
  g=GLB(a.source/(form+'.glb'));assert g.sha==sha
  prim=g.j['meshes'][mi]['primitives'][0];at=prim['attributes'];v0=g.array(at['POSITION']).astype('f8').copy();n0=g.array(at['NORMAL']).astype('f8').copy();f=g.array(prim['indices']).reshape(-1,3);V=v0.copy();weights=np.zeros(len(v0));plan={};curves={}
  onset=.42
  # Source planform area approximately +7–9%; distinct trailing/leading
  # control arms broaden the cap without shortening either lateral extremum.
  z_k=(.46,.38)
  for side in [-1,1]:
   xp=side*v0[:,0];mx=xp.max();x0=onset*mx;L=mx-x0;tip=v0[xp.argmax(),1:].copy()
   qs=np.unique(np.r_[onset-.02,onset-.01,onset,np.linspace(onset,.97,128),.98,.985,.99,.993,.995,.997,.998,.999,.9995,.9998,.9999,1.])
   src=np.array([section(v0,f,side,q) for q in qs[:-1]]);src=np.vstack([src,np.r_[tip,tip]])
   lo=np.array([np.interp(onset,qs,src[:,i]) for i in range(4)])
   grad=np.array([(np.interp(onset+.01,qs,src[:,i])-np.interp(onset-.01,qs,src[:,i]))/(mx*.02) for i in range(4)])
   h=lo[2]-lo[0];chord=lo[3]-lo[1]
   # Four separately directed arcs; the endpoint tangents have dx=0 and
   # shared opposite end-direction. Both Y/Z outlines curve toward a broad
   # round cap; original extrema and existing central cleft are pinned.
   ctrl=[]
   for j in range(4):
    first=lo[j]+grad[j]*L*.35
    if j==0:end=max(v0[:,1].min()+.002,tip[0]-.105*h)
    elif j==2:end=tip[0]+.39*h
    elif j==1:end=tip[1]-z_k[0]*chord
    else:end=tip[1]+z_k[1]*chord
    ctrl.append(np.array([[x0,lo[j]],[x0+.35*L,first],[mx,end],[mx,tip[j%2]]]))
   mask=xp>x0
   # Reject any accidental inclusion of upper trunk beyond the actual fluke.
   assert v0[mask,1].max()<.165,(form,side,v0[mask,1].max())
   ix=np.flatnonzero(mask&(xp<mx*(1-1e-7)));x=xp[ix];q=x/mx
   old=np.column_stack([np.interp(q,qs,src[:,i]) for i in range(4)])
   new=np.column_stack([curve(c,x) for c in ctrl])
   # Measured original sections are the chart. Preserve each actual vertex's
   # free section coordinate, and re-sample from independently curved perimeter
   # and thickness lines. Along an outer chord rim, positive lens compression
   # rounds the bevel without a flat terminal cut or deleting any triangle.
   centerOld=(old[:,:2]+old[:,2:])/2;radiusOld=np.maximum((old[:,2:]-old[:,:2])/2,3e-5)
   centerNew=(new[:,:2]+new[:,2:])/2;radiusNew=np.maximum((new[:,2:]-new[:,:2])/2,3e-5)
   uv=(v0[ix,1:]-centerOld)/radiusOld
   ramp=smooth((q-onset)/.135)
   target=centerNew+radiusNew*uv
   # The interior remains thick; soften the two actual YZ section rims.
   target[:,0]=centerNew[:,0]+(target[:,0]-centerNew[:,0])*(1-.115*np.minimum(np.abs(uv[:,1]),1.)**4*smooth((q-onset)/.35))
   V[ix,1:]=v0[ix,1:]*(1-ramp[:,None])+target*ramp[:,None];weights[ix]=ramp
   # C2 dynamic-onset witness uses actual control coordinates, not a rendered image.
   t=np.linspace(onset,.999,700);old2=np.column_stack([np.interp(t,qs,src[:,i]) for i in range(4)]);new2=np.column_stack([curve(c,t*mx) for c in ctrl]);mix=smooth((t-onset)/.135)[:,None]
   pred=old2*(1-mix)+new2*mix
   plan[str(side)]={'onset':onset,'sourceMaxX':float(mx),'tipYZ':tip.tolist(),'controlsYmin_Zmin_Ymax_Zmax':[c.tolist() for c in ctrl],
     'sectionSamples':len(qs),'predPlanAreaRatio':float(np.trapezoid(pred[:,3]-pred[:,1],t)/np.trapezoid(old2[:,3]-old2[:,1],t)),
     'predChordChangeMm':{str(q):float(np.interp(q,t,(pred[:,3]-pred[:,1])-(old2[:,3]-old2[:,1]))*1000) for q in [.64,.8,.91,.97,.985]}}
   curves[str(side)]=(t,old2,pred)
  # Geometry-only feasibility screen: one pre-defined shape, highest safe
  # construction blend; no visual A/B tuning. If broad arc cannot be retained
  # at >=75%, stop. Reject orientation flips and tiny faces.
  attempts=[];selected=None
  for gain in [1.,.9,.75]:
   candidate=v0+(V-v0)*gain;qa=faces(v0,candidate,f);attempts.append({'gain':gain,**qa})
   if qa['flipped']==0 and qa['collapsed']==0 and qa['areaRatioP99']<2.8 and qa['totalAreaRatio']<1.13:
    selected=(gain,candidate,qa);break
  if not selected:
   report[form]={'rejected':True,'attempts':attempts,'plan':plan};print(form,'REJECT',attempts,flush=True);continue
  gain,v,qa=selected
  n=normals(v,f,n0,v0,np.minimum(1,weights*gain*1.4))
  assert np.array_equal(v[:,0],v0[:,0]) and np.array_equal(v[weights==0],v0[weights==0])
  # Preserve exact vertex attributes and topology; normal/position are the
  # only editable bytes. No old model/support certificate transfer.
  assert np.linalg.norm(v-v0,axis=1).max()>.012
  vv=v.astype('f4');g.array(at['POSITION'])[:]=vv;g.array(at['NORMAL'])[:]=n;ac=g.j['accessors'][at['POSITION']];ac['min']=vv.min(0).tolist();ac['max']=vv.max(0).tolist()
  dst=a.output/(form+'-rounded-candidate.glb');g.write(dst);actual=GLB(dst)
  actualPlan={}
  for col,side in enumerate([-1,1]):
   t,old,pred=curves[str(side)];q=np.r_[np.linspace(onset,.97,40),.98,.99,.995,.999];src=np.array([section(v0,f,side,x)for x in q]);new=np.array([section(v,f,side,x)for x in q])
   actualPlan[str(side)]={'fraction':q.tolist(),'old_Ymin_Zmin_Ymax_Zmax':src.tolist(),'new_Ymin_Zmin_Ymax_Zmax':new.tolist(),
    'actualPlanAreaRatio':float(np.trapezoid(new[:,3]-new[:,1],q)/np.trapezoid(src[:,3]-src[:,1],q))}
   for dy,j,label in [(0,1,'XZ planform'),(230,0,'XY silhouette')]:
    x0=col*620+20;y0=row*500+20+dy;lo=min(src[:,j].min(),new[:,j].min());hi=max(src[:,j+2].max(),new[:,j+2].max());W=560;H=180
    draw.text((x0,y0),f'{form} {side:+} {label} | old blue / new orange',fill='black')
    draw.rectangle((x0,y0+22,x0+W,y0+22+H),outline='#aabdcd')
    for data,c in [(src,'#303aaf'),(new,'#c25418')]:
     for ix in [j,j+2]:
      pts=[(x0+float(frac-onset)/(1-onset)*W,y0+22+H-float((val-lo)/(hi-lo))*H)for frac,val in zip(q,data[:,ix])];draw.line(pts,fill=c,width=3)
  report[form]={'sourceSHA':sha,'candidateSHA':actual.sha,'primitive':mi,'vertexCount':len(v),'triangles':len(f),'maxShiftMm':float(np.linalg.norm(v-v0,axis=1).max()*1000),
   'maxChangedYOriginalMm':float(v0[weights>0,1].max()*1000),'changedVertices':int((np.linalg.norm(v-v0,axis=1)>1e-7).sum()),
   'exactSameXExtremaAndCenterSplit':True,'signedVolumeRatio':volume(v,f)/volume(v0,f),'surfaceQA':qa,'feasibility':attempts,'selectedGain':gain,'plan':plan,'actualPlan':actualPlan,
   'minimumBindYmm':[float(v0[:,1].min()*1000),float(v[:,1].min()*1000)],'scope':'Same original GLB geometry/material outside distal planform; signed volume is comparative, not anatomical measurement.'}
  print(form,report[form]['maxShiftMm'],qa,'volumeRatio',report[form]['signedVolumeRatio'],'areas',[x['actualPlanAreaRatio']for x in actualPlan.values()],flush=True)
 (a.output/'planform-geometry.json').write_text(json.dumps(report,indent=2),encoding='utf-8');sheet.save(a.output/'planform-curves.png')
 assert all(not x.get('rejected') for x in report.values()),'candidate rejected by geometry gate'

if __name__=='__main__':
 main()
