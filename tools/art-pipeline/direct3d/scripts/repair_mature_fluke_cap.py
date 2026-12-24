"""Root-cause-only M terminal repair on the blind-selected planform. No change
to the broad arcs, colors, skin, topology, actual lateral span or Q."""
from pathlib import Path
import sys,struct,json,hashlib
import numpy as np
from mathutils.bvhtree import BVHTree
P=Path(sys.argv[sys.argv.index('--')+1]);S=Path(sys.argv[sys.argv.index('--')+2])
class GLB:
 def __init__(self,p):
  a=p.read_bytes();self.sha=hashlib.sha256(a).hexdigest();n=struct.unpack_from('<I',a,12)[0];self.j=json.loads(a[20:20+n]);self.bin=bytearray(a[28+n:])
 def ac(self,i):
  a=self.j['accessors'][i];v=self.j['bufferViews'][a['bufferView']];d=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[a['componentType']]);n={'VEC3':3,'SCALAR':1}[a['type']]
  return np.ndarray((a['count'],n),d,buffer=self.bin,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',n*d.itemsize),d.itemsize))
 def write(self,p):
  j=json.dumps(self.j,ensure_ascii=False,separators=(',',':')).encode();j+=b' '*((-len(j))%4);b=self.bin+b'\0'*((-len(self.bin))%4)
  with p.open('xb') as f:f.write(struct.pack('<4sII',b'glTF',2,28+len(j)+len(b)));f.write(struct.pack('<I4s',len(j),b'JSON'));f.write(j);f.write(struct.pack('<I4s',len(b),b'BIN\0'));f.write(b)
def smooth(t):
 t=np.clip(t,0,1);return t*t*t*(10+t*(-15+6*t))
def tree(v,f):return BVHTree.FromPolygons(v.tolist(),f.tolist(),all_triangles=True,epsilon=0.)
src=GLB(S/'mature.glb');rawpath=P/'mature-rounded-candidate.glb';raw=GLB(rawpath)
assert src.sha=='95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe' and raw.sha=='3d89d9fe547ee675235401203fcd3b74411b38397568cc9dfbb6bda5927fea07'
pr=src.j['meshes'][0]['primitives'][0];at=pr['attributes'];F=src.ac(pr['indices']).reshape(-1,3)
v0=src.ac(at['POSITION']).astype(float);v1=raw.ac(at['POSITION']).astype(float).copy();n0=src.ac(at['NORMAL']).astype(float);n1=raw.ac(at['NORMAL']).astype(float).copy()
x=np.abs(v0[:,0]);q=x/x.max();_,weld=np.unique(np.round(v0/1e-6).astype(np.int64),axis=0,return_inverse=True);weld=weld.ravel()
roi=np.flatnonzero((v0!=v1).any(1)[F].any(1))
def cross(v):
 t=tree(v,F);r=tree(v,F[roi]);pairs=set()
 for a,b in r.overlap(t):
  i,j=int(roi[a]),int(b)
  if i!=j and not(set(weld[F[i]])&set(weld[F[j]])):pairs.add(tuple(sorted((i,j))))
 return pairs

basePairs=cross(v0);rawPairs=cross(v1);assert rawPairs-basePairs=={(34079,34080),(34655,34656)}
# Physically matched mirrored source positions, exact welded UV splits.
keys=np.round(np.column_stack((np.abs(v0[:,0]),v0[:,1],v0[:,2]))/1e-6).astype(np.int64)
_,sym=np.unique(keys,axis=0,return_inverse=True);sym=sym.ravel()
vmm=v1*1000.;sourceMm=v0*1000.;oldfn=np.cross(v0[F[:,1]]-v0[F[:,0]],v0[F[:,2]]-v0[F[:,0]]);oldLen=np.linalg.norm(oldfn,axis=1);use=oldLen>1e-10
def cross2(a,b):return a[0]*b[1]-a[1]*b[0]
def clip(subject,tri):
 out=[p.copy()for p in subject];sg=np.sign(cross2(tri[1]-tri[0],tri[2]-tri[0]));assert sg!=0
 for i in range(3):
  last=out;out=[]
  if not last:break
  a,b=tri[i],tri[(i+1)%3];f=lambda p:sg*cross2(b-a,p-a)
  for q,r in zip(last,last[1:]+last[:1]):
   x,y=f(q),f(r)
   if x>=-1e-9:out.append(q)
   if (x>=-1e-9)!=(y>=-1e-9):out.append(q+(r-q)*x/(x-y))
 return out
def bary(tri,p):return np.linalg.solve(np.vstack((tri.T,np.ones(3))),np.r_[p,1])
def constraints(pairs):
 active=[];details=[]
 for i,j in sorted(pairs):
  assert np.min(q[F[[i,j]]])>.997,(i,j)
  # Actual source normals identify opposing dorsal (+Y) and ventral (-Y).
  upper,lower=(i,j) if oldfn[i,1]>oldfn[j,1] else (j,i)
  assert oldfn[upper,1]>0 and oldfn[lower,1]<0,(upper,lower)
  U,L=F[upper],F[lower];u=vmm[U][:,[0,2]];l=vmm[L][:,[0,2]]
  poly=clip(u,l);assert poly,('no XZ overlap',i,j)
  gaps=[]
  for p in poly:
   bu,bl=bary(u,p),bary(l,p);gap=float(bu@vmm[U,1]-bl@vmm[L,1]);gaps.append(gap);row={}
   for g,w in zip(sym[U],bu):row[int(g)]=row.get(int(g),0)+float(w)
   for g,w in zip(sym[L],bl):row[int(g)]=row.get(int(g),0)-float(w)
   row={g:w for g,w in row.items()if abs(w)>1e-8 and not np.any(q[sym==g]>.9999999)}
   if row:active.append((row,.08-gap))
   else:assert gap>=.08
  details.append({'upperFace':int(upper),'lowerFace':int(lower),'candidateGapMm':gaps,'polygonXZMm':[p.tolist()for p in poly]})
 return active,details
pairs=set(rawPairs-basePairs);attempts=[];chosen=None
for iteration in range(2):
 con,details=constraints(pairs);ids=sorted(set(g for row,_ in con for g in row));A=np.array([[row.get(g,0)for g in ids]for row,_ in con]);b=np.array([bb for _,bb in con])
 # Dykstra projection onto intersection of halfspaces gives small minimum
 # norm displacement, preserving mirrored Y only and pinned terminal point.
 d=np.zeros(len(ids));memory=np.zeros_like(A)
 for turn in range(3000):
  prior=d.copy()
  for k,(normal,target)in enumerate(zip(A,b)):
   z=d+memory[k];dist=target-normal@z
   next=z+max(0.,dist)/(normal@normal)*normal
   memory[k]=z-next;d=next
  if np.max(np.abs(d-prior))<1e-10 and np.min(A@d-b)>-1e-7:break
 assert np.min(A@d-b)>-1e-5,('constraint infeasible',A@d-b)
 assert max(abs(d))<.9,('not sub-mm cap repair',max(abs(d)))
 delta=np.zeros(len(v0))
 for g,x in zip(ids,d):delta[sym==g]=x/1000
 v=v1.copy();v[:,1]+=delta
 qa=np.cross(v[F[:,1]]-v[F[:,0]],v[F[:,2]]-v[F[:,0]]);ln=np.linalg.norm(qa,axis=1);rr=ln[use]/oldLen[use];dot=(qa[use]*oldfn[use]).sum(1)/np.maximum(ln[use]*oldLen[use],1e-30)
 got=cross(v)-basePairs
 rec={'iteration':iteration,'originalCrossingPlanes':details,'variables':len(ids),'changedVertices':int((delta!=0).sum()),'deltaMaxMm':float(max(abs(d))), 'deltaMm':d.tolist(),'newPairs':list(sorted(got)),'minDot':float(dot.min()),'minRatio':float(rr.min())};attempts.append(rec);print(json.dumps(rec),flush=True)
 if not got and dot.min()>0 and rr.min()>.05:chosen=(v,delta,rec);break
 if dot.min()<=0 or rr.min()<=.05 or not got or any(np.min(q[F[[i,j]]])<.997 for i,j in got):break
 pairs|=got
if chosen is None:
 (P/'mature-cap-physical-solve-rejected.json').write_text(json.dumps(attempts,indent=2))
 raise RuntimeError('No safe root-only correction; maintain rejected visual candidate')
v,delta,rec=chosen
# Update only normals in triangles touching actually edited cap vertices.
def fn(p):return np.cross(p[F[:,1]]-p[F[:,0]],p[F[:,2]]-p[F[:,0]])
def geom(p):
 x=fn(p);acc=np.zeros((weld.max()+1,3))
 for k in range(3):np.add.at(acc,weld[F[:,k]],x)
 y=acc[weld];return y/np.maximum(np.linalg.norm(y,axis=1)[:,None],1e-12)
edge=(delta!=0)[F].any(1);impacted=np.isin(weld,np.unique(weld[F[edge]]));nn=n1.copy();z=n1[impacted]+geom(v)[impacted]-geom(v1)[impacted];nn[impacted]=z/np.maximum(np.linalg.norm(z,axis=1)[:,None],1e-12)
assert np.array_equal(v[:,[0,2]],v1[:,[0,2]]) and np.array_equal(v[delta==0],v1[delta==0])
raw.ac(at['POSITION'])[:]=v.astype('f4');raw.ac(at['NORMAL'])[:]=nn.astype('f4');ac=raw.j['accessors'][at['POSITION']];ac['min']=v.astype('f4').min(0).tolist();ac['max']=v.astype('f4').max(0).tolist()
# Retain exact rendered evidence, not a second active candidate. Write all
# bytes first, only then rename the source reviewed file and place result.
evidence=P/'mature-reviewed-pre-cap.glb';candidatefile=P/'mature-cap-write.glb';assert not evidence.exists() and not candidatefile.exists()
raw.write(candidatefile);candidate=GLB(candidatefile);fv=candidate.ac(at['POSITION']).astype(float)
assert not(cross(fv)-basePairs)
rawpath.rename(evidence);candidatefile.rename(rawpath)
receipt={'originalSHA':src.sha,'visualReviewedSHA':hashlib.sha256(evidence.read_bytes()).hexdigest(),'fixedSHA':candidate.sha,
 'sourceReviewedRepairBindPairs':[len(basePairs),len(rawPairs),len(cross(fv))],'attempts':attempts,'chosen':rec,'allXAndZReviewedExact':True,'normalsTouched':int(impacted.sum()),
 'scope':'Symmetric, sub-mm separation of two distal original top/bottom crossing triangle pairs, direct linear positive thickness constraints; whole blind-reviewed planform exact.'}
(P/'mature-cap-repair.json').write_text(json.dumps(receipt,indent=2));print(json.dumps({k:v for k,v in receipt.items()if k!='attempts' and k!='chosen'}),flush=True)
