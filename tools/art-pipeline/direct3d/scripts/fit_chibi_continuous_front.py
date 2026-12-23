"""Reproduce the Chibi continuous navy front exterior fit from actual runtime skin and wardrobe poses.

blender -b -t 2 --factory-startup --disable-autoexec --python-exit-code 1 \
  --python fit_chibi_continuous_front.py -- REPO CAPTURE_DIR NEW_OUTPUT_DIR CHIBI_GLB [ticks]

The input capture is produced by capture_garment_sequence.mjs. Each selected
pose is independently fitted. This writes local inspection geometry and contact
evidence, not a runnable daily garment, and excludes unaccepted white layers,
native apron and hem piping. Upper-body contact remains a separate gate.
All geometry coordinates and radii in the solver are millimetres in hip space.
"""
import pathlib,sys,json,heapq,math,numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
args=sys.argv[sys.argv.index('--')+1:]
if not 4<=len(args)<=5: raise ValueError("Expected REPO CAPTURE_DIR NEW_OUTPUT_DIR CHIBI_GLB [comma-separated ticks]")
root=pathlib.Path(args[0]).resolve(strict=True);d=pathlib.Path(args[1]).resolve(strict=True);out=pathlib.Path(args[2]).resolve();glb=pathlib.Path(args[3]).resolve(strict=True)
if out.exists() or not out.parent.is_dir():raise ValueError("Output must be a new directory under an existing parent")
out.mkdir(exist_ok=False)
ticks=[int(q) for q in args[4].split(",")] if len(args)==5 else [0,45,100,195,620]
sys.path.insert(0,str(root/'tools/art-pipeline/direct3d/scripts'))
from runtime_review_skin import RuntimeSkin
from outer_sweep import by_mesh
s=RuntimeSkin(glb);j=s.json;m=json.loads((d/'sit-capture.json').read_text());meta=m['sweep']
if m.get('form')!='chibi' or meta.get('tickRate')!=60 or meta.get('bin')!='sit-sweep.bin': raise ValueError('Expected real Chibi 60Hz garment capture')
if not ticks or min(ticks)<0 or max(ticks)>=meta['frames'] or len(set(ticks))!=len(ticks):raise ValueError('Invalid capture tick list')
W=np.memmap(d/meta['bin'],dtype='<f4',mode='r',shape=(meta['frames'],meta['nodes'],4,4)).transpose(0,1,3,2);names=m['nodeNames']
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
g0=G(W[0]);outer=next(n for n,(r,*_) in g0.items() if r=='overskirt');v,F=g0[outer][1:];V=(v-H0)*1000
entry=None
for ni,n in enumerate(j['nodes']):
 if 'Original full body' not in n['name']:continue
 sk=j['skins'][n['skin']];js=np.array(sk['joints']);ibm=s.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 for p in j['meshes'][n['mesh']]['primitives']:
  if j['materials'][p['material']]['name']!='N00_010_01_Onepiece_00_CLOTH_02':continue
  at=p['attributes'];ids=s.a(at['JOINTS_0']);w=s.a(at['WEIGHTS_0']).astype(float);w/=np.maximum(w.sum(1,keepdims=True),1e-10)
  entry=(s.a(at['POSITION']),ids,w,js,ibm,s.a(p['indices']).reshape(-1,3))
assert entry is not None
cv,cf=project(entry,W[0]);cv=(cv-H0)*1000
def arc(p):return np.r_[0,np.cumsum(np.linalg.norm(np.diff(p,axis=0),axis=1))]
def resample(p,u):
 aa=arc(p);return np.stack([np.interp(u,aa,p[:,i]) for i in range(2)],1)
def axes(phi):
 th=math.radians(phi);return np.array([math.sin(th),0,math.cos(th)]),np.array([math.cos(th),0,-math.sin(th)])
def section(phi):
 r,l=axes(phi);T=V[F];xs=T@l;sel=(xs.min(1)<=0)&(xs.max(1)>=0)&((T@r).max(1)>0);orig=[]
 for p in T[sel]:
  q=[];X=p@l
  for a,b in [(0,1),(1,2),(2,0)]:
   da,db=X[a],X[b]
   if da*db<0:
    z=p[a]+da/(da-db)*(p[b]-p[a]);rr=float(z@r)
    if rr>0:q.append([rr,z[1]])
   elif abs(da)<1e-7:
    z=p[a];rr=float(z@r)
    if rr>0:q.append([rr,z[1]])
  if len(q)>=2 and np.linalg.norm(np.array(q[0])-q[1])>.0001:orig.append(q[:2])
 N={};coords=[];adj=[]
 def add(x):
  k=tuple(np.rint(np.array(x)/.05).astype(int))
  if k not in N:N[k]=len(coords);coords.append(np.array(k)*.05);adj.append([])
  return N[k]
 for a,b in orig:
  u,v=add(a),add(b);L=np.linalg.norm(np.array(a)-b);adj[u].append((v,L));adj[v].append((u,L))
 coords=np.array(coords);waist=coords[np.argmax(coords[:,1])];start=int(np.argmin(np.linalg.norm(coords-waist,axis=1)));q=[(0,start,[])];seen={};paths={}
 while q:
  dd,u,path=heapq.heappop(q)
  if u in seen:continue
  seen[u]=dd;paths[u]=path+[u]
  for v,w in adj[u]:
   if v not in seen:heapq.heappush(q,(dd+w,v,path+[u]))
 end=min(seen,key=lambda i:coords[i,1]);P=coords[paths[end]];L=arc(P)[-1]
 return resample(P,np.linspace(0,L,257)),L
def seam(phi,cv,cf,y=30.):
 r,l=axes(phi);T=cv[cf];xy=np.stack((T@l,T[:,:,1]),-1);sel=(xy[:,:,0].min(1)<=0)&(xy[:,:,0].max(1)>=0)&(xy[:,:,1].min(1)<=y)&(xy[:,:,1].max(1)>=y)
 rr=[]
 for t,xy0 in zip(T[sel],xy[sel]):
  A=np.stack((xy0[1]-xy0[0],xy0[2]-xy0[0]),1)
  if abs(np.linalg.det(A))<1e-9:continue
  w=np.linalg.solve(A,np.array([0.,y])-xy0[0])
  if w.min()>=-1e-6 and sum(w)<=1+1e-6:
   p=t[0]+w[0]*(t[1]-t[0])+w[1]*(t[2]-t[0]);rad=float(p@r)
   if rad>0:rr.append(rad)
 if not rr:raise ValueError('no actual seam')
 return max(rr)
angles=np.arange(-90,91,10,dtype=float);C=len(angles);Nrow=21;t=np.linspace(0,1,257);srow=np.linspace(0,1,Nrow)
R=[];Ls=[]
for a in angles:
 p,l=section(a);R.append(p);Ls.append(l)
R=np.array(R);Ls=np.array(Ls);print('source radial rest arcs',np.round(Ls,2).tolist(),flush=True)
rad=np.array([axes(a)[0] for a in angles])
def smooth(x):
 x=np.clip(x,0,1);return x*x*(3-2*x)
def strength(phi):return smooth((90-abs(np.asarray(phi)))/25)
def cutphi(phi):return .148*strength(phi)
def loc(v,w):return (v-w[hi,:3,3])@(w[hi,:3,:3]@R0.T)*1000
def interpcols(vals,phi):
 x=np.asarray(phi);ii=np.clip(np.searchsorted(angles,x,side='right')-1,0,C-2);f=np.clip((x-angles[ii])/(angles[ii+1]-angles[ii]),0,1);sh=f.shape+(1,)*(vals.ndim-1);return vals[ii]*(1-f.reshape(sh))+vals[ii+1]*f.reshape(sh)
def gridlook(g,phi,u):
 c=interpcols(g,phi);v=np.clip(u,0,1)*(g.shape[1]-1);k=np.minimum(v.astype(int),g.shape[1]-2);f=v-k;return c[np.arange(len(phi)),k]*(1-f[:,None])+c[np.arange(len(phi)),k+1]*f[:,None]
def rotnorm(P):
 tang=np.gradient(P,axis=-2);tang/=np.maximum(np.linalg.norm(tang,axis=-1,keepdims=True),1e-8);return tang
def T(v,f):return BVHTree.FromPolygons((v/1000).tolist(),f.tolist(),all_triangles=True)
def overlap(a,b):q=a.overlap(b);return len({i for i,j in q}),len({j for i,j in q})
bids,bw,bjs=body[1],body[2],body[3];legj=[i for i,n in enumerate(names) if n in ('J_Bip_R_UpperLeg','J_Bip_L_UpperLeg','J_Bip_R_LowerLeg','J_Bip_L_LowerLeg')];legw=np.sum(bw*np.isin(bjs[bids],legj),axis=1);legF=body[5][(legw[body[5]].mean(1)>.55)]
def hull(points):
 ps=sorted({tuple(x) for x in points});cross=lambda o,a,b:(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
 up=[]
 for p in reversed(ps):
  while len(up)>=2 and cross(up[-2],up[-1],p)<=0:up.pop()
  up.append(p)
 return np.array(up[::-1])
def restcol(i,cv,cf):
 phi=angles[i];q0=cutphi(phi);q=np.linspace(q0,1,257);p=np.stack([np.interp(q,t,R[i,:,k]) for k in range(2)],1);blend=strength(phi);C0=p[0];C1=np.array([seam(phi,cv,cf)+2,30.]);root=C0+(C1-C0)*blend
 weight=smooth((.35-q)/max(.35-q0,1e-6));p+=(root-C0)*weight[:,None];return p,root,q0
def supportpoints(v,f,phi,root):
 rr,ll=axes(phi);tri=v[f];lat=tri@ll;check=(lat.min(1)<28)&(lat.max(1)>-28);p=tri[check].reshape(-1,3);x=p@rr
 keep=(p[:,1]<38)&(x>root[0]-22)&(x<235);return np.stack([x[keep],p[keep,1]],1)
def candidate_col(i,w,bv,pv,pf,cv,cf):
 phi=angles[i];base,root,q0=restcol(i,cv,cf);want=base.copy();mix=0.
 # real knee rise, not animation labels or a captured clock.
 knee=[loc(w[names.index('J_Bip_'+side+'_LowerLeg'),:3,3][None,:],w)[0] for side in ['L','R']];restKnee=[loc(W[0,names.index('J_Bip_'+side+'_LowerLeg'),:3,3][None,:],W[0])[0] for side in ['L','R']]
 r,l=axes(phi);ix=int(np.argmax([k@r for k in knee]));near=knee[ix];rise=max(0.,near[1]-restKnee[ix][1]);points=np.vstack([supportpoints(bv,legF,phi,root),supportpoints(pv,pf,phi,root)])
 points=points[(points[:,1]>near[1]-75)&(points[:,0]<max(near@r+55,root[0]+20))]
 if len(points)>2 and strength(phi)>0:
  front=points[np.argmax(points[:,0])];advance=max(0.,front[0]-root[0]);mix=float(smooth((advance-12)/42)*smooth((rise-10)/75)*strength(phi))
  if mix>1e-4:
   h=hull(points);h=h[h[:,0]>root[0]+4];pad=11.;up=h+[0,pad];up=up[up[:,0]<front[0]-1] if len(up) else np.empty((0,2))
   poly=np.vstack([root,up,[front[0]+pad,front[1]+pad],[front[0]+pad,front[1]-15],[front[0]+pad,front[1]-210]])
   for _ in range(3):poly=np.vstack([poly[0],np.stack([.75*poly[:-1]+.25*poly[1:],.25*poly[:-1]+.75*poly[1:]],1).reshape(-1,2),poly[-1]])
   target=resample(poly,np.linspace(0,Ls[i]*(1-q0),257));want=(1-mix)*base+mix*target
 # transform into actual 3D pelvis coordinates.
 p=want[np.linspace(0,256,Nrow).astype(int)];return p[:,0,None]*r+np.stack([np.zeros(len(p)),p[:,1],np.zeros(len(p))],1),mix
base3=[];restRoots=[]
for i,phi in enumerate(angles):
 p,roo,q0=restcol(i,cv,cf);p=p[np.linspace(0,256,Nrow).astype(int)];base3.append(p[:,0,None]*rad[i]+np.stack([np.zeros(len(p)),p[:,1],np.zeros(len(p))],1));restRoots.append(roo)
base3=np.array(base3)
# actual shared low-density proxy with longitudinal, transverse and both shear diagonals. Nodes are shared across every region.
idx=np.arange(C*Nrow).reshape(C,Nrow);Fproxy=[]
for a in range(C-1):
 for b in range(Nrow-1):Fproxy.extend([[idx[a,b],idx[a+1,b],idx[a,b+1]],[idx[a+1,b],idx[a+1,b+1],idx[a,b+1]]])
Fproxy=np.asarray(Fproxy,int)
E=[]
for a in range(C):
 for b in range(Nrow):
  if a+1<C:E.append((idx[a,b],idx[a+1,b],.85,'transverse'))
  if b+1<Nrow:E.append((idx[a,b],idx[a,b+1],1.,'long'))
  if a+1<C and b+1<Nrow:E.extend([(idx[a,b],idx[a+1,b+1],.65,'shear'),(idx[a+1,b],idx[a,b+1],.65,'shear')])
ei=np.array([[a,b] for a,b,k,r in E],int);ek=np.array([k for a,b,k,r in E]);er=np.array([r for a,b,k,r in E]);V0=base3.reshape(-1,3);eL=np.linalg.norm(V0[ei[:,0]]-V0[ei[:,1]],axis=1)
pin=np.zeros((C,Nrow),bool);pin[:,0]=True;pin[0,:]=True;pin[-1,:]=True;pin=pin.ravel();inv=(~pin).astype(float)
# Jacobi distance constraints with fixed side/waist. Attraction is weak; each solver step projects actual thigh/pants collision.
def solve_proxy(w,bv,pv,pf,cv,cf):
 wanted=[];mix=[]
 for i in range(C):
  q,mix0=candidate_col(i,w,bv,pv,pf,cv,cf);wanted.append(q);mix.append(mix0)
 wanted=np.asarray(wanted);P=wanted.reshape(-1,3).copy();des=P.copy();legT=T(bv,legF);pantsT=T(pv,pf);count=np.zeros(len(P));np.add.at(count,ei[:,0],1);np.add.at(count,ei[:,1],1);active=~pin
 for step in range(45):
  delta=P[ei[:,1]]-P[ei[:,0]];L=np.linalg.norm(delta,axis=1);corr=delta*((L-eL)/np.maximum(L,1e-8)*ek/np.maximum(inv[ei[:,0]]+inv[ei[:,1]],1))[:,None];acc=np.zeros_like(P);np.add.at(acc,ei[:,0],corr*inv[ei[:,0],None]);np.add.at(acc,ei[:,1],-corr*inv[ei[:,1],None]);P+=.95*acc/np.maximum(count[:,None],1);P[active]+=.012*(des[active]-P[active])
  # Closest actual surface, local contact projection within a narrow physical band.
  for k in np.where(active)[0]:
   for T0 in [legT,pantsT]:
    hit0,norm,face,dist=T0.find_nearest(Vector(P[k]/1000));dist*=1000
    if dist>24:continue
    pt=np.array(hit0)*1000;n=np.array(norm);sgn=float(np.dot(P[k]-pt,n))
    if sgn<5.5:
     P[k]+=(5.5-sgn)*n*.75
  P[pin]=des[pin]
 return P.reshape(C,Nrow,3),wanted,mix
# Exact original source-mesh registry; preserve entire back / side vertices. Geometry clipping only the old hidden front waist shell.
def matcoords(V):
 phi=np.degrees(np.arctan2(V[:,0],V[:,2]));radius=np.linalg.norm(V[:,[0,2]],axis=1);u=np.zeros(len(V));off=np.zeros(len(V));front=abs(phi)<90.001
 if front.any():
  ix=np.where(front)[0];p=interpcols(R,phi[ix]);seg=np.diff(p,axis=1);length=np.linalg.norm(seg,axis=2);delta=np.stack([radius[ix],V[ix,1]],1)[:,None,:]-p[:,:-1];a=np.clip(np.sum(delta*seg,axis=2)/np.maximum(length**2,1e-8),0,1);nearest=p[:,:-1]+a[:,:,None]*seg;k=np.argmin(np.linalg.norm(np.stack([radius[ix],V[ix,1]],1)[:,None,:]-nearest,axis=2),axis=1);row=np.arange(len(ix));u[ix]=(k+a[row,k])/256
 return phi,u,radius
entries={};meshmap={};matbind={}
for ni,n in enumerate(j['nodes']):
 name=n.get('name','');decor=name.startswith(('Gold petal embroidery','Fine linking arch','Crossed gold stems','Tiny gold cross'))
 if name not in g0 and not decor:continue
 if name in g0 and g0[name][0] !='overskirt':continue
 if 'mesh' not in n or 'skin' not in n:continue
 sk=j['skins'][n['skin']];js=np.array(sk['joints']);ibm=s.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1);pr=j['meshes'][n['mesh']]['primitives'];assert len(pr)==1
 p=pr[0];at=p['attributes'];ids=s.a(at['JOINTS_0']);w=s.a(at['WEIGHTS_0']).astype(float);w/=np.maximum(w.sum(1,keepdims=True),1e-10);e=(s.a(at['POSITION']),ids,w,js,ibm,s.a(p['indices']).reshape(-1,3));v,F=project(e,W[0]);V=loc(v,W[0]);phi,u,radius=matcoords(V)
 if not np.any(abs(phi)<90):continue
 # Original rear must remain unchanged in the full material mesh.
 cut=cutphi(phi);score=u-cut;score[(abs(phi)>=90)]=1.
 newV=list(V);newB=[{i:1.} for i in range(len(V))];newU=list(u);newPhi=list(phi);cache={};faces=[];hidden=[]
 def add(i,jj):
  key=tuple(sorted((int(i),int(jj))))
  if key in cache:return cache[key]
  t0=score[i]/(score[i]-score[jj]);p0=len(newV);cache[key]=p0;newV.append(V[i]+t0*(V[jj]-V[i]));newB.append({int(i):1-t0,int(jj):t0});newU.append(u[i]+t0*(u[jj]-u[i]));newPhi.append(phi[i]+t0*(phi[jj]-phi[i]));return p0
 for tri in F:
  poly=[]
  for a,b in zip(tri,np.roll(tri,-1)):
   I=score[a]>=-1e-8;J=score[b]>=-1e-8
   if I:poly.append(int(a))
   if I!=J:poly.append(add(a,b))
  poly=list(dict.fromkeys(poly))
  if len(poly)<3:hidden.append(tri.tolist());continue
  for k in range(1,len(poly)-1):faces.append([poly[0],poly[k],poly[k+1]])
 vindex,invmap=np.unique(np.asarray(faces).ravel(),return_inverse=True);VV=np.asarray(newV)[vindex];FF=invmap.reshape(-1,3);B=[newB[i] for i in vindex];phi2=np.asarray(newPhi)[vindex];u2=np.asarray(newU)[vindex];cut2=cutphi(phi2);front=abs(phi2)<90;uv=s.a(at['TEXCOORD_0']) if 'TEXCOORD_0' in at else None;UV=[sum(uv[i]*wt for i,wt in b.items()).tolist() for b in B] if uv is not None else []
 role=g0[name][0] if name in g0 else 'embroidery'
 # only keep material mesh if some visible front exists; full retained back of that mesh remains.
 entries[name]=(role,e,VV,FF,B,phi2,u2,front,p['material'],UV)
 matbind[name]={'sourceNode':name,'material':j['materials'][p['material']]['name'],'sourceBarycentric':[list(b.items()) for b in B],'sourceUV':UV,'faces':FF.tolist()}
print('total mesh groups',len(entries),'outer',[(n,len(VV),len(FF)) for n,(r,e,VV,FF,B,phi,u,front,mat,uv) in entries.items() if r=='overskirt'],flush=True)
(out/'whole-front-bindings.json').write_text(json.dumps(matbind))
# Original source rest positions and q-curves already represent pleats. Transfer 3D proxy displacement with local material frame.
def seam_segments(cv,cf,Y=30.):
 tri=cv[cf];ys=tri[:,:,1];sel=(ys.min(1)<=Y)&(ys.max(1)>=Y);out=[]
 for p in tri[sel]:
  q=[]
  for a,b in [(0,1),(1,2),(2,0)]:
   da,db=p[a,1]-Y,p[b,1]-Y
   if da*db<0:q.append((p[a]+da/(da-db)*(p[b]-p[a]))[[0,2]])
  if len(q)==2:out.append(q)
 return np.asarray(out)
def seam_r(phi,segments):
 # exact 2-D ray / actual bodice triangle section; no interpolated waist pivot.
 r=np.stack([np.sin(np.deg2rad(phi)),np.cos(np.deg2rad(phi))],1);v=segments[:,0];d=segments[:,1]-v
 cross=lambda a,b:a[...,0]*b[...,1]-a[...,1]*b[...,0]
 den=cross(r[:,None,:],d[None,:,:]);good=abs(den)>1e-9;den=np.where(good,den,1)
 a=cross(v,d)[None,:]/den;b=cross(v[None,:,:],r[:,None,:])/den
 valid=good&(a>0)&(b>=-1e-7)&(b<=1+1e-7)
 rr=np.max(np.where(valid,a,-1),axis=1)
 if (rr<0).any():raise ValueError('true bodice radial intersection missing')
 return rr
segNeutral=seam_segments(cv,cf)
def proxy_frame(P,phi,ext):
 p=gridlook(P,phi,ext)
 a=gridlook(P,phi,np.clip(ext+.003,0,1))-gridlook(P,phi,np.clip(ext-.003,0,1));a/=np.maximum(np.linalg.norm(a,axis=1,keepdims=True),1e-8)
 l=gridlook(P,np.clip(phi+.15,-90,90),ext)-gridlook(P,np.clip(phi-.15,-90,90),ext)
 n=np.cross(l,a);n/=np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-8)
 radial=np.stack([np.sin(np.deg2rad(phi)),np.zeros(len(phi)),np.cos(np.deg2rad(phi))],1)
 n*=np.where(np.sum(n*radial,axis=1)<0,-1,1)[:,None]
 return p,a,n
def deform_entry(e,P,w,cv,cf):
 role,en,V,F,B,phi,u,front,mat,UV=e
 vv,_=project(en,w);old=loc(vv,w);orig=np.array([sum(old[i]*wt for i,wt in bb.items()) for bb in B]);dest=orig.copy();ix=np.where(front)[0];ph=phi[ix];q=u[ix];cut=cutphi(ph);ext=np.clip((q-cut)/np.maximum(1-cut,1e-8),0,1);alpha=strength(ph)
 # source rest radial curve / actual high-poly local material offset
 p0=gridlook(R,ph,q);rr=np.stack([np.sin(np.deg2rad(ph)),np.zeros(len(ph)),np.cos(np.deg2rad(ph))],1);ref=p0[:,0,None]*rr+np.stack([np.zeros(len(ph)),p0[:,1],np.zeros(len(ph))],1)
 q1=np.clip(q+.003,0,1);q0=np.clip(q-.003,0,1);r1=gridlook(R,ph,q1);r0=gridlook(R,ph,q0);T0=r1-r0;T0/=np.maximum(np.linalg.norm(T0,axis=1,keepdims=True),1e-8);n0=np.stack([-T0[:,1],T0[:,0]],1)
 tang0=T0[:,0,None]*rr+np.stack([np.zeros(len(ph)),T0[:,1],np.zeros(len(ph))],1);normal0=n0[:,0,None]*rr+np.stack([np.zeros(len(ph)),n0[:,1],np.zeros(len(ph))],1)
 residual=V[ix]-ref;Rtan=np.sum(residual*tang0,axis=1);Rnorm=np.sum(residual*normal0,axis=1)
 p,a,n=proxy_frame(P,ph,ext);pr,ar,nr=proxy_frame(base3,ph,ext)
 # exact static lower skirt, no interpolation loss of original pleats or decorative texture.
 move=V[ix]+(p-pr)+Rtan[:,None]*(a-ar)+Rnorm[:,None]*(n-nr)
 # true old waist buried strip cut; place only that local external edge on actual body garment.
 rootRef=gridlook(R,ph,cut);mask=(q<.34)&(alpha>1e-6);rNeutral=np.zeros(len(ph));rNeutral[mask]=seam_r(ph[mask],segNeutral)+2
 delta=np.zeros((len(ix),3));delta[mask]=(rNeutral[mask]-rootRef[mask,0])[:,None]*rr[mask]+np.stack([np.zeros(sum(mask)),30-rootRef[mask,1],np.zeros(sum(mask))],1)
 blend=smooth((.34-q)/np.maximum(.34-cut,1e-6));move+=delta*blend[:,None]
 pin=np.isclose(q,cut,atol=1e-6)&(alpha>.995)
 if pin.any():
  rCurrent=seam_r(ph[pin],seam_segments(cv,cf))+2.
  move[pin]=rCurrent[:,None]*rr[pin]+np.stack([np.zeros(sum(pin)),np.full(sum(pin),30.),np.zeros(sum(pin))],1)+np.clip(Rnorm[pin],-.5,.5)[:,None]*rr[pin]
 dest[ix]=orig[ix]+alpha[:,None]*(move-orig[ix])
 return dest,orig
# Actual lower-leg witness contacts projected onto a smooth local shared-grid correction.
# Distinct high-poly collision samples carry real normals; no global shell lift.
def fit_proxy_leg(P,w,bv,cv,cf):
 name=next(n for n,e in entries.items() if e[0]=='overskirt');e=entries[name];role,en,V,F,B,phi,u,front,mat,UV=e;legT=T(bv,legF);start=P.copy();records=[]
 for repeat in range(8):
  v,_=deform_entry(e,P,w,cv,cf);tr=T(v,F);hits=np.array(sorted({i for i,b in tr.overlap(legT)}),dtype=int)
  rec={'legHitTriangles':len(hits),'maxProxyCorrectionMm':float(np.max(np.linalg.norm(P-start,axis=2)))};records.append(rec)
  if not len(hits):break
  Fh=F[hits];samples=[];ph=[];uu=[]
  # Surface vertices, barycenters and edge midpoints all contribute, not only rig pivots.
  for b in [[1,0,0],[0,1,0],[0,0,1],[1/3,1/3,1/3],[.5,.5,0],[0,.5,.5],[.5,0,.5]]:
   b=np.array(b);samples.append(np.einsum('i,fij->fj',b,v[Fh]));ph.append(phi[Fh]@b);uu.append(u[Fh]@b)
  points=np.vstack(samples);ph=np.concatenate(ph);uu=np.concatenate(uu);corr=[];weights=[];used=set()
  for p,a,q in zip(points,ph,uu):
   near,n,b,dist=legT.find_nearest(Vector(p/1000));n=np.array(n);sgn=float(np.dot(p-np.array(near)*1000,n))
   if sgn>=3.0:continue
   aa=strength(a);cut=cutphi(a);ext=np.clip((q-cut)/(1-cut),0,1);ci=np.clip(np.searchsorted(angles,a,'right')-1,0,C-2);c=np.clip((a-angles[ci])/(angles[ci+1]-angles[ci]),0,1);rr=min(int(ext*(Nrow-1)),Nrow-2);r=ext*(Nrow-1)-rr
   inds=np.array([idx[ci,rr],idx[ci+1,rr],idx[ci,rr+1],idx[ci+1,rr+1]]);ww0=aa*np.array([(1-c)*(1-r),c*(1-r),(1-c)*r,c*r]);good=(~pin[inds])&(ww0>.001);inds=inds[good];ww0=ww0[good]
   if not len(inds):continue
   for x in inds:used.add(int(x))
   weights.append((inds,ww0));corr.append(n*min(6.,3.0-sgn))
  if not used:break
  # One-ring neighbors spread correction across a continuous surface, with constrained zero perimeter.
  expanded=set(used)
  for i,jj in ei:
   if i in used and not pin[jj]:expanded.add(int(jj))
   if jj in used and not pin[i]:expanded.add(int(i))
  active=sorted(expanded);ii={v:i for i,v in enumerate(active)};A=[];Y=[]
  for (inds,ww0),delta in zip(weights,corr):
   row=np.zeros(len(active))
   for i,wt in zip(inds,ww0):row[ii[int(i)]]=wt
   A.append(row);Y.append(delta)
  scale=np.sqrt(max(1,len(weights)/len(active)))*.42
  for i,jj in ei:
   if i not in ii and jj not in ii:continue
   row=np.zeros(len(active));
   if i in ii:row[ii[int(i)]]=scale
   if jj in ii:row[ii[int(jj)]]=-scale
   A.append(row);Y.append([0,0,0])
  for i in active:
   row=np.zeros(len(active));row[ii[i]]=.18;A.append(row);Y.append([0,0,0])
  sol=np.linalg.lstsq(np.array(A),np.array(Y),rcond=1e-5)[0];L=np.linalg.norm(sol,axis=1);sol*=np.minimum(1,4/np.maximum(L,1e-8))[:,None];pflat=P.reshape(-1,3).copy();pflat[active]+=sol
  total=pflat-start.reshape(-1,3);L=np.linalg.norm(total,axis=1);pflat=start.reshape(-1,3)+total*np.minimum(1,10/np.maximum(L,1e-8))[:,None];P=pflat.reshape(C,Nrow,3);rec['contactSamples']=len(weights);rec['adjustedNodes']=len(active)
 return P,records
def fit_bodice_seam(v,F,phi,u,cv,cf):
 # The actual bodice crossing is <0.5mm radial (not a garment-height problem).
 # Smooth compact-support radial correction, with unchanged exterior boundary and no hidden skin.
 start=v.copy();v=v.copy();bT=T(cv,cf);records=[];acc=np.zeros(len(v));cut=cutphi(phi)
 for repeat in range(5):
  tr=T(v,F);hit=np.asarray(sorted({a for a,b in tr.overlap(bT)}),int)
  records.append({'bodiceHitTriangles':len(hit),'maxRadialCorrectionMm':float(np.max(acc))})
  if not len(hit):break
  tri=F[hit];delta=np.zeros(len(v))
  for bw in [[1,0,0],[0,1,0],[0,0,1],[1/3,1/3,1/3],[.5,.5,0],[0,.5,.5],[.5,0,.5]]:
   b=np.asarray(bw);samples=np.einsum('i,fij->fj',b,v[tri]);ph=phi[tri]@b;uu=u[tri]@b
   for p0,a,q in zip(samples,ph,uu):
    if abs(a)>78 or q>.40:continue
    theta=np.degrees(np.arctan2(p0[0],p0[2]));r=np.linalg.norm(p0[[0,2]])
    try:radius=seam(theta,cv,cf,float(p0[1]))
    except ValueError:continue
    need=max(0.,1.4-(r-radius))
    if need<=0:continue
    # Continuous source material-coordinate bump; no sharp isolated displaced vertices.
    dist=((phi-a)/6.)**2+((u-q)/.045)**2;ww=np.maximum(0,1-dist)**2
    delta=np.maximum(delta,need*ww)
  delta=np.minimum(delta,3.0-acc);delta=np.maximum(delta,0);delta[(abs(phi)>=80)]=0
  # Keep the already-fitting sewn root exact; correction starts on free shell.
  exact=np.isclose(u,cut,atol=1e-6)&(abs(phi)<=65);delta[exact]=0
  r=np.linalg.norm(v[:,[0,2]],axis=1);direction=np.stack([v[:,0]/np.maximum(r,1e-8),np.zeros(len(v)),v[:,2]/np.maximum(r,1e-8)],1)
  acc+=delta;v+=delta[:,None]*direction
  if np.max(delta)<1e-6:break
 return v,records
def frame(k):
 w=W[k];g=G(w);b,bf=project(body,w);bv=loc(b,w);pv0,pf=next((v,f) for n,(r,v,f) in g.items() if r=='bloomers');pv=loc(pv0,w);cv,cf=project(entry,w);cv=loc(cv,w)
 P,wanted,mix=solve_proxy(w,bv,pv,pf,cv,cf);P,contactFit=fit_proxy_leg(P,w,bv,cv,cf);arr=P.reshape(-1,3);ratio=np.linalg.norm(arr[ei[:,1]]-arr[ei[:,0]],axis=1)/np.maximum(eL,1e-8);proxy={r:np.quantile(ratio[er==r],[.01,.5,.99]).tolist() for r in set(er)}
 im={'skin':T(bv,bf),'bloomers':T(pv,pf),'bodice':T(cv,cf)}
 for n,(r,v,f) in g.items():
  if r=='tail' or r=='lining':im[n]=T(loc(v,w),f)
 for i,layer in enumerate(m['seatMeshes'].get(str(k),[])):
  v=loc(np.asarray(layer['vertices']),w);im['seat'+str(i)]=T(v,np.arange(len(v)).reshape(-1,3))
 row={'tick':k,'grid':P.tolist(),'targetGrid':wanted.tolist(),'proxyStrain':proxy,'mix':mix,'parts':{},'proxyFaces':Fproxy.tolist(),'actualLegContactFit':contactFit}
 allv={}
 for name,e in entries.items():
  r,en,V,F,B,phi,u,front,mat,UV=e;dest,old=deform_entry(e,P,w,cv,cf)
  if r=='overskirt':dest,seamFit=fit_bodice_seam(dest,F,phi,u,cv,cf);row['actualBodiceContactFit']=seamFit
  changed=(abs(phi[F])<89.999).any(1);ff=F[changed];sel=np.unique(ff.ravel())
  if not len(ff):continue
  tr=T(dest,ff);oldT=T(old,ff);Ed=np.unique(np.sort(np.vstack([ff[:,[0,1]],ff[:,[1,2]],ff[:,[2,0]]]),axis=1),axis=0);L0=np.linalg.norm(V[Ed[:,0]]-V[Ed[:,1]],axis=1);L1=np.linalg.norm(dest[Ed[:,0]]-dest[Ed[:,1]],axis=1);ok=L0>.15
  hitSkin=np.array(sorted({i for i,b in tr.overlap(im['skin'])}),dtype=int);hitBod=np.array(sorted({i for i,b in tr.overlap(im['bodice'])}),dtype=int)
  row['parts'][name]={'skinHitPhiU':np.quantile(np.stack([phi[ff[hitSkin]].mean(1),u[ff[hitSkin]].mean(1)],1),[0,.5,1],axis=0).tolist() if len(hitSkin) else [],'bodiceHitPhiU':np.quantile(np.stack([phi[ff[hitBod]].mean(1),u[ff[hitBod]].mean(1)],1),[0,.5,1],axis=0).tolist() if len(hitBod) else [],'role':r,'vertices':dest.tolist(),'baselineVertices':old.tolist(),'faces':F.tolist(),'changedTriangles':int(sum(changed)),'contacts':{n:overlap(tr,t) for n,t in im.items()},'baselineContacts':{n:overlap(oldT,t) for n,t in im.items()},'legContacts':overlap(tr,T(bv,legF)),'edgeP01P99':np.quantile(L1[ok]/L0[ok],[.01,.99]).tolist() if ok.any() else [],'sideMaxMm':float(np.max(np.linalg.norm(dest[abs(phi)>=90]-old[abs(phi)>=90],axis=1))) if np.any(abs(phi)>=90) else None}
  allv[name]=(dest,F)
 row['context']={}
 for n,V,F in [('skin',bv,bf),('bloomers',pv,pf),('bodice',cv,cf)]:
  C0=V[F].mean(1);sel=(C0[:,1]>-210)&(C0[:,1]<120)&(C0[:,2]>-130)&(C0[:,2]<240);F=F[sel];uu,inv=np.unique(F.ravel(),return_inverse=True);row['context'][n]={'vertices':V[uu].tolist(),'faces':inv.reshape(-1,3).tolist()}
 return row
rows=[]
for k in ticks:
 row=frame(k);rows.append(row)
 q=next(x for x in row['parts'].values() if x['role']=='overskirt')
 print('FRAME',k,'mix',np.round(row['mix'],2).tolist(),'proxy',row['proxyStrain'],'outer',q['contacts'],'old',q['baselineContacts'],'strain',q['edgeP01P99'],'side',q['sideMaxMm'],'otherHits',[(n,x['contacts']) for n,x in row['parts'].items() if x['role']!='overskirt' and any(any(v) for v in x['contacts'].values())],flush=True)
 (out/'whole-front-results.json').write_text(json.dumps({'angles':angles.tolist(),'rows':rows,'restGrid':base3.tolist(),'proxyEdges':ei.tolist(),'edgeRole':er.tolist()}))


summary={"scope":"Chibi continuous navy exterior and decorative embroidery; discrete posed geometry, no live solver or published asset",
         "captureSource":m.get("source"), "ticks":ticks, "excluded":"Independent white tiers, native white apron, hem piping, dynamic validation and remaining arms/hands collisions are not accepted by this workflow.", "poses":[]}
for row in rows:
    q=next(p for p in row["parts"].values() if p["role"]=="overskirt")
    required={k:v for k,v in q["contacts"].items() if k!="skin"}
    summary["poses"].append({"tick":row["tick"],"skin":q["contacts"]["skin"],"legs":q["legContacts"],"otherContact":required,
                             "gateExterior":not any(q["legContacts"]) and not any(any(x) for x in required.values()),
                             "edgeP01P99":q["edgeP01P99"],"sideMaxMm":q["sideMaxMm"],"proxyStrain":row["proxyStrain"]})
(out/"exterior-summary.json").write_text(json.dumps(summary,indent=2))
print(json.dumps(summary),flush=True)
