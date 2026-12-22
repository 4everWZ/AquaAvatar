"""CPU z-buffer review of the actual current skinned tail poses with the native source panels."""
import argparse,ctypes,json,math,subprocess,sys
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as nd
from read_glb import arrays,normals
from measure_chibi_leaf_prior import sections
from local_paths import WORK
COLS=[('rear',180,0),('left',90,0),('rear3q',135,0),('rear low',155,-28),('other low',220,-28),('upper rear',145,24)]
POSES=['neutral','stretch_back','lift','balance_left','balance_right','soft_support','grounded_left','grounded_right']
def native(out):
    s=Path(__file__).with_name('mesh_raster.cpp');lib=out/'review-raster.so'
    if not lib.exists() or lib.stat().st_mtime<s.stat().st_mtime:subprocess.run(['c++','-O3','-std=c++17','-shared','-fPIC',str(s),'-o',str(lib)],check=True)
    fn=ctypes.CDLL(str(lib)).draw;fn.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*4;fn.restype=None;return fn
def paint(v,f,c,az,el,mode,fn,focus,n=360,shared_extent=1.):
    a,e=np.deg2rad([az,el]);eye=np.array([np.sin(a)*np.cos(e),np.sin(e),np.cos(a)*np.cos(e)])
    right=np.array([np.cos(a),0,-np.sin(a)]);up=np.cross(eye,right)
    p=v-focus;sc=.43*n/shared_extent;pos=np.ascontiguousarray(np.stack([n/2+(p@right)*sc,n/2-(p@up)*sc,p@eye],axis=1),'f4')
    if mode=='gray':
        nm=normals(v,f);liq=eye*.80+up*.48-right*.30;liq/=np.linalg.norm(liq);fill=eye*.45-up*.72+right*.30;fill/=np.linalg.norm(fill)
        rgb=np.clip((.36+.44*np.maximum(0,nm@liq)+.17*np.maximum(0,nm@fill))[:,None]*np.array([237,226,211]),0,255)
    else:
        c=np.clip(c[:,:3],0,1);rgb=np.clip(255*np.where(c<=.0031308,12.92*c,1.055*c**(1/2.4)-.055),0,255)
    col=np.ascontiguousarray(np.c_[rgb,np.ones(len(v))*255],'uint8');dst=np.zeros((n,n,4),'uint8');f=np.ascontiguousarray(f,'i4');fn(n,len(f),*[q.ctypes.data for q in (pos,f,col,dst)])
    return Image.fromarray(dst)
def bg(im,color=(132,134,140)):
    im=im.convert('RGBA');b=Image.new('RGB',im.size,color);b.paste(im,mask=im.getchannel('A'));return b
def grid(rows,label,columns,file,w=205,h=205):
    canvas=Image.new('RGB',(100+w*len(columns),32+h*len(rows)),(42,46,57));p=ImageDraw.Draw(canvas)
    for j,what in enumerate(columns):p.text((105+j*w,9),what,fill='white')
    for i,row in enumerate(rows):
        p.text((5,36+i*h),label[i],fill='white')
        for j,im in enumerate(row):
            ix=bg(im);ix.thumbnail((w-4,h-4),Image.Resampling.LANCZOS);canvas.paste(ix,(100+j*w+(w-ix.width)//2,32+i*h+(h-ix.height)//2))
    canvas.save(file,quality=94)
def side_overlay(v,f,build,im,out):
    # Side panel is a cutaway drawing; the upper 20% is unobserved attachment.
    sx=float(build['side_width_in_W']);base=float(build['base_side']);H=float(build['rear_height_in_W']);w,h=im.size
    proj=np.stack([(-v[:,2]+base)/sx*w,(.2+.775*(1-v[:,1]/H))*h],1)
    mask=Image.new('1',(w,h));dr=ImageDraw.Draw(mask)
    for tri in proj[f]:dr.polygon(list(map(tuple,tri)),fill=1)
    a=np.asarray(mask);edge=a&~nd.binary_erosion(a,iterations=2);m=np.array(im.convert('RGB'));m[edge]=[255,88,26]
    Image.fromarray(m).save(out/'side-reference-overlay.png')
    # Use separately traceable exposed boundaries, not the cuff or upper hip.
    guide=[(.50,.370,.601),(.60,.386,.614),(.65,.397,.631),(.70,.414,.684),(.765,.442,.889),(.805,.465,.927),(.840,.492,.921),(.880,.535,.907),(.918,.604,.926),(.950,.683,.930)]
    measured=[]
    for y,a0,b in guide:
        i=round(y*h);xx=np.flatnonzero(a[i])
        if len(xx):measured.append({'y_in_panel':y,'marked_front_back':[a0,b],'render_front_back':[round(float(xx.min()/w),4),round(float(xx.max()/w),4)]})
    return measured
def macro_error(v,f,ip):
    # Actual separate rear-detail drawing. Register by transverse span and lateral outer-tip landmarks,
    # not by matching the error being reported or by treating this as a calibrated camera.
    a=np.asarray(ip.convert('RGB')).astype('i2');r,g,b=a.transpose(2,0,1);m=(b-r>32)&(b>78)
    lab,n=nd.label(m,np.ones((3,3),bool));k=lab[int(len(m)*.35),int(m.shape[1]*.5)]
    if not k:raise ValueError('Detached detail missing source ink.')
    mask=nd.binary_fill_holes(lab==k);yy,xx=np.where(mask);W=float(xx.max()-xx.min());cx=(xx.max()+xx.min())*.5
    def span(scale):
        x=round(cx+scale*W/2);ys=np.flatnonzero(mask[:,x]);return np.array([ys.min(),ys.max()])/W
    def cut(scale):
        c=sections(v,f,np.array([-scale*.5,0,0]),np.array((1.,0.,0.)),1.)
        if not c:return None
        q=min(c,key=lambda a:np.mean(a['q'][:,1]))['q'];return -np.array([q[:,1].max(),q[:,1].min()])
    # The two scalar offsets are translation only. No depth scale or nonlinear fitting to holdout.
    sa=np.mean([span(x).mean() for x in [-.97,.97]]);ma=np.mean([cut(x).mean() for x in [-.97,.97]])
    rows=[]
    for u in [-.80,-.65,-.50,.50,.65,.80]:
        z=span(u)-sa;q=cut(u)-ma;rows.append({'x_fraction_of_half_width':u,'visible_upper_lower_drawn_W':np.round(z,4).tolist(),'mesh_W':np.round(q,4).tolist(),'max_contour_difference_W':round(float(max(abs(z-q))),4)})
    return rows
def rear_overlap(v,f,build,out):
    ref=np.array(Image.open(out/'rear-ink-mask.png')).astype(bool)
    canvas=Image.new('1',(ref.shape[1],ref.shape[0]));ink=ImageDraw.Draw(canvas);cx,ry=build['rear_origin'];W=float(build['rear_width_px'])
    p=np.stack((cx-v[:,0]*W,ry-v[:,1]*W),1)
    for t in p[f]:ink.polygon(list(map(tuple,t)),fill=1)
    actual=np.asarray(canvas);return round(float(np.sum(actual&ref)/np.sum(actual|ref)),5)
def local_surface_measurements(v,f,c):
    # Neutral finite-geometry statistics, spatially restricted to the independently visible leaves.
    t=v[f];x=t.mean(1);n=np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]);double_area=np.linalg.norm(n,axis=1);n/=np.maximum(1e-16,double_area[:,None])
    lo,hi=float(v[:,1].min()),float(v[:,1].max());selection=(np.abs(x[:,0])>.115)&(x[:,1]<lo+.295*(hi-lo))
    ventral=selection&(n[:,1]<-.30);fork=(np.abs(x[:,0])<.095)&(x[:,1]<lo+.185*(hi-lo))&(n[:,1]<-.30)
    srgb=np.clip(c[f,:3].mean(1),0,1);srgb=255*np.where(srgb<=.0031308,12.92*srgb,1.055*srgb**(1/2.4)-.055)
    r,g,b=srgb.T
    def mean_area(k,subset):
        z=double_area[subset];return round(float(z[k[subset]].sum()/z.sum()),4)
    def pigments(k):
        return {'sampled_area_W2':round(float(double_area[k].sum()/2),4),
                'area_weighted_srgb':np.round(np.average(srgb[k].astype('f8'),axis=0,weights=double_area[k]),1).tolist(),
                'blue_to_cyan_fraction':mean_area((b-r>35)&(b-g>12),k),
                'pale_fraction':mean_area((r>165)&(g>180)&(b>200),k)}
    ed=np.sort(f[:,[[0,1],[1,2],[2,0]]].reshape(-1,2),axis=1);idx=np.repeat(np.arange(len(f)),3)
    order=np.lexsort((ed[:,1],ed[:,0]));ed=ed[order].reshape(-1,2,2);adj=idx[order].reshape(-1,2)
    if not np.all(ed[:,0]==ed[:,1]):raise ValueError('Need a closed, two-incident-face shell.')
    ei=ed[:,0];mask=selection[adj].all(1);angle=np.rad2deg(np.arccos(np.clip((n[adj[:,0]]*n[adj[:,1]]).sum(1),-1,1)))
    ell=np.linalg.norm(v[ei[:,0]]-v[ei[:,1]],axis=1);length=ell[mask];ar=angle[mask];s=np.argsort(ar)
    return {'neutral_ventral_leaves':pigments(ventral),'neutral_ventral_mid_fork':pigments(fork),
            'lateral_edge_length_weighted_p95_dihedral_deg':round(float(np.interp(.95,np.cumsum(length[s])/length.sum(),ar[s])),2),
            'lateral_edge_length_above_40deg_fraction':round(float(length[ar>40].sum()/length.sum()),4),
            'scope':'Full neutral span W; linear vertex RGB interpolated at neutral triangle centroids and converted to sRGB, area weighted on low lateral downward-facing triangles (normal Y < -0.30). Colours, constituent views and coverage differ from the illustration; no pixel-wise approval score.'}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',type=Path,required=True);p.add_argument('--control',type=Path,help='Private side-envelope control to render beside the candidate in identical cameras.');p.add_argument('--calibration',type=Path,default=WORK/'calibration/current-chibi');a=p.parse_args();o=a.out.resolve()
    if not o.is_relative_to(WORK):raise ValueError('Write only to the private workspace.')
    fn=native(o);d=np.load(o/'source-array.npz');vr=d['positions'];focus=(vr.min(0)+vr.max(0))/2
    extent=0.
    for name in POSES:
        v=arrays(o/(name+'.glb'))[0]-focus
        for _,aa,ee in COLS:
            t,g=np.deg2rad([aa,ee]);eye=np.array([np.sin(t)*np.cos(g),np.sin(g),np.cos(t)*np.cos(g)]);right=np.array([np.cos(t),0,-np.sin(t)]);up=np.cross(eye,right)
            extent=max(extent,float(abs(v@right).max()),float(abs(v@up).max()))
    imgs={}
    for name in POSES:
        v,f,c,_=arrays(o/(name+'.glb'))
        for typ in (['gray','colour'] if name=='neutral' else ['gray']):
            rr=[]
            for j,(lab,aa,ee) in enumerate(COLS):
                im=paint(v,f,c,aa,ee,typ,fn,focus,shared_extent=extent);rr.append(im)
                if name=='neutral':im.save(o/(typ+'-'+str(aa)+'-'+str(ee)+'.png'))
            imgs[name,typ]=rr
    grid([imgs['neutral','colour'],imgs['neutral','gray']],['vertex colour','clay'],[q[0] for q in COLS],o/'true-tail-multiview.jpg')
    grid([imgs[n,'gray'] for n in POSES],POSES,[q[0] for q in COLS],o/'pose-lineup.jpg',182,160)
    v,f,c,_=arrays(o/'neutral.glb')
    surf=local_surface_measurements(v,f,c)
    err=side_overlay(v,f,d,Image.open(o/'side-source.png'),o);held=macro_error(v,f,Image.open(o/'rear-detail-holdout.png'))
    supp=a.calibration.parents[1]/'refs/supplementary'
    registry=json.loads((supp/'references.json').read_text(encoding='utf-8-sig'))['entries'];sp=next(iter(registry.values()))['file']
    rr=Image.open(o/'rear-source.png');ss=Image.open(o/'side-source.png');lo=Image.open(supp/sp);ov=Image.open(o/'side-reference-overlay.png')
    grid([[rr,ss,lo],[imgs['neutral','colour'][0],imgs['neutral','colour'][1],imgs['neutral','colour'][3]],[imgs['neutral','gray'][0],ov,imgs['neutral','gray'][3]]],['source','candidate','clay / overlay'],['rear: Bloomer stage','side: cutaway','low/rear: supplementary'],o/'current-source-comparison.jpg',270,234)
    j={'registered_input_rear_ink_iou':rear_overlap(v,f,d,o),'side_visible_measurements':err,'separate_detail_tip_aligned':held,
       'reported_side_max_abs_error_panel_width':round(max(abs(u-v) for z in err for u,v in zip(z['marked_front_back'],z['render_front_back'])),4),
       'heldout_detail_max_error_W':max(x['max_contour_difference_W'] for x in held),'pose_angles_deg':[[a,b] for _,a,b in COLS],
       'registration_note':'Orthographic mesh at a fixed neutral origin/scale for all poses; rear ink used in construction is not an independent success. The rear macro is separate. Approved underside is only qualitative. Drawn left/right leaf thickness is still unknown.'}
    j['neutral_geometry_and_pigment']=surf
    if a.control:
        ct=a.control.resolve()
        if not ct.is_relative_to(WORK) or ct==o:raise ValueError('Use a separate private comparison.')
        v0,f0,c0,_=arrays(ct/'neutral.glb')
        if not np.array_equal(f0,f) or v0.shape!=v.shape:raise ValueError('Need matched topology/coordinates.')
        local=[('rear',180,0),('side',90,0),('rear 3/4',135,0),('near rear low',176,-18),('low oblique',155,-28),('reverse low',220,-28)]
        # Fixed orthographic scale for a neutral inspection and a tighter, separately labelled leaf view.
        def make_board(detail):
            if detail:
                sel=(v[:,1] < v[:,1].min()+.295*np.ptp(v[:,1]))
                ff=f[sel[f].all(1)];focus=((v[sel].min(0)+v[sel].max(0))/2)
            else:ff=f;focus=(np.minimum(v0.min(0),v.min(0))+np.maximum(v0.max(0),v.max(0)))/2
            ix=np.unique(ff);ext=0.
            for vv in [v0,v]:
                for _,az,el in local:
                    az,el=np.deg2rad([az,el]);eye=np.array([np.sin(az)*np.cos(el),np.sin(el),np.cos(az)*np.cos(el)]);right=np.array([np.cos(az),0,-np.sin(az)])
                    pp=vv[ix]-focus;ext=max(ext,np.abs(pp@right).max(),np.abs(pp@np.cross(eye,right)).max())
            rows=[]
            for mode in ['gray','colour']:
                for vv,col in [(v0,c0),(v,c)]:
                    rows.append([paint(vv,ff,col,az,el,mode,fn,focus,n=400,shared_extent=ext) for _,az,el in local])
            filename='matched-leaves.jpg' if detail else 'matched-current-candidates.jpg'
            grid(rows,['envelope clay','rounded clay','envelope RGB','rounded RGB'],[x[0] for x in local],o/filename,245,216)
        make_board(False);make_board(True)
        j['side_envelope_geometry_and_pigment']=local_surface_measurements(v0,f0,c0)
    (o/'view-receipt.json').write_text(json.dumps(j,indent=2)+'\n',encoding='utf-8');print('true projections',j['registered_input_rear_ink_iou'],j['reported_side_max_abs_error_panel_width'],j['heldout_detail_max_error_W'])
if __name__=='__main__':main()
