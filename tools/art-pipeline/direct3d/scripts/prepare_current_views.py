"""Prepare neutral standing views from the current full illustration sheets. CPU only."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from local_paths import REPO, WORK
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"harness"))
from art_sources import (BODY_VIEWS, STRUCTURE, check_current_book, current_spec, desired_body,
                         native_box, panel_record, resolve_pack)
from ref_calibration import SHEET_PANEL_SPECS

def write_json(path,data):
    path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

def segment(image,record):
    """Mask the largest illustrated subject. Connected pale floor outside the dark shoe/fluke rim stays out."""
    corebox=native_box(image.size,record);w,h=image.size;x0,y0,x1,y1=corebox
    dx=round(.016*w);dy=round(.011*h)
    box=(max(0,x0-dx),max(0,y0-dy),min(w,x1+dx),min(h,y1+dy))
    a=np.asarray(image.crop(box).convert("RGB"));lo=a.min(2);sat=a.max(2)-lo
    # Dark outlines, hair, ears and bright cyan pigment; not the pale grey/lilac painted ground.
    mark=(lo<142)|((sat>49)&(lo<181))
    cc,count=nd.label(nd.binary_closing(mark,iterations=2),structure=np.ones((3,3),bool))
    if count==0:raise ValueError("No illustrated body strokes found.")
    areas=np.bincount(cc.ravel());areas[0]=0;strokes=cc==np.argmax(areas)
    yy,xx=np.where(strokes)
    if not len(yy) or np.ptp(yy)<.70*(y1-y0):raise ValueError(f"Cannot isolate the complete {record['form']} {record['panel']} body.")
    y_min,y_max=int(yy.min()),int(yy.max())
    # Follow pale lace and skin as well as saturated ink before closing the silhouette.
    # Keep the component attached to the registered body, never a neighbouring illustrated figure.
    weak_ink=(lo<222)|((sat>14)&(lo<244))
    light_components,_=nd.label(nd.binary_closing(weak_ink,iterations=max(3,round((y_max-y_min)*.003))),structure=np.ones((3,3),bool))
    votes=np.bincount(light_components[strokes].ravel());votes[0]=0
    support=(light_components==np.argmax(votes))|strokes
    filled=nd.binary_fill_holes(support);holes,n=nd.label(filled&~support)
    # The ahoge loop and open hair/body gaps expose the sheet; keep the white-lined clothes.
    for i,bb in enumerate(nd.find_objects(holes),1):
        if bb is None:continue
        ix=holes[bb]==i
        if ix.sum()<25:continue
        light=(lo[bb]>244)&(sat[bb]<9)
        yc=(bb[0].start+bb[0].stop)*.5
        # Open loops in the ahoge and negative gaps below the skirt expose near-white paper;
        # do not key out enclosed white apron/bow highlights on the upper body.
        if (yc<y_min+.087*(y_max-y_min) or y_min+.82*(y_max-y_min)<yc<y_min+.92*(y_max-y_min)) and ix.sum()>100 and light[ix].mean()>.90:filled[bb]&=~ix
    margin=max(2,round((y_max-y_min)*.0018))
    # Recover lightly antialiased edges without painting the white paper or adding reflected floor colour.
    allowed=nd.binary_dilation(filled,iterations=margin)
    dist=nd.distance_transform_edt(~filled)
    weak=np.clip((250.-lo.astype(np.float32))/83.,0.,1.)
    coverage=np.where(filled,1.,np.where(allowed,weak*np.clip(1.-dist/(margin+1),0,1),0.))
    yy_axis=np.arange(len(a))[:,None];low=y_min+.86*(y_max-y_min)
    last=np.max(np.where(strokes&(yy_axis>=low),yy_axis,-1),axis=0)
    before=coverage.copy()
    limit=np.where(last>=0,last+margin,low)
    coverage=np.where(yy_axis>limit[None,:],0.,coverage)
    rgba=np.dstack((a,np.rint(coverage*255.).astype('uint8')));rgba[rgba[:,:,3]==0,:3]=0
    band=(yy>=y_min+.18*(y_max-y_min))&(yy<=y_min+.30*(y_max-y_min))
    axis=float(np.median(xx[band])) if band.any() else float(np.median(xx))
    ret={"working_native_box":box,"ink_native_box":[int(xx.min())+box[0],y_min+box[1],int(xx.max())+box[0]+1,y_max+box[1]+1],
         "head_axis_x_native":round(axis+box[0],2),"floor_edge_pixels_excluded":int(np.count_nonzero((before>0)&(coverage==0)))}
    return Image.fromarray(rgba),ret

def tile_fit(im,size,background):
    board=Image.new("RGB",size,background);part=im.copy();part.thumbnail(size,Image.Resampling.LANCZOS)
    if part.mode=="RGBA":board.paste(part,((size[0]-part.width)//2,(size[1]-part.height)//2),part)
    else:board.paste(part,((size[0]-part.width)//2,(size[1]-part.height)//2))
    return board

def prepare(form,directory,out):
    base=resolve_pack(directory);set_id,dims=current_spec();out=Path(out).resolve()
    if out==REPO or (out.is_relative_to(REPO) and not out.is_relative_to(REPO/".local")) or out==base or out.is_relative_to(base):
        raise ValueError("Write only to a private output directory, separate from the original illustrations.")
    bookpath=out/"viewbook.json"
    if out.is_dir() and any(out.iterdir()):
        if not bookpath.is_file():raise ValueError("Refusing an occupied directory without its current-art receipt.")
        prev=json.loads(bookpath.read_text(encoding="utf-8"))
        if (prev.get("set_id"),prev.get("asset"))!=(set_id,form+"-fullbody"):raise ValueError("Refusing to replace a different artwork, pose, or form.")
    # Read actual PNG headers and decode all images for this form before producing any output.
    imgs={}
    for ident,row in SHEET_PANEL_SPECS[form].items():
        with Image.open(base/row["file"]) as im:
            if im.format!="PNG" or im.size!=dims[(form,ident)]:raise ValueError(f"Wrong native size/format for {form}/{ident}; do not fit another sheet.")
            imgs[ident]=im.convert("RGB")
    wanted=desired_body(form);stages={};anchors={}
    for name,rec in wanted.items():
        fg,stats=segment(imgs[rec["sheet"]],rec);stages[name]=(fg,stats)
        b=stats["ink_native_box"];anchors.setdefault(rec["sheet"],[]).append((b[1],b[3]-1))
    reg={sheet:tuple(round(q) for q in np.median(items,axis=0)) for sheet,items in anchors.items()}
    out.mkdir(parents=True,exist_ok=True)
    sample=512;book={"art_source":"current","set_id":set_id,"asset":form+"-fullbody","pose":"neutral-standing",
       "registration":"Unmirrored conventional illustrated angles. One median top-of-hair-to-ground ink scale per sheet; centre by head, including ahoge in the sampled frame. No free scale for tails or individual panels.",
       "matte":"Connected coloured/dark body strokes with enclosed white fabric retained. Pale external shadow below the local shoe/fluke ink rim is excluded. Actual RGB is black outside alpha.",
       "source_sheet_sizes":{k:list(v.size) for k,v in imgs.items()},"panels":{},"structural_context":{}}
    board=Image.new("RGB",(5*260,4*245+75),"#343c4e");pen=ImageDraw.Draw(board)
    for col,(name,rec) in enumerate(wanted.items()):
        src=imgs[rec["sheet"]];fg,stats=stages[name];top,floor=reg[rec["sheet"]];side=round((floor-top+1)/.86)
        ox=round(stats["head_axis_x_native"]-side/2);oy=round((top+floor)/2-side/2);wc=stats["working_native_box"]
        canvas=Image.new("RGBA",(side,side));canvas.alpha_composite(fg,(wc[0]-ox,wc[1]-oy))
        rgba=canvas.resize((sample,sample),Image.Resampling.LANCZOS);z=np.array(rgba);z[z[:,:,3]==0,:3]=0;rgba=Image.fromarray(z)
        if not rgba.getchannel("A").getbbox():raise ValueError("Blank current source matte.")
        rgba.save(out/(name+".png"))
        bbox=native_box(src.size,rec);record={**rec,"native_size":list(src.size),"native_box":list(bbox),"output":name+".png","rgba_sha256":hashlib.sha256(rgba.tobytes()).hexdigest(),**stats,
          "registered_frame_native":[ox,oy,ox+side,oy+side],"common_hair_top_floor_native":[top,floor],"output_alpha_box":list(rgba.getchannel("A").getbbox())}
        book["panels"][name]=record
        pen.text((col*260+4,5),name+" | "+rec["use"],fill="white")
        pen.text((col*260+4,22),rec["sheet"]+" / "+rec["panel"]+" / "+rec["pose"],fill="white")
        for row,img in enumerate((src.crop(stats['working_native_box']),tile_fit(rgba,(512,512),"#65656e"),rgba.convert("RGB"),rgba.getchannel("A").convert("RGB"))):
            board.paste(tile_fit(img,(254,241),"#8c8e98"),(260*col+3,43+245*row))
    # Structure is review-only. A lifted belly/muscle cutaway must not enter standing camera slots.
    gallery=Image.new("RGB",(4*264,((len(STRUCTURE)+3)//4)*208+15),"#343c4e");draw=ImageDraw.Draw(gallery)
    for i,panel in enumerate(STRUCTURE):
        rec=panel_record(form,"structure",panel);img=imgs["structure"];box=native_box(img.size,rec)
        book["structural_context"][panel]={**rec,"native_size":list(img.size),"native_box":list(box),"use":"reference-only"}
        gallery.paste(tile_fit(img.crop(box),(255,177),"white"),((i%4)*264+4,(i//4)*208+25))
        draw.text(((i%4)*264+4,(i//4)*208+5),panel+" | "+rec["pose"],fill="white")
    book["clothing_order"]=["bloomer_outer_split","bloomer_hole","bloomer_tail_in","bloomer_outer_cover"]
    book["later_geometry_checks"]={"tail_socket":"Separate pelvis-mounted tail, bloomer opening with fabric rim, skirt back split, overlying bow/skirt in neutral and raised pose. Check intersections/occlusion during bend; no dimensions inferred from the drawing.", "pigment":"Compare the visible cobalt-to-cyan dorsal surface and pale cool ventral area against lift_bloomer and the neutral edge separately. No underside colour is inferred from lighting on the upper side."}
    board.save(out/"current-views-review.jpg",quality=94);gallery.save(out/"current-structure-review.jpg",quality=94)
    write_json(bookpath,book);check_current_book(out,form+"-fullbody","front-left-back");return book

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--form",choices=("chibi","mature"),required=True)
    parser.add_argument("--sheet-dir",type=Path,help="Private directory containing the six current original sheets. Otherwise use AQUA_ART_REFERENCE_DIR or the existing private locator.")
    parser.add_argument("--out",type=Path);args=parser.parse_args()
    try:
        book=prepare(args.form,args.sheet_dir,args.out or WORK/"calibration"/("current-"+args.form))
    except (ValueError,KeyError,OSError) as ex:parser.exit(1,str(ex)+"\n")
    print(f"{book['set_id']} / {book['asset']}: 3 standing inputs, 2 held out, {len(book['structural_context'])} structural contexts; no inference.")
