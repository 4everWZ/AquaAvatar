"""Compare Chibi drawn and rendered views at common stature and take real XZ cuts through the lower mesh."""
from pathlib import Path
import argparse
import json
import numpy as np
from PIL import Image, ImageDraw
from read_glb import arrays

CAMERAS=[('front',0),('front_three_quarter',45),('left',90),('rear_three_quarter',135),('back',180)]
STATIONS=(.72,.82,.9,.96)


def corners(im):
    p=np.asarray(im.convert('RGBA'))[:,:,3]>127;y,x=np.where(p)
    bot,top=int(y.max()),int(y.min());h=bot-top+1
    # Origin uses middle of upper-head spans, not where any tail shape happens to extend.
    selectors=np.arange(top+round(.23*h),top+round(.35*h))
    med=lambda q:float(np.median(q))
    centers=[(np.flatnonzero(p[k])[0]+np.flatnonzero(p[k])[-1])*.5 for k in selectors if p[k].any()]
    cx=med(centers);return p,top,h,cx


def profile(im):
    m,top,h,cx=corners(im)
    def span_at(row):
        xx=np.flatnonzero(m[row]);return (xx[-1]-xx[0]+1)/h if len(xx) else 0.
    spans={}
    for name,s,e in [('head_and_ears',.25,.4),('skirt_region',.65,.8),('lower_tail_and_shoes',.86,.98)]:
        spans[name]=round(float(np.median([span_at(k) for k in range(top+round(s*(h-1)),top+round(e*(h-1))+1)])),4)
    xs=np.where(m)[1]
    return {'silhouette_height_px':h,'whole_width_over_H':round(float((xs.max()-xs.min()+1)/h),4),
            'median_band_width_over_H':spans,'cut_widths_over_H':[
                 round(float(span_at(top+round(u*(h-1)))),4) for u in STATIONS]}


def normalized_tile(im,tag,w=170):
    rgba=im.convert('RGBA');_,top,h,cx=corners(rgba)
    if tag=='full':x0,x1,y0,y1=-.58,.58,-.045,1.04
    elif tag=='face':x0,x1,y0,y1=-.40,.40,-.015,.56
    else:x0,x1,y0,y1=-.50,.50,.58,1.04
    crop=rgba.crop((round(cx+x0*h),round(top+y0*h),round(cx+x1*h),round(top+y1*h)))
    bg=Image.new('RGB',crop.size,(123,125,132));bg.paste(crop,mask=crop.getchannel('A'))
    return bg.resize((w,round((y1-y0)/(x1-x0)*w)),Image.Resampling.LANCZOS)


def grid(dst,imgs,labels,tags,names,kind):
    w=180;tile=normalized_tile(imgs[0][0],kind,w);H=tile.height
    out=Image.new('RGB',(122+w*len(names),47+(H+8)*len(imgs)),(32,36,49));pen=ImageDraw.Draw(out)
    for j,name in enumerate(names):pen.text((125+j*w,20),name,fill='white')
    for i,row in enumerate(imgs):
        y=45+i*(H+8);pen.multiline_text((5,y+10),labels[i],fill='white',spacing=4)
        for j,im in enumerate(row):out.paste(normalized_tile(im,kind,w),(122+j*w,y))
    out.save(dst,quality=94)


def near_floor_bounds(v,band=.03):
    # A bound on existing geometry, not an inferred segmentation or width of either fluke.
    y0=float(v[:,1].min());h=float(v[:,1].max()-y0);low=v[v[:,1]<=y0+band*h]
    return {'bottom_height_fraction':band,'width_over_H':round(float(np.ptp(low[:,0])/h),4),
            'depth_over_H':round(float(np.ptp(low[:,2])/h),4)}

def cuts(path):
    v,f,c,_=arrays(path);lo,hi=v.min(0),v.max(0);height=float(hi[1]-lo[1]);origin=(lo+hi)*.5
    lines=[[] for _ in STATIONS]
    for start in range(0,len(f),170000):
        tri=f[start:start+170000];ys=v[:,1][tri]
        ymn,ymx=ys.min(1),ys.max(1)
        for j,u in enumerate(STATIONS):
            level=hi[1]-u*height;take=(ymn<=level)&(ymx>level)
            if not take.any(): continue
            t=np.array(v[tri[take]],dtype='f8');r=np.zeros((len(t),2,2));num=np.zeros(len(t),int)
            for aa,bb in [(0,1),(1,2),(2,0)]:
                a,b=t[:,aa],t[:,bb];ids=np.flatnonzero((a[:,1]<=level)!=(b[:,1]<=level))
                frac=(level-a[ids,1])/(b[ids,1]-a[ids,1]);q=a[ids]+frac[:,None]*(b[ids]-a[ids])
                r[ids,num[ids]]=q[:,[0,2]];num[ids]+=1
            lines[j].append((r[num==2]-origin[[0,2]])/height)
    output=[np.concatenate(j) for j in lines]
    summary=[]
    for u,seg in zip(STATIONS,output):
        bounds=seg.max((0,1))-seg.min((0,1))
        summary.append({'u_from_crown':u,'cut_width_over_H':round(float(bounds[0]),4),
                        'cut_depth_over_H':round(float(bounds[1]),4),'actual_line_segments':len(seg)})
    return {'vertices':len(v),'triangles':len(f),'glb_bytes':path.stat().st_size,
            'xyz_extents_over_H':np.round((hi-lo)/height,4).tolist(),'cuts_XZ':summary,'near_floor_vertex_bounds':near_floor_bounds(v)},output


def cutsheet(dst,series):
    w=198;top=44;out=Image.new('RGB',(90+len(STATIONS)*w,top+len(series)*(w+8)),(34,37,46));pen=ImageDraw.Draw(out)
    for j,u in enumerate(STATIONS):pen.text((96+j*w,15),f'{int(round(100*u))}% down from crown',fill='white')
    for i,(name,set_) in enumerate(series):
        y=top+i*(w+8);pen.text((4,y+14),name,fill='white')
        for j,seg in enumerate(set_):
            tile=Image.new('RGB',(w,w),(57,61,73));dr=ImageDraw.Draw(tile);sc=200.
            for k in np.arange(-.4,.41,.1):
                n=w/2+k*sc;dr.line((n,0,n,w),fill='#454b56');dr.line((0,n,w,n),fill='#454b56')
            for s in seg:
                pt=np.column_stack([w/2+sc*s[:,0],w/2-sc*s[:,1]])
                dr.line(tuple(pt.ravel()),fill=(180,217,228),width=1)
            out.paste(tile,(90+j*w,y))
    out.save(dst,quality=93)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--views',type=Path,required=True)
    for s in ('single','multi'):
        p.add_argument('--'+s+'-mesh',required=True,type=Path);p.add_argument('--'+s+'-review',required=True,type=Path)
    p.add_argument('--out',type=Path,required=True);a=p.parse_args();d=a.out;d.mkdir(parents=True,exist_ok=True)
    ims=[[Image.open(a.views/(t+'.png')).convert('RGBA') for t,_ in CAMERAS]]
    full={};geo={};sections=[]
    for k,dir_,mesh in [('single',a.single_review,a.single_mesh),('multi',a.multi_review,a.multi_mesh)]:
        ims.append([Image.open(dir_/'colour'/f'az{az:03}.png').convert('RGBA') for _,az in CAMERAS])
        geo[k],sec=cuts(mesh);sections.append((k,sec))
    for key,row in zip(['art','single','multi'],ims):full[key]={name:profile(im) for (name,_),im in zip(CAMERAS,row)}
    cols=['front / input','front 3/4 / other sheet','side / input','rear 3/4 / other sheet','back / input']
    rows=['Drawn Chibi','Front-only\nactual mesh','Three views\nactual mesh']
    for fname,kind in [('matched-turnaround','full'),('head-and-fin','face'),('caudal-and-clothing','tail')]:
        grid(d/(fname+'.jpg'),ims,rows,CAMERAS,cols,kind)
    tilt=[[Image.open(ds/'under'/f'az{az:03}.png').convert('RGBA') for az in (90,135,180,225,270)] for ds in (a.single_review,a.multi_review)]
    grid(d/'under-caudal-clay.jpg',tilt,rows[1:],[],['side low','rear 3/4 low','rear low','other rear 3/4','opposite side low'],'tail')
    cutsheet(d/'physical-cuts.jpg',sections)
    viewmeta=json.loads((a.views/'viewbook.json').read_text())
    out={'condition_views':['front','left','back'],'only_diffusion_change':'one source camera versus three, no new generated views',
         'approximate_holdout_views_from_separate_drawing':['front_three_quarter','rear_three_quarter'],
         'metrics_note':'Each independently drawn pose is aligned by visible crown-to-floor height for comparison. Band/section widths include whatever clothes, hair, shoes and tail cross the row or physical plane; these are not isolated fluke thickness.',
         'silhouette_by_view':full,'geometry':geo,'independent_drawn_tail_reference':viewmeta['independent_tail_specimen'],
         'artifacts':['matched-turnaround.jpg','head-and-fin.jpg','caudal-and-clothing.jpg','under-caudal-clay.jpg','physical-cuts.jpg']}
    (d/'chibi-shape-receipt.json').write_text(json.dumps(out,indent=2)+'\n')
    print('art / single / multi side spans, including tail:',[full[k]['left']['whole_width_over_H'] for k in ('art','single','multi')])
    print('art / single / multi rear lower silhouette:',[full[k]['back']['median_band_width_over_H']['lower_tail_and_shoes'] for k in ('art','single','multi')])
    for k,v in geo.items():print(k,v['vertices'],v['triangles'],v['glb_bytes'],v['cuts_XZ'])


if __name__=='__main__':main()
