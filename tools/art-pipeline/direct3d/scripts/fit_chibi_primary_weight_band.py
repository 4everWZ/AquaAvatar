from pathlib import Path
import argparse,struct,json,numpy as np,sys,re
from chibi_weight_band_core import SHOULDERS,side_fraction
from scipy.spatial import cKDTree
ap=argparse.ArgumentParser(description='Private Chibi native-grid weight correction; preserve source asset and seat calibration')
for n in ('repo','source','grid','output','report','mask'):ap.add_argument('--'+n,type=Path,required=True)
a=ap.parse_args();r=a.repo.resolve();sys.path.insert(0,str(r/'tools/art-pipeline/direct3d/scripts'))
for out in (a.output,a.report,a.mask):
 if out.exists():raise ValueError('Choose new private outputs')

from runtime_review_skin import RuntimeSkin
src=a.source.resolve();outPath=a.output;reportPath=a.report;maskPath=a.mask;gridPath=a.grid
S=RuntimeSkin(src);D=np.load(gridPath);j=S.json;bb=bytearray(S.bin[:j['buffers'][0]['byteLength']]);allow=[x['node']for x in j['asset']['extras']['aquaSeatedRear']['surfaces']]
if len(allow)!=24 or len(set(allow))!=24:raise ValueError('Expected verified 24-surface seated rear scope')
layer=['Pleated navy overskirt • rear caudal opening','Ruffled gathered petticoat tier 1','Ruffled gathered petticoat tier 2']
def geom(n):
 node=next(x for x in j['nodes']if x.get('name')==n);pr=j['meshes'][node['mesh']]['primitives'][0];a=pr['attributes'];sk=j['skins'][node['skin']];names=[j['nodes'][x]['name']for x in sk['joints']]
 return pr,S.a(a['POSITION']),S.a(a['JOINTS_0']).astype(int),S.a(a['WEIGHTS_0']).astype(float),names
# Raw topology grids determine independently measured row-wise transition centers, no mirrored estimates.
centers={};data={}
for i,n in enumerate(layer):
 pr,v,J,W,names=geom(n);a=D[f'v{i}'].reshape(-1,355,3);dist,idx=cKDTree(v).query(a)
 if len(a)!=(27 if i==0 else 11) or dist[:,10:345].max()>.00221:raise ValueError('Native grid correspondence changed '+n)
 C={}
 for lr,c0,around in [('R',43.5,(15,76)),('L',309.5,(279,340))]:
  for level in (1,2):
   idsB=[names.index(f'J_Sec_{lr}_SkirtBack{level}_0{x}')for x in (1,2,3)];idsS=[names.index(f'J_Sec_{lr}_SkirtSide{level}_0{x}')for x in (1,2,3)]
   B=(W*np.isin(J,idsB)).sum(1)[idx];Q=(W*np.isin(J,idsS)).sum(1)[idx]
   bx=[]
   for row in range(len(a)):
    k=np.arange(*around);ok=(B[row,k]+Q[row,k])>.02
    ratio=np.divide(Q[row,k],B[row,k]+Q[row,k],out=np.zeros(len(k)),where=ok)
    # crossing midpoint using observed neighboring group mixture, robust to cut rows
    val=[]
    for t in range(len(k)-1):
     if not(ok[t]and ok[t+1]):continue
     u,z=ratio[t:t+2]
     if (u-.5)*(z-.5)<=0 and abs(u-z)>.2:val.append(k[t]+(.5-u)/(z-u))
    bx.append(min(val,key=lambda z:abs(z-c0))if val else np.nan)
   bx=np.array(bx);good=np.flatnonzero(np.isfinite(bx))
   if len(good):bx=np.interp(np.arange(len(a)),good,bx[good])
   else:bx[:]=c0
   C[(lr,level)]=bx.tolist();print(n,lr,level,np.round(bx,2).tolist())
 centers[n]=C;data[n]=(a,cKDTree(a.reshape(-1,3)))
# Both the exact primary shells and true ornament layers follow matching native coordinates.
def group(n):return layer[1]if n=='Rounded ruffle piping 1' else layer[2]if n=='Rounded ruffle piping 2' else n if n in layer else layer[0]
def append(arr,ctype):
 arr=np.ascontiguousarray(arr);bb.extend(b'\0'*(-len(bb)%4));vi=len(j['bufferViews']);j['bufferViews'].append({'buffer':0,'byteOffset':len(bb),'byteLength':arr.nbytes,'target':34962});bb.extend(arr.tobytes());j['accessors'].append({'bufferView':vi,'componentType':ctype,'count':len(arr),'type':'VEC4'});return len(j['accessors'])-1
modified={};details={}
# Measured native Back-to-Side support bands leave tail opening and front skirt untouched.
width=20
for n in allow:
 pr,v,J,W,names=geom(n);g=group(n);a,T=data[g];dist,ii=T.query(v);row,col=np.divmod(ii,355);oldJ=J.copy();oldW=W.copy();newJ=J.copy();newW=W.copy();mask=np.zeros(len(v),bool)
 for lr in ('R','L'):
  for k in range(len(v)):
   # Band eligibility from original mode and measured source column, both required.
   if not (10<=col[k]<=101 if lr=='R' else 252<=col[k]<=344):continue
   weights={};groups={}
   for z,x in zip(J[k],W[k]):
    if x<1e-8:continue
    label=names[z];ma=re.fullmatch(r'J_Sec_([LR])_Skirt(Back|Side)([12])_0[1-4]',label)
    if ma and ma[1]==lr:
     level=int(ma[3]);groups[level]=groups.get(level,0.)+x
    else:weights[z]=weights.get(z,0)+x
   if not groups:continue
   # preserve each total and HIP contribution, compress nearly coincident group to middle joint.
   local=False
   for level,total in groups.items():
    c=centers[g][(lr,level)][row[k]]
    lo,hi=SHOULDERS[lr]
    if lo<col[k]<hi:local=True
    q=side_fraction(col[k],lr)
    for side,wgt in [('Back',total*(1-q)),('Side',total*q)]:
     if wgt>1e-8:
      z=names.index(f'J_Sec_{lr}_Skirt{side}{level}_02');weights[z]=weights.get(z,0)+wgt
   if not local:continue
   if len(weights)>4:raise ValueError(f'unexpected extra influences {n} {k} {weights}')
   seq=list(weights.items());newJ[k]=0;newW[k]=0
   for z,(i,x)in enumerate(seq):newJ[k,z]=i;newW[k,z]=x
   newW[k]/=newW[k].sum();mask[k]=True
 if mask.any():
  # No geometry, texture, morph or non-target metadata is modified.
  pr['attributes']['JOINTS_0']=append(newJ.astype('<u2'),5123);pr['attributes']['WEIGHTS_0']=append(newW.astype('<f4'),5126)
  modified[n]=mask;details[n]={'count':int(mask.sum()),'maxSourceNearestMm':float(dist[mask].max()*1000)}
  print('changed',n,details[n])
if not modified:raise ValueError('No verified narrow source weight targets')
j['buffers'][0]['byteLength']=len(bb)
out=outPath;out.parent.mkdir(parents=True,exist_ok=True);js=json.dumps(j,ensure_ascii=False,separators=(',',':')).encode();js+=b' '*(-len(js)%4);bb.extend(b'\0'*(-len(bb)%4))
out.write_bytes(struct.pack('<4sII',b'glTF',2,28+len(js)+len(bb))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(bb),b'BIN\0')+bb)
maskPath.parent.mkdir(parents=True,exist_ok=True);np.savez_compressed(maskPath,**modified);reportPath.parent.mkdir(parents=True,exist_ok=True);reportPath.write_text(json.dumps({'shoulderColumns':SHOULDERS,'gradientShoulderFraction':.15,'sourceCenters':{n:{f'{a}{b}':v for (a,b),v in C.items()}for n,C in centers.items()},'modified':details},indent=2))
print('candidate',out)

