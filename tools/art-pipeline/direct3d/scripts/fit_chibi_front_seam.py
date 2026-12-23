"""Local Chibi exterior-seam prototype: actual GLB, real captured world matrices, original materials.
Usage: blender -b -t 2 --factory-startup --disable-autoexec --python-exit-code 1 --python fit_chibi_front_seam.py -- REPO CAPTURE_DIR NEW_OUTPUT_DIR [GLB]
Requires the AquaAvatar runtime_review_skin and outer_sweep utilities. Produces a review strip, not a promoted model.
"""
import pathlib,sys,json,heapq,math,numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
args=sys.argv[sys.argv.index('--')+1:]
if not 3<=len(args)<=4: raise ValueError('Expected: REPO CAPTURE_DIR NEW_OUTPUT_DIR [GLB]')
root=pathlib.Path(args[0]).resolve(strict=True);d=pathlib.Path(args[1]).resolve(strict=True);out=pathlib.Path(args[2]).resolve()
review=(root/'.local/reviews').resolve(strict=True)
if out==review or not out.is_relative_to(review) or not out.parent.is_dir(): raise ValueError('Use a new child of the existing private review directory')
out.mkdir(exist_ok=False)
glb=pathlib.Path(args[3]) if len(args)>3 else root/'.local/reviews/volume-graft/chibi/water-silk/Aqua.glb'
sys.path.insert(0,str(root/'tools/art-pipeline/direct3d/scripts'))
from runtime_review_skin import RuntimeSkin
from outer_sweep import by_mesh
s=RuntimeSkin(glb);j=s.json;m=json.loads((d/'sit-capture.json').read_text());meta=m['sweep']
if m.get('form')!='chibi' or meta.get('tickRate')!=60 or meta.get('frames')!=621 or meta.get('bin')!='sit-sweep.bin': raise ValueError('Expected the complete two-seat Chibi capture')
W=np.memmap(d/'sit-sweep.bin',dtype='<f4',mode='r',shape=(meta['frames'],meta['nodes'],4,4)).transpose(0,1,3,2);names=m['nodeNames']
assert [n.get('name',f'Node_{i}') for i,n in enumerate(j['nodes'])]==names
hi=names.index('J_Bip_C_Hips');H0=W[0,hi,:3,3];R0=W[0,hi,:3,:3];G=by_mesh(s,W[0],all_layers=True)
def T(v,f):return BVHTree.FromPolygons(v.tolist(),f.tolist(),all_triangles=True)
def hit(t,k):q=t.overlap(k);return len({i for i,b in q}),len({b for i,b in q})
def project(entry,world):
 v,ids,w,js,ibm,f=entry;pal=world[js]@ibm;P=np.zeros((len(v),3))
 for k in range(4):
  mat=pal[ids[:,k],:3];P+=(np.einsum('nij,nj->ni',mat[:,:,:3],v)+mat[:,:,3])*w[:,k,None]
 return P,f
body=None
for ni,node in enumerate(j['nodes']):
 if 'mesh' not in node or 'skin' not in node:continue
 sk=j['skins'][node['skin']];js=np.array(sk['joints']);ibm=s.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 for p in j['meshes'][node['mesh']]['primitives']:
  if j['materials'][p['material']]['name']!='N00_000_00_Body_00_SKIN':continue
  at=p['attributes'];ids=s.a(at['JOINTS_0']);w=s.a(at['WEIGHTS_0']).astype(float);w/=np.maximum(w.sum(1,keepdims=True),1e-10)
  body=(s.a(at['POSITION']),ids,w,js,ibm,s.a(p['indices']).reshape(-1,3))
assert body is not None
g0=G(W[0]);outer=next(n for n,(r,*_) in g0.items() if r=='overskirt');neutral,ff=g0[outer][1:];nr=neutral-H0
cent=nr[ff].mean(1);ff=ff[(cent[:,2]>.018)&(cent[:,0]>0)]
waistCandidates=nr[(nr[:,0]>.035)&(nr[:,0]<.085)&(nr[:,2]>.025)];waist=waistCandidates[waistCandidates[:,1]>=np.quantile(waistCandidates[:,1],.95)].mean(0)
waistRef=waist[[2,1]]*1000
x=float((W[0,names.index('J_Bip_R_LowerLeg'),:3,3]-H0)[0]);orig=[];tri=nr[ff];xs=tri[:,:,0];sel=(xs.min(1)<=x)&(xs.max(1)>=x)
for p in tri[sel]:
 q=[]
 for a,b in ((0,1),(1,2),(2,0)):
  da=p[a,0]-x;db=p[b,0]-x
  if da*db<0:q.append((p[a]+da/(da-db)*(p[b]-p[a]))[[2,1]]*1000)
  elif abs(da)<1e-7:q.append(p[a,[2,1]]*1000)
 if len(q)>=2 and np.linalg.norm(q[0]-q[1])>1e-5:orig.append({'line':np.asarray(q[:2]).tolist()})
N={};coords=[];adj=[]
def add(x):
 k=tuple(np.rint(np.array(x)/.05).astype(int))
 if k not in N:N[k]=len(coords);coords.append(np.asarray(k)*.05);adj.append([])
 return N[k]
for r in orig:
 a,b=r['line'];u,v=add(a),add(b);l=np.linalg.norm(np.asarray(a)-np.asarray(b));adj[u].append((v,l));adj[v].append((u,l))
coords=np.array(coords);start=np.argmin(np.linalg.norm(coords-waistRef,axis=1));end=np.argmin(coords[:,1]);q=[(0.,int(start),[])];seen=set()
while q:
 l,u,path=heapq.heappop(q)
 if u in seen:continue
 seen.add(u);path=path+[u]
 if u==end:break
 for v,w in adj[u]:
  if v not in seen:heapq.heappush(q,(l+w,v,path))
P=coords[path]
def arclen(p):return np.r_[0,np.cumsum(np.linalg.norm(np.diff(p,axis=0),axis=1))]
A=arclen(P); L=A[-1];print('actual path',L, P[0], P[-1],flush=True)
def resample(p,x):
 a=arclen(p);return np.stack([np.interp(x,a,p[:,i]) for i in range(2)],1)
# prevent duplicated points and preserve input art
P=resample(P,np.linspace(0,L,257));A=np.linspace(0,L,len(P))
seg=np.diff(P,axis=0);length=np.linalg.norm(seg,axis=1);unit=seg/np.maximum(length[:,None],1e-8)
# choose actual native triangles whose rest centroid lies on a narrow right front column; keep actual UV and indices in metadata
X=58.1; half=8.0
geom0=G(W[0]); pieces={}
for n,(r,v,f) in geom0.items():
 if r not in ('overskirt','tier 1','tier 2','edge trim'):continue
 V=(v-H0)*1000; C=V[f].mean(1);F=f[(abs(C[:,0]-X)<half)&(C[:,2]>15)&(C[:,1]<50)]
 if not len(F):continue
 vi,idx=np.unique(F.ravel(),return_inverse=True);V=V[vi]
 delta=V[:,None,[2,1]]-P[:-1][None,:,:]; tt=np.clip(np.einsum('vsi,si->vs',delta,seg)/np.maximum(length**2,1e-8),0,1)
 clos=P[:-1][None,:,:]+tt[:,:,None]*seg; ds=np.linalg.norm(V[:,None,[2,1]]-clos,axis=2); ss=np.argmin(ds,axis=1); t=tt[np.arange(len(V)),ss]; nearest=clos[np.arange(len(V)),ss]
 normal=np.stack([-unit[:,1],unit[:,0]],1); off=np.einsum('vi,vi->v',V[:,[2,1]]-nearest,normal[ss]); uu=A[ss]+t*(A[ss+1]-A[ss])
 pieces[n]=(r,vi,idx.reshape(-1,3),V,uu,off)
 print(n,r,len(vi),len(F),'length',uu.min(),uu.max(),'offset',np.quantile(off,[0,.5,1]),flush=True)
def loc(v,w):return (v-w[hi,:3,3])@(w[hi,:3,:3]@R0.T)*1000
def hull(points):
 ps=sorted({tuple(x) for x in points});cross=lambda o,a,b:(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
 up=[]
 for p in reversed(ps):
  while len(up)>=2 and cross(up[-2],up[-1],p)<=0:up.pop()
  up.append(p)
 return np.array(up[::-1])
def sections(v,f):
 V=v[f];xs=V[:,:,0];sel=(xs.min(1)<X+half+2)&(xs.max(1)>X-half-2)
 p=V[sel].reshape(-1,3);return p[(p[:,1]<37)&(p[:,2]>P[0,0]-15)][:,[2,1]]
bids,bw,bjs=body[1],body[2],body[3]; legj=[i for i,n in enumerate(names) if n in ('J_Bip_R_UpperLeg','J_Bip_L_UpperLeg','J_Bip_R_LowerLeg','J_Bip_L_LowerLeg')]; legw=np.sum(bw*np.isin(bjs[bids],legj),axis=1); legFaces=body[5][(legw[body[5]].mean(1)>.55)]
cut=32.; length_ext=L-cut
# actual visible outer bodice material. Find cross-surface at each x via planar barycentric interpolation.
entry=None
for ni,n in enumerate(j['nodes']):
 if 'Original full body' not in n['name']:continue
 sk=j['skins'][n['skin']];js=np.array(sk['joints']);ibm=s.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 for p in j['meshes'][n['mesh']]['primitives']:
  if j['materials'][p['material']]['name']!='N00_010_01_Onepiece_00_CLOTH_02':continue
  at=p['attributes'];ids=s.a(at['JOINTS_0']);w=s.a(at['WEIGHTS_0']).astype(float);w/=np.maximum(w.sum(1,keepdims=True),1e-10)
  entry=(s.a(at['POSITION']),ids,w,js,ibm,s.a(p['indices']).reshape(-1,3))
assert entry is not None
# Clip each actual triangle at material arc u=32 mm. Identical source edge crossing gets one shared vertex.
def clipped(V,F,U,O,above):
 n=len(V);newV=list(V);newU=list(U);newO=list(O);cache={};faces=[];bindings=[(i,i,0.) for i in range(n)]
 def edge(i,j):
  if abs(U[i]-cut)<1e-7:return i
  if abs(U[j]-cut)<1e-7:return j
  key=tuple(sorted((i,j)))
  if key in cache:return cache[key]
  f=(cut-U[i])/(U[j]-U[i]);p=len(newV);cache[key]=p;newV.append(V[i]+f*(V[j]-V[i]));newU.append(cut);newO.append(O[i]+f*(O[j]-O[i]));bindings.append((i,j,float(f)));return p
 for tri in F:
  poly=[]
  for i,jj in zip(tri,np.roll(tri,-1)):
   I=U[i]>=cut-1e-7 if above else U[i]<=cut+1e-7
   J=U[jj]>=cut-1e-7 if above else U[jj]<=cut+1e-7
   if I:poly.append(int(i))
   if I!=J:poly.append(edge(i,jj))
  poly=list(dict.fromkeys(poly))
  for q in range(1,len(poly)-1):faces.append([poly[0],poly[q],poly[q+1]])
 if not faces:return np.empty((0,3)),np.empty((0,3),int),np.empty(0),np.empty(0),[]
 vi,ii=np.unique(np.array(faces).ravel(),return_inverse=True);row=np.array(newV)[vi]; return row,ii.reshape(-1,3),np.array(newU)[vi],np.array(newO)[vi],[bindings[int(q)] for q in vi]
patches={};hidden={};sourceBinding={}
for name,(role,vi,F,V,U,O) in pieces.items():
 ext=clipped(V,F,U,O,True);hi0=clipped(V,F,U,O,False)
 if len(ext[0]):
  patches[name]=(role,*ext[:4])
  node=next(q for q in j['nodes'] if q.get('name')==name)
  prim=j['meshes'][node['mesh']]['primitives'];assert len(prim)==1,"strip expects single material"
  uv=s.a(prim[0]['attributes']['TEXCOORD_0']) if 'TEXCOORD_0' in prim[0]['attributes'] else None
  bind=[(int(vi[i]),int(vi[jj]),float(t)) for i,jj,t in ext[4]]
  sourceBinding[name]={'sourceNode':name,'sourceMaterial':j['materials'][prim[0]['material']]['name'],'sourceBinding':bind,'texcoord0':[(uv[i]*(1-t)+uv[jj]*t).tolist() for i,jj,t in bind] if uv is not None else None}

 if len(hi0[0]):hidden[name]=(role,*hi0[:4])
(out/'strip-source-bindings.json').write_text(json.dumps(sourceBinding,indent=2))
print('external',[(n,len(v),len(f)) for n,(r,v,f,u,o) in patches.items()],flush=True);print('internal',[(n,len(v),len(f)) for n,(r,v,f,u,o) in hidden.items()],flush=True)
def seam_at(x,v,f):
 # Horizontal in anatomical y=30 mm. Actual visible surface mesh, not an arbitrary bone location.
 X=float(x);Y=30.;tri=v[f];bb=tri[:,:,:2];sel=(bb[:,:,0].min(1)<=X)&(bb[:,:,0].max(1)>=X)&(bb[:,:,1].min(1)<=Y)&(bb[:,:,1].max(1)>=Y);tri=tri[sel];result=[]
 for t in tri:
  a0=t[0,:2];M=np.stack((t[1,:2]-a0,t[2,:2]-a0),axis=1)
  if abs(np.linalg.det(M))<1e-8:continue
  c=np.linalg.solve(M,np.array([X,Y])-a0)
  if c.min()>=-1e-5 and sum(c)<=1+1e-5:result.append(float(t[0,2]+c[0]*(t[1,2]-t[0,2])+c[1]*(t[2,2]-t[0,2])))
 if not result:raise ValueError('actual exterior bodice seam absent at '+str(X))
 return max(result)
def P0_at(u):return np.stack([np.interp(u,A,P[:,i]) for i in range(2)],-1)
Aext=np.linspace(cut,L,257)
def curve(k,w,bv,pv,pf,center):
 # Real weighted lower/upper leg geometry. Prevent arms from creating false front support.
 knee=loc(w[names.index('J_Bip_R_LowerLeg'),:3,3][None,:],w)[0];obstacle=np.vstack([sections(bv,legFaces),sections(pv,pf)]);obstacle=obstacle[(obstacle[:,1]>knee[1]-75)&(obstacle[:,0]<knee[2]+43)]
 # Fit stand shape first. Natural material support at new outer seam; maintain original visible silhouette below transition.
 neutral=P0_at(Aext);delta=center-neutral[0];weight=np.clip((75-Aext)/(75-cut),0,1);weight=weight*weight*(3-2*weight);stand=neutral+weight[:,None]*delta
 # Arc param re-length with preserved bottom direction; no fixed timing. Actual knee positions determine support.
 if len(obstacle)==0:return stand,obstacle,0.
 h=hull(obstacle)
 # actual support lies beyond center; if knee not sufficiently forward in current pose, no new heap generated.
 zfront=float(obstacle[:,0].max());zadvance=max(0.,zfront-center[0])
 # At rest/turn with knee below waist, blend from rest only when physical knee approaches to expose cloth support.
 if zadvance<=15:return stand,obstacle,0.
 pad=12.;h=h[h[:,0]>center[0]+5]
 up=h+np.array([0,pad]);up=up[up[:,0]<zfront-1] if len(up) else np.empty((0,2))
 front=obstacle[np.argmax(obstacle[:,0])]
 # The support curve is rounded with 3 Chaikin passes. The last 170mm is gravity direction; truncate by rest cloth length.
 path=np.vstack([center,up,[front[0]+pad,front[1]+pad],[front[0]+pad,front[1]-18],[front[0]+pad,front[1]-200]])
 for _ in range(3):path=np.vstack([path[0],np.stack([.75*path[:-1]+.25*path[1:],.25*path[:-1]+.75*path[1:]],1).reshape(-1,2),path[-1]])
 live=resample(path,np.linspace(0,length_ext,len(Aext)))
 # Continuous blend driven by forward projection of actual knee surface, not animation clock or pose labels.
 mix=np.clip((zadvance-15)/42,0,1);mix=mix*mix*(3-2*mix)
 path=(1-mix)*stand+mix*live
 # Correct arc after interpolation, extending along final free-hem tangent if required.
 direction=path[-1]-path[-2];direction/=max(np.linalg.norm(direction),1e-9)
 path=np.vstack([path,path[-1]+direction*40])
 path=resample(path,np.linspace(0,length_ext,len(Aext)))
 return path,obstacle,float(mix)
def frame(k):
 w=W[k];g=G(w);bodyV,bf=project(body,w);pv,pf=next((v,f) for n,(r,v,f) in g.items() if r=='bloomers');bv=loc(bodyV,w);pvl=loc(pv,w);cv,cf=project(entry,w);cv=loc(cv,w)
 center=np.array([seam_at(X,cv,cf)+2.,30.]);path,obstacle,mix=curve(k,w,bv,pvl,pf,center)
 def norm(p):
  t=np.gradient(p,axis=0);t/=np.maximum(np.linalg.norm(t,axis=1)[:,None],1e-8);return np.stack([-t[:,1],t[:,0]],1)
 N=norm(path);N0=norm(P);im={'skin':T(bv/1000,bf),'bloomers':T(pvl/1000,pf)}
 for n,(r,v,f) in g.items():
  if r=='tail' or r=='lining':im[n]=T(loc(v,w)/1000,f)
 for i,layer in enumerate(m['seatMeshes'].get(str(k),[])):
  v=loc(np.asarray(layer['vertices']),w)/1000;im['seat'+str(i)]=T(v,np.arange(len(v)).reshape(-1,3))
 bodiceT=T(cv/1000,cf);row={'tick':k,'centerline':path.tolist(),'externalLengthMm':float(arclen(path)[-1]),'actualSeamYZmm':center.tolist(),'contactBlend':mix,'parts':{},'internal':{},'upperGarmentSource':'N00_010_01_Onepiece_00_CLOTH_02'}
 allV={}
 for n,(r,V,F,U,O) in patches.items():
  at=np.stack([np.interp(U,Aext,path[:,i]) for i in range(2)],1);normal=np.stack([np.interp(U,Aext,N[:,i]) for i in range(2)],1)
  p0=P0_at(U);n0=np.stack([np.interp(U,A,N0[:,i]) for i in range(2)],1)
  dest=V.copy();dest[:,[2,1]]+=at-p0+O[:,None]*(normal-n0)
  # Fit the seam crosswise to the actual visible bodice, with finite thickness. Preserve the original X of all vertices.
  mask=U<cut+20
  deltaX=np.zeros(len(V));deltaX[mask]=np.array([seam_at(x,cv,cf)+2-center[0] for x in V[mask,0]])
  blend=np.clip((cut+20-U)/20,0,1);blend=blend*blend*(3-2*blend)
  dest[:,2]+=deltaX*blend
  # Pin seam vertices to actual substrate with 1.5-2.5mm two-sided sewn allowance; avoid arbitrary spacing.
  pinned=np.isclose(U,cut,atol=1e-6);target=np.array([seam_at(x,cv,cf)+2 for x in V[pinned,0]])
  # only replace the initial cross-sectional position of the real external shell; not the entire ~45 mm hidden strip
  correction=np.zeros((len(V),2))
  # gradual seam correction for root normal offsets (source ±4-5mm), preserving internal/external distinction.
  offset_at_root=np.clip(O,-.5,.5)
  excess=(offset_at_root-O)[:,None]*normal*blend[:,None]
  dest[:,[2,1]]+=excess
  dest[pinned,1]=30.;dest[pinned,2]=target+np.clip(O[pinned],-.5,.5)
  tr=T(dest/1000,F);skinHit=np.array(sorted({i for i,b in tr.overlap(im['skin'])}),dtype=int);bodHit=np.array(sorted({i for i,b in tr.overlap(bodiceT)}),dtype=int)
  ed=np.unique(np.sort(np.vstack([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]),1),axis=0);ls=np.linalg.norm(V[ed[:,0]]-V[ed[:,1]],axis=1);ls2=np.linalg.norm(dest[ed[:,0]]-dest[ed[:,1]],axis=1);ok=ls>.15
  seamError=float(np.max(abs(dest[pinned,2]-target))) if pinned.any() else None
  row['parts'][n]={'role':r,'vertices':dest.tolist(),'restVertices':V.tolist(),'faces':F.tolist(),'contacts':{nn:hit(tr,t) for nn,t in im.items()},'skinHitArcMm':np.quantile(U[F[skinHit]].mean(1),[0,.5,1]).tolist() if len(skinHit) else [],'skinHitTriangles':skinHit.tolist(),'bodiceContacts':hit(tr,bodiceT),'bodiceHitArcMm':np.quantile(U[F[bodHit]].mean(1),[0,.5,1]).tolist() if len(bodHit) else [],'seamVertexCount':int(sum(pinned)),'seamClearanceErrorMm':seamError,'edgeP01P99':np.quantile(ls2[ok]/ls[ok],[.01,.99]).tolist()}
  allV[n]=(dest,F)
  if r=='overskirt':
   E=np.sort(np.vstack((F[:,[0,1]],F[:,[1,2]],F[:,[2,0]])),axis=1);E,ec=np.unique(E,axis=0,return_counts=True);E=E[(ec==1)&pinned[E].all(1)]
   unique=np.unique(E.ravel()); idx={int(q):i for i,q in enumerate(unique)};bridgeV=np.vstack([dest[unique],dest[unique].copy()])
   for i,vtx in enumerate(unique):bridgeV[len(unique)+i,2]=seam_at(dest[vtx,0],cv,cf)+.25
   bridgeF=[]
   for a,b in E:
    aa,bb=idx[int(a)],idx[int(b)];bridgeF.extend([[aa,bb,aa+len(unique)],[bb,bb+len(unique),aa+len(unique)]])
   bridgeF=np.asarray(bridgeF,int);bT=T(bridgeV/1000,bridgeF);row['seamBridge']={'vertices':bridgeV.tolist(),'faces':bridgeF.tolist(),'skinContacts':hit(bT,im['skin']),'upperBodiceContacts':hit(bT,bodiceT),'pantsContacts':hit(bT,im['bloomers']),'maxSpanMm':float(np.max(np.linalg.norm(bridgeV[:len(unique)]-bridgeV[len(unique):],axis=1)))}
   nearest=[]
   for p,uu in zip(dest,U):
    if uu<cut+30 or uu>L-30:continue
    r0=im['skin'].find_nearest(Vector(p/1000));r1=im['bloomers'].find_nearest(Vector(p/1000));best=min([r0,r1],key=lambda t:t[3]);sgn=float(np.dot(p/1000-np.array(best[0]),np.array(best[1]))*1000);nearest.append([float(uu),float(best[3]*1000),sgn])
   row['supportGap']=nearest
   tangent=np.gradient(path,axis=0);tangent/=np.maximum(np.linalg.norm(tangent,axis=1)[:,None],1e-9);turn=np.arccos(np.clip(np.sum(tangent[:-1]*tangent[1:],axis=1),-1,1));radius=np.linalg.norm(np.diff(path,axis=0),axis=1)/np.maximum(turn,1e-8);row['curveRadiusMm']=np.quantile(radius,[0,.01,.05,.5]).tolist()
 for n,(v,f) in allV.items():row['parts'][n]['layerContacts']={nn:hit(T(v/1000,f),T(vv/1000,ff)) for nn,(vv,ff) in allV.items() if nn!=n}
 for n,(r,V,F,U,O) in hidden.items():
  # pelvis anchored original hidden inner connector. Explicitly report skin intersections, not counted as external.
  vv=V;tr=T(vv/1000,F);covered=0.;cent=vv[F].mean(1);dist=[]
  for p in cent:
   v,no,i,dd=bodiceT.ray_cast(Vector(p/1000),Vector((0,0,1)),.18)
   if v is not None:dist.append(float(dd*1000))

  cover={}
  for angle in [0,45,90,-45,-90,180]:
   direction=Vector((math.sin(math.radians(angle)),0,math.cos(math.radians(angle)))); stats={'bodiceNearest':0,'bodyNearest':0,'visibleNeither':0}; visible=[]
   for idx,p in enumerate(cent):
    v1,_,_,dd1=bodiceT.ray_cast(Vector(p/1000),direction,.4);v2,_,_,dd2=im['skin'].ray_cast(Vector(p/1000),direction,.4)
    if v1 is not None and (v2 is None or dd1<dd2):stats['bodiceNearest']+=1
    elif v2 is not None:stats['bodyNearest']+=1
    else:stats['visibleNeither']+=1;visible.append(idx)
   stats['uncoveredTriangles']=visible;cover[str(angle)]=stats
  row['internal'][n]={'triangles':len(F),'skinContacts':hit(tr,im['skin']),'directFrontRayBodiceCoverFraction':len(dist)/len(F),'coverDistanceMm':np.quantile(dist,[0,.5,1]).tolist() if dist else [],'visibility':cover,'vertices':vv.tolist(),'faces':F.tolist()}
 if k in [0,45,100,195,620]:
  row['cameraGeometry']={}
  for name,V,F in [('skin',bv,bf),('bloomers',pvl,pf),('upper bodice',cv,cf)]:
   C=V[F].mean(1);sel=(C[:,0]>15)&(C[:,0]<112)&(C[:,1]>-200)&(C[:,1]<110)&(C[:,2]>-70)&(C[:,2]<210);ff=F[sel];uu,inv=np.unique(ff.ravel(),return_inverse=True);row['cameraGeometry'][name]={'verts':V[uu].tolist(),'faces':inv.reshape(-1,3).tolist()}
 return row
def strip_metrics(rows):
    """Probe only the exterior swatch, its 52-triangle bridge, and visibility of the hidden connector."""
    def max_value(values):
        return max(values, default=0)
    contact_peak=max_value(number for row in rows for part in row['parts'].values() for pairs in [part['bodiceContacts'],*part['contacts'].values()] for number in pairs)
    bridge_peak=max_value(number for row in rows for key in ('skinContacts','upperBodiceContacts','pantsContacts') for number in row['seamBridge'][key])
    free_connector=max_value(sight['visibleNeither'] for row in rows for part in row['internal'].values() for sight in part['visibility'].values())
    seam_drift=max_value(part['seamClearanceErrorMm'] or 0 for row in rows for part in row['parts'].values())
    seated={str(row['tick']):{'minimumGapMm':float(min(z[1] for z in row['supportGap'])), 'medianGapMm':float(np.median([z[1] for z in row['supportGap']]))} for row in rows if row['tick'] in (100,620)}
    return {'scope':'one 16 mm wide right front swatch; not an integrated garment','ticks':[r['tick'] for r in rows], 'parts':list(rows[0]['parts']), 'sourceLengthMm':float(L), 'externalLengthRangeMm':[min(r['externalLengthMm'] for r in rows),max(r['externalLengthMm'] for r in rows)],'maxBodyGarmentOrSeatCrossing':contact_peak,'bridgeMaxBodyBodiceOrPantsCrossing':bridge_peak,'hiddenConnectorUncoveredTrianglesMaxAcrossSixRays':free_connector,'seamClearanceDeviationMaxMm':seam_drift,'minimumCurveRadiusMm':min(r['curveRadiusMm'][0] for r in rows),'steadySeatedSurfaceGaps':seated,'sampledExteriorGate':contact_peak==bridge_peak==free_connector==0 and seam_drift<=.501 and set(seated)=={'100','620'}}

rows=[]
for k in sorted(set([0,45,100,195,620,*range(30,101,5),*range(180,241,5),*range(350,371)])):
 row=frame(k);rows.append(row)
 q=next(p for n,p in row['parts'].items() if p['role']=='overskirt')
 print('POSE',k,'support',round(row['contactBlend'],3),'skin',q['contacts']['skin'],'bodice',q['bodiceContacts'],'seam error',q['seamClearanceErrorMm'],flush=True)
metrics=strip_metrics(rows)
(out/'exterior-seam-gate.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf8')
(out/'exterior-seam-results.json').write_text(json.dumps({'source':m.get('source'),'sourceArcMm':L,'internalArcMm':cut,'externalArcMm':length_ext,'poses':rows},separators=(',',':')),encoding='utf8')
