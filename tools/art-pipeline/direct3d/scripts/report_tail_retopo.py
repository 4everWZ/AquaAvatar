"""Make the private comparative review from real renders and the public-safe numeric receipt, not from invented paintovers."""
from pathlib import Path
import argparse,json
from PIL import Image,ImageDraw,ImageFont
import numpy as np,trimesh
from read_glb import arrays
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--raw-review',type=Path,required=True);p.add_argument('--source',type=Path,required=True);p.add_argument('--receipt',type=Path,required=True);a=p.parse_args()
o=a.out;fr=o/'tail-candidate-review';base=o/'source-envelope-review';raw=a.raw_review
D=lambda path:json.loads(path.read_text())
def font(sz):
 try:return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',sz)
 except OSError:return ImageFont.load_default()
def plate(rows,cols,load,save,sub):
 w,h,left,top=205,214,152,85
 im=Image.new('RGB',(left+w*len(cols),top+h*len(rows)+37),(27,31,37));d=ImageDraw.Draw(im)
 d.text((13,10),sub,font=font(15),fill=(235,235,235));d.text((13,37),'Actual illustrated views and geometry | isolated Mature tail only',font=font(12),fill=(169,179,191))
 for j,(key,title) in enumerate(cols):d.text((left+j*w+4,top-26),title,font=font(14),fill=(225,228,232))
 for i,(key,title) in enumerate(rows):
  x0=10;y0=top+i*h;d.multiline_text((x0,y0+23),title,font=font(13),fill=(226,230,235),spacing=5)
  for j,(k,_) in enumerate(cols):
   ip=load(key,k);xx=left+j*w
   if ip is None:d.text((xx+7,y0+70),'No reference view',font=font(12),fill=(158,165,176));continue
   q=Image.open(ip).convert('RGBA');tile=Image.new('RGB',q.size,(127,129,133));tile.paste(q,mask=q.getchannel('A'));tile=tile.resize((w-5,w-5),Image.Resampling.LANCZOS);im.paste(tile,(xx,y0))
 d.text((12,im.height-27),'Private art review. The lower oblique has no measured reference camera.',font=font(11),fill=(168,178,189));im.save(o/save,quality=90)
cols=[('front','Dorsal'),('left','Lateral'),('back','Ventral'),('under-front','Lower oblique')]
rows=[('ref','Artist\nactual specimen'),('raw','Pixal3D\nraw'),('base','Topology-only\nouter surface'),('final','Local correction\nreview candidate')]
def inputs(row,k):
 if row=='ref':return a.source/(k+'_gray.png') if k!='under-front' else None
 return {'raw':raw,'base':base,'final':fr}[row]/(k+'-colour.png')
plate(rows,cols,inputs,'retopo-comparison.jpg','1 / Drawing, raw, topology baseline and local correction')
r2=[('neutral','Neutral'),('shaft_bend','Middle +14 deg\npeduncle -8 deg'),('right_leaf','Right leaf\n-12 deg')]
def stress(row,k): return (fr if row=='neutral' else o/('fixture-'+row+'-review'))/(k+'-clay.png')
plate(r2,[('front','Front clay'),('quarter','Oblique clay'),('under-front','Lower oblique clay'),('under','Underside clay')],stress,'fixture-comparison.jpg','2 / Neutral and two independently checked, temporary deformation probes')
readings={k:D(j/'section-receipt.json') for k,j in [('raw',raw),('envelope',base),('final',fr)]}
def notch(p):
 # Recompute the two sides directly from unrounded artwork and rendered silhouettes, not by adding rounded totals.
 im=Image.open(p).convert('RGBA');m=np.array(im.getchannel('A'))>=128;y,x=np.where(m);top,bot=int(y.min()),int(y.max());h=bot-top+1;xx=np.arange(m.shape[1]);root=np.flatnonzero(m[int(round(top+(h-1)*.08))]);cx=int(round((root.min()+root.max())/2));floor=np.where(m,np.arange(m.shape[0])[:,None],-1).max(0)
 notch=np.median(floor[(floor>=0)&(abs(xx-cx)<.016*h)]);le=np.percentile(floor[(floor>=0)&(xx<cx-.12*h)],99);ri=np.percentile(floor[(floor>=0)&(xx>cx+.12*h)],99);return {'left_leaf_tip_to_mid_notch_H':round(float((le-notch)/h),4),'right_leaf_tip_to_mid_notch_H':round(float((ri-notch)/h),4),'tip_height_difference_H':round(float((le-ri)/h),4)}
def side(k):
 if k=='art':return {an:notch(a.source/(ca+'_mat.png')) for ca,an in [('front','dorsal'),('back','ventral')]}
 path={'raw':raw,'envelope':base,'final':fr}[k];return {an:notch(path/(ca+'-colour.png')) for ca,an in [('front','dorsal'),('back','ventral')]}
v,t,_,_=arrays(o/'tail-candidate.glb');mesh=trimesh.Trimesh(vertices=v,faces=t,process=False);fixt=D(o/'blender-audit.json')
data={'result':'One private, isolated Mature-tail static retopology candidate for art review. Not integrated or approved. No new neural inference, rig delivery or Jetson benchmark.',
 'software':{'blender':fixt['blender'],'mode':'CPU; constrained planar triangulation and disposable Blender deformation test. No model resampling or GPU used.'},
 'method':{'raw_degenerate_district':'Open/overused edges also occur in protected upper shaft; correcting only the higher fluke cannot produce manifold topology.','topology':'Rasterize exact input triangles into front/back outer depths on 896x896, 800 pixels per tail height, 3px median and 1.15px Gaussian, same measured silhouette; join shared rim. Holes in the exterior silhouette are filled, so depth-envelope reconstruction does not represent internal cavities or overhangs.','art':'Taper local 0.55–0.765 height, max 12% width and 7.5% depth at 0.66; smoothly lower only dorsal-right blade by up to 0.039H. Repaint dorsal facing vertices from the actual dorsal drawing; ventral source colors are not overwritten.','connectivity':'The corrected depth raster uses the first-pass local surface without patch retiling; validate the actual mesh and poses.','projection_coverage':D(o/'projection-audit.json')},
 'input':{'levels_root_to_tips':readings['final']['levels_root_to_tips'],'artist_profiles':readings['final']['source_drawing_profiles'],'raw_edge_audit':D(raw/'raw-edge-audit.json')},
 'probes':{},'left_and_right_notch':{k:side(k) for k in ['art','raw','envelope','final']},'deformation_fixture':fixt,
 'static_validation':{'connected_components':int(mesh.body_count),'watertight':bool(mesh.is_watertight),'winding_consistent':bool(mesh.is_winding_consistent),'euler':int(mesh.euler_number),'positive_volume':bool(mesh.volume>0),'exported_glb_edge_incidence':D(fr/'edge-audit.json'),'private_blend_bytes':(o/'Aqua-Mature-Tail.blend').stat().st_size},
 'next_gate':'Character owner reviews neutral lateral, ventral and below; improve ventral texture and local deformation weights/edge flow before considering a pelvis fit. No automatic integration.'}
for k,q in readings.items():
 data['probes'][k]={'vertices':q['mesh_vertices'],'triangles':q['mesh_triangles'],'bytes':q['glb_bytes'],'planes':q['actual_mesh_planes_xz'],'mid_display_luma':{a:j['display_luma_mid_shaft'] for a,j in q['rendered_planes_screen_profiles_for_crosscheck'].items()},'lateral_centerline_from_upper_cut':q['rendered_planes_screen_profiles_for_crosscheck']['lateral']['sideways_centers_relative_to_upper_cut']}
checks={'closed_single_surface':bool(mesh.body_count==1 and mesh.is_watertight and mesh.is_winding_consistent and mesh.euler_number==2 and mesh.volume>0),'tested_poses_no_detected_crossings_or_flips':all(x['nonadjacent_BVH_pairs']==0 and x['relative_normal_dot_below_zero']==0 for x in fixt['poses'].values()),'planar_scan_parity':not any(x['parity_diagnostic_only']['odd_intersection_rows'] for x in readings['final']['actual_mesh_planes_xz'])}
data['checked_gates']=checks
data['disposition']='static candidate for owner art review' if all(checks.values()) else 'hold: at least one geometry check failed; inspect the recorded measures'
a.receipt.parent.mkdir(exist_ok=True,parents=True);a.receipt.write_text(json.dumps(data,indent=2)+'\n')
print('notch / art / raw / clean / corrected:',data['left_and_right_notch']);print('products:',[str(o/x) for x in ['retopo-comparison.jpg','fixture-comparison.jpg']])
if not all(checks.values()):raise SystemExit(data['disposition'])
