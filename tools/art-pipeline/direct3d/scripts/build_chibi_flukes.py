"""One bounded distal Chibi fluke-pair proposal from three real orthographic drawings and six scalar style measurements. Units: current full specimen height H."""
import argparse,json
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from scipy.interpolate import PchipInterpolator
from build_chibi_shaft import load_views, linear
from write_colored_glb import write

CUT=.56
def smooth(x):
    x=np.clip(x,0,1);return x*x*(3-2*x)

def masks(v,ww=420):
    """Fixed orthographic x/t frame. Back is reflected ONCE because its camera looks from -Z."""
    H=v['front']['H']; xx=np.arange(-.65,.651,1/ww);tt=np.arange(.505,1.041,1/ww)
    x,t=np.meshgrid(xx,tt); ss=[]
    for tag,sign in [('front',1),('back',-1)]:
        row=v[tag]['landmark']+(t-.08)*H; col=v[tag]['axis']+x*H*sign
        sampler=ndi.map_coordinates(v[tag]['mask'].astype('f4'),[row,col],order=1,mode='constant',cval=0)
        m=sampler>=.5;ss.append(ndi.distance_transform_edt(m)-ndi.distance_transform_edt(~m))
    signed=ndi.gaussian_filter((ss[0]+ss[1])*.5,.003*ww)
    return xx,tt,(signed>0)&(t>=CUT),ss

def side_bounds(view,H):
    ys=[];zs=[]
    for j,m in enumerate(view['mask']):
        a=np.flatnonzero(m)
        if len(a)<2:continue
        ys.append(.08+(j-view['landmark'])/H)
        zs.append([-(a[-1]+.5-view['axis'])/H,-(a[0]-.5-view['axis'])/H])
    z=ndi.gaussian_filter1d(np.asarray(zs),.003*H,axis=0,mode='nearest')
    return lambda t:(np.interp(t,ys,z[:,0]),np.interp(t,ys,z[:,1]))

def pigment(v,H):
    out={}
    for tag,sign in [('front',1),('back',-1)]:
        p=v[tag];yn,xn=np.indices(p['mask'].shape)
        t=.08+(yn-p['landmark'])/H;x=sign*(xn-p['axis'])/H
        inside=ndi.distance_transform_edt(p['mask'])>H*.028
        for half,sel in [('x_plus',x>.07),('x_minus',x<-.07)]:
            pt=p['rgb'][inside&sel&(t>.64)&(t<.94)]
            if len(pt)<20:raise ValueError('Not enough original Q paint in the individual lobe')
            out[tag+'_'+half]=linear(np.median(pt,axis=0)/255)
    return out

def build(v,prior,ns=80,nx=143,native_height=122):
    H=v['front']['H'];xx,tt,common,ss=masks(v);valid=np.flatnonzero(common.any(0));xs=xx[valid]
    if len(valid)<100 or np.max(np.diff(valid))!=1:raise ValueError('Two Q leaves must share one central distal planform')
    dt=tt[1]-tt[0];dx=xx[1]-xx[0]
    low=[];high=[];bridged=[]
    for j in valid:
        iy=np.flatnonzero(common[:,j]);low.append(tt[iy[0]]-.5*dt);high.append(tt[iy[-1]]+.5*dt)
        bridged.append(np.max(np.r_[0,np.diff(iy)-1])*dt)
    if max(bridged)>.015:raise ValueError('Distal silhouette overhang is not x-monotonic; do not bridge visible negative space.')
    low=np.maximum(CUT,ndi.gaussian_filter1d(low,.003/dx,mode='nearest'));high=ndi.gaussian_filter1d(high,.003/dx,mode='nearest')
    root=xx[common[np.argmin(abs(tt-(CUT+.006)))]]
    xa,xb=xs[0]-.5*dx,xs[-1]+.5*dx;W=xb-xa
    x=(xa+xb)/2-(xb-xa)*.5*np.cos(np.linspace(0,np.pi,nx+2))
    lo=np.interp(x,xs,low);hi=np.interp(x,xs,high);mid=(lo+hi)/2
    half=(hi-lo)*.5;half[[0,-1]]=0
    sb=side_bounds(v['left'],H);za0,za1=sb(lo);zb0,zb1=sb(hi)
    # Chord incline is estimated once from the two measured lateral midpoints, not optimized to a held-out mesh.
    k=((zb0+zb1)-(za0+za1))/(2*np.maximum(.008,hi-lo))
    U=np.where(x>=0,(x-root[-1])/(xb-root[-1]),(root[0]-x)/(root[0]-xa));U=np.clip(U,0,1)
    targets={}
    for name,items in prior['november_leaf_measurements'].items():
        d=np.array([entry['center_depth_W'] for entry in items])
        # Unknown root and tip closure are an explicit continuation of the taper, not new measurements.
        targets[name]=PchipInterpolator([0,.25,.5,.75,1],[2*d[0]-d[1],*d,0])
    nominal=np.where(x>=0,targets['x_plus'](U),targets['x_minus'](U))*W
    amp=.5*nominal*np.sqrt(1+k*k)
    # A tilted, rounded ellipse: fit its center into the *combined* side's safe interval for all points.
    phi=np.linspace(0,2*np.pi,161);ct=np.cos(phi);st=np.sin(phi);tr=mid[:,None]+half[:,None]*ct
    dz=k[:,None]*(tr-mid[:,None])+amp[:,None]*st;zlo,zhi=sb(tr)
    zmin=(zlo-dz).max(1);zmax=(zhi-dz).min(1)
    # The one occluded-depth hypothesis: central crown toward dorsal (rear) support; both swept tips
    # toward the forward edge. Do not independently offset front/back pictures or mirror a mesh.
    mix=.95-.90*smooth(np.abs(x)/(.49*W))
    zm=zmin+(zmax-zmin)*mix
    zm=ndi.gaussian_filter1d(zm,1.,mode='nearest')
    # Keep genuinely conflicting intervals visible; do not thin the section until an old target fits.
    q=np.arange(ns)*2*np.pi/ns;co=np.cos(q);si=np.sin(q)
    vs=[];cols=[];pig=pigment(v,H)
    for i in range(1,len(x)-1):
        t=mid[i]+half[i]*co;z=zm[i]+k[i]*(t-mid[i])+amp[i]*si
        vs.append(np.column_stack([np.full(ns,x[i]),-t,z]))
        label='x_plus' if x[i]>=0 else 'x_minus'
        m=smooth((si+.23)/.46)[:,None]
        cols.append((1-m)*pig['back_'+label]+m*pig['front_'+label])
    V=np.vstack([*vs,[x[0],-mid[0],zm[0]],[x[-1],-mid[-1],zm[-1]]]);C=np.vstack([*cols,cols[0].mean(0),cols[-1].mean(0)])
    F=[]
    for i in range(nx-1):
        for j in range(ns):
            a=i*ns+j;b=i*ns+(j+1)%ns;c=a+ns;d=b+ns;F.extend([(a,c,d),(a,d,b)])
    left=len(V)-2;right=left+1;last=(nx-1)*ns
    for j in range(ns):
        n=(j+1)%ns;F.extend([(left,j,n),(right,last+n,last+j)])
    F=np.asarray(F,np.int32);V=np.asarray(V,'f4');C=np.asarray(C,'f4')
    # At the cut use the registered outer neck support; root and tip IDs remain attached to the
    # actual visible mesh when the Blender fixture moves. These are explicit proxies, not prior bones.
    ids={}
    for lab,rootx,sg in [('x_plus',root[-1],1),('x_minus',root[0],-1)]:
        tips=np.flatnonzero(sg*V[:,0]>=np.max(sg*V[:,0])-.002*W)
        dist=(V[:,0]-rootx)**2+(V[:,1]+CUT)**2
        ri=int(np.argmin(dist));ids[lab]={'root_vertex':ri,'tip_vertices':tips.tolist()}
    info={'cut_t':CUT,'full_transverse_span':float(W),'registration_root_x_H':[float(root[0]),float(root[-1])],
      'side_depth_hypothesis':'Common chordwise slope follows the measured lateral middle; center ranges from dorsal at central crown toward the front at both outward tips. One shared bilateral rule, not inferred depth of each leaf.',
      'guide_too_thick_for_lateral_band_peak_H':float(np.maximum(0,zmin-zmax).max()),
      'guide_infeasible_ring_count_over_1_native_px':int(np.sum(zmin-zmax>1/native_height)),
      'x_monotone_fill_longest_gap_H':float(max(bridged)),'colors_linear':{k:q.tolist() for k,q in pig.items()},
      'prior_center_depth_W':{n:[r['center_depth_W'] for r in l] for n,l in prior['november_leaf_measurements'].items()},
      'ring_count':nx,'ring_vertices':ns,'vertices':len(V),'triangles':len(F)}
    return V,F,C,ids,info

def anchors(vertices,ids,neutral_span):
    a={}
    for key,n in ids.items():
        a[key]={'root_xyz':vertices[n['root_vertex']].tolist(),'tip_xyz':vertices[n['tip_vertices']].mean(0).tolist()}
    return {'source':'December_Q_hypothesis_pair','leaf_landmarks':a,'neutral_full_transverse_span':neutral_span,'dorsal_axis':[0,0,1],
         'normalization_note':'Same neutral transverse span in every pose; independent leaf cuts use landmarks attached to the actual surface.'}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--views',type=Path,required=True);p.add_argument('--evidence',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    force=json.loads((a.views/'viewbook.json').read_text());assert force['form']=='chibi-tail'
    prior=json.loads(a.evidence.read_text(encoding='utf8'))['accepted_chibi_c2_prior']
    V,F,C,ids,info=build(load_views(a.views),prior,native_height=force['inputs']['front']['visible_height_native'])
    volume=np.einsum('ij,ij->i',V[F[:,0]],np.cross(V[F[:,1]],V[F[:,2]])).sum()/6
    if volume<0:F=F[:,[0,2,1]]
    folder=a.out;folder.mkdir(exist_ok=True,parents=True);write(folder/'chibi-flukes.glb',V,F,C)
    np.savez(folder/'fluke-array.npz',positions=V,faces=F,colour=C)
    data={'landmark_ids':ids,**info};(folder/'construction.json').write_text(json.dumps(data,indent=2)+chr(10))
    (folder/'neutral-landmarks.json').write_text(json.dumps(anchors(V,ids,info['full_transverse_span']),indent=2)+chr(10))
    print('Built distinct December geometry from three masks and six scalar historical thicknesses:',len(V),len(F))
if __name__=='__main__':main()
