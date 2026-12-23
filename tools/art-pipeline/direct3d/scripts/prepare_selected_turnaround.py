"""Register the owner's selected turnaround for the fixed-orbit Pixal conditioner; no weights/GPU required."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
from PIL import Image, ImageDraw
from local_paths import REPO, WORK

ANGLES = {"front":0, "front-oblique":45, "rear-oblique":135, "back":180}
PACK = "owner-turnaround-2026-12-23"

def choose(slots, form):
    records = json.loads(slots.read_text(encoding="utf-8-sig"))["forms"][form]
    rows = {}
    for name, yaw in ANGLES.items():
        matches = [r for r in records if r.get("yaw")==yaw]
        if len(matches)!=1:
            raise ValueError(f"Expected one {form} {yaw} degree source.")
        r = matches[0]
        if r.get("form")!=form or r.get("category")!="turnaround" or r.get("review") not in ("retained","review-ready"):
            raise ValueError(f"Withdrawn, wrong-role or mismatched source: {form} {yaw}.")
        src = (slots.parent/r["source"]).resolve(strict=True)
        if src.suffix.lower()!=".png" or not src.is_relative_to(slots.parent.parent):
            raise ValueError("Turnaround source is outside the registered art workspace.")
        rows[name]=(r,src)
    return rows

def cut_background(im):
    # These are individual pale-studio images. Follow the weak contiguous figure first:
    # pale legs and white cuffs can connect dark sleeves and shoes across separate ink components.
    import numpy as np
    from scipy import ndimage as nd
    a=np.asarray(im); lo=a.min(axis=2);sat=np.ptp(a,axis=2)
    anchor=(lo<151)|((sat>54)&(lo<196))
    weak=(lo<232)|((sat>12)&(lo<246))
    components,n=nd.label(nd.binary_closing(weak,iterations=3),structure=np.ones((3,3),bool))
    if not n:raise ValueError("No visible artwork.")
    weight=np.bincount(components[anchor]);weight[0]=0
    if not weight.any():raise ValueError("No connected coloured figure.")
    subject=components==weight.argmax(); yy,xx=np.where(anchor&subject)
    if not len(yy) or np.ptp(yy)<.55*a.shape[0]:raise ValueError("Incomplete connected figure.")
    # Recover detached tiny details close to the subject. Outside floor shadows are not physical tissue.
    near=nd.binary_dilation(subject,iterations=5);subject|=near&anchor
    holes=nd.binary_fill_holes(subject)&~subject
    labels,_=nd.label(holes); top,base=yy.min(),yy.max()
    for k,box in enumerate(nd.find_objects(labels),1):
        if box is None:continue
        m=labels[box]==k;cy=(box[0].start+box[0].stop)/2
        if ((cy < top+.14*(base-top) or cy>top+.77*(base-top)) and m.sum()>135 and ((lo[box]>247)&(sat[box]<7))[m].mean()>.95):continue
        part=subject[box];part[m]=True
    y=np.arange(len(a))[:,None];edge=np.max(np.where(anchor&near,y,-1),axis=0)
    heel=top+.85*(base-top);subject&=y<=np.where(edge>=0,np.maximum(edge+3,heel),heel)[None,:]
    soften=nd.distance_transform_edt(~subject);gray=np.clip((251.-lo.astype(float))/63.,0.,1.)
    coverage=np.where(subject,1.,np.clip(1-soften/3,0,1)*gray)
    return Image.fromarray(np.dstack((a,np.uint8(np.rint(coverage*255)))))

def frame_source(r, path):
    with Image.open(path) as im:
        if im.format!="PNG":raise ValueError("Turnaround requires a PNG.")
        im=im.convert("RGBA")
        white=Image.new("RGBA",im.size,"white")
        white.alpha_composite(im)
        im=white.convert("RGB")
    x,top,bottom=(r["landmarks"][k] for k in ("stance_x","crown_y","shoe_sole_y"))
    if not (0<=x<im.width and 0<=top<bottom<=im.height):raise ValueError("Stance landmarks outside source.")
    mat=cut_background(im)
    bounds=mat.getchannel("A").getbbox()
    if not bounds:raise ValueError("Empty selected source.")
    h=bottom-top
    normalized=[(bounds[0]-x)/h,(bounds[1]-top)/h,(bounds[2]-x)/h,(bounds[3]-top)/h]
    return mat,x,top,h,normalized

def prepare(slots,form,out,res=1024):
    slots=Path(slots).resolve(strict=True);out=Path(out).resolve()
    if not 128<=res<=2048:raise ValueError("Unsupported view size.")
    if out==REPO or (out.is_relative_to(REPO) and not out.is_relative_to(REPO/".local")) or out==slots.parent or out.is_relative_to(slots.parent.parent):
        raise ValueError("Private output must be separate from tracked sources and the art workspace.")
    if out.is_dir():
        if not (out/"viewbook.json").exists() and any(out.iterdir()):raise ValueError("Refusing to overwrite an unrelated existing directory.")
        if (out/"viewbook.json").exists():
            old=json.loads((out/"viewbook.json").read_text(encoding="utf8"))
            if (old.get("set_id"),old.get("asset"))!=(PACK,form+"-fullbody"):raise ValueError("Unrelated prior viewbook.")
    rows=choose(slots,form);sources={name:frame_source(r,src) for name,(r,src) in rows.items()}
    # Only the two conditioned cameras set the common metric framing. The withheld drawings do not fit the generator.
    ext=[sources[n][4] for n in ("front","back")];y0=min(b[1] for b in ext);y1=max(b[3] for b in ext)
    side=1.13*max(y1-y0,2*max(max(abs(b[0]),abs(b[2])) for b in ext));y=(y0+y1)/2
    items={};images={}
    for name,(r,src) in rows.items():
        mat,axis,top,h,bounds=sources[name];extent=(axis-.5*side*h,top+(y-.5*side)*h,axis+.5*side*h,top+(y+.5*side)*h)
        # The original background is excluded; the Comfy LoadImage RGB output receives actual black, not hidden paper.
        frame=mat.transform((res,res),Image.Transform.EXTENT,extent,resample=Image.Resampling.BICUBIC)
        alpha=frame.getchannel("A")
        ink=alpha.getbbox()
        if not ink:raise ValueError(f"Empty registered frame: {name}")
        clipped=min((bounds[0]+side/2)/side,(side/2-bounds[2])/side,(bounds[1]-y+side/2)/side,(y+side/2-bounds[3])/side)<-.001
        if clipped:raise ValueError(f"Registered {name} would clip actual artwork; review landmarks before any generation.")
        black=Image.new("RGB",(res,res));black.paste(frame,mask=alpha)
        images[name]=black,frame
        items[name]={"yaw":r["yaw"],"role":"input" if name in ("front","back") else "held-out","slot":r["id"],"source":r["source"],"review":r["review"],"landmarks":r["landmarks"],"source_size":list(mat.size),"rgb_digest":hashlib.sha256(black.tobytes()).hexdigest(),"alpha_digest":hashlib.sha256(alpha.tobytes()).hexdigest(),"ink_bounds":ink}
    book={"art_source":"selected-turnaround","set_id":PACK,"asset":form+"-fullbody","size":res,"pose":"neutral-standing","frame":{"width_per_stance_height":side,"vertical_centre_per_stance_height":y},"panels":items}
    out.mkdir(exist_ok=True,parents=True);plate=Image.new("RGB",(4*255,300),"#263041");draw=ImageDraw.Draw(plate)
    for i,(name,(black,frame)) in enumerate(images.items()):
        black.save(out/(name+".png"))
        frame.getchannel("A").save(out/(name+"-alpha.png"))
        tile=Image.new("RGB",(245,245),"#999cab");mini=frame.resize((245,245),Image.Resampling.LANCZOS);tile.paste(mini,mask=mini.getchannel("A"))
        plate.paste(tile,(i*255,30));draw.text((i*255+4,8),f"{form}  {ANGLES[name]} deg  {items[name]['role']}",fill="white")
    plate.save(out/"registered-views.jpg",quality=93)
    (out/"viewbook.json").write_text(json.dumps(book,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    return check(out,form+"-fullbody","front-back",require_alpha=True)

def check(folder,asset,condition,*,require_alpha=False):
    form,part=asset.split("-",1)
    if part!="fullbody":raise ValueError("Selected turnaround is dressed whole body; no same-pose isolated tail specimen was supplied.")
    if condition not in ("front-only","front-back"):raise ValueError("The selected turnaround has no accepted 90-degree conditioning view.")
    path=Path(folder);book=json.loads((path/"viewbook.json").read_text(encoding="utf8"))
    if (book.get("art_source"),book.get("set_id"),book.get("asset"),book.get("pose"))!=("selected-turnaround",PACK,asset,"neutral-standing"):raise ValueError("Stale or cross-form selected-turnaround registration.")
    if set(book["panels"])!=set(ANGLES):raise ValueError("Selected camera registry must contain 0,45,135,180 only.")
    active=["front"] if condition=="front-only" else ["front","back"]
    # Existing checked RGB-only viewbooks remain valid generation inputs.
    # Portable review requires all four original registered alpha files.
    alpha_present=[bool(book["panels"][name].get("alpha_digest")) or (path/(name+"-alpha.png")).exists() for name in ANGLES]
    if (require_alpha or any(alpha_present)) and not all(alpha_present):
        raise ValueError("Registered alpha pack is incomplete.")
    for name,yaw in ANGLES.items():
        r=book["panels"][name]
        if r.get("yaw")!=yaw or r.get("slot")!=f"{form}.{yaw}" or r.get("review") not in ("retained","review-ready") or r.get("role")!=("input" if name in ("front","back") else "held-out"):
            raise ValueError(f"Invalid registered role/yaw: {name}")
        with Image.open(path/(name+".png")) as im:
            if im.format!="PNG" or im.mode!="RGB" or im.size!=(book["size"],book["size"]) or hashlib.sha256(im.tobytes()).hexdigest()!=r.get("rgb_digest"):
                raise ValueError(f"Registered input or holdout changed: {name}. Prepare again from the owner's selected source.")
        if require_alpha or all(alpha_present):
            alpha_path=path/(name+"-alpha.png")
            if not alpha_path.is_file() or not r.get("alpha_digest"):
                raise ValueError(f"Missing registered alpha: {name}")
            with Image.open(alpha_path) as im:
                if im.format!="PNG" or im.mode!="L" or im.size!=(book["size"],book["size"]) or hashlib.sha256(im.tobytes()).hexdigest()!=r["alpha_digest"]:
                    raise ValueError(f"Registered alpha changed: {name}. Recreate from the owner's selected source.")
    return {"art_source":"selected-turnaround","set_id":PACK,"form":form,"pose":"neutral-standing","inputs":{name:ANGLES[name] for name in active},"held_out":{name:ANGLES[name] for name in ANGLES if name not in active},"conditioned_rgb":{name:book["panels"][name]["rgb_digest"] for name in active},"held_out_alpha":{name:book["panels"][name].get("alpha_digest") for name in ANGLES if name not in active}}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--slots",type=Path,required=True);p.add_argument("--form",choices=["mature","chibi"],required=True);p.add_argument("--out",type=Path)
    a=p.parse_args()
    try:print(json.dumps(prepare(a.slots,a.form,a.out or WORK/"calibration"/("turnaround-"+a.form)),indent=2))
    except (ValueError,KeyError,OSError) as e:sys.exit(str(e))
