"""Separate and normalize real views for the first Mature candidate, without generating reference images."""
import argparse, json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

# Coordinates are only for the privately held 1672x941 original drawing.
# Polygons exclude legends and neighboring characters, not anatomy target shapes.
PANEL = {
    "front": ([(177,40),(325,40),(343,110),(349,230),(348,355),(326,401),(338,449),(378,453),(378,498),(163,498),(163,353),(159,260),(170,125)], 253),
    "front_three_quarter": ([(377,39),(513,39),(523,118),(524,236),(528,323),(539,403),(551,450),(551,498),(382,498),(382,382),(352,353),(353,253),(368,195)], 433),
    "left": ([(538,39),(660,39),(679,106),(686,222),(682,273),(670,312),(683,374),(688,431),(711,465),(711,496),(555,496),(556,389),(527,352),(527,259),(544,172)], 602),
    "rear_three_quarter": ([(702,40),(808,40),(833,102),(843,208),(846,348),(839,390),(857,444),(872,459),(870,499),(715,499),(715,418),(698,374),(684,344),(691,196)], 763),
    "back": ([(879,40),(1000,40),(1017,126),(1024,220),(1024,496),(873,496),(873,435),(869,386),(851,351),(845,282),(855,182)], 943),
}
FLOOR=495
CROWN=39

def mask_panel(rgb, poly):
    allowed = Image.new("L",(rgb.shape[1],rgb.shape[0]),0)
    ImageDraw.Draw(allowed).polygon(poly,fill=1)
    allowed = np.array(allowed).astype(bool)
    deviation=np.max(255.-rgb.astype(np.float32),axis=2)
    core=(deviation>35)&allowed
    bridge=nd.binary_dilation(core,iterations=1)
    lbl,n=nd.label(bridge)
    sizes=np.bincount(lbl.ravel()); sizes[0]=0
    component=lbl==np.argmax(sizes)
    solid=nd.binary_fill_holes(component)
    # Preserve interior paper gaps if they are broad, colorless, and not clothing.
    # Using edge-connected light background keeps internal white apron and ribbons.
    weak=(deviation>12)&allowed&nd.binary_dilation(component,iterations=3)
    mask=(solid&allowed)|weak
    close=nd.binary_closing(mask,iterations=1)&allowed
    raw=np.uint8(close)*255
    return Image.fromarray(raw)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--sheet",type=Path,required=True);ap.add_argument("--out",type=Path,required=True); ap.add_argument("--size",type=int,default=512)
    a=ap.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    original=Image.open(a.sheet).convert("RGB")
    if original.size!=(1672,941): raise SystemExit(f"Recalibrate coordinates for source size {original.size}.")
    arr=np.asarray(original); size=a.size; full=int(round((FLOOR-CROWN)/.86))
    result={"form":"mature","source_key":"mature-design-sheet","source_size":original.size,"crop_canvas":full,"camera":"uncalibrated planar turnaround; labels from original; do not claim true perspective","views":{}}
    sheet=Image.new("RGB",(size*5,size),(246,246,246))
    for i,(k,(p,cx)) in enumerate(PANEL.items()):
        alpha=mask_panel(arr,p)
        obj=original.copy(); obj.putalpha(alpha)
        # Always use the same projected height, and center the torso rather than rescaling each tail.
        x=round(cx-full/2);y=round((CROWN+FLOOR)/2-full/2)
        tile=obj.crop((x,y,x+full,y+full)).resize((size,size),Image.Resampling.LANCZOS)
        # No neighbouring illustration hidden in the RGB of transparent pixels.
        rgb=Image.new("RGBA",tile.size,(0,0,0,0));rgb.alpha_composite(tile);rgb.save(a.out/(k+".png"))
        gray=Image.new("RGB",tile.size,(128,128,128)); gray.paste(tile,mask=tile.getchannel("A"));gray.save(a.out/(k+"_gray.png"))
        sheet.paste(gray,(size*i,0))
        result["views"][k]={"polygon":p,"common_frame":(x,y,x+full,y+full),"matte_bounds":alpha.getbbox(),"input":k in {"front","left","back"},"heldout":k in {"front_three_quarter","rear_three_quarter"}}
    sheet.resize((1250,250)).save(a.out/"contact.jpg",quality=87)
    (a.out/"viewbook.json").write_text(json.dumps(result,indent=2),encoding="utf-8")
if __name__=="__main__":main()
