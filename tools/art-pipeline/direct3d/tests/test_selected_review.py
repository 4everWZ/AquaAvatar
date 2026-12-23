"""Portable path/alpha/mesh tests: no GPU, no real remote or private dataset."""
import base64,io,json,os,shutil,struct,subprocess,sys,tempfile,unittest
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from prepare_selected_turnaround import ANGLES,prepare,check,choose
from review_selected_mesh import filter_geometry,load_panel,load_packed_panel,receipt_mesh_path

class PortableReview(unittest.TestCase):

    def test_cpu_material_mask_fractional_coverage_and_occlusion(self):
        blender=os.environ.get("AQUA_REVIEW_BLENDER") or shutil.which("blender")
        if not blender:self.skipTest("Set AQUA_REVIEW_BLENDER to run native Cycles CPU alpha regression")
        with tempfile.TemporaryDirectory() as d:
            out=Path(d);gltf=self.alpha_fixture(out)
            reg=out/"camera.json";reg.write_text(json.dumps({"axes":"gltf","scale_px_per_model_unit":80,"origin_forward_lateral_up":[0,0,0]}))
            script=Path(__file__).resolve().parents[1]/"scripts"/"render_registered_material.py"
            subprocess.run([blender,"-b","--factory-startup","--disable-autoexec","--threads","4","--python-exit-code","1","--python",str(script),"--","--mesh",str(gltf),"--registration",str(reg),"--out",str(out/"render"),"--size","200","--samples","32","--fixture"],check=True,capture_output=True)
            alpha=np.asarray(Image.open(out/"render"/"front.png").getchannel("A"))/255.
            # Only 0.60 and 1.0 pass the rear quad's .45 mask cutoff.
            probes=lambda y0,y1:[alpha[y0:y1,x:x+15].mean() for x in (32,71,111,151)]
            np.testing.assert_allclose(probes(45,54),[0,0,1,1],atol=.01)
            # The nearer opaque red stripe hides all four bands. The second stripe
            # blends over the first two holes but covers already opaque alpha in the last two.
            np.testing.assert_allclose(probes(98,103),[1,1,1,1],atol=.01)
            np.testing.assert_allclose(probes(63,68),[.35,.35,1,1],atol=.04)
            self.assertEqual(float(alpha[8,8]),0.)

    def test_cpu_display_color0_is_object_local_and_opt_in(self):
        blender=os.environ.get("AQUA_REVIEW_BLENDER") or shutil.which("blender")
        if not blender:self.skipTest("Set AQUA_REVIEW_BLENDER for CPU color regression")
        with tempfile.TemporaryDirectory() as d:
            out=Path(d);gltf=self.color_fixture(out)
            reg=out/"camera.json";reg.write_text(json.dumps({"axes":"gltf","scale_px_per_model_unit":60,"origin_forward_lateral_up":[0,0,0]}))
            script=Path(__file__).resolve().parents[1]/"scripts"/"render_registered_material.py"
            cmd=[blender,"-b","--factory-startup","--disable-autoexec","--threads","4","--python-exit-code","1","--python",str(script),"--","--mesh",str(gltf),"--registration",str(reg),"--size","160","--samples","8","--fixture"]
            for label,args in (("raw",[]),("decoded",["--display-color0-node","target"])):
                subprocess.run(cmd+["--out",str(out/label)]+args,check=True,capture_output=True)
            raw,decoded=[np.asarray(Image.open(out/k/"front.png").convert("RGBA")).astype(int) for k in ("raw","decoded")]
            # Both objects share a mesh and material. Camera interior avoids sampling edges.
            self.assertTrue(np.all(raw[70:90,35:55,3]==255))
            self.assertTrue(np.all(raw[70:90,105:125,3]==255))
            np.testing.assert_array_equal(raw[:,:,3],decoded[:,:,3])
            self.assertGreater(float((raw-decoded)[70:90,35:55,:3].mean()),20)
            self.assertLessEqual(int(np.abs(raw-decoded)[70:90,105:125,:3].max()),1)
            a,b=[json.loads((out/k/"material-render.json").read_text()) for k in ("raw","decoded")]
            self.assertIsNone(a["display_color0_preview"]);self.assertEqual(b["display_color0_preview"]["node"],"target")
            self.assertEqual(a["cameras"],b["cameras"])
            result=subprocess.run(cmd+["--out",str(out/"bad"),"--display-color0-node","missing"],capture_output=True)
            self.assertNotEqual(result.returncode,0)
            textured=out/"color-textured.gltf"
            spec=json.loads(gltf.read_text());spec["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]={"index":0}
            buf=io.BytesIO();Image.new("RGBA",(1,1),(18,45,120,255)).save(buf,format="PNG")
            spec["textures"]=[{"source":0}];spec["images"]=[{"uri":"data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode()}]
            textured.write_text(json.dumps(spec))
            bad=subprocess.run([*cmd[:cmd.index("--mesh")+1],str(textured),*cmd[cmd.index("--mesh")+2:],"--out",str(out/"textured"),"--display-color0-node","target"],capture_output=True)
            self.assertNotEqual(bad.returncode,0);self.assertIn(b"Only untextured",bad.stdout+bad.stderr)

    @staticmethod
    def color_fixture(out):
        pos=[-.45,-.45,0,.45,-.45,0,.45,.45,0,-.45,.45,0]
        color=[.15,.29,.64,1.]*4;index=[0,1,2,0,2,3]
        uv=[0,0,1,0,1,1,0,1]
        data=struct.pack("<"+"f"*len(pos+color+uv)+"H"*6,*(pos+color+uv+index))
        spec={"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0,1]}],
              "nodes":[{"name":"target","mesh":0,"translation":[-.58,0,0]},{"name":"control","mesh":0,"translation":[.58,0,0]}],
              "meshes":[{"primitives":[{"attributes":{"POSITION":0,"COLOR_0":1,"TEXCOORD_0":2},"indices":3,"material":0}]}],
              "materials":[{"name":"shared cobalt","pbrMetallicRoughness":{"metallicFactor":0,"roughnessFactor":.46}}],
              "buffers":[{"byteLength":len(data),"uri":"data:application/octet-stream;base64,"+base64.b64encode(data).decode()}],
              "bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":48},{"buffer":0,"byteOffset":48,"byteLength":64},{"buffer":0,"byteOffset":112,"byteLength":32},{"buffer":0,"byteOffset":144,"byteLength":12}],
              "accessors":[{"bufferView":0,"componentType":5126,"count":4,"type":"VEC3","min":[-.45,-.45,0],"max":[.45,.45,0]},
                           {"bufferView":1,"componentType":5126,"count":4,"type":"VEC4"},{"bufferView":2,"componentType":5126,"count":4,"type":"VEC2"},{"bufferView":3,"componentType":5123,"count":6,"type":"SCALAR"}]}
        p=out/"color.gltf";p.write_text(json.dumps(spec));return p

    @staticmethod
    def alpha_fixture(out):
        data=bytearray();views=[];accessors=[]
        def add(values,fmt,component,kind,width):
            start=len(data);data.extend(struct.pack("<"+fmt*len(values),*values))
            views.append({"buffer":0,"byteOffset":start,"byteLength":len(data)-start});data.extend(bytes(-len(data)%4))
            a={"bufferView":len(views)-1,"componentType":component,"count":len(values)//width,"type":kind}
            if kind=="VEC3":a.update(min=[min(values[i::3]) for i in range(3)],max=[max(values[i::3]) for i in range(3)])
            accessors.append(a);return len(accessors)-1
        index=add([0,1,2,0,2,3],"H",5123,"SCALAR",1);uv=add([0,1,1,1,1,0,0,0],"f",5126,"VEC2",2);primitives=[]
        for z,y0,y1,mat in [(0,-.75,.75,0),(.1,-.15,.15,1),(.2,.28,.48,2)]:
            pos=add([-1,y0,z,1,y0,z,1,y1,z,-1,y1,z],"f",5126,"VEC3",3)
            primitives.append({"indices":index,"attributes":{"POSITION":pos,"TEXCOORD_0":uv},"material":mat})
        im=Image.new("RGBA",(4,1));im.putdata([(55,150,220,a) for a in (0,64,153,255)]);buf=io.BytesIO();im.save(buf,format="PNG")
        uri=lambda mime,b:"data:"+mime+";base64,"+base64.b64encode(b).decode()
        mats=[{"alphaMode":"MASK","alphaCutoff":.45,"pbrMetallicRoughness":{"baseColorTexture":{"index":0}}},{"alphaMode":"OPAQUE","pbrMetallicRoughness":{"baseColorFactor":[1,.3,0,1]}},{"alphaMode":"BLEND","pbrMetallicRoughness":{"baseColorFactor":[.5,.7,.8,.35]}}]
        spec={"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":primitives}],"materials":[dict(m,doubleSided=True) for m in mats],"images":[{"uri":uri("image/png",buf.getvalue())}],"textures":[{"sampler":0,"source":0}],"samplers":[{"magFilter":9728,"minFilter":9728}],"buffers":[{"byteLength":len(data),"uri":uri("application/octet-stream",data)}],"bufferViews":views,"accessors":accessors}
        path=out/"fixture.gltf";path.write_text(json.dumps(spec));return path

    def test_exact_receipt_path_and_transfer_not_filename_only(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);p=root/"source";p.mkdir()
            sample=p/"model"/"mesh.glb";sample.parent.mkdir();sample.write_bytes(b"test only")
            old=p/"other"/"mesh.glb";old.parent.mkdir();old.write_bytes(b"not sample")
            book={"asset":"chibi-fullbody","set_id":"owner-turnaround-2026-12-23","panels":{k:{"rgb_digest":"rgb-"+k,"alpha_digest":"alpha-"+k} for k in ANGLES}}
            data={"asset":book["asset"],"condition":"front-back","status":{"status_str":"success"},"input_reference":{"set_id":book["set_id"],"inputs":{"front":0,"back":180},"held_out":{"front-oblique":45,"rear-oblique":135},"conditioned_rgb":{k:"rgb-"+k for k in ("front","back")},"held_out_alpha":{k:"alpha-"+k for k in ("front-oblique","rear-oblique")}},"outputs":{"372":{"model":[{"filename":"mesh.glb","subfolder":"model","type":"output"}]}}}
            receipt=p/"receipt.json";receipt.write_text(json.dumps(data))
            self.assertEqual(receipt_mesh_path(receipt,sample,book),"model/mesh.glb")
            for k,field in (("front","rgb_digest"),("rear-oblique","alpha_digest")):
                previous=book["panels"][k][field];book["panels"][k][field]="same-name-new-art"
                with self.assertRaisesRegex(ValueError,"different registered"):receipt_mesh_path(receipt,sample,book)
                book["panels"][k][field]=previous
            with self.assertRaisesRegex(ValueError,"exact receipt"):receipt_mesh_path(receipt,old,book)
            copy=root/"moved";shutil.copytree(p,copy)
            self.assertEqual(receipt_mesh_path(copy/receipt.name,copy/"model"/"mesh.glb",book),"model/mesh.glb")
            with self.assertRaisesRegex(ValueError,"exact receipt"):receipt_mesh_path(copy/receipt.name,sample,book)
            data["outputs"]["372"]["model"][0]["subfolder"]="../source/model";receipt.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError,"Unsafe"):receipt_mesh_path(receipt,sample,book)

    def test_registered_source_and_portable_alpha_are_same_mask(self):
        with tempfile.TemporaryDirectory() as d:
            base=Path(d);src=base/"art"/"board";src.mkdir(parents=True);rows=[]
            for i,(name,yaw) in enumerate(ANGLES.items()):
                im=Image.new("RGB",(180,240),"white");draw=ImageDraw.Draw(im)
                draw.ellipse((65,18,115,66),fill=(24,43,88));draw.polygon([(85,55),(100,60),(120,160),(85,199),(69,222),(60,217),(65,168),(58-i*3,144)],fill=(32,86,171))
                im.save(src/(name+".png"));rows.append({"id":f"chibi.{yaw}","form":"chibi","category":"turnaround","yaw":yaw,"source":name+".png","review":"retained","landmarks":{"stance_x":90,"crown_y":17,"shoe_sole_y":222}})
            slots=src/"slots.json";slots.write_text(json.dumps({"forms":{"chibi":rows}}));out=base/"registered";prepare(slots,"chibi",out,128)
            book=json.loads((out/"viewbook.json").read_text());picked=choose(slots,"chibi")
            check(out,"chibi-fullbody","front-back",require_alpha=True)
            expected={}
            for k in ANGLES:expected[k]=load_panel(book,k,picked[k],out)[1]
            # The reviewer receives only the registered RGB/alpha/book.
            for item in src.iterdir():item.unlink()
            for k in ANGLES:np.testing.assert_array_equal(expected[k],load_packed_panel(book,k,out)[1])
            alpha=out/"front-alpha.png";original=alpha.read_bytes();Image.new("L",(128,128),0).save(alpha)
            with self.assertRaisesRegex(ValueError,"alpha changed"):check(out,"chibi-fullbody","front-back",require_alpha=True)
            alpha.write_bytes(original)
            # Legacy RGB-only generation compatibility, but no portable scoring.
            for k in ANGLES:(out/(k+"-alpha.png")).unlink();book["panels"][k].pop("alpha_digest")
            (out/"viewbook.json").write_text(json.dumps(book));check(out,"chibi-fullbody","front-back")
            with self.assertRaisesRegex(ValueError,"alpha pack"):check(out,"chibi-fullbody","front-back",require_alpha=True)

    def test_bounded_filter_preserves_only_actual_referenced_triangles(self):
        v=np.array([[0,0,0],[1,0,0],[0,1,0],[2,2,2],[8,8,8]],dtype=np.float32)
        f=np.array([[0,1,2],[3,3,4]],dtype=np.uint32);c=np.arange(15,dtype=np.uint8).reshape(5,3)
        a,b,d=filter_geometry(v,f,c);np.testing.assert_array_equal(a,v[:3]);np.testing.assert_array_equal(b,[[0,1,2]]);np.testing.assert_array_equal(d,c[:3]);self.assertEqual(b.dtype,np.int32)

if __name__=="__main__":unittest.main()
