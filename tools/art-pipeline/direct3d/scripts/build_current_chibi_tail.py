"""Closed current Chibi tail from registered owner-art observations. CPU local blockout, independent of the body."""
import argparse,json,subprocess,sys
from pathlib import Path
import numpy as np
from scipy import ndimage as nd
from scipy.interpolate import PchipInterpolator
from PIL import Image,ImageDraw
from local_paths import WORK
from write_colored_glb import write
from read_glb import normals
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'harness'))
from art_sources import resolve_pack,current_spec,panel_record,native_box,check_current_book,supplementary_review
from ref_calibration import SHEET_PANEL_SPECS

# Fractions of the registered skeleton-side panel. Visible front/rear tissue edges and dashed centre-of-spine.
# Above the leg the attachment is obscured; those rows guide the hidden cap only. At the distal rows
# the side silhouette contains the two overlapping leaves; it is a bound, never two separate depths.
SIDE=np.array([
 [.20,.303,.484,.422],[.30,.307,.546,.473],[.40,.333,.574,.501],[.50,.370,.601,.520],
 [.60,.386,.614,.545],[.66,.399,.638,.568],[.70,.414,.684,.593],[.735,.429,.835,.622],
 [.765,.442,.889,.651],[.805,.465,.927,.700],[.840,.492,.921,.757],
 [.880,.535,.907,.785],[.918,.604,.926,.803],[.950,.683,.930,.798],[.975,.700,.824,.785]])
def sm(x):x=np.clip(x,0,1);return x*x*(3-2*x)
def lin(v):v=np.clip(v,0,1);return np.where(v<=.04045,v/12.92,((v+.055)/1.055)**2.4)
def rgb_sample(a,x,y,r=3):
    h,w=a.shape[:2];x=round(x*w);y=round(y*h)
    return np.median(a[max(0,y-r):min(h,y+r+1),max(0,x-r):min(w,x+r+1)],axis=(0,1))/255
def panel(im,key,pad=0):
    b=list(native_box(im.size,panel_record('chibi','structure',key)))
    b[3]=min(im.height,b[3]+round(pad*im.height));return np.asarray(im.crop(b).convert('RGB'))
def core(a):
    z=a.astype('i2');r,g,b=z.transpose(2,0,1);return ((b-r>34)&(b>75)) | ((b-r>19)&(g>r+2)&(b>150))
def component(a,xy):
    c,n=nd.label(a,np.ones((3,3),bool));k=c[round(xy[1]*len(a)),round(xy[0]*a.shape[1])]
    if not k:raise ValueError('Named reference marker missed the tail; inspect source before fitting.')
    return nd.binary_fill_holes(c==k)
def tail_mask(a,keep_painted_shadow=False):
    h,w=a.shape[:2];xx=np.arange(w)[None,:]/w;yy=np.arange(h)[:,None]/h
    broad=np.interp(yy,[0,.125,.17,.25,.43,.55,.69,.80,1],[.08,.07,.12,.17,.19,.17,.15,.49,.49])
    # Restrict obvious cuff, leg and shoe regions without drawing a new anatomical outline.
    allowed=(abs(xx-.5)<broad)&(yy>.128)
    s=component(nd.binary_closing(core(a)&allowed,iterations=1),(.50,.41))
    # The pale ground reflection touches the ink at each tip. The last dark-blue rim is
    # the actual foreground boundary; filling the entire connected shadow closes the real cleft.
    rgb=a.astype('i2');r,g,b=rgb.transpose(2,0,1)
    ink=(r+g+b<385)&(yy>.735)&(yy<.998)
    iy=np.arange(h)[:,None];last=nd.median_filter(np.max(np.where(ink,iy,-1),axis=0),size=3)
    if not keep_painted_shadow:
        s &= (last[None,:]<0)|(iy<=last[None,:]+1)
        s=nd.binary_opening(s,iterations=max(1,round(w*.004)))
    rr,cc=np.where(s)
    if min(cc)<=0 or min(rr)<=0 or max(cc)>=w-1 or max(rr)>=h-1:raise ValueError('Tail contour touches a crop boundary.')
    return s
def arcloop(mask,spacing,sigma):
    import contourpy
    polys=contourpy.contour_generator(z=mask.astype(float)).lines(.5);out=[]
    for p in polys:
        if len(p)<8 or not np.allclose(p[0],p[-1]):continue
        p=p[:-1];area=.5*abs(np.sum(p[:,0]*np.roll(p[:,1],-1)-p[:,1]*np.roll(p[:,0],-1)))
        if area<spacing**2*2:continue
        q=nd.gaussian_filter1d(p,sigma,axis=0,mode='wrap')
        n=np.linalg.norm(np.diff(np.vstack([q,q[:1]]),axis=0),axis=1);cs=np.r_[0,np.cumsum(n)]
        ts=np.arange(max(8,round(cs[-1]/spacing)))*cs[-1]/max(8,round(cs[-1]/spacing))
        pts=np.column_stack([np.interp(ts,cs,np.r_[q[:,i],q[0,i]]) for i in (0,1)])
        out.append(pts)
    return out
def layout(mask,out):
    y,x=np.where(mask);W=np.ptp(x);d=nd.distance_transform_edt(mask);outer=max(arcloop(mask,W*.011,1.7),key=len)
    pts=list(outer);edges=[]
    def loop(q):
        n=len(pts);pts.extend(q);edges.extend((n+i,n+(i+1)%len(q)) for i in range(len(q)))
    # Actual planar rims at increasing inward distances; half-depth vanishes at a shared outer edge.
    for k in (.005,.014,.03,.061,.105):
        for q in arcloop(d>W*k,W*.014,1.2):loop(q)
    xy=np.array(pts);known=np.zeros(mask.shape,'u1');ii=np.rint(xy).astype(int);known[ii[:,1],ii[:,0]]=1
    free=nd.distance_transform_edt(~known.astype(bool));step=W*.018
    for j,yy in enumerate(np.arange(y.min()+step/2,y.max(),step*.866)):
        for xx in np.arange(x.min()+step*(.45+(j%2)*.5),x.max(),step):
            h,k=round(yy),round(xx)
            if d[h,k]>W*.014 and free[h,k]>step*.38:pts.append((xx,yy))
    np.savez(out/'layout.npz',coords=np.asarray(pts),edges=np.asarray(edges,'i4'),outerids=np.arange(len(outer),dtype='i4'))
def fields(y,syheight):
    # Both sources use the same vertical root-to-floor interval (the hidden upper cap is declared).
    yy=.20+np.clip(y,0,1)*.775
    curves=[PchipInterpolator(SIDE[:,0],SIDE[:,i])(yy) for i in (1,2,3)]
    return [v*syheight for v in curves]
def colour_picks(supp):
    pal=np.array([rgb_sample(supp,.77,x) for x in [.67,.71,.753,.787,.812,.83]])
    # In the original rim the lightest tissue is coloured; sample panels, never white paper.
    if np.min(pal[:,2])<.60 or max(pal[:-1,0])>.93:raise ValueError('Approved underside pigment samples miss the coloured leaf.')
    return pal
def split_boundary_chords(xy,ft):
    # A two-sided shell sharing its outer vertex loop must not share an *interior* planar
    # edge between two loop vertices. Give each such edge an inner midpoint, shared only within
    # one side; keep the same true outline and a conforming neighbour on both sides of the cut.
    edges=np.sort(np.vstack((ft[:,[0,1]],ft[:,[1,2]],ft[:,[2,0]])),axis=1)
    edge,count=np.unique(edges,axis=0,return_counts=True);border=np.unique(edge[count==1])
    bad=edge[(count==2)&np.isin(edge,border).all(1)]
    if not len(bad):return xy,ft
    pts=xy.tolist();mid={}
    for a,b in bad:mid[(a,b)]=len(pts);pts.append(((xy[a]+xy[b])/2).tolist())
    ff=[]
    for tri in ft:
        ring=[]
        for a,b in zip(tri,np.roll(tri,-1)):
            ring.append(int(a));k=(min(a,b),max(a,b))
            if k in mid:ring.append(mid[k])
        if len(ring)==3:ff.append(tuple(tri));continue
        ix=len(pts);pts.append(xy[tri].mean(0).tolist())
        ff.extend((ix,z,z1) for z,z1 in zip(ring,ring[1:]+ring[:1]))
    return np.array(pts),np.array(ff,'i4')

def exact_chord_coordinate(point,rim_a,rim_b):
    """Normalized height inside the containing polygon interval at this X, excluding separate shaft/leaf intervals."""
    x,y=point
    crosses=(rim_a[:,0]>x)!=(rim_b[:,0]>x)
    a,b=rim_a[crosses],rim_b[crosses]
    ys=np.sort(a[:,1]+(x-a[:,0])*(b[:,1]-a[:,1])/(b[:,0]-a[:,0]))
    if len(ys)%2:raise ValueError('Odd crossings in true outer rim.')
    for top,bottom in ys.reshape(-1,2):
        if top<y<bottom:return (y-top)/(bottom-top)
    raise ValueError('Interior vertex misses true outer-rim interval.')

def shell(a,mask,side,cs,supp,cdt,rounded=True):
    xy,ft=split_boundary_chords(cdt['xy'],cdt['faces']);xs,ys=xy.T;ry,rx=np.where(mask);W=float(np.ptp(rx));height=float(np.ptp(ry)); cx=(rx.min()+rx.max())/2
    h=(ys-ry.min())/height;xl=-(xs-cx)/W;frac=np.minimum(1,2*np.abs(xl));d=nd.distance_transform_edt(mask)
    ds=nd.map_coordinates(d,[ys,xs],order=1,mode='nearest')
    edges=np.vstack([ft[:,[0,1]],ft[:,[1,2]],ft[:,[2,0]]]);u,cnt=np.unique(np.sort(edges,axis=1),axis=0,return_counts=True)
    if np.any(cnt>2):raise ValueError('Bad planar topology.')
    actual_boundary=u[cnt==1];bd=np.unique(actual_boundary);inter=np.ones(len(xy),bool);inter[bd]=False
    # Native antialiased ink is sampled on a pixel grid; exact CDT edge distances keep
    # subpixel near-rim triangles positive and the common seam exactly zero.
    near=np.flatnonzero(ds<5.0);u0,u1=xy[actual_boundary[:,0]],xy[actual_boundary[:,1]];du=u1-u0
    for j in range(0,len(near),160):
        ii=near[j:j+160];dp=xy[ii,None,:]-u0
        t=np.clip((dp*du).sum(2)/np.maximum(1e-14,(du*du).sum(1)),0,1)
        ds[ii]=np.linalg.norm(dp-du*t[:,:,None],axis=2).min(1)
    ds[bd]=0
    # Upper outline is rounded about the shaft centre. Each blade instead rounds across its own
    # narrow leading/trailing borders; its rim is one shared loop (no straight slab connecting sheets).
    rowr=np.maximum(1,nd.gaussian_filter1d(d.max(1),2.0));colr=np.maximum(1,nd.gaussian_filter1d(d.max(0),2.0))
    v1=np.interp(ys,np.arange(len(rowr)),rowr);v2=np.interp(xs,np.arange(len(colr)),colr)
    wing=sm((h-.60)/.21)*sm((frac-.08)/.36)
    radius=np.maximum(.019*W,(1-wing)*v1+wing*v2)
    q=np.clip(ds/radius,0,1);bulge=np.sqrt(np.maximum(0,2*q-q*q));bulge[bd]=0
    sidewidth=height/W*side.shape[1]/(.775*side.shape[0])
    f,b,spine=fields(h,sidewidth);f0,b0,_=fields(np.array([0]),sidewidth)
    base=float((f0[0]+b0[0])/2);r=(b-f)/2
    # Slender outer tips sweep backward; leave positive gap at the actual fork.
    offset=r*.48*wing*frac;zcentre=(f+b)*.5+offset-base
    # Radius at lateral tips tapers instead of creating square ends. Mid-shaft uses the measured side range.
    half=r*bulge*(1-wing*.30*frac**2);zfront=-zcentre+half;zback=-zcentre-half
    # The separate rear image constrains each blade's vertical thickness. Follow its own
    # lowest connected interval, never the upper stalk/leg above a real gap at the same X.
    xt=np.clip(np.rint(xs).astype(int),0,mask.shape[1]-1)
    lower_top=np.zeros(mask.shape[1]);lower_end=np.zeros_like(lower_top)
    for ix in range(mask.shape[1]):
        true=np.flatnonzero(mask[:,ix])
        if not len(true):continue
        gaps=np.flatnonzero(np.diff(true)>1);first=true[gaps[-1]+1] if len(gaps) else true[0]
        lower_top[ix]=max(float(first),ry.min()+.675*height);lower_end[ix]=true[-1]
    ht=nd.gaussian_filter1d(lower_top,1.6);hb=nd.gaussian_filter1d(lower_end,1.6)
    local=np.clip((ys-ht[xt])/np.maximum(2,hb[xt]-ht[xt]),0,1)
    wing2=sm((frac-.095)/.35)*sm((h-.615)/.14)
    # A separate section-law hypothesis for the unmeasured A/P depth of each blade. Its
    # planform sweeps back and the chord tapers to each tip. The measured rear outline is unchanged.
    # This interpolation, unlike copying the side-profile envelope onto every X, does not
    # put both full fore and aft extents at every lateral station.
    exact_tip_ids=np.flatnonzero(inter&(frac>.90)&((ys<=ht[xt])|(ys>=hb[xt]))) if rounded else ()
    for j in exact_tip_ids:
        local[j]=exact_chord_coordinate(xy[j],u0,u1)
    if rounded:
        t=sm(frac);aft=(.665+.247*t)*sidewidth-base
        rch=(.174*sidewidth)*np.maximum(0,1-frac**2)**.65
        slope=.28*rch*(2*local-1)
        depth=rch*np.sqrt(np.clip(1-(2*local-1)**2,0,1))
        # A smooth common seam, including at subpixel mismatches in the sampled silhouette.
        soft=np.sqrt(np.clip(ds/(.012*W),0,1));depth*=soft;depth[bd]=0
        center=aft+slope
        zfront=(1-wing2)*zfront+wing2*(-center+depth);zback=(1-wing2)*zback+wing2*(-center-depth)
    # Units are neutral full transverse tail span W. +Y is up and -Z is rearward.
    py=(ry.max()-ys)/W;v0=np.stack((xl,py,zfront),1);v1=np.stack((xl,py,zback),1)
    n=len(xy);ind=np.arange(n);ind[inter]=np.arange(n,n+inter.sum());V=np.vstack([v0,v1[inter]])
    F=np.vstack((ft[:,[0,2,1]],ind[ft])).astype('i4')
    # Planar faces with two perimeter edges can produce an exactly coplanar seam-only triangle.
    volume=np.einsum('ij,ij->i',V[F[:,0]],np.cross(V[F[:,1]],V[F[:,2]])).sum()/6
    if volume<0:F=F[:,[0,2,1]]
    rgba=a/255.;safe=nd.binary_erosion(mask,iterations=max(2,round(W*.008)))
    near=tuple(nd.distance_transform_edt(~safe,return_distances=False,return_indices=True))
    pix=nd.gaussian_filter(rgba[near],(1.4,1.4,0));backpal=np.stack([nd.map_coordinates(pix[:,:,i],[ys,xs],order=1) for i in range(3)],1)
    hp=np.r_[h,h[inter]];fp=np.r_[frac,frac[inter]]
    bpal=np.vstack([backpal,backpal[inter]])
    # On each lateral column use the actual painted distal edge as the shape coordinate of the pale rim.
    xsidx=np.clip(np.rint(xs).astype(int),0,mask.shape[1]-1)
    top=np.argmax(mask,axis=0);bottom=mask.shape[0]-1-np.argmax(mask[::-1],axis=0)
    ridge=np.clip((ys-top[xsidx])/np.maximum(1,bottom[xsidx]-top[xsidx]),0,1);ridge=np.r_[ridge,ridge[inter]]
    pal=colour_picks(supp);hue=np.column_stack([np.interp(ridge,[0,.28,.53,.70,.85,1],pal[:,i]) for i in range(3)])
    dark=rgb_sample(supp,.46,.35);light=rgb_sample(supp,.35,.48)
    # Keep pale tissue off the centre cleft. The separate approved supplement guides pigment, not geometry.
    w=sm((fp-.025)/.38);hue=dark+(hue-dark)*w[:,None]
    shaft=np.tile(light,(len(V),1));blend=sm((hp-.59)/.23);vp=(1-blend[:,None])*shaft+blend[:,None]*hue
    nm=normals(V.astype('f4'),F);ut=np.linspace(0,1,20);_,_,sp=fields(ut,sidewidth);dy=-height/W
    slope=np.interp(hp,ut,np.gradient(sp,ut));dors=np.stack((np.zeros(len(V)),slope,np.full(len(V),dy)),1);dors/=np.linalg.norm(dors,axis=1)[:,None]
    dorsal=(nm*dors).sum(1);mix=sm((dorsal+.38)/.78)
    if rounded:
        k=np.r_[wing2,wing2[inter]];u=np.r_[local,local[inter]]
        # Pigment uses the anatomical upper/lower rim coordinate, so mesh normals on the curved
        # joint cannot paint an unrelated navy patch on a ventral leaf. Preserve the blue cleft.
        mix=(1-k)*mix+k*sm((.78-u)/.53)
        rim=sm((u-.06)/.91);rr=np.column_stack([np.interp(rim,[0,.28,.53,.70,.85,1],pal[:,i]) for i in range(3)])
        rr=dark+(rr-dark)*sm((fp-.035)/.35)[:,None];vp=(1-k[:,None])*vp+k[:,None]*rr
    col=lin(vp*(1-mix[:,None])+bpal*mix[:,None])
    meta={'lateral_span_native_px':W,'rear_root_to_floor_native_px':height,'side_visible_root_y_frac':.20,'side_bottom_y_frac':.975,
          'upper_and_mid_cross_section_original_aspect':cs,'underside_srgb_knots':np.rint(pal*255).astype(int).tolist(),
          'front_or_ventral_is_not_permanent_world_down':True,'clipped_lateral_interiors_resolved_with_true_rim':len(exact_tip_ids)}
    params={'plane_xy_px':xy,'rear_h':hp,'abs_lateral':fp,'side_width_in_W':sidewidth,'base_side':base,
            'rear_height_in_W':height/W,'rear_origin':np.array([cx,ry.max()]),'rear_width_px':W}
    return V.astype('f4'),F,col.astype('f4'),params,meta
def section_ratio(a):
    import contourpy
    dark=(np.min(a,2)<160)&(np.max(a,2)-np.min(a,2)>30)
    usable=[q for q in contourpy.contour_generator(z=np.pad(dark,1).astype(float)).lines(.5) if len(q)>8 and np.allclose(q[0],q[-1])]
    if not usable:raise ValueError('Missing structural cross section.')
    ring=max(usable,key=lambda q:abs(np.sum(q[:,0]*np.roll(q[:,1],-1)-q[:,1]*np.roll(q[:,0],-1))))
    return round(float(np.ptp(ring[:,1])/np.ptp(ring[:,0])),4)
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--pack',type=Path);p.add_argument('--views',type=Path,default=WORK/'calibration/current-chibi');p.add_argument('--blender',required=True);p.add_argument('--out',required=True,type=Path);p.add_argument('--geometry',choices=('rounded','side-envelope-control'),default='rounded');p.add_argument('--include-contact-shadow-control',action='store_true');args=p.parse_args()
    if not args.out.resolve().is_relative_to(WORK):raise ValueError('Write only within the private workspace.')
    check_current_book(args.views,'chibi-fullbody','front-left-back');root=resolve_pack(args.pack);out=args.out;out.mkdir(parents=True,exist_ok=True)
    expected=current_spec()[1]['chibi','structure'];file=root/SHEET_PANEL_SPECS['chibi']['structure']['file']
    im=Image.open(file);assert im.size==expected
    rear=panel(im,'bloomer_tail_in',.009);si=panel(im,'skeleton_side',.003);mask=tail_mask(rear,args.include_contact_shadow_control)
    cfg=supplementary_review('chibi',WORK)
    if len(cfg)!=1:raise ValueError('Need the explicitly registered approved Chibi underside.')
    sp=next(iter(cfg.values()))
    supp=np.array(Image.open(sp).convert('RGB'));cs={key:section_ratio(panel(im,key)) for key in ('cs_upper','cs_mid')}
    # Source/overlays for matched private audit, not upload or Git.
    Image.fromarray(rear).save(out/'rear-source.png');Image.fromarray(si).save(out/'side-source.png')
    Image.fromarray(mask.astype('u1')*255).save(out/'rear-ink-mask.png');Image.fromarray(panel(im,'fluke_planform')).save(out/'rear-detail-holdout.png')
    layout(mask,out)
    subprocess.run([args.blender,'--background','--factory-startup','--python-exit-code','1','--python',str(Path(__file__).with_name('tail_cdt_blender.py')),'--',str(out.resolve())],check=True)
    V,F,C,q,rec=shell(rear,mask,si,cs,supp,np.load(out/'cdt.npz'),args.geometry=='rounded')
    np.savez(out/'source-array.npz',positions=V,faces=F,colour=C,**q);write(out/'neutral.glb',V,F,C)
    rec['geometry']=args.geometry;rec['includes_painted_shadow_control']=args.include_contact_shadow_control;rec['art_set']=current_spec()[0];rec['scope']='One current local tail surface in units of its own transverse span. The upper cap is occluded. The leaves share a measured rear outline but their separate A/P offsets are one anatomical hypothesis.'
    (out/'construction.json').write_text(json.dumps(rec,indent=2)+'\n',encoding='utf-8')
    print('Built',len(V),'vertices',len(F),'triangles from current registered contours.')
if __name__=='__main__':main()
