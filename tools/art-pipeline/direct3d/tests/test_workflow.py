"""Check the committed workflow without checkpoint downloads, GPU inference or user art."""
import json,os,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path
S=Path(__file__).resolve().parents[1]/'scripts'
def cli(script,*args,env=None):
 return subprocess.run([sys.executable,str(S/script),*map(str,args)],text=True,capture_output=True,env=env)
class Direct3DContract(unittest.TestCase):
 def test_current_ink_not_ground_keeps_blue_tissue(self):
  import numpy as np
  from PIL import Image,ImageDraw
  sys.path.insert(0,str(S))
  from build_current_chibi_tail import tail_mask
  im=Image.new('RGB',(240,260),'white');g=ImageDraw.Draw(im)
  g.polygon([(19,238),(40,227),(77,226),(120,229),(165,226),(194,229),(221,239),(214,248),(156,252),(59,251),(26,246)],fill=(165,204,248))
  p=[(105,49),(136,49),(147,82),(144,120),(132,178),(132,186),(181,196),(214,226),(218,241),(186,231),(157,223),(132,222),(120,214),(108,221),(77,224),(46,230),(22,241),(26,226),(55,198),(105,186),(108,176),(94,117),(96,75)]
  g.polygon(p,fill=(48,106,205),outline=(20,45,94),width=3)
  original=tail_mask(np.array(im),True);clean=tail_mask(np.array(im),False)
  for y,x in ((240,50),(245,80),(232,120)):self.assertTrue(original[y,x]);self.assertFalse(clean[y,x])
  for y,x in ((228,184),(219,145),(110,120)):self.assertTrue(clean[y,x])

 def test_double_surface_chord_has_two_face_incidence_after_split(self):
  import numpy as np
  sys.path.insert(0,str(S))
  from build_current_chibi_tail import split_boundary_chords
  v=np.array([(0.,0.),(1.,0.),(1.,1.),(0.,1.)]);f=np.array([[0,1,2],[0,2,3]])
  def two_sides(xy,tri):
   def edges(ff):return np.unique(np.sort(ff[:,[(0,1),(1,2),(2,0)]].reshape(-1,2),axis=1),axis=0,return_counts=True)
   ee,c=edges(tri);inner=np.ones(len(xy),bool);inner[np.unique(ee[c==1])]=False
   ix=np.arange(len(xy));ix[inner]=np.arange(len(xy),len(xy)+inner.sum())
   allf=np.vstack([tri,ix[tri[:,::-1]]]);edge,count=edges(allf)
   return count,len(xy)+int(inner.sum())-len(edge)+len(allf)
  self.assertEqual(two_sides(v,f)[0].max(),4)
  xy,tri=split_boundary_chords(v,f);count,euler=two_sides(xy,tri)
  self.assertTrue((count==2).all());self.assertEqual(euler,2)
  np.testing.assert_array_equal(xy[:len(v)],v)

 def test_true_rim_chord_keeps_local_depth_and_separate_intervals(self):
  import numpy as np
  sys.path.insert(0,str(S))
  from build_current_chibi_tail import exact_chord_coordinate
  # Non-convex comb: at X=2.5 two disjoint material intervals [0,1] and [2,3].
  a=np.array([(0,0),(3,0),(3,1),(1,1),(1,2),(3,2),(3,3),(0,3)],float);b=np.roll(a,-1,axis=0)
  self.assertAlmostEqual(exact_chord_coordinate((2.5,.5),a,b),.5)
  self.assertAlmostEqual(exact_chord_coordinate((2.5,2.25),a,b),.25)
  with self.assertRaises(ValueError):exact_chord_coordinate((2.5,1.5),a,b)
 def test_aligned_silhouette_keeps_shape_difference(self):
  from PIL import Image,ImageDraw
  sys.path.insert(0,str(S))
  from audit_chibi_shape import normalized_iou
  def pet(dx,dy,tail):
   im=Image.new('RGBA',(150,130));p=ImageDraw.Draw(im);p.rectangle((40+dx,15+dy,70+dx,99+dy),fill='white')
   if tail:p.rectangle((70+dx,82+dy,103+dx,98+dy),fill='white')
   return im
  self.assertEqual(normalized_iou(pet(0,0,True),pet(12,9,True)),1.)
  self.assertLess(normalized_iou(pet(0,0,True),pet(12,9,False)),.95)

 def test_physical_distal_surface_rejects_open_leaf_without_inventing_zero(self):
  import numpy as np
  sys.path.insert(0,str(S))
  from audit_chibi_shape import selected_lower_surfaces
  def box(lo,hi):
   v=np.array([[x,y,z] for x in (lo[0],hi[0]) for y in (lo[1],hi[1]) for z in (lo[2],hi[2])],dtype='f4')
   f=np.array([(0,1,3),(0,3,2),(4,6,7),(4,7,5),(0,4,5),(0,5,1),(2,3,7),(2,7,6),(0,2,6),(0,6,4),(1,5,7),(1,7,3)],dtype='i4')
   return v,f
  low,fl=box((-.45,0,-.36),(.45,.06,-.06));high,fh=box((-.05,.4,.2),(.05,1,.3))
  v=np.vstack([low,high])
  def run(cut=False):
   f=np.vstack([np.delete(fl,[4,5],axis=0) if cut else fl,fh+len(low)])
   return [r['paired_vertical_depth_over_H'] for r in selected_lower_surfaces(v,f)['stations']]
  self.assertEqual(run(),[.06]*4)
  self.assertEqual(run(True),[None]*4)

 def test_directly_openable_gui_matches_current_two_camera_default(self):
  official=S.parent/'workflows/aqua-pixal-multiview.json'
  def pins(path):
   graph=json.loads(path.read_text());node=next(n for n in graph['nodes'] if n['id']==324)
   return {i['name'] for i in node['inputs'] if i['name'] in ('front','left','back','right') and i.get('link') is not None}
  self.assertEqual(pins(official),{'front','back'})
  with tempfile.TemporaryDirectory() as d:
   out=Path(d)/'gui.json';r=cli('build_pixal_workflow.py','--ui',out);self.assertEqual(r.returncode,0,r.stderr)
   self.assertEqual(pins(out),pins(official))
 def test_graph_modes_and_true_camera_slots(self):
  with tempfile.TemporaryDirectory() as d:
   out=Path(d)/'graph.json'
   for asset in ('mature-fullbody','mature-tail','chibi-fullbody','chibi-tail'):
    for mode in ('colored1024','shape512'):
     for cond in ('front-left-back','front-back','front-only'):
      r=cli('build_pixal_workflow.py','--asset',asset,'--mode',mode,'--condition',cond,'--api',out);self.assertEqual(r.returncode,0,r.stderr)
      a=json.loads(out.read_text());inputs=a['324']['inputs'];views={'front-left-back':{'front','left','back'},'front-back':{'front','back'},'front-only':{'front'}}[cond];self.assertEqual(set(inputs)&{'front','left','back','right'},views)
      for v in views:self.assertEqual(a[inputs[v][0]]['inputs']['image'],v+'.png')
      self.assertEqual(inputs['fov'],20);self.assertTrue(a['372']['inputs']['filename_prefix'].startswith(('mature-pixal' if asset=='mature-fullbody' else asset)+'/'))
      self.assertEqual(a['3']['inputs']['seed'],56);self.assertEqual(a['18']['inputs']['steps'],20)
      if mode=='colored1024':
       self.assertEqual([a[i]['inputs']['seed'] for i in ('3','18','23','12')],[56,42,42,43]);self.assertEqual(a['94']['inputs']['target_resolution'],1024)
      else:self.assertNotIn('12',a);self.assertNotIn('94',a)
      reachable=set()
      def walk(k):
       if k in reachable:return
       reachable.add(k)
       for v in a[k]['inputs'].values():
        if isinstance(v,list) and len(v)==2 and isinstance(v[0],str):walk(v[0])
      walk('372');self.assertEqual(reachable,set(a))
 def test_private_plan_and_no_input_fails_before_server(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);env=dict(os.environ,AQUA_3D_WORKSPACE=d);env.pop('CUDA_VISIBLE_DEVICES',None)
   r=cli('run_tail_retopo.py','--raw-mesh',root/'tail.glb','--views',root/'views','--plan',env=env);self.assertEqual(r.returncode,0,r.stderr)
   a=json.loads(r.stdout);self.assertIn('Aqua-Mature-Tail.blend',a['expected']);self.assertEqual(len([x for x in a['steps'] if '--factory-startup' in x]),2);self.assertFalse(any(root.iterdir()))
   r=cli('run_pixal.py','--art-source','legacy-control','--gpu','1','--asset','mature-tail','--check-inputs',env=env);self.assertNotEqual(r.returncode,0);self.assertIn('Missing actual conditioned views',r.stderr);self.assertFalse(any(root.iterdir()))
   r=cli('run_pixal.py','--art-source','legacy-control','--gpu','1','--asset','chibi-fullbody','--check-inputs',env=env);self.assertNotEqual(r.returncode,0);self.assertIn(str(root/'calibration/chibi/front.png'),r.stderr);self.assertFalse(any(root.iterdir()))
   r=cli('run_pixal.py','--art-source','legacy-control','--gpu','1','--asset','chibi-tail','--check-inputs',env=env);self.assertNotEqual(r.returncode,0);self.assertIn('own authentic three-view specimen',r.stderr)
   r=cli('run_pixal.py','--art-source','legacy-control','--gpu','1','--asset','mature-tail','--matte','shadow-separated','--check-inputs',env=env);self.assertNotEqual(r.returncode,0);self.assertIn('three-view colored1024',r.stderr)
   r=cli('run_pixal.py','--art-source','legacy-control','--gpu','1','--asset','chibi-fullbody','--matte','shadow-separated','--check-inputs',env=env);self.assertNotEqual(r.returncode,0);self.assertIn('ground-only input change receipt',r.stderr);self.assertFalse(any(root.iterdir()))
   r=cli('run_pixal.py','--art-source','legacy-control','--gpu','1','--check-inputs',env=dict(env,CUDA_VISIBLE_DEVICES='0'));self.assertNotEqual(r.returncode,0);self.assertIn('conflicts',r.stderr)
 def test_current_inputs_reject_legacy_before_server_or_weights(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);env=dict(os.environ,AQUA_3D_WORKSPACE=d);path=root/"views";path.mkdir()
   (path/"viewbook.json").write_text(json.dumps({"form":"chibi","panels":{}}))
   r=cli("run_pixal.py","--art-source","sheet-control","--asset","chibi-fullbody","--views",path,"--check-views",env=env);self.assertNotEqual(r.returncode,0);self.assertIn("stale or cross-form",r.stderr)
   r=cli("run_pixal.py","--art-source","sheet-control","--asset","chibi-tail","--views",path,"--check-views",env=env);self.assertNotEqual(r.returncode,0);self.assertIn("No current same-pose",r.stderr)
   self.assertEqual(sorted(p.name for p in root.iterdir()),["views"])

 def test_registered_current_route_selects_semantics_and_checks_actual_pixels(self):
  import hashlib
  from PIL import Image
  sys.path.insert(0,str(S.parents[1]/"harness"))
  from art_sources import current_spec, desired_body, native_box, panel_record, check_current_book
  pack,sizes=current_spec()
  with self.assertRaises(ValueError):panel_record("chibi","3view","front")
  self.assertEqual(panel_record("chibi","structure","lift_bloomer")["pose"],"tail-raised")
  with tempfile.TemporaryDirectory() as d:
   path=Path(d);panels={};book=dict(art_source="current",set_id=pack,asset="chibi-fullbody",pose="neutral-standing",panels=panels)
   def write(): (path/"viewbook.json").write_text(json.dumps(book))
   for i,(slot,rec) in enumerate(desired_body("chibi").items()):
    size=sizes["chibi",rec["sheet"]];im=Image.new("RGBA",(512,512),(53,19,i+75,255));im.save(path/(slot+".png"))
    panels[slot]=dict(**rec,native_size=list(size),native_box=list(native_box(size,rec)),output=slot+".png",rgba_sha256=hashlib.sha256(im.tobytes()).hexdigest())
   write();ok=check_current_book(path,"chibi-fullbody","front-left-back")
   self.assertEqual([(x["sheet"],x["panel"],x["pose"]) for x in ok["inputs"].values()],[("5view","front","neutral-standing"),("3view","side","neutral-standing"),("3view","rear","neutral-standing")])
   panels["left"]["pose"]="tail-raised";write()
   with self.assertRaisesRegex(ValueError,"panel, use, or pose"):check_current_book(path,"chibi-fullbody","front-left-back")
   panels["left"]["pose"]="neutral-standing";write()
   with self.assertRaisesRegex(ValueError,"cross-form"):check_current_book(path,"mature-fullbody","front-left-back")
   shutil.copyfile(path/"back.png",path/"left.png")
   with self.assertRaisesRegex(ValueError,"pixels changed"):check_current_book(path,"chibi-fullbody","front-left-back")

 def test_chibi_reviewer_checks_actual_pair_before_rasterization(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);runs=root/'runs';runs.mkdir();sub='chibi-fullbody';(runs/sub).mkdir()
   for label,cond in [('colored1024-front-only','front-only'),('colored1024','front-left-back')]:
    graph=runs/(label+'-api.json');r=cli('build_pixal_workflow.py','--asset',sub,'--condition',cond,'--api',graph);self.assertEqual(r.returncode,0,r.stderr)
    # Reserved filename: --plan tests authorization of matched metadata and never reads it as a mesh.
    mesh=label+'.glb';(runs/sub/mesh).touch()
    receipt={'asset':sub,'profile':'colored1024','condition':cond,'status':{'status_str':'success'},'outputs':{'372':{'3d':[{'type':'output','subfolder':sub,'filename':mesh}]}}}
    (runs/(label+'-result.json')).write_text(json.dumps(receipt))
   args=['--runs',runs,'--views',root/'views','--plan']
   r=cli('review_chibi_pair.py',*args);self.assertEqual(r.returncode,0,r.stderr)
   cmds=json.loads(r.stdout)['steps'];self.assertEqual(len(cmds),7);self.assertEqual(sum('-28' in step for step in cmds),2);self.assertFalse((runs/'analysis').exists())
   g=json.loads(graph.read_text());orig=json.loads(graph.read_text());g['3']['inputs']['seed']+=1;graph.write_text(json.dumps(g))
   r=cli('review_chibi_pair.py',*args);self.assertNotEqual(r.returncode,0);self.assertIn('non-camera settings differ',r.stderr)
   bad=orig;bad['382']['inputs']['image']='back.png';graph.write_text(json.dumps(bad))
   r=cli('review_chibi_pair.py',*args);self.assertNotEqual(r.returncode,0);self.assertIn('registered input',r.stderr)
 def test_measured_receipt_and_glb_incidence(self):
  receipt=json.loads((S.parent/'evidence/mature-tail-retopo.json').read_text());q=receipt['static_validation'];self.assertEqual(q['exported_glb_edge_incidence']['faces'],7152);self.assertEqual(q['connected_components'],1)
  row=receipt['left_and_right_notch'];self.assertLess(abs(row['raw']['dorsal']['left_leaf_tip_to_mid_notch_H']-row['final']['dorsal']['left_leaf_tip_to_mid_notch_H']),.0002);self.assertLess(abs(row['art']['dorsal']['right_leaf_tip_to_mid_notch_H']-row['final']['dorsal']['right_leaf_tip_to_mid_notch_H']),.004)
  # Real synthetic closed triangular test asset, independent from the private artwork.
  sys.path.insert(0,str(S))
  from write_colored_glb import write
  import numpy as np
  with tempfile.TemporaryDirectory() as d:
   m=Path(d)/'closed.glb';o=Path(d)/'audit.json'
   v=np.asarray([[0,0,0],[1,0,0],[0,1,0],[0,0,1]],dtype='f4');f=np.asarray([[0,2,1],[0,1,3],[0,3,2],[1,2,3]]);write(m,v,f,np.ones_like(v))
   r=cli('audit_tail_edges.py',m,o);self.assertEqual(r.returncode,0,r.stderr);j=json.loads(o.read_text());self.assertEqual((j['boundary'],j['nonmanifold_edges_degree_gt2'],j['manifold_edges_degree2']),(0,0,6))
 @unittest.skipUnless(sys.platform.startswith('linux') and shutil.which('c++'),'Native CPU review uses Linux/WSL and a C++17 compiler.')
 def test_native_occlusion_and_outer_depth(self):
  import ctypes,numpy as np
  # Two front-facing projected triangles, red at depth .8 and blue at .2, same silhouette.
  xy=np.array([[3.,3.],[13.,3.],[3.,13.]],dtype='f4')
  p=np.ascontiguousarray(np.vstack([np.column_stack((xy,np.full(3,z,'f4'))) for z in (.2,.8)]),dtype='f4');t=np.array([[0,1,2],[3,4,5]],dtype='i4')
  rgb=np.array([[0,0,1]]*3+[[1,0,0]]*3,dtype='f4');n=16
  def lib(d,nm,sym,nargs):
   so=Path(d)/(nm+'.so');subprocess.run(['c++','-std=c++17','-O2','-fPIC','-shared',str(S/(nm+'.cpp')),'-o',str(so)],check=True)
   fn=getattr(ctypes.CDLL(str(so)),sym);fn.restype=None;fn.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*nargs;return fn
  with tempfile.TemporaryDirectory() as d:
   eh=lib(d,'mesh_depth_envelope','envelope',7);draw=lib(d,'mesh_raster','draw',4)
   hi=np.full((n,n),-np.inf,dtype='f4');lo=-hi.copy();hc=np.zeros((n,n,3),'f4');lc=hc.copy()
   eh(n,2,*[a.ctypes.data for a in (p,t,rgb,hi,lo,hc,lc)])
   self.assertAlmostEqual(float(hi[5,5]),.8,places=5);self.assertAlmostEqual(float(lo[5,5]),.2,places=5);np.testing.assert_allclose(hc[5,5],[1,0,0],atol=1e-6);np.testing.assert_allclose(lc[5,5],[0,0,1],atol=1e-6)
   pal=np.array([[0,0,255,255]]*3+[[255,0,0,255]]*3,dtype='u1');out=np.zeros((n,n,4),'u1')
   draw(n,2,*[a.ctypes.data for a in (p,t,pal,out)]);self.assertTupleEqual(tuple(out[5,5]),(255,0,0,255));self.assertEqual(int(out[15,15,3]),0)

 @unittest.skipUnless(sys.platform.startswith('linux') and shutil.which('c++'),'CPU triangle envelope requires Linux/WSL C++17.')
 def test_signed_floor_projection_detects_bridge_above_separate_soles(self):
  import ctypes,numpy as np
  if str(S) not in sys.path:sys.path.insert(0,str(S))
  from audit_chibi_shape import floor_bands
  vertices=[];faces=[]
  def quad(x0,x1,z0,z1,y):
   off=len(vertices);vertices.extend([[x0,y,z0],[x1,y,z0],[x1,y,z1],[x0,y,z1]])
   faces.extend([[off,off+1,off+2],[off,off+2,off+3]])
  quad(-.22,-.12,-.06,.06,0);quad(.12,.22,-.06,.06,0);quad(-.24,.24,-.05,.05,.04);quad(-.02,.02,-.02,.02,1.)
  with tempfile.TemporaryDirectory() as d:
   lib=Path(d)/'footprint.so';subprocess.run(['c++','-std=c++17','-O2','-shared','-fPIC',str(S/'mesh_depth_envelope.cpp'),'-o',str(lib)],check=True)
   handle=ctypes.CDLL(str(lib));fn=handle.envelope;fn.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*7;fn.restype=None
   band,_=floor_bands(np.array(vertices,dtype='f4'),np.array(faces,dtype='i4'),fn,n=384)
  # Below 3% of stature only two .1 × .12 sole surfaces exist. At 5% the real bridge becomes visible.
  self.assertAlmostEqual(band[2]['projected_area_H2'],.024,delta=.0015)
  self.assertAlmostEqual(band[3]['projected_area_H2'],.052,delta=.002)
  self.assertEqual([band[i]['components_over_0p002_H2'] for i in (2,3)],[2,1])
 @unittest.skipUnless(sys.platform.startswith('linux') and shutil.which('c++'),'Native registered GLB review requires Linux/WSL C++17.')
 def test_independent_tail_registration_and_true_leaf_rays_on_known_prism(self):
  import numpy as np
  from PIL import Image,ImageDraw
  if str(S) not in sys.path:sys.path.insert(0,str(S))
  from write_colored_glb import write
  with tempfile.TemporaryDirectory() as d:
   d=Path(d);views=d/'views';views.mkdir();review=d/'analysis';mesh=d/'prism.glb'
   corners=[(-.25,-.12),(.25,-.12),(.25,.12),(-.25,.12)];ys=[1.,.92,.80,.54,.34,.16,.04,0.]
   v=np.array([[x,y,z] for y in ys for x,z in corners],dtype='f4');f=[]
   for i in range(len(ys)-1):
    for k in range(4):
     a=4*i+k;b=4*i+(k+1)%4;c=b+4;e=a+4;f.extend([(a,b,c),(a,c,e)])
   lo=(len(ys)-1)*4;f.extend([(0,2,1),(0,3,2),(lo,lo+1,lo+2),(lo,lo+2,lo+3)])
   write(mesh,v,np.array(f),np.ones_like(v)*.3)
   for cam,w in [('front',50),('left',24),('back',50)]:
    im=Image.new('RGBA',(160,160),(0,0,0,0));ImageDraw.Draw(im).rectangle((80-w//2,30,80+w//2-1,129),fill=(80,100,155,255));im.save(views/(cam+'_mat.png'))
    g=Image.new('RGB',im.size,(128,128,128));g.paste(im,mask=im.getchannel('A'));g.save(views/(cam+'_gray.png'))
   env=dict(os.environ,AQUA_3D_WORKSPACE=str(d/'private'),OPENBLAS_NUM_THREADS='2')
   a=['--mesh',mesh,'--source',views,'--out',review]
   r=cli('review_tail.py',*a,'--registered-source-frame',env=env);self.assertEqual(r.returncode,0,r.stderr)
   reg=json.loads((review/'registration.json').read_text());self.assertAlmostEqual(reg['pixels_per_mesh_height'],320.,places=4)
   rr=cli('measure_tail_sections.py',*a,env=env);self.assertEqual(rr.returncode,0,rr.stderr);e=json.loads((review/'section-receipt.json').read_text())
   for row in e['actual_mesh_planes_xz']:
    self.assertAlmostEqual(row['width_over_height'],.50,places=4);self.assertAlmostEqual(row['depth_over_height'],.24,places=4)
    for ray in row['outer_depth_at_lateral_rays']:
     self.assertEqual(ray['distinct_surface_hits'],2);self.assertAlmostEqual(ray['outer_depth_over_H'],.24,places=4)
   self.assertEqual(e['enclosed_background_by_mesh_view']['under']['largest_px'],0)

 @unittest.skipUnless(sys.platform.startswith('linux') and shutil.which('c++'),'Registered CPU drawing check uses Linux/WSL C++17.')
 def test_q_shaft_is_a_closed_truncation_in_full_reference_units(self):
  import numpy as np
  from PIL import Image,ImageDraw
  with tempfile.TemporaryDirectory() as d:
   d=Path(d);views=d/'views';views.mkdir();out=d/'shaft';analysis=d/'render'
   for tag in ('front','left','back'):
    im=Image.new('RGBA',(240,240));q=ImageDraw.Draw(im);rgb={'front':(45,68,153,255),'back':(185,180,227,255)}.get(tag)
    for j in range(160):
     if tag=='left':
      x=132-round(j*.30);q.line((x-20,35+j,x-7,35+j),fill=(45,68,153,255));q.line((x-6,35+j,x+19,35+j),fill=(185,180,227,255))
     else:q.line((90,35+j,149,35+j),fill=rgb)
    im.save(views/(tag+'_mat.png'))
   (views/'viewbook.json').write_text(json.dumps({'form':'chibi-tail','inputs':{'front':{'visible_height_native':160}}}))
   env=dict(os.environ,AQUA_3D_WORKSPACE=str(d/'private'),OPENBLAS_NUM_THREADS='2',PYTHONDONTWRITEBYTECODE='1')
   r=cli('build_chibi_shaft.py','--views',views,'--out',out,env=env);self.assertEqual(r.returncode,0,r.stderr)
   rec=json.loads((out/'shaft-sections.json').read_text());self.assertEqual(rec['cut_fraction_from_original_root'],[.08,.56]);self.assertEqual(rec['connected_components'],1)
   self.assertEqual((rec['edge_singleton'],rec['edge_over_two']),(0,0))
   for row in rec['horizontal_mesh_and_source_sections_H']:
    self.assertAlmostEqual(row['mesh_width'],60/160,delta=.003)
    self.assertAlmostEqual(row['mesh_depth'],40/160,delta=.003)
    self.assertLess(abs(row['draw_side_screen_center']-row['mesh_side_screen_center']),.008)
   middle=rec['centerline_normal_sections_H'][1]
   self.assertFalse(middle['hits_engineering_cap']);self.assertAlmostEqual(middle['mesh_depth_normal_to_centerline'],.25/(1+.30**2)**.5,delta=.005)
   self.assertLess(abs(middle['mesh_depth_normal_to_centerline']-middle['source_side_depth_normal_to_projected_curve']),.009)
   z=np.load(out/'shaft-array.npz');self.assertAlmostEqual(np.ptp(z['positions'][:,1]),.48,places=5)
   # A legitimate partial candidate must not be stretched to the original drawing's total height.
   r=cli('review_tail.py','--mesh',out/'chibi-shaft.glb','--source',views,'--out',analysis,'--registered-source-frame','--shaft-span','.08','.56',env=env);self.assertEqual(r.returncode,0,r.stderr)
   p=json.loads((analysis/'shaft-appearance.json').read_text())['views'];self.assertGreater(p['left']['data']['shaft']['band_mask_IoU_vs_source'],.96)
   self.assertGreater(p['back']['data']['shaft']['median_display_luma']-p['front']['data']['shaft']['median_display_luma'],.3)
   r=cli('build_chibi_shaft.py','--views',views,'--out',out,'--projected-control',env=env);self.assertNotEqual(r.returncode,0);self.assertIn('separate outputs',r.stderr)

 def test_tail_finish_keeps_retained_and_failed_outputs_separate(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);env=dict(os.environ,AQUA_3D_WORKSPACE=d)
   args=['--baseline',root/'base','--views',root/'views','--plan']
   normal=cli('run_tail_finish.py',*args,env=env);self.assertEqual(normal.returncode,0,normal.stderr)
   first=json.loads(normal.stdout);self.assertEqual(first['retained_static'],'pigment-only.glb')
   self.assertEqual(first['rejected_geometry'],['edge-trial.glb'])
   no_raw=cli('run_tail_finish.py',*args,'--include-return',env=env)
   self.assertNotEqual(no_raw.returncode,0);self.assertIn('actual --raw-mesh',no_raw.stderr)
   extra=cli('run_tail_finish.py',*args,'--include-return','--raw-mesh',root/'input.glb',env=env)
   self.assertEqual(extra.returncode,0,extra.stderr);expanded=json.loads(extra.stdout)
   self.assertIn('return-strip/trial/return-trial.glb',expanded['rejected_geometry'])
   self.assertIn('return-strip/return-decision.json',expanded['expected'])
   probes=[cmd for cmd in expanded['steps'] if '--record-collision-examples' in cmd]
   self.assertEqual(len(probes),1);self.assertIn('--rest-bones-from',probes[0]);self.assertIn('right_span',probes[0])
   self.assertFalse(any(root.iterdir()))
   escaped=cli('run_tail_finish.py',*args,'--out',root.parent,env=env)
   self.assertNotEqual(escaped.returncode,0)

 def test_independent_physical_ray_depth_and_side_occlusion(self):
  import numpy as np
  if str(S) not in sys.path:sys.path.insert(0,str(S))
  from trace_tail_return import xy_rays
  # Two visible sheets share XY with opposite winding; retain both true intersections.
  xy=np.array([[0.,0.],[1.,0.],[0.,1.]])
  near=np.column_stack([xy,np.full(3,-.3)]);far=np.column_stack([xy[::-1],np.full(3,.4)])
  hits=xy_rays(np.stack([near,far]),(.2,.2))
  self.assertTrue(np.allclose([p[0] for p in hits],[-.3,.4]));self.assertEqual([p[1] for p in hits],[1,-1])
  self.assertEqual(xy_rays(np.stack([near,far]),(1.,1.)),[])
  # The same ray computation from +X must return x, not the former z coordinate.
  side=np.stack([near,far])[:,:,[2,1,0]]
  side_hits=xy_rays(side,(.2,.2),plane=(2,1),depth=0)
  self.assertTrue(np.allclose([p[0] for p in side_hits],[-.3,.4]))


 def test_chibi_accepted_prior_uses_true_paired_surfaces_not_openings(self):
  import numpy as np
  if str(S) not in sys.path:sys.path.insert(0,str(S))
  from measure_chibi_leaf_prior import sections,ring_stats,local_frame
  from review_chibi_prior import axes
  # 2 units full transverse span, 0.22 true minor diameter. Keep original indices in both controls.
  v=np.array([[x,y,z] for x in (-1.,1.) for y,z in ((-.11,-.25),(.11,-.25),(.11,.25),(-.11,.25))])
  walls=np.array([[i,(i+1)%4,4+i] for i in range(4)]+[[(i+1)%4,4+(i+1)%4,4+i] for i in range(4)])
  f=np.vstack([walls,[[0,2,1],[0,3,2],[4,5,6],[4,6,7]]])
  for x in (-.63,.08,.57):
   pt=np.array([x,0.,0.]); norm=np.array([1.,0.,0.]); up=np.array([0.,1.,0.])
   cut=sections(v,f,pt,norm,2.);self.assertEqual(len(cut),1);self.assertTrue(cut[0]['closed'])
   measured,why=ring_stats(cut[0]['q'],pt,norm,2.,up);self.assertIsNone(why)
   self.assertEqual([p['hits'] for p in measured['paired_chord_depths']],[2,2,2])
   self.assertAlmostEqual(measured['paired_chord_depths'][1]['paired_depth_over_span'],.11,places=4)
   # A missing side is not a zero-thickness leaf; a duplicate seam is not an actual indexed connection either.
   opening=sections(v,np.delete(f,[1,5],axis=0),pt,norm,2.)
   self.assertFalse(any(c['closed'] for c in opening));self.assertTrue(any(c['bad_degrees'] for c in opening))
   seam_v=np.vstack([v,v[1],v[5]]);seam_f=f.copy();strip=[1,5]
   for i in strip:
    for old,new in ((1,8),(5,9)):seam_f[i]=np.where(seam_f[i]==old,new,seam_f[i])
   self.assertFalse(any(c['closed'] for c in sections(seam_v,seam_f,pt,norm,2.)))
  anchors={k:{'root_xyz':[s*.1,0,0],'tip_xyz':[s,0,1]} for k,s in [('x_minus',-1),('x_plus',1)]}
  basis,center=local_frame(anchors,np.array([0.,1.,0.]));self.assertTrue(np.allclose(basis,np.eye(3)))
  self.assertAlmostEqual(np.linalg.det(basis),1);self.assertTrue(np.allclose(center,[0,0,.48]))
  right,up,forward=axes(-35,-32);self.assertTrue(np.allclose(np.cross(right,up),forward))


 def test_chibi_pair_reports_real_whole_fork_cut_and_missing_side_volume(self):
  import numpy as np
  if str(S) not in sys.path:sys.path.insert(0,str(S))
  from write_colored_glb import write
  from measure_chibi_leaf_prior import run
  from review_chibi_flukes import qa_mask,N,S as screen_scale
  # A physically closed box spans BOTH halves. Six plane intersections are all closed;
  # none is an independent thickness of an individual wing. Use the neutral W even if this pose is smaller.
  v=np.array([[x,y,z] for x in (-.5,.5) for y,z in ((-.4,-.1),(.4,-.1),(.4,.1),(-.4,.1))],dtype='f4')
  walls=[[i,(i+1)%4,4+i] for i in range(4)]+[[(i+1)%4,4+(i+1)%4,4+i] for i in range(4)]
  f=np.array(walls+[[0,2,1],[0,3,2],[4,5,6],[4,6,7]],dtype='i4')
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp);mesh=p/'shared.glb';write(mesh,v,f,np.zeros_like(v))
   landmarks={k:{'root_xyz':[s*.15,-.2,0.],'tip_xyz':[s*.15,.2,0.]} for k,s in [('x_plus',1),('x_minus',-1)]}
   spec=p/'pose.json';spec.write_text(json.dumps({'source':'December_Q_hypothesis_pair','leaf_landmarks':landmarks,'dorsal_axis':[0,0,1],'neutral_full_transverse_span':2.}))
   j=run(mesh,None,p/'cuts',spec);self.assertEqual(j['full_fluke_span_source_units'],2.);self.assertEqual(j['current_transverse_extent'],1.)
   for side in j['leaves'].values():
    for row in side:
     self.assertEqual(row['significant_closed'],1);self.assertIsNone(row['measurement'])
     self.assertEqual(row['status'],'closed_cut_crosses_opposite_leaf')
  yy,xx=np.indices((N,N));t=(yy+.5-N/2)/screen_scale+.5;x=(xx+.5-N/2)/screen_scale
  ref=np.zeros((N,N,4),np.uint8);candidate=np.zeros_like(ref)
  ref[:,:,3]=255*((t>.56)&(t<.995)&(abs(x)<.22));candidate[:,:,3]=255*((t>.56)&(t<.995)&(abs(x)<.11))
  a=qa_mask(ref,candidate,122,two_visible=False)
  self.assertAlmostEqual(a['drawing_coverage'],.5,delta=.015);self.assertEqual(a['candidate_inside_drawing_fraction'],1.)
  self.assertGreater(a['outer_edge_error_H_median_p95'][1],.1);self.assertGreater(a['longest_band_above_3_native_px_error_in_native_axial_px'],8)
  self.assertFalse(a['screen_landmarks'])

if __name__=='__main__':unittest.main()
