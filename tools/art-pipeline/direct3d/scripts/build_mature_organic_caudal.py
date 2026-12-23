"""Build the welded Mature shaft, Y-saddle and paired flukes on an existing weighted GLB.

This CLI works on private review outputs only. The source GLB, retained owner art and
derived camera/shape profile are inputs, never packaged with this module. Example:

    python build_mature_organic_caudal.py --source baseline.glb --poses poses.json --pose 0 \
        --calibration profile.json --slots slots.json \
        --out .local/reviews/volume-graft/mature/organic-y/replay/Aqua.glb

The pose file is a desktop world-matrix capture: poses[POSE].world, or a single
world array of column-major 4x4s. The source one-primitive tail must have four
weights, skin joints and inverse-bind matrices. The calibration JSON is a private
schema-1 profile, covering the accepted 0/45/135/180 cameras. camera defines the
capture viewport/crop, relative eye/target, half-FOV and output review rectangle.
registration names waist/floor ordinates and original rear span/floor; shaft rows
are t, span fraction, centre-depth metres, depth radius metres and x-centre
fraction; fluke rows are |x|/span, upper/lower art ordinates, centre-depth metres
and depth radius metres.
Optional outer_controls change only centre-depth and radius at sampled half-spans;
foil.section_rows set local obliquity, fore bias and arch. smooth_cap retains
finite endpoint curvature; material.cap_pigment continues same-side rim colour. saddle gives the aperture and tangents; support gives
the fore-aft shift, local floor camber and onset; rig names the hip, seven shaft
joints and negative-/positive-chart fluke joints in the original skin. Either
pass --slots for the retained 180 image, --rear-art for that image directly, or
--paint-chart for an already derived NPZ RGB chart (sides x radius x chord x RGB,
uint8; sides in negative, positive order). No independent 90 image is loaded.
"""

import argparse
from collections import defaultdict, deque
import io
import json
from pathlib import Path
import struct
import sys

import numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator as PP
from scipy.spatial import cKDTree

from caudal_pigment import PaintedFlukes, surface_normals, unit
from local_paths import REPO
from runtime_review_skin import RuntimeSkin


PROFILE_KEYS = {
    'rig': 'node hip shaft flukes',
    'camera': 'eye_in_body_heights target_in_body_heights half_fov_deg capture_index crop viewport_px review_rect',
    'registration': 'waist_y floor_y rear_art_span rear_art_floor',
    'shaft': 'rows clip_t end_t collar_blend_t weight_centres weight_sigma',
    'fluke': 'rows cap_start end_y cross_camber articulation_t tip_weight',
    'saddle': 'box_halfspan aperture_halfspan aperture_sweep phase leaf_derivative stalk_derivative',
    'support': 'setback_m setback_start setback_interval minimum_m pad_m pad_at_span pad_sigma tip_m tip_onset tip_ramp vertical_setback_compensation',
    'material': 'radius_onset_t radius_interval_t belly_onset_t belly_interval_t',
}


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def profile_arrays(cal):
    if cal['schema'] != 1 or sorted(cal['retained_yaws']) != [0, 45, 135, 180]:
        raise ValueError('Expected the four retained source yaws (0, 45, 135, 180), schema 1')
    for section_name, fields in PROFILE_KEYS.items():
        missing = set(fields.split()) - set(cal[section_name])
        if missing:
            raise ValueError(section_name + ' missing: ' + ', '.join(sorted(missing)))
    def rows(key):
        a = np.asarray(cal[key]['rows'], dtype=float)
        if a.ndim != 2 or a.shape[0] < 4 or a.shape[1] != 5 or not np.isfinite(a).all():
            raise ValueError(key + '.rows must be a finite Nx5 section table')
        if np.any(np.diff(a[:, 0]) <= 0):
            raise ValueError(key + ' stations must be strictly increasing')
        return a.T
    shaft, leaf = rows('shaft'), rows('fluke')
    if np.min(shaft[1]) <= 0 or np.min(shaft[3]) <= 0:
        raise ValueError('Shaft span and depth radius must be positive')
    if leaf[0][0] != 0 or leaf[0][-1] != .5 or np.any(leaf[1] > leaf[2]) or np.min(leaf[4]) < 0:
        raise ValueError('Fluke must cover half the span, with ordered top/bottom and nonnegative depth')
    sc, slot = cal['shaft'], cal['saddle']
    if not (shaft[0][0] <= sc['clip_t'] < sc['end_t'] < shaft[0][-1]) or sc['weight_sigma'] <= 0:
        raise ValueError('Invalid collar, shaft end or weight width')
    if len(sc['weight_centres']) != 8 or not 0 < slot['aperture_halfspan'] < slot['box_halfspan'] < .48:
        raise ValueError('Invalid chain weight centres or saddle aperture')
    fc = cal['fluke']
    if 'world_span_m' in fc and (not np.isfinite(fc['world_span_m']) or fc['world_span_m'] <= 0):
        raise ValueError('world_span_m must be a positive finite metre extent')
    if 'outer_controls' in fc:
        a = np.asarray(fc['outer_controls'], dtype=float)
        if a.ndim != 2 or a.shape[1] != 3 or len(a) < 2 or not np.isfinite(a).all() or np.any(np.diff(a[:,0]) <= 0) or a[0,0] != 0 or a[-1,0] != .5 or np.min(a[:,2]) <= 0:
            raise ValueError('outer_controls: increasing |x|/span, centre-depth shift m and positive radius scale')
    if 'foil' in fc:
        q = fc['foil']
        a = np.asarray(q['section_rows'], dtype=float)
        if not 0 <= q['start'] < q['full'] <= .5 or a.ndim != 2 or a.shape[1] != 4 or len(a) < 2 or not np.isfinite(a).all() or np.any(np.diff(a[:,0]) <= 0) or np.max(abs(a[:,1:3])) >= 1:
            raise ValueError('foil: increasing half-span, obliquity, fore bias and arch; transition inside half-span')
    if 'cap_pigment' in cal['material']:
        q = cal['material']['cap_pigment']
        if not (0 <= q['start'] < q['full'] <= 1 and 0 <= q['sample_radius'] <= 1 and ('pole_chord' not in q or 0 <= q['pole_chord'] <= 1 and 0 <= q['pole_start'] < 1)):
            raise ValueError('cap_pigment blend or chord sample outside normalised chart')
    if 'edge_roll' in cal['material']:
        q = cal['material']['edge_roll']
        if not (0 <= q['start'] < q['start']+q['ramp'] <= .5 and all(0 <= q[k] <= 1 for k in ['lip_chord','strength','fork'])):
            raise ValueError('edge_roll: positive local span ramp and normalised lip/strength/fork parameters')
    if 'round_blade' in fc:
        q = fc['round_blade']
        if not 0 < q.get('blend_start',q['station']) <= q['station'] < q['fully_rolled'] < .5 or not -1 < q['radial_tangent'] <= 0:
            raise ValueError('Round blade must terminate within half-span with a real elliptical cap')
    return shaft, leaf


def joint_roles(names, rig):
    chain = [rig['hip'], *rig['shaft']]
    want = [*chain, *rig['flukes']]
    if len(chain) != 8 or len(rig['flukes']) != 2 or len(set(want)) != 10:
        raise ValueError('Expected one hip, seven caudal joints and two distinct local fluke joints')
    if any(names.count(n) != 1 for n in want):
        raise ValueError('Required named caudal joints must occur exactly once in the supplied skin')
    return np.array([names.index(n) for n in chain]), np.array([names.index(n) for n in rig['flukes']])


def section(q, faces, axis, at):
    tri = q[faces]
    d = tri[:, :, axis] - at
    keep = (d.min(1) <= 0) & (d.max(1) >= 0)
    tri, d = tri[keep], d[keep]
    hits = []
    for i, j in ((0, 1), (1, 2), (2, 0)):
        mask = (d[:, i] * d[:, j] <= 0) & (abs(d[:, i] - d[:, j]) > 1e-12)
        t = d[mask, i] / (d[mask, i] - d[mask, j])
        hits.extend((tri[mask, i] + t[:, None] * (tri[mask, j] - tri[mask, i]))[:, 1-axis])
    return [min(hits), max(hits)] if hits else [float('nan')] * 2


def rear_camera(s, spec, capture):
    spans = [s.a(p['attributes']['POSITION'])[:, 1] for m in s.json['meshes'] for p in m['primitives']]
    h = max(y.max() for y in spans) - min(y.min() for y in spans)
    eye, target = h*np.asarray(spec['eye_in_body_heights']), h*np.asarray(spec['target_in_body_heights'])
    z = unit(eye - target)
    right = unit(np.cross([0, 1, 0], z))
    up = np.cross(z, right)
    gain = 1 / np.tan(np.deg2rad(spec['half_fov_deg']))
    rect = spec['crop'] if capture is None else capture['cameras'][spec['capture_index']]['crop']
    l, t, w, ch = rect
    ox, oy, rw, rh = spec['review_rect']
    vx, vy = np.array(spec['viewport_px']) * .5
    if min(w, ch, vx, vy, rw, rh) <= 0 or np.linalg.norm(right) < .5:
        raise ValueError('Degenerate registered rear camera')
    def project(pos):
        d = np.asarray(pos) - eye
        den = -(d @ z)
        if np.any(den <= 1e-7):
            raise ValueError('Surface is behind registered camera')
        a, b = vx*(1+gain*(d@right)/den), vy*(1-gain*(d@up)/den)
        return np.c_[ox+(a-l)*rw/w, oy+(b-t)*rh/ch]
    return project


class ArrayPaint:
    def __init__(self, rgb):
        self.rgb = np.asarray(rgb)
        if self.rgb.ndim != 4 or self.rgb.shape[0] != 2 or self.rgb.shape[-1] != 3 or min(self.rgb.shape[1:3]) < 2 or self.rgb.dtype != np.uint8:
            raise ValueError('Paint chart: uint8 RGB[2, radius, chord, 3]')
    def sample(self, u, sign, t):
        p = self.rgb
        a = np.clip(u, 0, 1)*(p.shape[1]-1)
        b = np.clip(t, 0, 1)*(p.shape[2]-1)
        ii, jj = np.floor(a).astype(int), np.floor(b).astype(int)
        i2, j2 = np.minimum(ii+1, p.shape[1]-1), np.minimum(jj+1, p.shape[2]-1)
        d, e = (a-ii)[:, None], (b-jj)[:, None]
        side = (sign >= 0).astype(int)
        return ((1-d)*(1-e)*p[side, ii, jj] + d*(1-e)*p[side, i2, jj] +
                (1-d)*e*p[side, ii, j2] + d*e*p[side, i2, j2])


def load_paint(args):
    if args.paint_chart:
        with np.load(args.paint_chart, allow_pickle=False) as saved:
            return ArrayPaint(saved['rgb'].copy())
    if args.slots:
        path = args.slots.resolve(strict=True)
        slots = [row for row in read_json(path)['forms']['mature'] if row['yaw'] in (0, 45, 135, 180)]
        if sorted(r['yaw'] for r in slots) != [0, 45, 135, 180]:
            raise ValueError('Expected exactly one retained entry per requested yaw')
        path2 = (path.parent / next(r['source'] for r in slots if r['yaw'] == 180)).resolve(strict=True)
        if not path2.is_relative_to(path.parent.parent) or path2.suffix.lower() != '.png':
            raise ValueError('The retained rear source must be within the local art workspace')
    else:
        path2 = args.rear_art.resolve(strict=True)
    with Image.open(path2) as image:
        return PaintedFlukes(np.array(image.convert('RGB')))


def load_source(path, pose_data, pose_key, cal, capture):
    s = RuntimeSkin(path)
    j = s.json
    nodes = [n for n in j['nodes'] if n.get('name') == cal['rig']['node']]
    if len(nodes) != 1 or 'skin' not in nodes[0]:
        raise ValueError('Expected one matching, weighted tail node')
    node = nodes[0]
    if sum(n.get('mesh') == node['mesh'] for n in j['nodes']) != 1:
        raise ValueError('Tail mesh is instanced; replacing it would change another node')
    prims = j['meshes'][node['mesh']]['primitives']
    if len(prims) != 1 or prims[0].get('mode', 4) != 4 or prims[0].get('targets'):
        raise ValueError('Expected one indexed triangle primitive on the caudal node')
    pr = prims[0]
    at = pr['attributes']
    skin = j['skins'][node['skin']]
    jids = skin['joints']
    names = [j['nodes'][i].get('name', '') for i in jids]
    chain, leaves = joint_roles(names, cal['rig'])
    raw = pose_data['poses'][pose_key] if 'poses' in pose_data else pose_data
    wc = np.asarray(raw['world'], dtype=float).reshape(-1, 4, 4).transpose(0, 2, 1)
    if wc.shape[0] != len(j['nodes']) or not np.isfinite(wc).all():
        raise ValueError('World-matrix capture does not cover this GLB node layout')
    ib = s.a(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
    pal = wc[jids] @ ib
    pos = s.a(at['POSITION'])
    ids, weight = s.a(at['JOINTS_0']), s.a(at['WEIGHTS_0']).astype(float)
    if (weight.shape != (len(pos),4) or np.any(weight.sum(1) <= 0) or
            np.any(weight < 0) or np.any(ids >= len(jids)) or not np.isfinite(weight).all()):
        raise ValueError('Tail must have valid four-slot weights')
    weight /= weight.sum(1)[:, None]
    m = sum(pal[ids[:, k], :3] * weight[:, k, None, None] for k in range(4))
    old = np.einsum('nij,nj->ni', m[:, :, :3], pos) + m[:, :, 3]
    ow = np.zeros((len(pos), len(jids)))
    for k in range(4):
        np.add.at(ow, (np.arange(len(pos)), ids[:, k]), weight[:, k])
    of = s.a(pr['indices']).reshape(-1, 3)
    project = rear_camera(s, cal['camera'], capture)
    return s, pr, names, jids, pal, old, of, ow, chain, leaves, project


def owned_output(path, repo=REPO):
    out = Path(path).resolve()
    root = (Path(repo)/'.local'/'reviews').resolve()
    if not out.is_relative_to(root) or out == root:
        raise ValueError("Write generated files only below this checkout's .local/reviews/")
    return out


def build(source, pose_data, pose_key, cal, paint, output, capture=None, save_surface=False):
    (s, pr, names, jids, pal, old, of, oW, chain_ids, leaf_ids, project) = load_source(
        source, pose_data, pose_key, cal, capture)
    j = s.json
    seg, fr = profile_arrays(cal)
    sc, fc, sy, contact = cal['shaft'], cal['fluke'], cal['saddle'], cal['support']
    reg = cal['registration']
    Y0, FLOOR = reg['waist_y'], reg['floor_y']
    art_floor, art_span = reg['rear_art_floor'], reg['rear_art_span']
    H = FLOOR-Y0
    if H <= 0 or art_span <= 0:
        raise ValueError('Invalid registered waist/floor or span')
    oldq = project(old)
    W = np.ptp(oldq[:, 0])
    C = (oldq[:, 0].max()+oldq[:, 0].min())/2
    def toplane(v):
        q=project(v)
        return np.c_[(q[:,0]-C)/W,q[:,1],v[:,2]]
    def toworld(q):
        q=np.atleast_2d(q)
        v=np.c_[np.zeros(len(q)),np.full(len(q),.5),q[:,2]]
        eps=.0003
        for _ in range(4):
            p=project(v)[:,1]
            g=(project(v+[0,eps,0])[:,1]-p)/eps
            v[:,1]+=(q[:,1]-p)/g
        p=project(v)[:,0]
        g=(project(v+[eps,0,0])[:,0]-p)/eps
        v[:,0]+=(q[:,0]*W+C-p)/g
        return v
    def ease(x):
        t=np.clip(x,0,1)
        return t*t*(3-2*t)
    def pchip(a,b,clamp=True):
        f=PP(a,b)
        def run(q):
            return f(np.clip(q,a[0],a[-1]) if clamp else q)
        return run
    def cyl(t,theta):
        u=np.asarray(theta)
        width=float(S_W(t))
        zc=float(S_Z(t))
        zr=float(S_R(t))
        cc=float(S_C(t))
        return np.column_stack([cc+.5*width*np.cos(u),np.full_like(u,Y0+t*H),zc+zr*np.sin(u)])
    def crop_mesh(cf):
        # Crop in model space by a projective image plane. Owning face indices survive without angular reindexing.
        ri,rev=np.unique(np.round(old,7),axis=0,return_index=True,return_inverse=True)[1:]
        po=old[ri]
        q=toplane(po)
        weights=oW[ri]
        f0=rev[of].reshape(-1,3)
        cut=Y0+cf*H
        vert=[]
        ww=[]
        inds={}
        edge={}
        faces=[]
        def vertex(i):
            if i not in inds:
                inds[i]=len(vert)
                vert.append(q[i])
                ww.append(weights[i])
            return inds[i]
        def intersect(i,k):
            e=(min(i,k),max(i,k))
            if e not in edge:
                da=q[i,1]-cut
                db=q[k,1]-cut
                a=da/(da-db)
                for _ in range(2):
                    small=.0005
                    g=(project((po[i]+(a+small)*(po[k]-po[i]))[None])[0,1]-project((po[i]+a*(po[k]-po[i]))[None])[0,1])/small
                    a-=(project((po[i]+a*(po[k]-po[i]))[None])[0,1]-cut)/g
                vv=po[i]+a*(po[k]-po[i])
                qq=toplane(vv[None])[0]
                qq[1]=cut
                edge[e]=len(vert)
                vert.append(qq)
                ww.append(weights[i]*(1-a)+weights[k]*a)
            return edge[e]
        for t in f0[(q[f0,1].min(1)<cut)]:
            if len(set(t))!=3:
                continue
            polygon=[]
            for i,k in zip(t,np.roll(t,-1)):
                ia=q[i,1]<cut
                ib=q[k,1]<cut
                if ia:
                    polygon.append(vertex(i))
                if ia!=ib:
                    polygon.append(intersect(i,k))
            for n in range(len(polygon)-2):
                faces.append([polygon[0],polygon[n+1],polygon[n+2]])
        vs=np.array(vert)
        wt=np.array(ww)
        ff=np.array(faces)
        ei=np.sort(np.concatenate([ff[:,[0,1]],ff[:,[1,2]],ff[:,[2,0]]]),1)
        u,c=np.unique(ei,axis=0,return_counts=True)
        boundary=u[c==1]
        assert np.max(abs(vs[boundary,1]-cut))<1e-5,('holes in collar',vs[boundary,1].min(),cut)
        ring=np.unique(boundary)
        rrq=vs[ring]
        xc=(rrq[:,0].max()+rrq[:,0].min())/2
        zc=(rrq[:,2].max()+rrq[:,2].min())/2
        angle=np.mod(np.arctan2((rrq[:,2]-zc)/np.ptp(rrq[:,2]),(rrq[:,0]-xc)/np.ptp(rrq[:,0])),2*np.pi)
        ii=np.argsort(angle)
        ring=ring[ii]
        angle=angle[ii]
        # Angular monotonicity is verified against the actual topological boundary rather than sorted by angle blindly.
        aa=np.sort(np.c_[ring,np.roll(ring,-1)],1)
        assert set(map(tuple,aa))==set(map(tuple,boundary)),('nonradial clip',len(boundary))
        return vs,wt,ff,ring,angle
    def sample(d,th,ang):
        return np.stack([np.interp(th,ang,d[:,k],period=2*np.pi) for k in range(d.shape[1])],axis=1)
    # Four-view calibrated sections: rear width, oblique depth and body-relative centre offsets.
    st=seg[0]
    S_W,S_Z,S_R,S_C=(pchip(st,a) for a in seg[1:])
    cf=sc['clip_t']
    vs0,wt0,fs0,r0,angle0=crop_mesh(cf)
    vs1,wt1,fs1,r1,angle1=crop_mesh(cf+.009)
    V=vs0.tolist()
    FF=fs0.tolist()
    WE=wt0.tolist()
    tag=[0]*len(V)
    def emit(q,w,label):
        i=len(V)
        V.extend(np.asarray(q).tolist())
        WE.extend(np.asarray(w).tolist())
        tag.extend([label]*len(q))
        return np.arange(i,len(V))
    def zzip(a,ta,b,tb):
        i=k=0
        n=len(a)
        m=len(b)
        ta=np.mod(ta,2*np.pi)
        tb=np.mod(tb,2*np.pi)
        while i<n or k<m:
            aa=ta[(i+1)%n]+(2*np.pi if i+1>=n else 0) if i<n else np.inf
            bb=tb[(k+1)%m]+(2*np.pi if k+1>=m else 0) if k<m else np.inf
            if aa<=bb:
                FF.append([a[i%n],a[(i+1)%n],b[k%m]])
                i+=1
            else:
                FF.append([a[i%n],b[(k+1)%m],b[k%m]])
                k+=1
    def bridge(a,b):
        assert len(a)==len(b)
        for i,k in zip(range(len(a)),np.roll(np.arange(len(a)),-1)):
            FF.extend([[a[i],a[k],b[i]],[a[k],b[k],b[i]]])
    def sweight(t):
        # A smooth shared axial field avoids neighbor-dependent caudal segment switches in the sit.
        centers=np.array(sc['weight_centres'])
        sigma=sc['weight_sigma']
        xx=np.exp(-.5*((t-centers)/sigma)**2)
        z=np.zeros(len(jids))
        z[chain_ids]=xx/xx.sum()
        return z
    N=80
    ang=np.arange(N)*2*np.pi/N
    qc=sample(vs0[r0],ang,angle0)
    wc0=sample(wt0[r0],ang,angle0)
    qprev=sample(vs1[r1],ang,angle1)
    qvel=(qprev-qc)/.009
    prev=r0
    aa=angle0
    TEND=sc['end_t']
    for t in np.linspace(cf,TEND,51)[1:]:
        mix=ease((t-cf)/sc['collar_blend_t'])
        q=(qc+qvel*(t-cf))*(1-mix)+cyl(t,ang)*mix
        w=wc0*(1-mix)+sweight(t)*mix
        cur=emit(q,w,1)
        if len(prev)==N:
            bridge(prev,cur)
        else:
            zzip(prev,aa,cur,ang)
        prev=cur
        aa=ang
    shaftEnd=prev.copy()
    # Full transverse lobe tube; spans are camera-units. Every artist-marked outer end remains at +/-0.5 W.
    AK=fr[0]
    Ytop,Ybot,Zbase,ZR=(pchip(AK,a) for a in fr[1:])
    if 'outer_controls' in fc:
        # All corrections are identically zero inside the marked outer band.
        outer=np.asarray(fc['outer_controls'])
        shift=pchip(outer[:,0],outer[:,1])
        gain=pchip(outer[:,0],outer[:,2])
        authored_z,authored_r=Zbase,ZR
        Zbase=lambda u: authored_z(u)+shift(u)
        ZR=lambda u: authored_r(u)*gain(u)
    def profile(u):
        z=np.abs(u)
        top,bot,cz,zr=Ytop(z),Ybot(z),Zbase(z),ZR(z)
        # A final elliptical cap is finite in curvature. The artwork's span is not shortened to obtain a rounded tip.
        k=fc['cap_start']
        d=np.clip((z-k)/(.5-k),0,1)
        tip=z>=k
        am=.5*(Ybot(k)-Ytop(k))
        me=.5*(Ybot(k)+Ytop(k))
        end=fc['end_y']
        rad=np.sqrt(np.maximum(0,1-d*d))
        cm=me+(end-me)*d
        bottom_amp=am*rad
        depth_amp=ZR(k)*rad
        if fc.get('smooth_cap',False):
            # Match both centre and boundary derivatives to the last authored sections;
            # a square-root pole closes the rim round rather than pinching it to a cone.
            dl=.5-k
            e=1e-5
            atop=(Ytop(k+e)-Ytop(k-e))/(2*e)
            abot=(Ybot(k+e)-Ybot(k-e))/(2*e)
            m0=(atop+abot)*.5*dl
            m1=fc.get('cap_end_tangent',.12)*m0
            cm=(2*d**3-3*d*d+1)*me+(d**3-2*d*d+d)*m0+(-2*d**3+3*d*d)*end+(d**3-d*d)*m1
            def rounded_radius(start,start_derivative):
                s=max(-.82,1+2*dl*start_derivative/max(start,1e-8))
                return start*np.sqrt(np.maximum(0.,(1-d)*(1+s*d)))
            bottom_amp=rounded_radius(am,(abot-atop)*.5)
            depth_amp=rounded_radius(ZR(k),(ZR(k+e)-ZR(k-e))/(2*e))
        top=np.where(tip,cm-bottom_amp,top)
        bot=np.where(tip,cm+bottom_amp,bot)
        zr=np.where(tip,depth_amp,zr)
        return top,bot,cz,zr
    def blade_section(u,co,si):
        corr=fc['cross_camber'][0]-fc['cross_camber'][1]*ease(abs(u)/.48)
        shape=(np.sqrt(1-corr**2)*si+corr*co)
        if 'foil' in fc:
            # Hold the annular joint exactly. The outer lobe keeps its image-space height,
            # but the true section becomes a cambered blade with a narrow trailing edge.
            cfg = fc['foil']
            uu = np.abs(u)
            knots = np.asarray(cfg['section_rows'])
            blend = ease((uu-cfg['start'])/(cfg['full']-cfg['start']))
            obliquity = np.interp(uu,knots[:,0],knots[:,1])
            fore = np.interp(uu,knots[:,0],knots[:,2])
            arch = np.interp(uu,knots[:,0],knots[:,3])
            thickness = np.sqrt(1-obliquity**2)*si*(1+fore*co)
            foil = obliquity*co+thickness-arch*(1-co*co)
            shape = (1-blend)*shape+blend*foil
        return shape
    def fluke(u,phi):
        u,phi=np.broadcast_arrays(u,phi)
        a,b,cz,rz=profile(u)
        co=np.cos(phi)
        si=np.sin(phi)
        # Nearer, slightly fuller leading edge and a tapered rear edge. Area centroid moves continuously along the leaf.
        py=.5*(a+b)-.5*(b-a)*co
        shape=blade_section(u,co,si)
        pz=cz+rz*shape
        if 'round_blade' in fc:
            # A homothetic rolled foil, with a single elliptical pole shared by the
            # leading and trailing edges, is convex when seen edge-on. Blend only
            # after the measured mid-wing section without changing the full span.
            cap = fc['round_blade']
            k = cap['station']
            ku = np.full_like(u,k)
            a0,b0,z0,r0 = profile(ku)
            mid = (a0+b0)*.5
            start = cap.get("blend_start",k)
            d = np.clip((np.abs(u)-k)/(.5-k),(start-k)/(.5-k),1)
            e = ease((np.abs(u)-start)/(cap['fully_rolled']-start))
            rr = np.sqrt(np.maximum(0.,(1-d)*(1+(1+2*cap['radial_tangent'])*d)))
            end_z = Zbase(.5)+cap.get('tip_shift_m',0.)
            cp_y = mid+d*(fc['end_y']-mid)
            cp_z = z0+d*(end_z-z0)
            py = (1-e)*py + e*(cp_y-(b0-a0)*.5*co*rr)
            pz = (1-e)*pz + e*(cp_z+r0*blade_section(ku,co,si)*rr)
        return np.stack([u,FLOOR+(py-art_floor)*W/art_span,pz],axis=-1)

    def fweight(u):
        us=np.atleast_1d(u)
        z=np.repeat(sweight(fc['articulation_t'])[None],len(us),axis=0)
        l=fc['tip_weight']*ease((abs(us)-.025)/.275)
        z*=1-l[:,None]
        z[np.arange(len(us)),np.where(us<0,leaf_ids[0],leaf_ids[1])]+=l
        return z
    def line(v):
        return np.linspace(v[0],v[1],v[2]+1)
    BOX=sy['box_halfspan']
    bphi=2*np.pi*14/64
    p0=sy['phase']
    radx=sy['aperture_halfspan']
    radphi=sy['aperture_sweep']
    ux=np.unique(np.r_[line((-.495,-.48,5)),line((-.48,-BOX,35)),line((-BOX,BOX,32)),line((BOX,.48,35)),line((.48,.495,5)),-.4995,-.498,.498,.4995])
    nphi=64
    ph=(np.arange(nphi)-32)*(2*np.pi/nphi)
    ind=np.full((len(ux),nphi),-1,int)
    for i,u in enumerate(ux):
        yy=fluke(np.full(nphi,u),p0+ph)
        sel=~((abs(u)<BOX-1e-8)&(abs(ph)<bphi-1e-8))
        ind[i,sel]=emit(yy[sel],fweight(np.full(np.sum(sel),u)),2)
    for i in range(len(ux)-1):
        for h in range(nphi):
            hn=(h+1)%nphi
            if -BOX < (ux[i]+ux[i+1])*.5 < BOX and -bphi < (ph[h]+np.pi/nphi) < bphi:
                continue
            a,b,c,d=ind[i,h],ind[i+1,h],ind[i+1,hn],ind[i,hn]
            if min(a,b,c,d)<0:
                raise ValueError('cut grid indices')
            FF.extend([[a,b,d],[b,c,d]])
    for i,u in [(0,-.5),(-1,.5)]:
        tip=emit(fluke(np.array([u]),np.array([0.])),fweight(np.array([u])),2)[0]
        for h in range(nphi):
            FF.append([tip,ind[i,h],ind[i,(h+1)%nphi]])
    boxrim=[]
    params=[]
    th=[]
    for i,u in enumerate(ux):
        for h,phi in enumerate(ph):
            if abs(u)>BOX+1e-8 or abs(phi)>bphi+1e-8:
                continue
            if abs(abs(u)-BOX)<1e-8 or abs(abs(phi)-bphi)<1e-8:
                boxrim.append(ind[i,h])
                params.append([u,phi])
                th.append(np.arctan2(phi/bphi,u/BOX)%(2*np.pi))
    ii=np.argsort(th)
    th=np.array(th)[ii]
    prev=np.array(boxrim)[ii]
    bpar=np.array(params)[ii]
    ap=np.c_[radx*np.cos(th),radphi*np.sin(th)]
    for e in np.linspace(0,1,7)[1:]:
        uv=bpar*(1-e)+ap*e
        ring=emit(fluke(uv[:,0],p0+uv[:,1]),fweight(uv[:,0]),2)
        bridge(prev,ring)
        prev=ring
    # Tangent-continuous elliptic Y saddle. Aperture has no interior faces; both leaves join the trunk as one surface.
    A=fluke(ap[:,0],p0+ap[:,1])
    A2=fluke(ap[:,0]*.998,p0+ap[:,1]*.998)
    B=A+(A2-A)*(sy['leaf_derivative']/.002)
    D=cyl(TEND,th)
    E=D+(cyl(TEND+.001,th)-D)*(sy['stalk_derivative']/.001)
    loW=fweight(ap[:,0])
    hiW=sweight(TEND)
    for t in np.linspace(0,1,21)[1:]:
        q=(1-t)**3*A+3*t*(1-t)**2*B+3*t*t*(1-t)*E+t**3*D
        if t>.999:
            break
        w=loW*(1-ease(t))+hiW*ease(t)
        cur=emit(q,w,3)
        bridge(prev,cur)
        prev=cur
    zzip(prev,th,shaftEnd,ang)
    V=np.asarray(V)
    WE=np.asarray(WE)
    FF=np.asarray(FF,np.int32)
    tag=np.asarray(tag)
    # Fixed oblique cameras: both selected the initial free stalk and flukes anterior to the painted anatomy.
    # Keep registered width and the unmodified collar; the calibrated setback acts only below the waist.
    tc=(V[:,1]-Y0)/H
    dz=-contact['setback_m']*ease((tc-contact['setback_start'])/contact['setback_interval'])
    V[:,2]+=dz
    gp=toworld(V)
    # The floor-support recorded matrix field rotates a nominally idle blade downward. Lift each low section as a unit:
    # retain a padded contact at midspan and raise only the rounded free ends, never clamp individual downward-facing vertices.
    u=np.abs(V[:,0])
    lift=(contact['minimum_m']+contact['pad_m']*np.exp(-((u-contact['pad_at_span'])/contact['pad_sigma'])**2)+contact['tip_m']*ease((u-contact['tip_onset'])/contact['tip_ramp']))*ease(((V[:,1]-Y0)/H-.775)/.072)
    gp[:,1]+=lift+contact['vertical_setback_compensation']*dz*ease((tc-.60)/.24)
    if 'world_span_m' in fc:
        # Perspective calibration alone fixes the image span, not world-space X
        # after the original camera's height/depth mapping. Lock the delivered
        # three-dimensional extent using only the last, still-rounded samples.
        width = float(np.ptp(gp[:,0]))
        axis_mid = .5*(gp[:,0].min()+gp[:,0].max())
        limit = (tag==2)*ease((u-.44)/.045)
        gp[:,0] += .5*(fc['world_span_m']-width)*np.sign(gp[:,0]-axis_mid)*limit
    V=toplane(gp)
    # Restore exact untouched coordinates by using the original model's clipping collar, within projective roundoff.
    edges=defaultdict(list)
    for i,(a,b,c) in enumerate(FF):
        for x,y in [(a,b),(b,c),(c,a)]:
            edges[(min(x,y),max(x,y))].append((i,x<y))
    bad=[(a,len(v)) for a,v in edges.items() if len(v)!=2]
    if bad:
        raise ValueError(('open / multiply used edges',bad[:8],len(bad)))
    orient=np.zeros(len(FF),np.int8)
    orient[0]=1
    q=deque([0])
    while q:
        v=q.popleft()
        for a,b in zip(FF[v],np.roll(FF[v],-1)):
            pair=edges[(min(a,b),max(a,b))]
            neighbor,d=(pair[1] if pair[0][0]==v else pair[0])
            o=orient[v]*(-1 if d==(a<b) else 1)
            if orient[neighbor]==0:
                orient[neighbor]=o
                q.append(neighbor)
            elif orient[neighbor]!=o:
                raise ValueError('nonorientable surface')
    if np.any(orient==0):
        raise ValueError('Disconnected caudal shell')
    FF[orient<0]=FF[orient<0][:,::-1]
    def volume(p,f):
        a,b,c=p[f].transpose(1,0,2)
        return np.einsum('ij,ij->i',a,np.cross(b,c)).sum()/6
    if len(V)-len(edges)+len(FF)!=2:
        raise ValueError('Expected a single genus-zero caudal skin')
    if volume(gp,FF)<0:
        FF=FF[:,::-1]
    jj=np.argsort(-WE,axis=1)[:,:4]
    ws=np.take_along_axis(WE,jj,axis=1)
    ws/=ws.sum(1,keepdims=True)
    ma=sum(pal[jj[:,k],:3]*ws[:,k,None,None] for k in range(4))
    bp=np.linalg.solve(ma[:,:,:3],(gp-ma[:,:,3])[...,None])[...,0]
    ng=surface_normals(gp,FF)
    ln=unit(np.linalg.solve(ma[:,:,:3],ng[...,None])[...,0])
    def geo_stats():
        def measure(q,t):
            return np.ptp(section(q,FF,1,Y0+t*H))/W
        pp=project(gp)
        w=np.ptp(pp[:,0])
        cen=np.mean([pp[:,0].min(),pp[:,0].max()])
        leaf=[np.ptp(section(pp,FF,0,cen+u*w))/W for u in (-.30,.30)]
        df=np.cross(gp[FF[:,1]]-gp[FF[:,0]],gp[FF[:,2]]-gp[FF[:,0]])
        a=np.linalg.norm(df,axis=1)/2
        return {
            'vertices': len(V), 'triangles': len(FF), 'genus0_Euler': int(len(V)-len(edges)+len(FF)),
            'minimumTriangleAreaMm2': float(np.min(a)*1e6), 'calibrationWidthPx': W,
            'outputWidthPx': w, 'rearLeafHeightPerSpan': leaf,
            'shaftRowWidths': {str(t): measure(pp,t) for t in [.25,.35,.40,.48,.60,.66,.72,.77,.78,.79,.80,.82,.86]},
            'volumeLitres': volume(gp,FF)*1000, 'neutralMinY': gp[:,1].min(),
            'sourceNeutralMinY': old[:,1].min(), 'extent': [gp.min(0).tolist(),gp.max(0).tolist()],
            'freeYNotchPerSpan': (pp[:,1].max()-section(pp,FF,0,cen)[1])/W,
            'verticesBy': {str(k): int(sum(tag==k)) for k in range(4)},
            'verticesInfluenced': {names[i]: int(((jj==i)&(ws>.01)).any(1).sum()) for i in np.unique(jj[ws>.01])},
        }
    def pigment():
        # Reproject cobalt/pearl and tapered rays from the retained source illustration onto the rear/dorsal flukes.
        # The shaded hidden belly remains a separate chromatic hypothesis; measured geometry does not depend on paint.
        ref=paint
        # Positive projected U corresponds to the viewer's right, hence direct same-side original sampling.
        u=np.abs(V[:,0])
        ux=np.clip(u/.5,0,1)
        tt,bb,zc,zr=profile(np.minimum(.5,u))
        rows=art_floor+(V[:,1]-FLOOR)*art_span/W
        ratio=np.clip((rows-tt)/np.maximum(bb-tt,3),0,1)
        refl=ref.sample(ux,np.sign(V[:,0]),ratio)/255
        if 'cap_pigment' in cal['material']:
            # A thin source endpoint has only a few painted pixels. Continue both
            # side-specific neighbouring chord colours through the round cap.
            cap = cal['material']['cap_pigment']
            blend = ease((ux-cap['start'])/(cap['full']-cap['start']))
            section_u = np.minimum(ux,cap['sample_radius'])
            side = np.sign(V[:,0])
            if 'pole_chord' in cap:
                # A closed pole has no unique chord coordinate. Carry the neighbouring
                # diffuse, side-specific rim pigment into it instead of sampling one hot row.
                settle = ease((ux-cap['pole_start'])/(1-cap['pole_start']))
                ratio = ratio*(1-settle)+cap['pole_chord']*settle
            pigment_r = np.stack([ref.sample(np.clip(section_u+du,0,1),side,
                                     np.clip(ratio*.79+.08+dr,0,1))
                                 for du,dr in [(-.025,-.07),(-.01,.07),(.02,-.04),(.015,.10)]])
            continuation = np.mean(pigment_r,axis=0)/255
            continuation *= np.asarray(cap['gain'])
            refl = refl*(1-blend[:,None])+continuation*blend[:,None]
        # Distal lobes retain cool blue-violet below; light pearl stays on the transition from shaft belly to proximal underside.
        front=np.clip(ng[:,2],-1,1)
        height_t=(V[:,1]-Y0)/H
        pigment=cal['material']
        across=np.clip(abs((gp[:,0]-.002))/(.09+.04*ease((height_t-pigment['radius_onset_t'])/pigment['radius_interval_t'])),0,1)
        basec=np.tile([.14,.25,.55],(len(gp),1))
        basec+=np.array([.026,.054,.092])*across[:,None]
        belly=ease((front-.08)/.82)*(.75+.16*ease((height_t-pigment['belly_onset_t'])/pigment['belly_interval_t']))*(1-.65*ease((u-.045)/.21))
        shaft=basec*(1-belly[:,None])+np.array([.87,.87,.955])*belly[:,None]
        # Only section-chart skin carries full original rays. Thin diagnostic control points never fake mesh shaping.
        rear=.16+.84*ease((.72-front)/1.03)
        leafDark=np.array([.20,.34,.67])*.34+refl*.66
        blade=leafDark*(1-rear[:,None])+refl*rear[:,None]
        t=(V[:,1]-Y0)/H
        isleaf=ease((t-.77)/.135)
        isleaf=np.maximum(isleaf,ease((u-.042)/.095)*ease((t-.72)/.11))
        if 'edge_roll' in pigment:
            # The upper lip retains the asymmetric streaks of the dorsal original.
            # Its unobserved underside borrows each side's own cobalt instead of a
            # uniform black edge or a second specular line on the hidden skin.
            q=pigment['edge_roll']
            field=ease((u-q['start'])/q['ramp'])*ease((.40-ng[:,1])/.68)
            light_lip=np.exp(-((ratio-q['lip_chord'])/.095)**2)
            field*=q['strength']*(1-.82*light_lip)
            sample=ref.sample(np.minimum(ux,.81),np.sign(V[:,0]),.07+.13*ratio)/255
            blade=blade*(1-field[:,None])+sample*field[:,None]
            # The fork takes only its local source cobalt; shaft, top rim and outer
            # dorsal original are outside this small transitional field.
            valley=(1-ease(u/.145))*ease((t-.795)/.095)*(1-ease((t-.94)/.06))
            col=ref.sample(np.clip(ux,.06,.24),np.sign(V[:,0]),np.full_like(u,.12))/255
            blade=blade*(1-q['fork']*valley[:,None])+col*(q['fork']*valley[:,None])
        return np.clip(shaft*(1-isleaf[:,None])+blade*isleaf[:,None],0,1)
    cols=pigment()
    def append_glb():
        buf=bytearray(s.bin[:j['buffers'][0]['byteLength']])
        def put(a,ctype,ty,target,bb=0):
            a=np.ascontiguousarray(a)
            buf.extend(b'\0'*(-len(buf)%4))
            k=len(j['bufferViews'])
            j['bufferViews'].append({'buffer':0,'byteOffset':len(buf),'byteLength':a.nbytes,'target':target})
            buf.extend(a.tobytes())
            z={'bufferView':k,'componentType':ctype,'count':len(a),'type':ty}
            if bb:
                z.update(min=a.min(0).tolist(),max=a.max(0).tolist())
            j['accessors'].append(z)
            return len(j['accessors'])-1
        # Encode this material study into a standard sRGB lookup (the desktop's non-color-managed shader
        # otherwise displays linear COLOR_0 too dark). A smooth two-dimensional pigment gamut needs no UV seam.
        center=cols.mean(0)
        _,_,basis=np.linalg.svd(cols-center,full_matrices=False)
        raw=(cols-center)@basis.T
        lo=raw[:,:2].min(0)-.008
        hi=raw[:,:2].max(0)+.008
        N=256
        uv=(raw[:,:2]-lo)/(hi-lo)
        grid=np.stack(np.meshgrid((np.arange(N)+.5)/N,(np.arange(N)+.5)/N),-1)
        ab=lo+(hi-lo)*grid.reshape(-1,2)
        dst,kk=cKDTree(raw[:,:2]).query(ab,k=12)
        weights=1/(dst**2+1.e-7)
        weights/=weights.sum(1,keepdims=True)
        third=(raw[kk,2]*weights).sum(1)
        atlas=np.clip(np.rint((center+np.c_[ab,third]@basis)*255),0,255).astype(np.uint8).reshape(N,N,3)
        stream=io.BytesIO()
        Image.fromarray(atlas).save(stream,format='PNG')
        im=stream.getvalue()
        buf.extend(b'\0'*(-len(buf)%4))
        bv=len(j['bufferViews'])
        j['bufferViews'].append({'buffer':0,'byteOffset':len(buf),'byteLength':len(im)})
        buf.extend(im)
        isrc=len(j['images'])
        j['images'].append({'name':'Mature / posterior pigment gamut','bufferView':bv,'mimeType':'image/png'})
        it=len(j['textures'])
        j['textures'].append({'source':isrc})
        ac={'POSITION':put(bp.astype('<f4'),5126,'VEC3',34962,1),'NORMAL':put(ln.astype('<f4'),5126,'VEC3',34962),'JOINTS_0':put(jj.astype('<u2'),5123,'VEC4',34962),'WEIGHTS_0':put(ws.astype('<f4'),5126,'VEC4',34962),'TEXCOORD_0':put(uv.astype('<f4'),5126,'VEC2',34962)}
        mi=len(j['materials'])
        j['materials'].append({'name':'Aqua | caudal cobalt, organic pigment study','pbrMetallicRoughness':{'baseColorTexture':{'index':it},'metallicFactor':0,'roughnessFactor':.46},'doubleSided':False,'extras':{'aquaOutline':False}})
        pr.update(attributes=ac,indices=put(FF.astype('<u4').ravel(),5125,'SCALAR',34963),material=mi)
        j['buffers'][0]['byteLength']=len(buf)
        sj=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode()
        sj+=b' '*(-len(sj)%4)
        buf.extend(b'\0'*(-len(buf)%4))
        blob=struct.pack('<4sII',b'glTF',2,28+len(sj)+len(buf))+struct.pack('<I4s',len(sj),b'JSON')+sj+struct.pack('<I4s',len(buf),b'BIN\0')+buf
        output.write_bytes(blob)
    output.parent.mkdir(parents=True,exist_ok=True)
    append_glb()
    stats=geo_stats()
    output.with_suffix('.metrics.json').write_text(json.dumps(stats,indent=2)+'\n',encoding='utf-8')
    if save_surface:
        np.savez_compressed(output.with_suffix('.surface.npz'),plane=V,posed=gp,rest=bp,faces=FF,normals=ng,tag=tag,colors=cols,joints=jj,weights=ws)
    return stats

def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if list(argv) == ['--describe-profile']:
        print(json.dumps({'schema': 1, 'retained_yaws': [0,45,135,180],
                          'object_fields': {k: v.split() for k,v in PROFILE_KEYS.items()},
                          'optional_distal_fields': {'fluke.outer_controls': ['half_span','depth_shift_m','depth_radius_scale'], 'fluke.foil.section_rows': ['half_span','obliquity','fore_bias','camber'], 'fluke.round_blade': ['station','blend_start','fully_rolled','radial_tangent','tip_shift_m'], 'material.cap_pigment': ['start','full','sample_radius','gain','pole_chord','pole_start'], 'material.edge_roll':['start','ramp','lip_chord','strength','fork']},
                          'shaft_rows': ['t','width_per_span','centre_depth_m','radius_depth_m','centre_x_per_span'],
                          'fluke_rows': ['abs_x_per_span','upper_art_y','lower_art_y','centre_depth_m','radius_depth_m']}, indent=2))
        return 0
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.epilog = 'Print the derived profile input contract with --describe-profile.'
    for flag in ['source', 'poses', 'calibration', 'out']:
        parser.add_argument('--'+flag, type=Path, required=True)
    parser.add_argument('--pose', default='0')
    parser.add_argument('--capture', type=Path, help='Optional original capture.json; overrides only the review crop')
    parser.add_argument('--terminal-rim', action='store_true', help='Apply the reviewed blunt distal-rim corrective for this Mature calibration; omit for the unchanged organic-Y control.')
    parser.add_argument('--surface', action='store_true', help='Also export the indexed bind/neutral surface and joint weights as NPZ')
    choices = parser.add_mutually_exclusive_group(required=True)
    choices.add_argument('--slots', type=Path)
    choices.add_argument('--rear-art', type=Path)
    choices.add_argument('--paint-chart', type=Path)
    args = parser.parse_args(argv)
    out = owned_output(args.out)
    if out == args.source.resolve() or out.suffix.lower() != '.glb':
        parser.error('Output must be a separate private .glb')
    cal = read_json(args.calibration)
    if args.terminal_rim:
        recipe = read_json(Path(__file__).resolve().parents[1]/'manifests/mature-terminal-rim.json')
        for section, fields in recipe.items():
            if section not in ('fluke', 'support', 'material'):
                raise ValueError('Terminal correction must not replace the crown, rig, waist or shaft.')
            cal[section].update(fields)
    stats = build(args.source, read_json(args.poses), args.pose, cal,
                  load_paint(args), out, read_json(args.capture) if args.capture else None, args.surface)
    print(f"{out.name}: {stats['vertices']} welded vertices, {stats['triangles']} faces, Euler {stats['genus0_Euler']}")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
