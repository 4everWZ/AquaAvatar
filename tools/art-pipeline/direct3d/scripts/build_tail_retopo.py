"""Lift the constrained two-sided shell from the original mesh; localize geometry changes and dorsal colours."""
from pathlib import Path
import argparse,json
import numpy as np,trimesh
from scipy import ndimage as nd
from PIL import Image
from write_colored_glb import write
p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--source',type=Path,required=True);a=p.parse_args()
e=np.load(a.out/'envelope.npz');q=np.load(a.out/'cdt.npz');xy=q['xy'];f2=q['faces'];H=float(e['H']);hiY=float(e['hiY']);xc=float(e['xc']);N=int(e['N']);S=float(e['S']);M=float(e['M']);m=e['mask']
def samp(z,x=xy):return nd.map_coordinates(z,np.array([x[:,1],x[:,0]]),order=1,mode='nearest')
def sample_rgb(z):return np.stack([samp(z[:,:,i]) for i in range(3)],axis=1)
def smooth(v):v=np.clip(v,0,1);return v*v*(3-2*v)
def linear(s):return np.where(s<=.04045,s/12.92,((s+.055)/1.055)**2.4)
n=len(xy);u0=(xy[:,1]+.5-M)/S;xx=xc+(xy[:,0]+.5-N/2)/S*H;yy=hiY-u0*H
zf=samp(e['hi']);zb=samp(e['lo']);mid=(zf+zb)*.5;half=np.maximum((zf-zb)*.5,.0009)
vf=np.stack([xx,yy,(mid+half)*H],axis=1);vb=np.stack([xx,yy,(mid-half)*H],axis=1);v=np.vstack([vf,vb])
front=f2[:,[0,2,1]];back=f2+n;fe=np.vstack((front[:,[0,1]],front[:,[1,2]],front[:,[2,0]]));packed=np.sort(fe,axis=1);_,idx,cnt=np.unique(packed,axis=0,return_index=True,return_counts=True);bd=fe[idx[cnt==1]];assert not (cnt>2).any()
b0,b1=bd[:,0],bd[:,1];rim=np.vstack([np.stack([b1,b0,b0+n],axis=1),np.stack([b1,b0+n,b1+n],axis=1)]);f=np.vstack((front,back,rim))
rawcol=np.vstack([sample_rgb(e['hc']),sample_rgb(e['lc'])]);mesh=trimesh.Trimesh(vertices=v,faces=f,process=False)
if mesh.volume<0:f=f[:,[0,2,1]];mesh=trimesh.Trimesh(vertices=v,faces=f,process=False)
assert mesh.is_watertight and mesh.is_winding_consistent and mesh.volume>0 and mesh.euler_number==2
write(a.out/'source-envelope.glb',v,f,rawcol)
# Rig reference: same centerline measured from all original exterior pixels at each height.
raw_u=np.arange(N);cx=np.zeros(N);cz=np.zeros(N);validrow=m.any(1);hif=e['hi'];lof=e['lo']
for y in np.flatnonzero(validrow):
 rr=np.flatnonzero(m[y]);cx[y]=(rr[0]+rr[-1])*.5;cz[y]=(hif[y,rr].max()+lof[y,rr].min())*.5
k=np.flatnonzero(validrow);cx=np.interp(raw_u,k,cx[k]);cz=np.interp(raw_u,k,cz[k])
cxpix=np.interp(xy[:,1],raw_u,cx);cxloc=xc+(cxpix+.5-N*.5)/S*H;czloc=np.interp(xy[:,1],raw_u,cz)*H
# Only down from 55%, peaking at the pinched neck 66%; protect the entire upper/mid shaft and both distal tips here.
u=np.tile(u0,2);neck=smooth((u-.55)/.11)*smooth((.765-u)/.105)
target=v.copy();target[:,0]-=(v[:,0]-np.tile(cxloc,2))*.12*neck;target[:,2]-=(v[:,2]-np.tile(czloc,2))*.075*neck
# Do not alter the good left tip or fixed centre notch. Lower only the raised dorsal-right outer leaf.
rootcenter=xc+(np.interp(M+.08*S,raw_u,cx)+.5-N*.5)/S*H
dx=(v[:,0]-rootcenter)/H;right=smooth((dx-.025)/.285)*smooth((u-.755)/.16)
target[:,1]-=.039*H*right
# Use actual dark dorsal drawing at matched projected scale. Keep interior visual data, not white paper or edge outline.
im=Image.open(a.source/'front_mat.png').convert('RGBA');ar=np.asarray(im)/255.;alpha=ar[:,:,3];mask=alpha>.5;ys,xs=np.where(mask);height=ys.max()-ys.min()+1;root_y=int(ys.min()+.08*height);topx=np.flatnonzero(mask[root_y]);srccx=(topx.min()+topx.max())/2
inter=nd.binary_erosion(mask,iterations=max(2,round(height*.009)))
den=nd.gaussian_filter(inter.astype(float),max(3.,height*.015));pal=np.stack([nd.gaussian_filter(ar[:,:,k]*inter,max(3.,height*.015))/np.maximum(den,.001) for k in range(3)],2)
nearest=tuple(nd.distance_transform_edt(~inter,return_distances=False,return_indices=True));pal=pal[nearest]
tex_xy=np.stack([srccx+(target[:,0]-rootcenter)/H*height,ys.min()+(hiY-target[:,1])/H*height],1)
refcol=linear(np.stack([samp(pal[:,:,i],tex_xy) for i in range(3)],1))
norm=np.asarray(trimesh.Trimesh(vertices=target,faces=f,process=False).vertex_normals);w=smooth((norm[:,2]+.07)/.54);w[n:]=0.  # Never change a ventral input vertex colour.
outcol=(1.-w[:,None])*rawcol+w[:,None]*refcol
ids=np.unique(f);idx=np.full(2*n,-1,dtype=np.int32);idx[ids]=np.arange(len(ids));f=idx[f]
target=target[ids];outcol=outcol[ids];v=v[ids];u=u[ids];dx=dx[ids]
write(a.out/'tail-candidate.glb',target,f,outcol);np.savez(a.out/'candidate-array.npz',positions=target.astype('f4'),faces=f.astype('i4'),colour=outcol.astype('f4'),raw_envelope=v.astype('f4'),u=u,dx=dx)
check=trimesh.Trimesh(vertices=target,faces=f,process=False);assert check.is_watertight and check.is_winding_consistent and check.volume>0 and check.euler_number==2
print('candidate v/f',len(target),len(f),'watertight/consistent/Euler',check.is_watertight,check.is_winding_consistent,check.euler_number,'raw envelope volume',mesh.volume,'max local displacement H',np.max(np.linalg.norm(v-target,axis=1))/H)
