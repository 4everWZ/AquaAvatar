"""Loft only the measurable 8-56% of the actual Q specimen. Units: full dorsal root-to-tip height H."""
import argparse,json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter1d
from scipy.interpolate import UnivariateSpline
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from read_glb import arrays
from write_colored_glb import write

START,STOP=.08,.56
STATIONS=(.12,.20,.32,.46,.54)
KEYS=('front','left','back')
def profile(image):
    rgba=np.asarray(image.convert('RGBA'))
    mask=rgba[:,:,3]>=128
    yy,xx=np.where(mask)
    if not len(yy): raise ValueError('Empty true Q reference alpha')
    y0,y1=yy.min(),yy.max()
    landmark=round(y0+.08*(y1-y0))
    def bounds(row):
        # Median over nearby pixels in the 1024 working image, not a native-resolution claim.
        row=int(round(row)); rows=mask[max(0,row-2):min(len(mask),row+3)]
        spans=[np.flatnonzero(r) for r in rows];spans=[x for x in spans if len(x)>1]
        if not spans: raise ValueError('Shaft outside authenticated input')
        return np.median([[r[0]-.5,r[-1]+.5] for r in spans],axis=0)
    axis=bounds(landmark).mean()
    return dict(rgb=rgba[:,:,:3],mask=mask,H=int(y1-y0+1),landmark=landmark,axis=axis,bounds=bounds)

def load_views(source):
    p={k:profile(Image.open(source/(k+'_mat.png'))) for k in KEYS}
    if len({x['mask'].shape for x in p.values()})!=1:raise ValueError('Views must use the same native crop scale')
    return p

def section(view,t,H):
    row=view['landmark']+(t-START)*H
    lo,hi=view['bounds'](row)
    return row,(lo+hi)/2,(hi-lo)
def linear(x): return np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
def paint(view,row,center,width,uv):
    # Do not project black artist outline onto a second part of the mesh.
    xx=np.rint(center+np.clip(uv,-.87,.87)*width*.5).astype(int)
    yy=int(round(row)); im=view['rgb']; m=view['mask']; ret=[]
    for x in xx:
        block=im[yy-3:yy+4,x-3:x+4];valid=m[yy-3:yy+4,x-3:x+4]
        if not valid.any():raise ValueError('Colour sample missed true foreground')
        ret.append(np.median(block[valid],axis=0))
    return linear(np.asarray(ret)/255)

def pigment_profile(views,t,H):
    # Recover pigment rather than lighting: robust dorsal/ventral row colours and the actual transition
    # position in the single lateral picture. Short bright streaks cannot create a second boundary.
    colors=[]
    for tag in ('front','back'):
        v=views[tag];yy,x,w=section(v,t,H);j=round(yy)
        sample=v['rgb'][j-2:j+3,int(x-.47*w):int(x+.47*w)]
        colors.append(np.median(sample.reshape(-1,3),axis=0)/255)
    d,b=colors
    v=views['left'];yy,x,w=section(v,t,H);j=round(yy);positions=np.linspace(.04,.96,125)
    xx=np.rint(x+(positions-.5)*w).astype(int)
    side=np.median(v['rgb'][j-2:j+3,xx],axis=0)/255;delta=b-d
    strength=np.clip(((side-d)@delta)/max(delta@delta,1e-8),0,1)
    split=np.linspace(.15,.85,141);pred=np.clip((positions[None,:]-split[:,None])/.08+.5,0,1)
    score=np.sum(np.minimum(abs(strength[None,:]-pred),.45),axis=1)
    return np.r_[d,b,split[np.argmin(score)]]

def build(views,nring=49,nside=64,projected_control=False,native_height=None):
    H=views['front']['H']; native_height=native_height or H; ts=np.linspace(START,STOP,nring)
    theta=2*np.pi*np.arange(nside)/nside; sx=np.sin(theta); cz=np.cos(theta)
    # Camera +Z sees +X right; the opposed ventral camera reverses X. Lateral camera +X sees -Z right.
    pts=[];cols=[];ext=[];pig=[]
    for t in ts:
        b={k:section(v,t,H) for k,v in views.items()}
        widths=[b[k][2]/H for k in ('front','back')]
        cx=((b['front'][1]-views['front']['axis'])-(b['back'][1]-views['back']['axis']))/(2*H)
        zm=-(b['left'][1]-views['left']['axis'])/H
        width=sum(widths)/2; depth=b['left'][2]/H
        ext.append([cx,zm,width,depth])
        if projected_control:
            p={k:paint(views[k],*b[k],q) for k,q in zip(KEYS,(sx,-cz,-sx))}
            w=np.stack([np.maximum(cz,0)**5,abs(sx)**5,np.maximum(-cz,0)**5],1); w/=w.sum(1)[:,None]
            cols.append(sum(p[k]*w[:,i,None] for i,k in enumerate(KEYS)))
        else:pig.append(pigment_profile(views,t,H))
    ext=np.asarray(ext)
    if projected_control:
        smooth=gaussian_filter1d(ext,.75,axis=0,mode='nearest');smooth[[0,-1]]=ext[[0,-1]]
    else:
        # A native source pixel spans ~.0082 H. Smooth actual centre/radii rails at .25 pixel RMS,
        # instead of copying each ink stair into ring curvature or smoothing just the render normals.
        smooth=np.column_stack([UnivariateSpline(ts,rail,s=len(ts)*(.25/native_height)**2)(ts) for rail in ext.T])
        smooth[:,:2]-=smooth[0,:2].copy()
        pig=gaussian_filter1d(np.array(pig),1.6,axis=0,mode='nearest')
        for q in pig:
            z=np.clip(((1-cz)/2-q[-1])/.10+.5,0,1);z=(z*z*(3-2*z))[:,None]
            cols.append((1-z)*linear(q[:3])+z*linear(q[3:6]))
    for t,(cx,zm,w,d) in zip(ts,smooth):
        pts.append(np.stack([cx+w*.5*sx,np.full(nside,-t),zm+d*.5*cz],axis=1))
    V=np.vstack(pts);color=np.vstack(cols)
    faces=[]
    for i in range(nring-1):
        for j in range(nside):
            a=i*nside+j;b=i*nside+(j+1)%nside
            faces.extend(((a,a+nside,b+nside),(a,b+nside,b)))
    top=len(V);bot=top+1;k=(nring-1)*nside
    for j in range(nside):
        n=(j+1)%nside;faces.extend(((top,j,n),(bot,k+n,k+j)))
    V=np.vstack([V,pts[0].mean(0),pts[-1].mean(0)])
    color=np.vstack([color,cols[0].mean(0),cols[-1].mean(0)])
    return V,np.asarray(faces,np.int32),color,ts

def crossings(V,F,O,T):
    P=V[F];dist=(P-O)@T;q=[]
    for j,k in ((0,1),(1,2),(2,0)):
        hit=(dist[:,j]>=0)!=(dist[:,k]>=0)
        u=dist[hit,j]/(dist[hit,j]-dist[hit,k])
        q.append(P[hit,j]+u[:,None]*(P[hit,k]-P[hit,j]))
    return np.concatenate(q)
def normal_ink_span(view,H,t,slope):
    # Ray in the lateral drawing's screen coordinates (horizontal=-Z, downward=-Y).
    row,cx,_=section(view,t,H);d=np.asarray([1.,slope]);d/=np.linalg.norm(d)
    rr=np.arange(-H,H+1,dtype=float)/2
    xy=np.rint(np.array([cx,row])[None,:]+rr[:,None]*d).astype(int)
    good=(xy[:,0]>=0)&(xy[:,0]<view['mask'].shape[1])&(xy[:,1]>=0)&(xy[:,1]<view['mask'].shape[0])
    m=np.zeros(len(rr),bool);m[good]=view['mask'][xy[good,1],xy[good,0]]
    mid=np.argmin(abs(rr));cent=mid
    if not m[mid]:raise ValueError('Empty side centre')
    a=b=cent
    while a>0 and m[a-1]:a-=1
    while b+1<len(rr) and m[b+1]:b+=1
    return (rr[b]-rr[a]+.5)/H

def report(mesh,views,ts,nside):
    vv,ff,_,_=arrays(mesh);V=np.asarray(vv,dtype=float);F=np.asarray(ff,int)
    rings=V[:-2].reshape(len(ts),nside,3);c=rings.mean(1);H=views['front']['H'];rows=[];perp=[]
    cy=-ts
    for t in STATIONS:
        cuts=crossings(V,F,np.array([0,-t,0]),np.array([0,1,0]))
        data={k:section(views[k],t,H) for k in KEYS}
        bounds=np.ptp(cuts,axis=0); zmid=(cuts[:,2].min()+cuts[:,2].max())/2
        rows.append(dict(t=t,draw_dorsal_width=round(data['front'][2]/H,4),draw_ventral_width=round(data['back'][2]/H,4),
            draw_lateral_depth=round(data['left'][2]/H,4),mesh_width=round(bounds[0],4),mesh_depth=round(bounds[2],4),
            draw_side_screen_center=round((data['left'][1]-views['left']['axis'])/H,4),mesh_side_screen_center=round(-zmid,4)))
    for t in (.20,.32,.46):
        i=np.argmin(abs(ts-t));O=c[i];tv=c[i+1]-c[i-1];tv/=np.linalg.norm(tv)
        zaxis=np.cross(tv,[1,0,0]);zaxis/=np.linalg.norm(zaxis)
        if zaxis[2]<0:zaxis=-zaxis
        cuts=crossings(V,F,O,tv);proj=(cuts-O)@zaxis
        # Rings really intersected by the plane; reject comparison if it hits an artificial cap.
        cap_touched=bool(np.any(np.isclose(cuts[:,1],cy[0],atol=2e-6)) or np.any(np.isclose(cuts[:,1],cy[-1],atol=2e-6)))
        slope=tv[2]/(-tv[1])
        perp.append(dict(t=round(float(ts[i]),4),mesh_depth_normal_to_centerline=round(np.ptp(proj),4),
            source_side_depth_normal_to_projected_curve=round(normal_ink_span(views['left'],H,ts[i],slope),4),
            hits_engineering_cap=cap_touched))
    e=np.sort(np.vstack([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]),axis=1)
    _,counts=np.unique(e,axis=0,return_counts=True)
    graph=coo_matrix((np.ones(len(e),np.int8),(e[:,0],e[:,1])),(len(V),len(V)))
    directions=np.diff(rings,axis=0);directions/=np.linalg.norm(directions,axis=2,keepdims=True)
    angles=np.degrees(np.arccos(np.clip((directions[:-1]*directions[1:]).sum(2),-1,1)))
    mid=(ts[1:-1]>=.105)&(ts[1:-1]<=.535)
    bends=np.round(np.percentile(angles[mid],[50,95,99,100]),4).tolist()
    return {'dim_unit':'H = full dorsal specimen root-to-tip height; never rescale this partial shaft to H.',
        'section_fit':'Single rigid vertical translation to each upper 8% ring; shared dorsal physical pixel scale; independent drawings may disagree. Width is the mean of dorsal and ventral outline widths. Ellipses and bilateral side colour assignment are reconstruction assumptions.',
        'closed_caps':'Artificial transverse caps at 8% and 56%; neither is anatomy, the pelvis, or the fork.',
        'cut_fraction_from_original_root':[START,STOP],'native_full_specimen_H_in_working_pixels':H,
        'vertices':len(V),'triangles':len(F),'connected_components':int(connected_components(graph,directed=False,return_labels=False)),
        'longitudinal_surface_rail_turn_degrees_midshaft_p50_p95_p99_max':bends,'edge_singleton':int(np.sum(counts==1)),'edge_over_two':int(np.sum(counts>2)),
        'horizontal_mesh_and_source_sections_H':rows,'centerline_normal_sections_H':perp}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--views',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--projected-control',action='store_true',help='Reproduce the coupled ink-ring / projected-light control in a separate private output directory.');a=p.parse_args()
    data=json.loads((a.views/'viewbook.json').read_text())
    if data.get('form')!='chibi-tail': raise ValueError('Use the actual Q isolated-tail viewbook, not a full body or Mature tail.')
    native_height=int(data['inputs']['front']['visible_height_native']);mode='projected-control' if a.projected_control else 'bounded-smooth-rails-and-pigment'
    if native_height<8:raise ValueError('Need the measured original-pixel dorsal height')
    previous=a.out/'shaft-sections.json'
    if previous.is_file() and json.loads(previous.read_text()).get('surface_mode',mode)!=mode:raise ValueError('Use separate outputs for projected control and smooth pigment reconstruction.')
    a.out.mkdir(parents=True,exist_ok=True);views=load_views(a.views);V,F,C,t=build(views,projected_control=a.projected_control,native_height=native_height);output=a.out/'chibi-shaft.glb';write(output,V,F,C)
    np.savez(a.out/'shaft-array.npz',positions=V,faces=F,colour=C,ts=t,nside=len(V[:-2])//len(t))
    receipt=report(output,views,t,len(V[:-2])//len(t));receipt['surface_mode']=mode;receipt['native_dorsal_height_px']=native_height
    (a.out/'shaft-sections.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt))
if __name__=='__main__':main()
