"""Portable path/alpha/mesh tests: no GPU, no real remote or private dataset."""
import json,shutil,sys,tempfile,unittest
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from prepare_selected_turnaround import ANGLES,prepare,check,choose
from review_selected_mesh import filter_geometry,load_panel,load_packed_panel,receipt_mesh_path

class PortableReview(unittest.TestCase):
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
