"""Intersect real triangles with fixed root-height planes and compare dorsal widths/lateral depths to the drawings."""
from pathlib import Path
import argparse,json
import numpy as np
from scipy import ndimage as nd
from PIL import Image,ImageDraw
from read_glb import arrays
p=argparse.ArgumentParser();p.add_argument('--mesh',type=Path,required=True);p.add_argument('--source',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
f=(.08,.20,.46,.66,.84,.96)
def art_profile(binmask):
 y,x=np.where(binmask);top,bottom=int(y.min()),int(y.max());h=bottom-top+1
 w=[];centers=[];parts=[]
 for u in f:
  i=int(round(top+(h-1)*u));row=binmask[i];starts=np.flatnonzero(np.diff(np.r_[False,row,False])).reshape(-1,2)
  spans=[(u0,u1) for u0,u1 in starts if (u1-u0)/h>.012]
  if not spans: raise ValueError('Empty drawing profile')
  ends=(spans[0][0],spans[-1][1]-1);w.append(round((ends[1]-ends[0]+1)/h,3));centers.append((ends[0]+ends[1])*.5/h);parts.append(len(spans))
 cx=round(centers[0]*h);xx=np.arange(binmask.shape[1]);profile=np.where(binmask,np.arange(binmask.shape[0])[:,None],-1).max(0);pr=profile>=0
 # 99th percentile of valid outer-half column bottoms, centre slit at the shaft midline; robust to a stray pixel.
 left=profile[pr&(xx<cx-.12*h)];right=profile[pr&(xx>cx+.12*h)];middle=profile[pr&(abs(xx-cx)<.016*h)]
 notch=round(float((min(np.percentile(left,99),np.percentile(right,99))-np.median(middle))/h),3) if min(len(left),len(right),len(middle)) else None
 tip_diff=round(float((np.percentile(left,99)-np.percentile(right,99))/h),3) if min(len(left),len(right)) else None
 return {'outer_tip_height_difference_L_minus_R_over_height':tip_diff,'spans_over_height':w,'sideways_centers_relative_to_upper_cut':list(np.round(np.array(centers)-centers[0],3)),'separate_intervals_each_level':parts,'distal_midline_notch_over_height':notch}
def luma(im):
 rgb=np.array(im.convert('RGB'),dtype=float)/255.;alpha=np.array(im.getchannel('A'))>127;yy,xx=np.where(alpha);y0,y1=yy.min(),yy.max();keep=(yy>y0+.23*(y1-y0))&(yy<y0+.53*(y1-y0));vals=rgb[yy[keep],xx[keep]];return round(float(np.median(vals@np.array([.2126,.7152,.0722]))),3)
ref={};rr={}
for key,name in [('front','dorsal'),('left','lateral'),('back','ventral')]:
 im=Image.open(a.source/(key+'_mat.png')).convert('RGBA');mask=np.array(im.getchannel('A'))>=128;ref[name]=art_profile(mask);ref[name]['display_luma_mid_shaft']=luma(im);rr[name]=mask
v,tri,vc,nrm=arrays(a.mesh);Y=v[:,1];hi=float(Y.max());lo=float(Y.min());H=hi-lo
sections=[];panel=Image.new('RGB',(len(f)*200,232),(43,44,46));draw=ImageDraw.Draw(panel)
for lev,u in enumerate(f):
 y=hi-H*u;segs=[]
 for start in range(0,len(tri),90000):
  t=tri[start:start+90000];q=Y[t];sel=(q.min(1)<y)&(q.max(1)>=y);t=t[sel];pts=v[t]
  if not len(t):continue
  hits=np.zeros((len(t),2,2),np.float32);counts=np.zeros(len(t),np.int32)
  for aa,bb in [(0,1),(1,2),(2,0)]:
   A=pts[:,aa];B=pts[:,bb];ok=(A[:,1]>=y)!=(B[:,1]>=y);ii=np.flatnonzero(ok)
   if len(ii):
    frac=(y-A[ii,1])/(B[ii,1]-A[ii,1]);at=A[ii]+frac[:,None]*(B[ii]-A[ii]);hits[ii,counts[ii]]=at[:,[0,2]];counts[ii]+=1
  segs.extend([hits[counts==2]])
 S=np.concatenate(segs)/H;lower=S.min((0,1));upper=S.max((0,1));A=S[:,0];B=S[:,1]
 # Even/odd area on the whole true section; preserves holes/disjoint tips. Raster has 360 pixels per height.
 step=1/360.;xs=np.arange(lower[0]-step,upper[0]+step*2,step);zs=np.arange(lower[1]-step,upper[1]+step*2,step);M=np.zeros((len(zs),len(xs)),bool);odd=0
 for zi,zz in enumerate(zs):
  hit=(A[:,1]>zz)!=(B[:,1]>zz)
  if not hit.any():continue
  t=(zz-A[hit,1])/(B[hit,1]-A[hit,1]);x=np.sort(A[hit,0]+t*(B[hit,0]-A[hit,0]))
  if len(x)%2:odd+=1
  M[zi]=(np.searchsorted(x,xs,side='right')%2)==1
 N,k=nd.label(M);sz=np.bincount(N.ravel())[1:];keep=sz[sz>=max(4,M.sum()*.02)]
 sect={'fraction_from_root':u,'width_over_height':round(float(upper[0]-lower[0]),3),'depth_over_height':round(float(upper[1]-lower[1]),3),'lateral_screen_mid':float(-(upper[1]+lower[1])/2),'parity_diagnostic_only':{'area_over_height_squared':round(float(M.sum()*step*step),4),'apparent_components':len(keep),'odd_intersection_rows':odd,'rows':len(zs)}}
 sections.append(sect)
 tile=Image.new('RGB',(200,200),(90,94,99));d=ImageDraw.Draw(tile)
 for g in range(12,200,18):d.line([g,0,g,199],fill=(103,107,110));d.line([0,g,199,g],fill=(103,107,110))
 # Draw every true plane crossing. Do not fill open contours and call them solid.
 origin=(v.min(0)+v.max(0))/(2*H);Q=S.copy();Q[:,:,0]=(Q[:,:,0]-origin[0])*175+100;Q[:,:,1]=100-(Q[:,:,1]-origin[2])*175
 for seg in Q:d.line(tuple(np.rint(seg).astype(int).ravel()),fill=(167,218,239))
 panel.paste(tile,(lev*200,0));draw.text((lev*200+5,207),f'{u:.0%} down | W {sect["width_over_height"]:.2f}, D {sect["depth_over_height"]:.2f}',fill='white')

base=sections[0]['lateral_screen_mid']
for s in sections:s['relative_lateral_center']=round(s.pop('lateral_screen_mid')-base,3)
ren={}
for key,name in [('front','dorsal'),('left','lateral'),('back','ventral')]:
 im=Image.open(a.out/(key+'-colour.png')).convert('RGBA');ren[name]=art_profile(np.array(im.getchannel('A'))>127);ren[name]['display_luma_mid_shaft']=luma(im)
D={'levels_root_to_tips':f,'source_drawing_profiles':ref,'actual_mesh_planes_xz':sections,'parity_warning':'Surface crossings include extra/open/internal contours. Even/odd raster area and component count are diagnostic only, not physiological volume or proof of closed lobes. Width and depth use all real segment endpoints, independent of parity.','rendered_planes_screen_profiles_for_crosscheck':ren,'mesh_vertices':len(v),'mesh_triangles':len(tri),'glb_bytes':a.mesh.stat().st_size,'projection_limit':'Stylized native diagrams ~137–139 px tall; independently drawn and uncalibrated. Three measured section extents are not 3D ground truth. No physical motion, elasticity or pelvis fit tested.'}
(a.out/'section-receipt.json').write_text(json.dumps(D,indent=2)+'\n');panel.save(a.out/'sections.png');print('REF dorsal/lateral/ventral W/H',*[ref[x]['spans_over_height'] for x in ['dorsal','lateral','ventral']]);print('MODEL planes',[(s['fraction_from_root'],s['width_over_height'],s['depth_over_height'],s['parity_diagnostic_only']['apparent_components']) for s in sections]);print('NOTCH 2D',ref['dorsal']['distal_midline_notch_over_height'],ren['dorsal']['distal_midline_notch_over_height'])
