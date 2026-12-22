"""Fixed full-specimen coordinates for three drawings, actual fluke projections and finite pose/clay images."""
import argparse,json,math
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as ndi
from build_chibi_shaft import load_views
from read_glb import arrays,normals
from review_chibi_prior import axes,rasterizer

CAMS={'dorsal':(0,0),'side':(90,0),'ventral':(180,0),'under-rear':(135,-40),'under-tip':(-35,-60)}
TAGS={'dorsal':'front','side':'left','ventral':'back'}
POSES=('neutral','both_dorsal','both_ventral','opposed')
N=512;S=.81*N; T0=.56

def reference(view,H):
    i,j=np.indices((N,N));t=(i+.5-N/2)/S+.5;h=(j+.5-N/2)/S
    p=(view['landmark']+(t-.08)*H,view['axis']+h*H)
    rgb=np.stack([ndi.map_coordinates(view['rgb'][:,:,k],p,order=1,mode='constant') for k in range(3)],axis=-1)
    m=(ndi.map_coordinates(view['mask'].astype('f4'),p,order=1,mode='constant')>=.5)&(t>=T0)
    return np.dstack([rgb,255*m]).astype('u1')

def shoot(V,F,C,draw,cam):
    R,U,D=axes(*cam);v=V-np.array([0,-.5,0],dtype='f4')
    pos=np.column_stack([N/2+S*(v@R),N/2-S*(v@U),v@D]).astype('f4')
    ns=normals(V,F);light=.83*D-.32*R+.61*U;light/=np.linalg.norm(light)
    v0=.36+.61*np.maximum(0,(ns@light)*np.where(ns@D>=0,1.,-1.))
    clay=np.full((len(V),4),255,np.uint8);clay[:,:3]=np.round(v0[:,None]*[213,207,199]).astype('u1')
    color=np.full_like(clay,255);s=np.asarray(C[:,:3],dtype=float);s=np.where(s<.0031308,12.92*s,1.055*np.maximum(s,0)**(1/2.4)-.055)
    color[:,:3]=np.round(np.clip(s,0,1)*255);tri=np.ascontiguousarray(F,np.int32)
    results={}
    for key,pal in [('clay',clay),('color',color)]:
        out=np.zeros((N,N,4),np.uint8);draw(N,len(F),*(b.ctypes.data for b in (pos,tri,pal,out)));results[key]=out
    return results

def qa_mask(ref,actual,native=122,two_visible=True):
    r,c=ref[:,:,3]>=128,actual[:,:,3]>=128;y=np.arange(N); t=(y+.5-N/2)/S+.5
    ok=(t>=.575)&(t<=.985);a=r&ok[:,None];b=c&ok[:,None]
    rows=[];signed=[]
    for j in np.flatnonzero(ok):
        l=np.flatnonzero(r[j]);k=np.flatnonzero(c[j])
        if len(l) and len(k):signed.append((j,(k[0]-l[0])/S,(k[-1]-l[-1])/S))
    signed=np.array(signed);err=np.abs(signed[:,1:]);bad=np.any(err>3/native,axis=1)
    # Longest continuous run with >=3 native px displacement of either outer side. Record both magnitude and direction.
    runs=ndi.find_objects(ndi.label(bad)[0]);longest=max((z[0].stop-z[0].start for z in runs),default=0)/S*native
    for tt in (.64,.7,.78,.84,.9,.95):
        j=np.argmin(abs(t-tt)); row={'t':tt}
        for label,m in [('drawing',r),('geometry',c)]:
            col=np.flatnonzero(m[j]);row[label+'_edges_H']=np.round((np.array([col[0]-.5,col[-1]+.5])-N/2)/S,4).tolist() if len(col) else None
        rows.append(row)
    silhouette={}
    for label,m in ([('drawing',r),('geometry',c)] if two_visible else []):
        p={}
        for sign in [-1,1]:
            yy,xx=np.where(m&(((np.arange(N)-N/2)*sign>.12*S)[None,:]))
            distal=yy.max();band=xx[yy>=distal-S/native]
            p['minus_tip_x_t' if sign<0 else 'plus_tip_x_t']=[round(float((np.mean(band)+.5-N/2)/S),4),round(float(t[distal]),4)]
        center=int(N/2);inside=np.flatnonzero(np.any(m[:,center-1:center+2],axis=1));p['central_notch_t']=round(float(t[inside[-1]]),4)
        p['global_width_H']=round(float(np.ptp(np.where(m)[1])+1)/S,4);silhouette[label]=p
    return {'rows_H':rows,'distal_mask_IoU':round(float((a&b).sum()/(a|b).sum()),4),
      'drawing_coverage':round(float((a&b).sum()/a.sum()),4),'candidate_inside_drawing_fraction':round(float((a&b).sum()/b.sum()),4),
      'outer_edge_error_H_median_p95':np.round(np.percentile(err,[50,95]),5).tolist(),
      'longest_band_above_3_native_px_error_in_native_axial_px':round(float(longest),2),'screen_landmarks':silhouette}

def tile(src,box,side=234):
    im=Image.fromarray(src).convert('RGBA') if not isinstance(src,Image.Image) else src.convert('RGBA')
    bg=Image.new('RGBA',im.size,(129,131,134,255));bg.alpha_composite(im);return bg.convert('RGB').crop(box).resize((side,round(side*(box[3]-box[1])/(box[2]-box[0]))),Image.Resampling.LANCZOS)
def grid(rows,names,box,out):
    tilew=238;hh=round(tilew*(box[3]-box[1])/(box[2]-box[0]));sheet=Image.new('RGB',(126+tilew*len(names),24+hh*len(rows)),(53,56,61));d=ImageDraw.Draw(sheet)
    for j,n in enumerate(names):d.text((131+j*tilew,4),n,fill='white')
    for i,(name,data) in enumerate(rows):
        d.multiline_text((5,32+hh*i),name.replace('|','\n'),fill='white',spacing=2)
        for j,key in enumerate(names):sheet.paste(tile(data[key],box,tilew),(126+j*tilew,24+i*hh))
    sheet.save(out)

def main():
    p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--views',type=Path,required=True);a=p.parse_args()
    o=a.out;v=load_views(a.views);H=v['front']['H'];draw=rasterizer()
    native=json.loads((a.views/'viewbook.json').read_text())['inputs']['front']['visible_height_native']
    refs={tag:reference(v[key],H) for tag,key in TAGS.items()}; clayrows=[];stat={};frozen={}
    for name in POSES:
        f=o/('chibi-flukes.glb' if name=='neutral' else f'flukes-{name}.glb')
        if not f.exists():
            if name=='neutral':raise ValueError('Missing neutral model')
            continue
        V,F,C,_=arrays(f);photos={tag:shoot(V,F,C,draw,cam) for tag,cam in CAMS.items()}
        pd=o/'views'/name;pd.mkdir(exist_ok=True,parents=True)
        for tag,rr in photos.items():
            for k,im in rr.items():Image.fromarray(im).save(pd/(tag+'-'+k+'.png'))
        if name=='neutral':
            frozen=photos;stat={tag:qa_mask(r,photos[tag]['color'],native,two_visible=(tag!='side')) for tag,r in refs.items()}
        clayrows.append((name,{tag:p['clay'] for tag,p in photos.items()}))
    delta={}
    for k,r in refs.items():
        m1=r[:,:,3]>127;m2=frozen[k]['color'][:,:,3]>127;im=np.zeros_like(r)
        im[m1&m2]=[194,203,202,255];im[m1&~m2]=[255,107,90,255];im[m2&~m1]=[59,197,239,255];delta[k]=im
    grid([('True source',refs),('Actual pigment',{k:rr['color'] for k,rr in frozen.items()}),('Actual clay',{k:rr['clay'] for k,rr in frozen.items()}),('coral: missing|cyan: excess',delta)],list(refs),(11,242,500,481),o/'flukes-matched.png')
    # Whole registered frame for diagnostic poses: no per-camera recentering or scale to fit.
    grid(clayrows,['dorsal','side','under-rear','under-tip'],(0,0,N,N),o/'flukes-angle-poses.png')
    # Side cannot identify which physical leaf owns a projected tip or central gap.
    stat['side'].pop('screen_landmarks')
    rec={'conditional_references':['dorsal','side','ventral'],'diagnostic_not_drawn':['under-rear','under-tip'],'same_H_and_focus_all_poses':True,
         'visible_conflict_gate':'Distal side edge >3 original pixels over >=8 axial pixels, with median error >2 pixels OR P95 >4 pixels. Drawings are not assumed mutually exact.',
         'normalization':'full December dorsal specimen H, not span W or standing body H','matched':stat}
    side=stat['side'];med,p95=side['outer_edge_error_H_median_p95']
    rec['gross_lateral_conflict']=bool(side['longest_band_above_3_native_px_error_in_native_axial_px']>=8 and (med>2/native or p95>4/native))
    (o/'leaf-projections.json').write_text(json.dumps(rec,indent=2)+chr(10))
    print('Gross side mismatch?',rec['gross_lateral_conflict'],{k:{t:j[t] for t in ('distal_mask_IoU','outer_edge_error_H_median_p95','longest_band_above_3_native_px_error_in_native_axial_px')} for k,j in stat.items()})
if __name__=='__main__':main()
