"""Compare actual artwork, independent held-out pigment angle, actual edge geometry and the same Blender gesture."""
from pathlib import Path
import argparse,json
import numpy as np
import trimesh
from PIL import Image,ImageDraw,ImageFont
from scipy import ndimage as nd
from read_glb import arrays
p=argparse.ArgumentParser();p.add_argument('--baseline',type=Path,required=True);p.add_argument('--baseline-review',type=Path,help='Optional pre-rendered matched source folder');p.add_argument('--views',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--receipt',type=Path,required=True);a=p.parse_args();d=a.out
read=lambda p:json.loads(p.read_text())
def normalized(path):
 im=np.asarray(Image.open(path).convert('RGBA'),dtype=float)/255.;m=im[:,:,3]>.5;Y,X=np.nonzero(m);h=Y.max()-Y.min()+1;line=np.where(m[int(Y.min()+.08*h)])[0];cx=(line.min()+line.max())/2.
 S=360;yf,xf=np.mgrid[0:S,0:421];yx=[Y.min()+yf/(S-1)*(h-1),cx+(xf-210)/(S-1)*(h-1)]
 mm=nd.map_coordinates(m.astype(float),yx,order=0,mode='constant')>.5
 rgb=np.stack([nd.map_coordinates(im[:,:,k],yx,order=1,mode='nearest') for k in range(3)],2)
 den=np.maximum(nd.gaussian_filter(mm.astype(float),S*.015),1e-7);smooth=np.stack([nd.gaussian_filter(rgb[:,:,k]*mm,S*.015)/den for k in range(3)],2)
 residual=np.linalg.norm(rgb-smooth,axis=2)/np.sqrt(3)*255
 return rgb,mm,residual,yf/(S-1)
def lab(srgb):
 ln=np.where(srgb<=.04045,srgb/12.92,((srgb+.055)/1.055)**2.4)
 xyz=ln@np.array([[.4124564,.2126729,.0193339],[.3575761,.7151522,.1191920],[.1804375,.0721750,.9503041]])/np.array([.95047,1.,1.08883])
 ff=np.where(xyz>(6/29)**3,np.cbrt(xyz),xyz/(3*(6/29)**2)+4/29);return np.stack([116*ff[:,:,1]-16,500*(ff[:,:,0]-ff[:,:,1]),200*(ff[:,:,1]-ff[:,:,2])],2)
q_old=a.baseline_review or a.baseline/'tail-candidate-review';q_new=d/'pigment-only-review';q_edge=d/'edge-trial-review';metrics={}
for k,role in [('back','ventral_from_drawing'),('left','lateral_not_used_to_fit_pigment'),('front','protected_dorsal')]:
 images=[normalized(a.views/(k+'_mat.png')),normalized(q_old/(k+'-colour.png')),normalized(q_new/(k+'-colour.png'))]
 good=np.logical_and.reduce([nd.distance_transform_edt(g[1])>3.6 for g in images]);yf=images[0][3]
 metrics[role]={}
 for zone,region in [('middle_shaft',(yf>.20)&(yf<.58)),('flukes',(yf>.78)&(yf<.95)),('all',(yf>.08)&(yf<.97))]:
  m=good&region;assert m.sum()>50
  labs=[lab(im[0])[m] for im in images];rgb=[np.array(q[0])[m] for q in images];ds=[np.linalg.norm(z-labs[0],axis=1) for z in labs[1:]]
  hf=[q[2][m] for q in images];metrics[role][zone]={'shared_interior_samples':int(m.sum()),'median_deltaE76_old_new':[round(float(np.median(x)),2) for x in ds],'p90_deltaE76_old_new':[round(float(np.percentile(x,90)),2) for x in ds],'median_srgb8_art_old_new':[np.round(np.median(r,axis=0)*255).astype(int).tolist() for r in rgb],'high_frequency_rms_rgb8_p90_art_old_new':[round(float(np.percentile(z,90)),2) for z in hf]}
g0,f0,_,_=arrays(a.baseline/'tail-candidate.glb');g1,f1,_,_=arrays(d/'pigment-only.glb');assert np.array_equal(g0,g1) and np.array_equal(f0,f1)
zdata=np.load(a.baseline/'candidate-array.npz');H=np.ptp(g0[:,1]);u=zdata['u'];dx=zdata['dx'];f=f0.astype('i4')
old,new=[read(d/k/'blender-audit.json') for k in ('legacy','right_span')];assert old['same_reference_rest_bones']==new['same_reference_rest_bones'];assert len(old['same_reference_rest_bones'])==5
mold,mnew=[np.asarray(arrays(d/k/'fixture-right_leaf.glb')[0]) for k in ('legacy','right_span')]
def area(q):return np.linalg.norm(np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0]),axis=1)
areas=area(g0[f]);pre=area(mold[f])/areas;post=area(mnew[f])/areas
p10=float(np.percentile(pre,10));ms=pre<=p10
worst=int(np.argmin(pre));originalfully=(dx>=.23)&(u>=.85);right=(dx>.20)&(u>.76);left=(dx<-.20)&(u>.80)
num=lambda v,digits=4:round(float(v),digits)
pose={'same_posed_bone':'Fluke_R, -12 degrees about same Blender world Y, fixed five identical rest-bone endpoints and identity elsewhere','right_weight_not_reduced_on_any_vertex':new['active_leaf_weight_only_increases'],'worst_triangle_face_index_in_unchanged_mesh':worst,'old_worst_triangle_center_u_and_x':[num(np.mean(u[f[worst]])),num(np.mean(dx[f[worst]]))],'area_ratio_on_that_same_face_old_new':[num(pre[worst]),num(post[worst])],'median_area_ratio_on_same_lowest_10_percent_legacy_faces_old_new':[num(np.median(pre[ms])),num(np.median(post[ms]))],'original_fully_attached_distal_vertices':int(originalfully.sum()),'max_old_vs_new_position_change_on_original_fully_attached_vertices_over_H':num(np.linalg.norm((mnew-mold)[originalfully],axis=1).max()/H,7),'max_old_vs_new_motion_on_left_leaf_over_H':num(np.linalg.norm((mnew-mold)[left],axis=1).max()/H,7),'right_leaf_max_world_displacement_old_new_over_H':[num(np.linalg.norm((x-g0)[right],axis=1).max()/H,6) for x in (mold,mnew)],'legacy':{k:v for k,v in old.items() if k not in ['same_reference_rest_bones']},'right_span':{k:v for k,v in new.items() if k not in ['same_reference_rest_bones']}}
def closedness(points, faces):
 mesh = trimesh.Trimesh(vertices=points,faces=faces,process=False)
 comps=trimesh.graph.connected_components(mesh.face_adjacency,nodes=np.arange(len(faces)))
 return {'components':len(comps),'watertight':bool(mesh.is_watertight),
         'winding_consistent':bool(mesh.is_winding_consistent),'euler_characteristic':int(mesh.euler_number),
         'signed_volume_positive':bool(mesh.volume>0),'zero_area_faces':int((mesh.area_faces<=0).sum())}
topology = {'static_recoloured':closedness(g1,f1)}
for mode,receipt in [('legacy',old),('right_span',new)]:
 topology[mode] = {}
 for tag in ['neutral','shaft_bend','right_leaf']:
  if tag=='neutral':
   points, faces=g1,f1
  else:
   points,faces,_,_=arrays(d/mode/('fixture-'+tag+'.glb'))
   assert np.array_equal(faces,f1)
  tested=closedness(points,faces)
  tested['nonadjacent_bvh_pairs']=int(receipt['poses'][tag]['nonadjacent_BVH_pairs'])
  tested['normal_reversals_vs_rest']=int(receipt['poses'][tag]['relative_normal_dot_below_zero'])
  topology[mode][tag]=tested
  assert tested=={'components':1,'watertight':True,'winding_consistent':True,'euler_characteristic':2,
                   'signed_volume_positive':True,'zero_area_faces':0,'nonadjacent_bvh_pairs':0,
                   'normal_reversals_vs_rest':0}, (mode,tag,tested)
def font(n):
 try:return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',n)
 except OSError:return ImageFont.load_default()
def compose(name,rows,cols,loader,title,note):
 W,H,lab,top=214,222,138,77;im=Image.new('RGB',(lab+len(cols)*W,top+len(rows)*H+35),(26,31,38));dr=ImageDraw.Draw(im);dr.text((10,8),title,font=font(15),fill='white');dr.text((10,36),'All geometry views rendered, not generated pictures.',font=font(12),fill='#B0BCC7')
 for j,(c,text) in enumerate(cols):dr.text((lab+j*W,top-22),text,font=font(13),fill='white')
 for i,(r,label) in enumerate(rows):
  y=top+i*H;dr.multiline_text((9,y+23),label,font=font(13),fill='#D7E1EC',spacing=5)
  for j,(c,_) in enumerate(cols):
   f=loader(r,c);x=lab+j*W
   if f is None:dr.text((x+8,y+60),'No drawn camera',font=font(12),fill='#A1A8B1');continue
   tile=Image.open(f).convert('RGBA');bg=Image.new('RGB',tile.size,(130,130,134));bg.paste(tile,mask=tile.getchannel('A'));bg=bg.resize((W-6,W-6),Image.Resampling.LANCZOS);im.paste(bg,(x,y))
 dr.text((10,im.height-25),note,font=font(11),fill='#BEC8CE');im.save(d/name,quality=92)
def visual(row,col):
 if row=='art':return a.views/(col+'_gray.png') if col in ('front','back','left') else None
 return (q_old if row=='old' else q_new)/(col+'-colour.png')
compose('pigment-review.jpg',[('art','Artist drawing'),('old','Baseline\nunchanged mesh'),('new','Ventral pigment\nonly')],[('back','Ventral'),('left','Lateral (held out)'),('front','Dorsal (protected)'),('under-rear','Lower rear oblique')],visual,'Ventral colour on the identical 7,152-triangle Mature tail','Reference transfer fitted from the ventral drawing; the side is not a pigment input.')
compose('edge-trial.jpg',[('baseline','Baseline\nkeep'),('edge','Local edge trial\ndo not promote')],[('left','Side clay'),('rear-quarter','Rear oblique clay'),('under-rear','Lower rear clay'),('under','Underside clay')],lambda r,c:(q_old if r=='baseline' else q_edge)/(c+'-clay.png'),'Matched actual surfaces: thinner distal wall is not a softer edge','No colour transfer is shown in this comparison. Read the measured rim angles alongside these views.')
compose('weights-review.jpg',[('neutral','Neutral'),('legacy','Same -12 deg\nlegacy weights'),('right_span','Same -12 deg\nspan weights')],[('front','Dorsal clay'),('quarter','Oblique clay'),('under-front','Lower front clay'),('under-rear','Lower rear clay')],lambda r,c:(q_new if r=='neutral' else d/r/'pose-review')/(c+'-clay.png'),'Equal target: which right-leaf blend resists compression?','All three rows use the same neutral reference box. Left leaf, upper root and fully bound right-tip samples are compared separately.')
section={k:read(q/'section-receipt.json') for k,q in [('base',q_old),('pigment',q_new),('edge_rejected',q_edge)]}
summary={'status':'Isolated Mature tail: ventral pigment and better compression under a limited matched weight probe are separate from a rejected real edge-rounding trial. No pelvis, animation delivery, or runtime promotion.','base':'Corrected 7,152-triangle private CPU replay, source defined in original AquaAvatar a0467a3. No new neural sampling.','material':{'condition':'Matched cut height, upper-root centre and common silhouette interior (margin 1% H). CIE76 in D65 sRGB; high-frequency diagnostic uses Gaussian sigma 1.5% H. The lateral drawing is withheld from pigment fitting.','metrics':metrics,'same_mesh_and_faces':True},'geometry':read(d/'surface-receipt.json'),'actual_planes':{k:{'levels':v['levels_root_to_tips'],'spans_over_height':[[s['width_over_height'],s['depth_over_height']] for s in v['actual_mesh_planes_xz']],'drawing_style_display_luma_dorsal_ventral':[v['rendered_planes_screen_profiles_for_crosscheck'][t]['display_luma_mid_shaft'] for t in ('dorsal','ventral')],'vertex_count':v['mesh_vertices'],'triangles':v['mesh_triangles']} for k,v in section.items()},'pose':pose}
summary['closedness_per_actual_pose'] = topology
summary['decision'] = {
 'ventral_pigment':'Keep the ventral reference transfer as a working colour layer. The fitting view improves, but the independent side is slightly farther from the drawing and fine drawn markings are smoother.',
 'edge_geometry':'Reject the local circular thinning. Upper-tail shape is not exchanged for a harsher front/back-to-rim turn. Retain the corrected 7,152-triangle neutral shape.',
 'fluke_weights':'Keep right-span attachment for this fixed right-leaf stress test. The worst compression improves, the left and fully attached tips stay fixed relative to the previous solution, and maximum stretch rises.',
 'next':'If resolving the lateral blade lip, first match the side and ventral leaf contours and their connection by hand; distinguish overlapping near/far surfaces before remeshing. No production rig or body join claimed.'}
a.receipt.parent.mkdir(parents=True,exist_ok=True);a.receipt.write_text(json.dumps(summary,indent=2)+'\n')
print('art/old/pigment: ventral',metrics['ventral_from_drawing']['all']);print('side',metrics['lateral_not_used_to_fit_pigment']['all']);print('dorsal',metrics['protected_dorsal']['all']);print('same original worst ratio',pose['area_ratio_on_that_same_face_old_new'],'right tip difference',pose['max_old_vs_new_position_change_on_original_fully_attached_vertices_over_H'])
