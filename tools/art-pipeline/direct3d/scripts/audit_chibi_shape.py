"""Compare Chibi drawn and rendered views at common stature and take real XZ cuts through the lower mesh."""
from pathlib import Path
import argparse
import ctypes
import subprocess
import tempfile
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


def normalized_iou(a,b):
    """Visible stature and upper-head-axis registration. No fit to the mask being scored."""
    def mask(im):
        p,top,h,cx=corners(im)
        x=(cx+(np.arange(512)+.5-256)*1.3*h/512).astype(int)
        y=(top+(np.arange(512)+.5)*h/512).astype(int)
        good=(x>=0)&(x<p.shape[1])
        out=np.zeros((512,512),dtype=bool);out[:,good]=p[np.ix_(y,x[good])];return out
    p,q=mask(a),mask(b)
    return round(float(np.logical_and(p,q).sum()/np.logical_or(p,q).sum()),4)

def near_floor_bounds(v,band=.03):
    # A bound on existing geometry, not an inferred segmentation or width of either fluke.
    y0=float(v[:,1].min());h=float(v[:,1].max()-y0);low=v[v[:,1]<=y0+band*h]
    return {'bottom_height_fraction':band,'width_over_H':round(float(np.ptp(low[:,0])/h),4),
            'depth_over_H':round(float(np.ptp(low[:,2])/h),4)}

def floor_bands(vertices,faces,fn,n=640):
    """Area in XZ with actual mesh hitting the lowest 1/2/3/5% of height. Dark paint is irrelevant."""
    from scipy import ndimage as nd
    lo=vertices.min(0);hi=vertices.max(0);mid=(lo+hi)*.5;H=float(hi[1]-lo[1])
    if H<=0:raise ValueError('Empty stature')
    scale=.92*n/max(float((hi-lo).max())/H,1.)
    pos=np.ascontiguousarray(np.stack([n/2+(vertices[:,0]-mid[0])*scale/H,
         n/2-(vertices[:,2]-mid[2])*scale/H,(vertices[:,1]-lo[1])/H],axis=1),dtype='f4')
    ff=np.ascontiguousarray(faces,dtype='i4');rgb=np.zeros((len(pos),3),'f4')
    mx=np.full((n,n),-np.inf,'f4');mn=-mx.copy();mc=np.zeros((n,n,3),'f4');lc=mc.copy()
    fn(n,len(ff),*[x.ctypes.data for x in (pos,ff,rgb,mx,mn,mc,lc)])
    # No fill, smoothing, per-component deletion or closing. Report pixel connectivity separately.
    rows=[];panels=[]
    for u in (.01,.02,.03,.05):
        m=mn<=u;lab,k=nd.label(m,structure=np.ones((3,3),int));sizes=sorted(np.bincount(lab.ravel())[1:],reverse=True)
        a=m.sum()/scale**2
        rows.append({'height_fraction':u,'projected_area_H2':round(float(a),5),'largest_connected_fraction':round(float(sizes[0]/m.sum()),4) if sizes else 0.,
                     'components_over_0p002_H2':sum(int(q/scale**2>.002) for q in sizes)})
        img=np.zeros((n,n,3),'uint8')+np.array([43,48,62],dtype='uint8')
        img[m]=[170,220,232];panels.append(Image.fromarray(img))
    return rows,panels

def floor_pair(meshes,labels,dst):
    with tempfile.TemporaryDirectory() as td:
        lib=Path(td)/'lib-floor.so';src=Path(__file__).resolve().parent/'mesh_depth_envelope.cpp'
        subprocess.run(['c++','-std=c++17','-O3','-shared','-fPIC',str(src),'-o',str(lib)],check=True)
        handle=ctypes.CDLL(str(lib));fn=handle.envelope;fn.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*7;fn.restype=None
        studies={}
        board=Image.new('RGB',(88+4*147,35+len(meshes)*145),(37,40,51));dr=ImageDraw.Draw(board)
        for j,u in enumerate([1,2,3,5]):dr.text((94+147*j,12),f'Lowest {u}% / H',fill='white')
        for idx,(key,mesh) in enumerate(meshes):
            v,f,_,_=arrays(mesh);rows,imgs=floor_bands(v,f,fn);studies[key]=rows
            dr.multiline_text((3,48+145*idx),labels[idx],fill='white',spacing=4)
            for j,im in enumerate(imgs):
                im.thumbnail((145,143),Image.Resampling.LANCZOS);board.paste(im,(88+147*j,34+idx*145))
        board.save(dst,quality=95)
        return studies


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


def asset_structure(path):
    import struct
    with path.open("rb") as fp:
        magic,version,_=struct.unpack('<4sII',fp.read(12));n,k=struct.unpack('<I4s',fp.read(8))
        if magic!=b'glTF' or version!=2 or k!=b'JSON':raise ValueError('Need a binary glTF 2.0 scene.')
        g=json.loads(fp.read(n))
    groups=[p for mesh in g['meshes'] for p in mesh['primitives']]
    return {'geometry_nodes':sum('mesh' in a for a in g['nodes']),'primitives':len(groups),
            'materials':len(g.get('materials',[])),'skins':len(g.get('skins',[])),'animations':len(g.get('animations',[])),
            'morph_targets':sum(len(p.get('targets',[])) for p in groups),
            'attributes':list(dict.fromkeys(a for p in groups for a in p['attributes']))}


def selected_lower_surfaces(vertices, faces):
    """Exact transverse cuts; only credit a uniquely paired, simple closed far-posterior surface."""
    from measure_chibi_leaf_prior import sections, simple
    v=vertices;lo,hi=v.min(0),v.max(0);H=float(hi[1]-lo[1])
    if not H>0:raise ValueError("Missing body height")
    y=(v[:,1]-lo[1])/H;low=v[y<=.15];xmin=float(low[:,0].min());xmax=float(low[:,0].max())
    cx=(xmin+xmax)*.5;wx=(xmax-xmin)*.5
    # This cannot invent a closed contour: triangles are retained if any vertex can enter the volume of interest.
    ff=[]
    for i in range(0,len(faces),160000):
        batch=faces[i:i+160000];keep=np.min(y[batch],axis=1)<.23
        if keep.any():ff.append(batch[keep])
    ff=np.concatenate(ff);rows=[]
    def zhits(segments,z):
        s=segments.reshape(-1,2,3);a=s[:,0];b=s[:,1];cross=(a[:,2]>z)!=(b[:,2]>z)
        a=a[cross];b=b[cross];at=a[:,1]+(z-a[:,2])/(b[:,2]-a[:,2])*(b[:,1]-a[:,1])
        a=np.sort((at-lo[1])/H);a=a[(a>=-.0001)&(a<.22)]
        return a[np.r_[True,np.diff(a)>1e-6]] if len(a) else a
    for sign in [-1,1]:
        for part in [.68,.83]:
            x=cx+sign*part*wx
            raw=sections(v,ff,np.array((x,lo[1],lo[2])),np.array((1.,0.,0.)),H)
            possible=[]
            for c in raw:
                q=c['q']
                if (q[:,1].max()-lo[1])/H<.22 and np.ptp(q[:,2])/H>=.025:
                    possible.append(c)
            row={'side':'x_minus' if sign==-1 else 'x_plus','lateral_fraction_of_half_lower_width':part,
                 'n_lower_candidate_contours':len(possible),'paired_vertical_depth_over_H':None}
            rows.append(row)
            if not possible:
                row['reason']='no substantial isolated lower-Z contour';continue
            rear=min(float(c['q'][:,2].min()) for c in possible)
            candidates=[c for c in possible if float(c['q'][:,2].min())<=rear+.008*H]
            row['rearmost_contours']=len(candidates)
            if len(candidates)!=1:
                row['reason']='multiple rearmost surfaces';continue
            c=candidates[0];q=c['q'];w=float(np.ptp(q[:,2]));z0=float(q[:,2].min())
            row.update(index_closed=bool(c['closed']),bad_edge_degrees=int(c['bad_degrees']),posterior_chord_over_H=round(w/H,5))
            if not c['closed'] or not simple(q[:,[2,1]]/H):
                row['reason']='open, branched or self-crossing posterior surface';continue
            seg=np.concatenate([t['seg'] for t in raw])
            samples=[]
            for f in (.25,.50,.75):
                z=z0+f*w;own=zhits(c['seg'],z);allhits=zhits(seg,z)
                paired=len(own)==2 and len(allhits)==2 and np.allclose(own,allhits,rtol=0,atol=2e-6)
                samples.append({'zc':f,'n_surface_hits_below_0p22H':len(allhits),'depth_over_H':round(float(np.ptp(own)),5) if paired else None})
            row['rays']=samples
            if all(s['depth_over_H'] is not None for s in samples):row['paired_vertical_depth_over_H']=float(np.median([s['depth_over_H'] for s in samples]))
            else:row['reason']='ambiguous surfaces along at least one chord ray'
    return {'criterion':'Indexed original mesh, transverse cuts at ±68/83% of the half-width of the lowest 15% of stature; posterior means −Z. Unique rearmost contour (>0.025H chord, entire contour lower than 0.22H), simple closed cycle, three vertical rays each with exactly two physical surfaces and no interfering lower geometry. These are exposed posterior blade-region proxies, not anatomy landmarks or softness. No rings/ambiguous rings remain null.',
            'full_lower_15pct_width_over_H':round(2*wx/H,5),'stations':rows}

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
    p.add_argument('--out',type=Path,required=True);p.add_argument('--shadow-contrast',action='store_true');p.add_argument('--current-vs-legacy',action='store_true');a=p.parse_args();d=a.out;d.mkdir(parents=True,exist_ok=True)
    if a.current_vs_legacy and a.shadow_contrast:p.error('Source replacement and a matte-only counterfactual are different comparisons.')
    ims=[[Image.open(a.views/(t+'.png')).convert('RGBA') for t,_ in CAMERAS]]
    full={};geo={};sections=[];keys=['illustrated','separated'] if a.shadow_contrast else ['single','multi']
    if a.current_vs_legacy:keys=['legacy','current']
    for k,dir_,mesh in [(keys[0],a.single_review,a.single_mesh),(keys[1],a.multi_review,a.multi_mesh)]:
        ims.append([Image.open(dir_/'colour'/f'az{az:03}.png').convert('RGBA') for _,az in CAMERAS])
        geo[k],sec=cuts(mesh);sections.append((k,sec))
    for key,row in zip(['art',*keys],ims):full[key]={name:profile(im) for (name,_),im in zip(CAMERAS,row)}
    cols=['front / input','front 3/4 / other sheet','side / input','rear 3/4 / other sheet','back / input']
    rows=['Drawn Chibi','Front-only\nactual mesh','Three views\nactual mesh']
    if a.shadow_contrast:rows=['Drawn Chibi','Original matte\nthree views','Separated\nthree views']
    if a.current_vs_legacy:
        cols=['front / input','front 3/4 / held out','side / input','rear 3/4 / held out','back / input']
        rows=['Owner 4K','Legacy art\nactual mesh','Current 4K\nactual mesh']
    for fname,kind in [('matched-turnaround','full'),('head-and-fin','face'),('caudal-and-clothing','tail')]:
        grid(d/(fname+'.jpg'),ims,rows,CAMERAS,cols,kind)
    tilt=[[Image.open(ds/'under'/f'az{az:03}.png').convert('RGBA') for az in (90,135,180,225,270)] for ds in (a.single_review,a.multi_review)]
    grid(d/'under-caudal-clay.jpg',tilt,rows[1:],[],['side low','rear 3/4 low','rear low','other rear 3/4','opposite side low'],'tail')
    cutsheet(d/'physical-cuts.jpg',sections)
    viewmeta=json.loads((a.views/'viewbook.json').read_text())
    out={'condition_views':['front','left','back'],'only_diffusion_change':'one source camera versus three, no new generated views',
         'approximate_holdout_views_from_separate_drawing':['front_three_quarter','rear_three_quarter'],
         'metrics_note':'Each independently drawn pose is aligned by visible crown-to-floor height for comparison. Band/section widths include whatever clothes, hair, shoes and tail cross the row or physical plane; these are not isolated fluke thickness.',
         'silhouette_by_view':full,'geometry':geo,'independent_drawn_tail_reference':viewmeta.get('independent_tail_specimen'),
         'artifacts':['matched-turnaround.jpg','head-and-fin.jpg','caudal-and-clothing.jpg','under-caudal-clay.jpg','physical-cuts.jpg']}
    if a.shadow_contrast:
        out['only_diffusion_change']='Contact-shadow RGB/alpha separation in the same three registered input views.'
        out['geometry_floor_definition']='Area in unit-stature XZ columns with any actual triangle surface inside the lowest 1/2/3/5% of Y. Pixel-centre raster at 640; no silhouette fill. Components use 8-connectivity and an explicit 0.002H² reporting threshold. Bounds or connected shadows are not anatomical labels.'
        out['floor_footprint']=floor_pair(list(zip(keys,[a.single_mesh,a.multi_mesh])),rows[1:],d/'ground-footprint.jpg')
        out['artifacts'].append('ground-footprint.jpg')
    if a.current_vs_legacy:
        out.pop('only_diffusion_change');out.pop('independent_drawn_tail_reference');out.pop('approximate_holdout_views_from_separate_drawing')
        out['art_set']=viewmeta['set_id'];out['held_out_panels']=['front_three_quarter','rear_three_quarter']
        out['comparison']='Same frozen graph, newer owner character design and new source mattes/camera registration together. Historical silhouette delta is descriptive; not an isolated treatment effect.'
        out['silhouette_iou_stature_head_aligned']={name:{cam:normalized_iou(ims[0][i],ims[row][i]) for i,(cam,_) in enumerate(CAMERAS)} for row,name in [(1,'legacy'),(2,'current')]}
        out['floor_footprint']=floor_pair(list(zip(keys,[a.single_mesh,a.multi_mesh])),rows[1:],d/'ground-footprint.jpg')
        out['artifacts'].append('ground-footprint.jpg')
        out['asset_structure']=asset_structure(a.multi_mesh)
        out['exposed_distal_geometry']={}
        for key,file in zip(keys,(a.single_mesh,a.multi_mesh)):
            v,f,_,_=arrays(file);out['exposed_distal_geometry'][key]=selected_lower_surfaces(v,f)
    receipt='current-art-receipt.json' if a.current_vs_legacy else ('chibi-shadow-receipt.json' if a.shadow_contrast else 'chibi-shape-receipt.json')
    (d/receipt).write_text(json.dumps(out,indent=2)+'\n')
    print('art / control / revised side spans, including tail:',[full[k]['left']['whole_width_over_H'] for k in ('art',*keys)])
    print('art / control / revised rear lower silhouette:',[full[k]['back']['median_band_width_over_H']['lower_tail_and_shoes'] for k in ('art',*keys)])
    for k,v in geo.items():print(k,v['vertices'],v['triangles'],v['glb_bytes'],v['cuts_XZ'])


if __name__=='__main__':main()
