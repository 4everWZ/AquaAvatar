"""Isolated Mature tail: independent reference-pigment candidate and physical distal-edge trial."""
from pathlib import Path
import argparse,json
import numpy as np,trimesh
from scipy import ndimage as nd
from PIL import Image
from write_colored_glb import write
arg=argparse.ArgumentParser();arg.add_argument('--baseline',type=Path,required=True);arg.add_argument('--views',type=Path,required=True);arg.add_argument('--out',type=Path,required=True);a=arg.parse_args();d=a.out;d.mkdir(parents=True,exist_ok=True)
src=np.load(a.baseline/'candidate-array.npz');v=np.asarray(src['positions'],'f8');f0=src['faces'];cols=np.asarray(src['colour'],'f8');u=src['u'];dx=src['dx'];H=np.ptp(v[:,1]);n=len(v)//2
if (len(v),len(f0))!=(3578,7152) or np.max(abs(v[:n,:2]-v[n:,:2]))>2e-6:raise SystemExit('Requires the corrected, paired 7152-face Mature tail; not a generic character mesh.')
sm=lambda x:np.clip(x,0,1)**2*(3-2*np.clip(x,0,1))
def linear(c):return np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
root=float(np.median((v[:,0]-H*dx)[u<.5]));top=v[:,1].max()
# Visible vertex colours are linear; project the artist's actual ventral view (handedness reverses relative to dorsal).
ref=np.asarray(Image.open(a.views/'back_mat.png').convert('RGBA'))/255.;mask=ref[:,:,3]>.5;Y,X=np.nonzero(mask);rh=Y.max()-Y.min()+1;rootrow=np.where(mask[int(Y.min()+.08*rh)])[0];rx=(rootrow[0]+rootrow[-1])/2.
m=nd.binary_erosion(mask,iterations=max(2,round(.009*rh)));sigma=max(3.,.012*rh);den=np.maximum(nd.gaussian_filter(m.astype(float),sigma),1e-6)
pal=np.stack([nd.gaussian_filter(ref[:,:,k]*m,sigma)/den for k in range(3)],2);nearest=tuple(nd.distance_transform_edt(~m,return_distances=False,return_indices=True));pal=pal[nearest]
yx=[Y.min()+(top-v[:,1])/H*rh,rx-(v[:,0]-root)/H*rh];target=linear(np.column_stack([nd.map_coordinates(pal[:,:,j],yx,order=1,mode='nearest') for j in range(3)]))
norm=np.asarray(trimesh.Trimesh(vertices=v,faces=f0,process=False).vertex_normals);w=.35+.65*sm((-norm[:,2]+.03)/.60);w[:n]=0.
pig=(1-w[:,None])*cols+w[:,None]*target
write(d/'pigment-only.glb',v,f0,pig)
# The Blender probe must use the material-only geometry, not the rejected edge trial.
fit_dir = d / 'pigment-fit'
fit_dir.mkdir(parents=True, exist_ok=True)
np.savez(fit_dir / 'candidate-array.npz', positions=v.astype('f4'), faces=f0.astype('i4'),
         colour=pig.astype('f4'), u=u, dx=dx)
F=np.asarray(f0[(f0<n).all(1)],dtype='i4');p=v[:n,:2].copy();signed=np.cross(np.column_stack([p[F[:,1]]-p[F[:,0]],np.zeros(len(F))]),np.column_stack([p[F[:,2]]-p[F[:,0]],np.zeros(len(F))]))[:,2];assert np.all(signed>0)
def edges(f):
 oriented=np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]);e,idx,count=np.unique(np.sort(oriented,axis=1),axis=0,return_index=True,return_counts=True);return e,oriented[idx[count==1]]
_,boundary=edges(F);A=p[boundary[:,0]]/H;B=p[boundary[:,1]]/H;AB=B-A;ab2=(AB*AB).sum(1)
def dist(q):
 out=[]
 for x in np.array_split(q/H,max(1,(len(q)+255)//256)):
  dif=x[:,None,:]-A[None,:,:];t=np.clip(np.einsum('pni,ni->pn',dif,AB)/ab2,0,1)
  out.extend(np.sqrt(((dif-t[:,:,None]*AB)**2).sum(2).min(1)))
 return np.array(out)
def rim_zone(uf,xf):return sm((uf-.735)/.045)*sm((np.abs(xf)-.10)/.08)*sm((.985-uf)/.025)
def packet(pos,face,colour,uf,xf):
 np.savez(d/'edge-trial-array.npz',positions=pos.astype('f4'),faces=face.astype('i4'),colour=colour.astype('f4'),u=uf,dx=xf)
# Paired outer surfaces carry a common projected triangulation, preserving left and right outlines while the depth rim rounds.
vals=np.column_stack([p,v[:n,2],v[n:,2],pig[:n],pig[n:],u[:n],dx[:n]])
def split(FF,val):
 e,_=edges(FF);lhs,rhs=e[:,0],e[:,1];mid=(val[lhs]+val[rhs])*.5;length=np.linalg.norm(val[lhs,:2]-val[rhs,:2],axis=1)/H
 take=(length>.008)&(dist(mid[:,:2])<.038)&(rim_zone(mid[:,-2],mid[:,-1])>1e-5);to=e[take]
 look={tuple(t):len(val)+j for j,t in enumerate(to.tolist())};new=[];get=lambda x,y:look.get(tuple(sorted((int(x),int(y)))))
 for tri in FF:
  v0,v1,v2=tri;ms=[get(v0,v1),get(v1,v2),get(v2,v0)];k=sum(m is not None for m in ms)
  if k==0:new.append(tri);continue
  if k==3:
   h,j,k0=ms;new.extend([(v0,h,k0),(h,v1,j),(k0,j,v2),(h,j,k0)]);continue
  for z in range(3):
   vv=np.roll(tri,-z);mm=ms[z:]+ms[:z]
   if mm[0] is not None and (k==1 or mm[1] is not None):break
  x,y,z=vv;h,j,_=mm
  if k==1:new.extend([(x,h,z),(h,y,z)])
  else:new.extend([(h,y,j),(x,h,z),(h,j,z)])
 return np.asarray(new,'i4'),np.vstack([val,mid[take]])
for _ in range(2):F,vals=split(F,vals)
npair=len(vals);xy=vals[:,:2];zf,zb=vals[:,2],vals[:,3];uf,xf=vals[:,-2],vals[:,-1];zmid=(zf+zb)*.5;half=(zf-zb)*.5;assert np.min(half)>0
distance=dist(xy);region=rim_zone(uf,xf);q=np.clip(distance/.024,0,1);cap=np.minimum(np.maximum(half-.0008*H,0),.015*H)
# Circular cross-section profile, rounded in depth within a 2.4% H band. Thin edges keep 0.16% H total minimum.
newhalf=half-region*cap*(1.-np.sqrt(q*(2-q)))
vf=np.column_stack([xy,zmid+newhalf]);vb=np.column_stack([xy,zmid-newhalf]);result=np.vstack([vf,vb]);fc=np.vstack([vals[:,4:7],vals[:,7:10]]);_,bd=edges(F)
b0,b1=bd[:,0],bd[:,1];rim=np.vstack([np.column_stack([b1,b0,b0+npair]),np.column_stack([b1,b0+npair,b1+npair])]);faces=np.vstack([F,F[:,[0,2,1]]+npair,rim])
mesh=trimesh.Trimesh(vertices=result,faces=faces,process=False);assert mesh.is_watertight and mesh.is_winding_consistent and mesh.euler_number==2 and mesh.volume>0
write(d/'edge-trial.glb',result,faces,fc);packet(result,faces,fc,np.tile(uf,2),np.tile(xf,2))
def angles(x,ff,uf,xff,NN):
 fr=ff[(ff<NN).all(1)];_,boundary=edges(fr);face_norm=np.cross(x[ff[:,1]]-x[ff[:,0]],x[ff[:,2]]-x[ff[:,0]]);face_norm/=np.maximum(np.linalg.norm(face_norm,axis=1)[:,None],1e-30)
 adj={}
 for i,face in enumerate(ff):
  for h,j in ((face[0],face[1]),(face[1],face[2]),(face[2],face[0])):adj.setdefault(tuple(sorted((int(h),int(j)))),[]).append(i)
 def wtquant(xx,ww,qs,digits=2):
  ii=np.argsort(xx);xx,ww=np.asarray(xx)[ii],np.asarray(ww)[ii];cw=np.cumsum(ww);return [round(float(np.interp(r*cw[-1],cw,xx)),digits) for r in qs]
 angles=[];weights=[];wall=[]
 for h,j in boundary:
  cy=(uf[h]+uf[j])*.5;cx=(xff[h]+xff[j])*.5
  if not (.78<cy<.958 and abs(cx)>.20):continue
  wt=np.linalg.norm(x[h,:2]-x[j,:2])/H;wall.append((wt,(x[[h,j],2]-x[[h+NN,j+NN],2]).mean()/H,cy,cx))
  for i,k in ((h,j),(h+NN,j+NN)):
   ids=adj[tuple(sorted((int(i),int(k))))];assert len(ids)==2
   angles.append(np.degrees(np.arccos(np.clip(np.dot(face_norm[ids[0]],face_norm[ids[1]]),-1,1))));weights.append(wt)
 peak=max(wall,key=lambda item:item[1])
 return {'thickest_observed_rim_join_H_u_dx':[round(float(t),4) for t in peak[1:]],'area':'both distal front/back rim joins; .78<u<.958; |x|>.20H','length_weighted_dihedral_deg_p50_p90_p99':wtquant(angles,weights,[.5,.9,.99]),'boundary_wall_height_H_p50_p90_p99':wtquant([entry[1] for entry in wall],[entry[0] for entry in wall],[.5,.9,.99],4)}
receipt={'baseline':{'vertices':len(v),'faces':len(f0),'rim':angles(v,f0,u[:n],dx[:n],n)},'target':{'vertices':len(result),'faces':len(faces),'rim':angles(result,faces,uf,xf,npair)},'actual_geometry':{'max_change_in_half_thickness_over_H':round(float(np.max(half-newhalf)/H),5),'max_change_in_rim_midplane':0.,'max_xy_motion_of_original_points':float(np.max(abs(result[:n,:2]-v[:n,:2]))),'original_points_untouched_outside_rim':int((region[:n]==0).sum())},'material':{'protected_dorsal_vertex_color_maxdelta':float(np.abs(pig[:n]-cols[:n]).max()),'ventral_weight_minmax':[round(float(w[n:].min()),4),round(float(w[n:].max()),4)]}}
(d/'surface-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt))
