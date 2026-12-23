"""Selected 0/180 conditioner and truly withheld 45/135 artwork, no GPU or private assets."""
import json
from pathlib import Path
import sys,tempfile,unittest
from PIL import Image,ImageDraw
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from prepare_selected_turnaround import ANGLES,prepare,check,choose

class SelectedTurnaround(unittest.TestCase):
 def test_condition_and_holdouts_cannot_substitute_for_one_another(self):
    with tempfile.TemporaryDirectory() as dir:
        base=Path(dir);art=base/"art"/"board";art.mkdir(parents=True)
        slots=art/"slots.json";rows=[]
        for i,(name,yaw) in enumerate(ANGLES.items()):
            plate=Image.new("RGB",(180,240),"white");p=ImageDraw.Draw(plate)
            p.ellipse((65,18,115,66),fill=(24,43,88));p.polygon([(85,56),(100,60),(120,160),(85,199),(69,222),(60,217),(65,168),(58-i*3,144)],fill=(32,86,171));plate.save(art/(name+".png"))
            rows.append({"id":f"chibi.{yaw}","form":"chibi","category":"turnaround","yaw":yaw,"source":name+".png","review":"retained","landmarks":{"stance_x":90,"crown_y":17,"shoe_sole_y":222}})
        # Missing withdrawn slot must not be opened.
        rows.append({"id":"chibi.90","form":"chibi","category":"turnaround","yaw":90,"source":"rejected-and-absent.png","review":"owner-rejected"})
        write=lambda:slots.write_text(json.dumps({"forms":{"chibi":rows}}))
        write();out=base/"build";r=prepare(slots,"chibi",out,128)
        self.assertEqual(r["inputs"],{"front":0,"back":180});self.assertEqual(set(r["held_out"].values()),{45,135})
        self.assertFalse((out/"left.png").exists());self.assertEqual(set(check(out,"chibi-fullbody","front-only")["held_out"].values()),{45,135,180})
        with self.assertRaisesRegex(ValueError,"90-degree"):check(out,"chibi-fullbody","front-left-back")
        with self.assertRaisesRegex(ValueError,"whole body"):check(out,"chibi-tail","front-back")
        old=(out/"front.png").read_bytes();(out/"front.png").write_bytes((out/"back.png").read_bytes())
        with self.assertRaisesRegex(ValueError,"changed"):check(out,"chibi-fullbody","front-back")
        (out/"front.png").write_bytes(old)
        rows[0]["review"]="owner-rejected";write()
        with self.assertRaisesRegex(ValueError,"Withdrawn"):choose(slots,"chibi")
        rows[0]["review"]="retained";rows[0]["source"]="../../outside.png";(base/"outside.png").write_bytes(old);write()
        with self.assertRaisesRegex(ValueError,"outside"):choose(slots,"chibi")

if __name__=="__main__":unittest.main()
