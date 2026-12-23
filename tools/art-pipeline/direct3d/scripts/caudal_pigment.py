"""Body-relative pigment and conservative outer-fluke shaping for the two real Aqua skins."""
import numpy as np

def smooth(a,b,x):
    t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)

def unit(x):
    return x/np.maximum(np.linalg.norm(x,axis=-1,keepdims=True),1e-12)

def surface_normals(p,f):
    v=np.zeros_like(p);a=np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]])
    for k in range(3):np.add.at(v,f[:,k],a)
    return unit(v)

class CaudalFrame:
    def __init__(self,v,fork):
        self.fork=np.asarray(fork);self.h=np.ptp(v[:,1]);self.span=(self.fork[0]-v[:,0].min(),v[:,0].max()-self.fork[0])
        self.knots=np.linspace(0,1,30);self.cross={}
        for sign in (-1,1):
            u=(v[:,0]-fork[0])*sign/self.span[sign==1]
            distal=(v[:,2]<fork[2]+.23*self.h)&(v[:,1]<fork[1]+.40*self.h)&(u>=0)
            if distal.sum()<100:raise ValueError('unable to locate fluke cross sections')
            vals=[]
            for x in self.knots:
                w=np.flatnonzero(distal&(abs(u-x)<.035))
                if len(w)<22:w=np.flatnonzero(distal)[np.argsort(abs(u[distal]-x))[:40]]
                row=v[w]
                vals.append([np.quantile(row[:,2],.015),np.quantile(row[:,2],.985),np.quantile(row[:,1],.015),np.quantile(row[:,1],.985)])
            self.cross[sign]=np.asarray(vals)
    def sample(self,p):
        dx=p[:,0]-self.fork[0];u=abs(dx)/np.where(dx<0,self.span[0],self.span[1]);vals=np.empty((len(p),4))
        for sign in (-1,1):
            sel=dx<0 if sign<0 else dx>=0
            for k in range(4):vals[sel,k]=np.interp(u[sel],self.knots,self.cross[sign][:,k])
        zl,zh,yl,yh=vals.T;c=np.clip((zh-p[:,2])/np.maximum(zh-zl,.015*self.h),-.1,1.1)
        near=smooth(self.fork[1]+.44*self.h,self.fork[1]+.23*self.h,p[:,1]);dist=smooth(self.fork[2]+.03*self.h,self.fork[2]-.12*self.h,p[:,2])
        leaf=near*(1-(1-smooth(.13,.51,u))*(1-dist))
        return dx,u,c,leaf,vals

def rounded_shape(v,f,chart):
    _,u,_,leaf,sec=chart.sample(v);sel=leaf*smooth(.36,.64,u)
    # Taubin pair suppresses small stepped ridges on the distal guide without shifting the tail socket or scaling the whole lobe.
    ed=np.unique(np.sort(np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]),axis=1),axis=0)
    aa=np.r_[ed[:,0],ed[:,1]];bb=np.r_[ed[:,1],ed[:,0]];n=np.maximum(np.bincount(aa,minlength=len(v)),1)
    p=v.copy()
    for gain in (.38,-.35)*4:
        avg=np.column_stack([np.bincount(aa,weights=p[bb,k],minlength=len(v))/n for k in range(3)])
        p+=(gain*sel)[:,None]*(avg-p)
    # Keep span and the centre pad. Round the last third of each leaf around its own chord and thickness centre.
    tip=leaf*smooth(.69,.975,u);zc=(sec[:,0]+sec[:,1])/2;yc=(sec[:,2]+sec[:,3])/2
    p[:,2]-=.115*tip*(p[:,2]-zc);p[:,1]-=.065*tip*(p[:,1]-yc)
    shift=p-v;length=np.linalg.norm(shift,axis=1);return v+shift*np.minimum(1,.012*chart.h/np.maximum(length,1e-12))[:,None]


def fit_fluke_displacement(v, desired, f):
    """Damp only fragile local fans, preserving the target on the rest of each lobe."""
    def face_vec(p):
        a,b,c=p[f].transpose(1,0,2)
        return np.cross(b-a,c-a)
    base=face_vec(v);length=np.linalg.norm(base,axis=1);n0=surface_normals(v,f);shift=desired-v;scale=np.ones(len(v))
    ed=np.unique(np.sort(np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]),axis=1),axis=0)
    for it in range(36):
        goal=v+scale[:,None]*shift;fx=face_vec(goal);m=np.linalg.norm(fx,axis=1)
        near=(m>1e-16)&(length>1e-16);cos=np.ones(len(f));cos[near]=np.einsum('ij,ij->i',fx[near],base[near])/(m[near]*length[near])
        fan=np.einsum('ij,ij->i',n0,surface_normals(goal,f));bad=fan<.20
        bad[f[near&((cos<.20)|(m<.18*length))].ravel()]=True
        if not bad.any():break
        halo=bad.copy();halo[ed[bad[ed].any(axis=1)].ravel()]=True
        scale[halo]*=.80;scale[bad]*=.38
        if it>=12:scale[bad]=0
    else:raise ValueError('unable to preserve local triangle orientations')
    moved=np.linalg.norm(shift,axis=1)>1e-7
    return goal,{'minimumFaceCosine':round(float(cos[near].min()),5),'fullSculptFraction':round(float((scale[moved]>.99).mean()),4),'dampedVertices':int((moved&(scale<.99)).sum()),'iterations':it+1}

def transferred_normals(v,p,f,authored):
    a=surface_normals(v,f);b=surface_normals(p,f);c=(a*b).sum(1);rot=np.cross(a,b)
    out=unit(authored+np.cross(rot,authored)+np.cross(rot,np.cross(rot,authored))/np.maximum(1+c[:,None],1e-6))
    return out, float(c.min())

def fields(p,n,chart,chain):
    dx,u,chord,leaf,sect=chart.sample(p);chain=np.asarray(chain);a=chain[:-1];b=chain[1:];d=b-a;length=np.linalg.norm(d,axis=1);arc=np.r_[0,np.cumsum(length)]
    best=np.full(len(p),np.inf);along=np.zeros(len(p));dn=np.zeros(len(p));lat=np.zeros(len(p))
    for k in range(len(d)):
        t=np.clip(((p-a[k])@d[k])/(length[k]**2),0,1);pos=a[k]+t[:,None]*d[k];dist=np.linalg.norm(p-pos,axis=1);ok=dist<best
        dor=unit(np.array([0.,-d[k,2],d[k,1]]));best[ok]=dist[ok];along[ok]=(arc[k]+t[ok]*length[k])/arc[-1];dn[ok]=n[ok]@dor
        lat[ok]=(p[ok,0]-pos[ok,0])/np.maximum(dist[ok],.005)
    return np.column_stack((u,chord,leaf,dn,n[:,1],along,np.clip(lat,-1,1),np.where(dx>=0,1.,-1.),np.clip((sect[:,3]-p[:,1])/np.maximum(sect[:,3]-sect[:,2],.015*chart.h),0,1)))

def mix(a,b,w):return np.asarray(a)*(1-w[:,None])+np.asarray(b)*w[:,None]


class PaintedFlukes:
    """A body-relative sampling chart for the owner's 1024×1536 Mature rear standing painting.

    The two native sides carry the original, unequal streak lengths. The top guide passes under
    the shoes and the lower edge is located from blue-over-green-over-red, excluding cast shadow.
    """
    def __init__(self,rgb):
        a=np.asarray(rgb)
        if a.shape!=(1536,1024,3):raise ValueError('expected the retained 1024×1536 Mature rear reference')
        self.rgb=a.astype(np.uint8,copy=False);self.center=512.;self.spans=[353.,352.]
        u=np.array([0,.04,.10,.18,.26,.36,.46,.60,.72,.82,.91,.97,1.])
        top=[1353,1357,1364,1375,1381,1386,1389,1395,1405,1420,1444,1466,1486]
        columns=np.arange(1024);frac=abs(columns-self.center)/np.where(columns<self.center,self.spans[0],self.spans[1])
        self.top=np.interp(frac,u,top)
        y=np.arange(1340,1492);r,g,b=self.rgb[y].astype('int16').transpose(2,0,1)
        hair_free=(g-r>9)&(b>g+4)&(b>135)&(y[:,None]>=self.top[None,:])
        bottom=np.max(np.where(hair_free,y[:,None],0),axis=0)
        # Select the innermost of the five nearest per-column limits, staying inside blue paint at the tips.
        bottom=np.median(np.stack([np.roll(bottom,k) for k in (-2,-1,0,1,2)]),axis=0)
        self.bottom=np.maximum(self.top+1,bottom-2.5);probe=self.rgb[1440,[310,730]].mean(0)
        if (self.bottom[310]-self.top[310])<45 or probe[1]<probe[0]+15 or probe[2]<200:raise ValueError('rear paint landmarks do not match the supplied source')
    def sample(self,u,orientation,t):
        # Avoid the white surround and the cast shadow; no garment pixels are sampled.
        sx=self.center+np.clip(u,.012,.986)*np.where(orientation<0,-self.spans[0],self.spans[1])
        ix=np.floor(sx).astype(int);fx=sx-ix;top=np.interp(sx,np.arange(1024),self.top)
        bottom=np.interp(sx,np.arange(1024),self.bottom);sy=top+(bottom-top)*(.025+.95*np.clip(t,0,1))
        iy=np.floor(sy).astype(int);fy=sy-iy
        row0=mix(self.rgb[iy,ix],self.rgb[iy,ix+1],fx);row1=mix(self.rgb[iy+1,ix],self.rgb[iy+1,ix+1],fx)
        return mix(row0,row1,fy)


def opposed_leaf_paint(points, old_rgb, chart, front_rgb, rear):
    """Transfer the retained Mature fluke paintings onto both sides of a Chibi leaf.

    The back reference supplies both lobes and the occluded middle of the front.
    The front reference only samples the two unobstructed wings outside the shoes.
    Both colours meet across the rounded thickness of each real leaf, in its local
    height and depth coordinates. The returned weights keep the tail shaft intact.
    """
    p=np.asarray(points, dtype=float); old=np.asarray(old_rgb,dtype=float)
    front=np.asarray(front_rgb)
    if front.shape!=(1536,1024,3) or not np.isfinite(p).all() or old.shape!=p.shape:
        raise ValueError('Expected the retained Mature front and finite Chibi RGB/positions')
    dx,u,c,leaf,section=chart.sample(p);u=np.clip(u,0,1);c=np.clip(c,0,1)
    height=np.clip((section[:,3]-p[:,1])/np.maximum(section[:,3]-section[:,2],.015*chart.h),0,1)
    front_side=np.where(dx<0,-1,1);rear_side=-front_side
    sx=511+front_side*np.where(front_side<0,300,299)*np.clip(u,.37,.974)
    rows=np.arange(1285,1431)
    r,g,b=front[rows].astype('int16').transpose(2,0,1)
    blue=(b>132)&(b>g+7)&(b>r+20)&(g>r+2)
    lo=np.min(np.where(blue,rows[:,None],np.inf),axis=0)
    hi=np.max(np.where(blue,rows[:,None],-np.inf),axis=0)
    if not np.isfinite(lo[np.r_[214:401,621:806]]).all():
        raise ValueError('Front fluke silhouette does not meet the retained artwork landmarks')
    ix=sx.astype(int);fx=sx-ix
    top=(1-fx)*lo[ix]+fx*lo[ix+1]+2.1;bottom=(1-fx)*hi[ix]+fx*hi[ix+1]-2.6
    if not np.all(np.isfinite(top)&np.isfinite(bottom)&(bottom>top)):
        raise ValueError('Front material sample left the visible, unoccluded paint')
    fh=np.clip(.85*height+.15*(1-c),0,1);bh=np.clip(.89*height+.11*c,0,1)
    sy=top+(bottom-top)*(.025+.95*fh);iy=sy.astype(int);fy=sy-iy
    front_color=mix(mix(front[iy,ix].astype(float),front[iy,ix+1].astype(float),fx),
                    mix(front[iy+1,ix].astype(float),front[iy+1,ix+1].astype(float),fx),fy)
    rear_color=rear.sample(np.clip(u,.014,.977),rear_side,bh)
    fw=(1-smooth(.17,.83,c))*smooth(.355,.49,u)
    color=mix(rear_color,front_color,fw)*.96+np.array([36.,77.,155.])*.04
    coverage=leaf*smooth(.046,.26,u)*(1-.12*smooth(.966,1.,u))
    return mix(old,color,coverage),coverage


def pigment(info,reference):
    # RGB here is the actual sRGB-encoded glTF atlas. Widths below are relative to local leaf chord, not screen pixels.
    u,c,leaf,dorsal,up,along,lat,side,vertical=info.T
    belly=smooth(.11,-.55,dorsal)
    shaft=mix([35,67,157],[59,115,195],.54*np.abs(lat)+.19*along);shaft=mix(shaft,[222,225,241],belly*.94)
    stripe=np.exp(-((abs(lat)-(.31+.10*np.sin(2.8*along)))/.061)**2)*smooth(.16,.63,dorsal)*smooth(.16,.77,along)
    shaft=mix(shaft,[151,209,240],.31*stripe)
    edge=(1-smooth(.016,.165,np.minimum(c,1-c)))*smooth(.20,.54,u)
    body=mix([32,61,153],[38,125,206],.22+.54*u+.13*(1-np.clip(c,0,1)))
    body=mix(body,[120,203,232],edge*.69)
    # Pearl on the underside belongs mainly to the proximal belly; both outer blades retain blue on their underside.
    under=smooth(.06,-.65,up)*(1-smooth(.14,.50,u))
    body=mix(body,[211,221,239],.64*under)
    # Back-view pigment follows the supported surface height and chord; actual tips, fork and all skin weights remain form-specific.
    native=reference.sample(u,side,.82*vertical+.18*np.clip(c,0,1))
    dorsal_vis=.14+.86*smooth(-.40,.38,up)
    body=mix(body,native,.96*dorsal_vis*(.58+.42*smooth(.015,.24,u)))
    return np.uint8(np.clip(np.rint(mix(shaft,body,leaf)),0,255))
