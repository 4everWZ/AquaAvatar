"""Prepare actual Chibi turnaround panels; the design sheet's three-quarter views are not lateral views."""
from pathlib import Path
import argparse
import json
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

# Full-resolution artist sheet coordinates. Matched by contiguous ink bounds rather than a rectangular cut
# because neighbouring ear fringes and hair cross each other's axis-aligned boxes.
SETS = {
    'condition': {'size':(1448,1086),'roi':(138,28,748,365),'top':32,'floor':359,
                  'panels':[
                      ('front',(146,33,364,358),248,[(214,50)]),
                      ('left',(356,32,561,358),431,[]),
                      ('back',(520,34,740,360),624,[(649,53)])]},
    'heldout': {'size':(1672,941),'roi':(286,50,1030,514),'top':73,'floor':506,
                'panels':[
                    ('front_three_quarter',(295,73,574,506),392,[(355,100)]),
                    ('rear_three_quarter',(536,73,796,506),631,[])]}
}


def panel(rgb, spec, box, holes):
    x0,y0,x1,y1=spec['roi']
    region=rgb[y0:y1,x0:x1];labels,k=nd.label(region.min(axis=2)<205)
    best=None
    for i,ss in enumerate(nd.find_objects(labels),start=1):
        if ss is None:continue
        bb=np.asarray([ss[1].start+x0,ss[0].start+y0,ss[1].stop+x0,ss[0].stop+y0])
        err=int(np.max(abs(bb-np.array(box))))
        if err<=2 and (best is None or err<best[0]):best=(err,i)
    if best is None:raise ValueError(f'The expected illustrated silhouette {box} is missing; recalibrate rather than using another character.')
    core=labels==best[1];solid=nd.binary_fill_holes(nd.binary_closing(core,iterations=1))
    enclosed,_=nd.label(solid&~core)
    for xx,yy in holes:
        label=enclosed[yy-y0,xx-x0]
        if not label:raise ValueError('Known unpainted gap in hair curl is not present.')
        solid[enclosed==label]=False
    inner=nd.binary_erosion(solid,iterations=2);allowed=nd.binary_dilation(solid,iterations=2)
    near=tuple(nd.distance_transform_edt(~inner,return_distances=False,return_indices=True));a=region.astype('f4')
    pigment=a[near];delta=255.-pigment
    alpha=np.clip(((255.-a)*delta).sum(2)/np.maximum((delta*delta).sum(2),1.),0.,1.)
    alpha[inner]=1;alpha[~allowed]=0
    fc=np.clip((a-(1-alpha[:,:,None])*255.)/np.maximum(.001,alpha[:,:,None]),0.,255.)
    data=np.zeros((*rgb.shape[:2],4),'u1')
    data[y0:y1,x0:x1,:3]=fc.astype('u1')
    data[y0:y1,x0:x1,3]=np.rint(255*alpha).astype('u1')
    return Image.fromarray(data)


# These panels are a single external specimen row, not three world cameras of the standing body.
TAIL_REGION={'roi':(5,672,347,803)}
TAIL_PANELS=[('front',(9,676,138,799),73),('left',(142,677,228,799),200),('back',(229,678,341,798),286)]

def isolate_chibi_tail(args):
    out=args.out
    if (out/'viewbook.json').is_file() and json.loads((out/'viewbook.json').read_text()).get('form')!='chibi-tail':
        raise ValueError('Refusing to replace another registered form or its standing cameras.')
    if not (out/'viewbook.json').is_file() and any((out/(t+'.png')).is_file() for t in ('front','left','back')):
        raise ValueError('Existing camera PNGs lack a Chibi specimen receipt; choose a dedicated output.')
    out.mkdir(parents=True,exist_ok=True);native=np.asarray(Image.open(args.anatomy_sheet).convert('RGB'))
    if (native.shape[1],native.shape[0])!=SETS['condition']['size']:raise ValueError('Unknown Chibi anatomy sheet dimensions.')
    n=args.size;receipt={'form':'chibi-tail','native_sheet_size':[native.shape[1],native.shape[0]],'native_frame_height':150,
       'local_axes':'Flat proximal cut at top (+Y); dorsal (+Z/front), ventral (-Z/back), lateral (+X/left) conditional panel shows dark dorsal on screen-left. No manufactured reverse side.',
       'registration':'Three labelled external specimen drawings use the same native 150 px square and common top y=663. No independent scaling, mirroring or generated hidden view; local coordinates are not the standing character or its pelvis.',
       'body_context':'Same sheet, Q-version lateral pelvis-tail cutaway: a load-bearing attachment and substantial muscle run from the lower back into the caudal peduncle. In the standing view the root is partly behind the bow/skirt; the pose and camera are different. The range-of-motion panel is visual context, not paired geometry or measured elasticity.',
       'inputs':{}}
    panels=[];notches={'front':(65,83,767,794),'back':(277,297,769,795)}
    for tag,box,cx in TAIL_PANELS:
        rgba=np.array(panel(native,TAIL_REGION,box,[]));old=rgba.copy();rem=0
        if tag in notches:
            x0,x1,y0,y1=notches[tag]
            for px in range(x0,x1):
                col=rgba[y0:y1,px];ink=np.flatnonzero((col[:,3]>110)&(native[y0:y1,px].min(1)<104))
                if not len(ink):raise ValueError('Actual dark outline absent at the isolated fork; stop and re-register.')
                end=int(ink[-1])+y0;start=end+1
                rgba[start,px,:]=np.rint(rgba[start,px,:].astype(float)*.45).astype('uint8')
                rgba[start+1:y1,px,:]=0
            rem=int(((old[:,:,3]>127)&(rgba[:,:,3]<=127)).sum())
        frame=(cx-75,663,cx+75,813)
        inp=Image.fromarray(rgba).crop(frame).resize((n,n),Image.Resampling.LANCZOS)
        mat=Image.new('RGBA',inp.size,(0,0,0,0));mat.alpha_composite(inp);mat.save(out/(tag+'_mat.png'))
        black=Image.new('RGB',inp.size,'black');black.paste(inp,mask=inp.getchannel('A'));black.save(out/(tag+'.png'))
        gray=Image.new('RGB',inp.size,(128,128,128));gray.paste(inp,mask=inp.getchannel('A'));gray.save(out/(tag+'_gray.png'))
        prior=Image.fromarray(old).crop(frame).resize((n,n),Image.Resampling.LANCZOS)
        before=Image.new('RGB',inp.size,(128,128,128));before.paste(prior,mask=prior.getchannel('A'))
        alpha=mat.getchannel('A').convert('RGB');removed=Image.fromarray(np.maximum(np.asarray(prior.getchannel('A')).astype(int)-np.asarray(mat.getchannel('A')),0).astype('uint8')).convert('RGB')
        panels.append([before,gray,black,alpha,removed])
        yy,xx=np.where(rgba[:,:,3]>127)
        receipt['inputs'][tag]={'role':{'front':'dorsal','left':'lateral','back':'ventral'}[tag],'ink_component_box':box,'frame':frame,'visible_height_native':int(np.ptp(yy)+1),
                                'native_fork_review_rect':notches.get(tag),'removed_foreground_native_pixels':rem}
    w=220;b=Image.new('RGB',(87+3*w,28+5*(w+3)),(43,47,56));pen=ImageDraw.Draw(b)
    for j,arr in enumerate(panels):
        pen.text((90+w*j,9),['Dorsal / +Z','Lateral / +X','Ventral / -Z'][j],fill='white')
        for i,im in enumerate(arr):b.paste(im.resize((w,w),Image.Resampling.LANCZOS),(87+j*w,28+i*(w+3)))
    for i,label in enumerate(['Source matte','Separated','Actual RGB','Alpha','Removed']):pen.text((3,40+i*(w+3)),label,fill='white')
    b.save(out/'isolated-input-review.jpg',quality=94)
    (out/'viewbook.json').write_text(json.dumps(receipt,indent=2)+'\n');return receipt

def separate_ground(args):
    """Change only attached contact-shadow pixels below the native shoe/fluke outlines; keep the original calibrated frame."""
    reference=args.contact_shadow_from.resolve();out=args.out.resolve()
    if out==reference:raise ValueError('Keep the registered original views; output must be a different private directory.')
    meta=json.loads((reference/'viewbook.json').read_text());sheet=Image.open(args.anatomy_sheet).convert('RGB')
    spec=SETS['condition'];rgb=np.array(sheet)
    if meta.get('form')!='chibi' or sheet.size!=spec['size']:raise ValueError('Expected the registered Chibi anatomy and viewbook.')
    out.mkdir(parents=True,exist_ok=True)
    byview={};thumbs=[];y_start=339;dark_limit=145
    for name,box,cx,holes in spec['panels']:
        old=Image.open(reference/(name+'.png')).convert('RGBA');a=np.array(old)
        if old.width!=old.height or old.width!=args.size:raise ValueError('The paired calibration must use the same square resolution.')
        reg=meta['panels'][name]
        side=round((spec['floor']-spec['top'])/.86);ox=round(cx-side/2);oy=round((spec['top']+spec['floor'])/2-side/2)
        frame=(ox,oy,ox+side,oy+side)
        if list(frame)!=reg['sheet_frame_crop'] or list(box)!=reg['verified_component_box_native']:
            raise ValueError('Calibration does not match the original camera frame.')
        painted=np.asarray(panel(rgb,spec,box,holes))[:,:,3]>96
        evidence=painted & (rgb.min(axis=2)<dark_limit)
        yy=np.arange(rgb.shape[0])[:,None]
        last=np.max(np.where(evidence&(yy>=296)&(yy<363),yy,-1),axis=0)
        line=np.maximum(y_start-1,last)
        # All retained artwork and its last ink pixel remain opaque. One soft native edge pixel follows.
        keep=np.where(yy<=line,255,np.where(yy==line+1,64,0)).astype('uint8')
        k=np.asarray(Image.fromarray(keep).crop(frame).resize(old.size,Image.Resampling.BILINEAR)).astype('float64')/255.
        b=np.rint(a*k[:,:,None]).astype('uint8');new=Image.fromarray(b)
        new.save(out/(name+'.png'))
        gray=Image.new('RGB',new.size,(128,128,128));gray.paste(new,mask=new.getchannel('A'));gray.save(out/(name+'_gray.png'))
        diff=np.any(a!=b,axis=2)
        if not diff.any():raise ValueError('Expected an attached contact shadow in the registered drawing.')
        y,x=np.where(diff);foreground=a[:,:,3]>127
        byview[name]={'frame':list(frame),'changed_pixels':int(diff.sum()),'changed_bbox_xyxy':list(map(int,(x.min(),y.min(),x.max()+1,y.max()+1))),
                      'pixels_removed_from_original_alpha_gt127':int((foreground&(b[:,:,3]<=127)).sum()),
                      'old_new_png_sizes':list(old.size)}
        if not diff.any() or diff[:round((y_start-oy-2)*old.height/side)].any():raise ValueError('A non-ground image region changed.')
        # Matched crops display the coloured standing view, actual model RGB, alpha and removed light pixels.
        rect=(0,round((310-oy)*old.height/side),old.width,round((364-oy)*old.height/side))
        def tile(img,bg):
            comp=Image.new('RGB',img.size,bg);comp.paste(img,mask=img.getchannel('A'));return comp.crop(rect)
        rem=np.zeros_like(a);rem[:,:,:3]=a[:,:,:3];rem[:,:,3]=np.maximum(a[:,:,3].astype(int)-b[:,:,3],0).astype('uint8')
        thumbs.append((name,[tile(old,(92,95,105)),tile(new,(92,95,105)),tile(new,(230,232,235)),new.convert('RGB').crop(rect),Image.merge('RGB',(new.getchannel('A'),)*3).crop(rect),tile(Image.fromarray(rem),(88,90,98))]))
    tw=208;rowh=42;cap=106;board=Image.new('RGB',(cap+tw*3,36+(rowh+4)*6),(41,43,54));dr=ImageDraw.Draw(board)
    for j,(name,panels) in enumerate(thumbs):
        dr.text((cap+j*tw+2,12),name,fill='white')
        for i,tile in enumerate(panels):
            small=tile.copy();small.thumbnail((tw,rowh),Image.Resampling.LANCZOS)
            board.paste(small,(cap+j*tw+(tw-small.width)//2,32+i*(rowh+4)+(rowh-small.height)//2))
    for i,name in enumerate(['original','edited / dark','edited / light','actual RGB','alpha','removed']):
        dr.text((4,40+i*(rowh+4)),name,fill='white')
    board.save(out/'contact-shadow-audit.jpg',quality=96)
    notes={'operation':'Keep the source drawing, framing, body, colour and registration. Separate only contact shadow below native y=339 and below each final actual ink boundary; both RGB and alpha are changed.',
           'native_bottom_ink_limit':dark_limit,'native_review_band_starts_y':y_start,'panels':byview}
    (out/'contact-shadow-change.json').write_text(json.dumps(notes,indent=2)+'\n');return notes


def run(args):
    root=args.out;root.mkdir(parents=True,exist_ok=True)
    notes={'form':'chibi','condition_sheet':'Q-Version structural anatomy sheet; one labelled main turnaround',
           'heldout_sheet':'Q-Version character design sheet; different authored stance/scale, roughly two 3/4 views, not calibrated novel-camera truth.',
           'matte_note':'Historical matched run retains gray near-floor contact shadow where it joins the standing painted silhouette. Always inspect shoe/tail versus floor labels; do not interpret an attached shadow as anatomy.',
           'registration':'Unmirrored artist panels, core torso axes, one common native crown-to-shoe scale per sheet. The side faces image left; no invented reverse view.',
           'panels':{}}
    tiles=[]
    for role,path in [('condition',args.anatomy_sheet),('heldout',args.design_sheet)]:
        conf=SETS[role];im=Image.open(path).convert('RGB')
        if im.size!=conf['size']:raise ValueError(f'Wrong {role} sheet dimensions.')
        ar=np.array(im)
        height=conf['floor']-conf['top'];side=round(height/.86)
        for tag,box,cx,holes in conf['panels']:
            orig=panel(ar,conf,box,holes)
            ox,oy=round(cx-side/2),round((conf['top']+conf['floor'])/2-side/2)
            tile=orig.crop((ox,oy,ox+side,oy+side)).resize((args.size,args.size),Image.Resampling.LANCZOS)
            tmp=Image.new('RGBA',tile.size,(0,0,0,0));tmp.alpha_composite(tile);tmp.save(root/(tag+'.png'))
            bg=Image.new('RGB',tile.size,(128,128,128));bg.paste(tmp,mask=tmp.getchannel('A'));bg.save(root/(tag+'_gray.png'))
            tiles.append((tag,bg))
            notes['panels'][tag]={'role':role,'verified_component_box_native':box,'torso_axis_native_x':cx,
                                  'sheet_frame_crop':[ox,oy,ox+side,oy+side],'native_floor_and_crown':[conf['floor'],conf['top']]}
    # The lower row is a different drawing: an isolated tail, not a fourth camera of the standing body.
    # Keep it as reference, not a conditioning input in this experiment.
    native=np.array(Image.open(args.anatomy_sheet).convert('RGB'))
    sec=root/'specimen';sec.mkdir(exist_ok=True);sp_roi=TAIL_REGION
    notes['independent_tail_specimen']={'purpose':'art review only; not input to full-body reconstruction','panels':{}}
    for tag,box,cx in TAIL_PANELS:
        pic=panel(native,sp_roi,box,[])
        # The independent root panels share native scale; avoiding per-blade scaling preserves the asymmetry.
        side=150;frame=(cx-75,663,cx+75,813)
        tiled=pic.crop(frame).resize((args.size,args.size),Image.Resampling.LANCZOS)
        x=Image.new('RGBA',tiled.size,(0,0,0,0));x.alpha_composite(tiled);x.save(sec/(tag+'_mat.png'))
        g=Image.new('RGB',tiled.size,(128,128,128));g.paste(x,mask=x.getchannel('A'));g.save(sec/(tag+'_gray.png'))
        mask=np.asarray(x)[:,:,3]>=128;yy,xx=np.where(mask);h=yy.max()-yy.min()+1
        sections=[]
        for u in (.20,.46,.66,.84,.96):
            cols=np.nonzero(mask[round(yy.min()+u*(h-1))])[0]
            sections.append(round(float((cols[-1]-cols[0]+1)/h),4))
        notes['independent_tail_specimen']['panels'][tag]={'native_ink_box':box,'common_native_frame':frame,
              'widths_over_own_height_at_20_46_66_84_96pct':sections}
    sheet=Image.new('RGB',(238*5,260),(39,44,58));pen=ImageDraw.Draw(sheet)
    for i,(tag,im) in enumerate(tiles):
        sheet.paste(im.resize((238,238),Image.Resampling.LANCZOS),(i*238,0));pen.text((238*i+5,242),tag,fill='white')
    sheet.save(root/'contact.jpg',quality=93);(root/'viewbook.json').write_text(json.dumps(notes,indent=2)+'\n')
    return notes


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--anatomy-sheet',required=True,type=Path)
    p.add_argument('--design-sheet',type=Path);p.add_argument('--contact-shadow-from',type=Path,help='Paired intervention: preserve the existing registered panels and change only the attached ground shadow in a new directory.');p.add_argument('--out',required=True,type=Path)
    p.add_argument('--size',type=int,default=None);p.add_argument('--isolated-tail',action='store_true',help='Calibrate the Chibi three independent external specimen panels instead of the standing body.')
    a=p.parse_args()
    a.size=a.size or (1024 if a.isolated_tail else 512)
    if a.isolated_tail and a.contact_shadow_from:p.error('The standing ground comparison and independent specimen are different experiments.')
    if a.isolated_tail:isolate_chibi_tail(a)
    elif a.contact_shadow_from:separate_ground(a)
    else:
        if not a.design_sheet:p.error('--design-sheet is required to calibrate the original pair.')
        run(a)
