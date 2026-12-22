"""Map one anomalously thick left fluke return onto the actual drawings and raw mesh.

This is an identification test, not a mesh editor. Signed distances to drawn
silhouettes, view occlusion and raw ray layers answer different questions.
"""
from pathlib import Path
import argparse
import json

import numpy as np
from PIL import Image, ImageDraw
from read_glb import arrays


def xy_rays(triangles, point, plane=(0, 1), depth=2):
    """Interpolate all actual triangle intersections with the orthographic ray."""
    if not len(triangles):
        return []
    q = triangles[:, :, list(plane)]
    p = np.asarray(point, dtype=float)
    take = np.all((q.min(1) <= p + 2e-8) & (q.max(1) >= p - 2e-8), 1)
    tris, q = triangles[take], q[take]
    if not len(q):
        return []
    a, b, c = q[:, 0], q[:, 1], q[:, 2]
    ab, ac, ap = b - a, c - a, p - a
    determinant = ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]
    good = abs(determinant) > 1e-14
    inv = np.divide(1., determinant, out=np.zeros_like(determinant), where=good)
    s = (ap[:, 0] * ac[:, 1] - ap[:, 1] * ac[:, 0]) * inv
    t = (ab[:, 0] * ap[:, 1] - ab[:, 1] * ap[:, 0]) * inv
    good &= (s >= -1e-7) & (t >= -1e-7) & (s + t <= 1. + 1e-7)
    zz = tris[:, 0, depth] + s * (tris[:, 1, depth] - tris[:, 0, depth]) + t * (tris[:, 2, depth] - tris[:, 0, depth])
    raw = sorted(zip(zz[good].tolist(), np.sign(determinant[good]).astype(int).tolist()))
    # A shared edge may be intersected twice; retain ambiguous orientation rather than inventing a volume.
    groups = []
    for z, sg in raw:
        if groups and abs(groups[-1][0] - z) < 2e-6:
            if groups[-1][1] != sg:
                groups[-1][1] = 0
        else:
            groups.append([z, sg])
    return groups


def segment_at_height(triangles, y):
    """Return the XZ line segments crossing the single physical y-plane."""
    t = triangles[(triangles[:, :, 1].min(1) <= y) & (triangles[:, :, 1].max(1) > y)]
    cuts = np.zeros((len(t), 2, 2), dtype=float)
    count = np.zeros(len(t), dtype=int)
    for ia, ib in [(0, 1), (1, 2), (2, 0)]:
        a, b = t[:, ia], t[:, ib]
        ids = np.flatnonzero((a[:, 1] <= y) != (b[:, 1] <= y))
        h = (y - a[ids, 1]) / (b[ids, 1] - a[ids, 1])
        c = a[ids] + h[:, None] * (b[ids] - a[ids])
        cuts[ids, count[ids]] = c[:, [0, 2]]
        count[ids] += 1
    return cuts[count == 2]


def slab_mesh(vertices, faces, low, high, step=180000):
    chunks = []
    for start in range(0, len(faces), step):
        idx = faces[start:start + step]
        ys = vertices[:, 1][idx]
        keep = (ys.max(1) >= low) & (ys.min(1) <= high)
        if keep.any():
            chunks.append(np.asarray(vertices[idx[keep]], dtype='f8'))
    return np.concatenate(chunks) if chunks else np.empty((0, 3, 3))


def boundary_chain(data):
    vertices, f = data['positions'], data['faces']
    n = len(vertices)//2
    assert (len(vertices), len(f)) == (3578, 7152)
    assert np.allclose(vertices[:n, :2], vertices[n:, :2], atol=2e-6)
    front = f[(f<n).all(1)]
    adjacent = {}
    for tri in front:
        for k in range(3):
            i, j = int(tri[k]), int(tri[(k+1)%3])
            adjacent.setdefault(tuple(sorted((i, j))), []).append(int(tri[(k+2)%3]))
    boundary = {edge: val[0] for edge,val in adjacent.items() if len(val)==1}
    u, dx = data['u'], data['dx']
    options = [e for e in boundary if .78 < u[list(e)].mean() < .958 and dx[list(e)].mean() < -.20]
    peak = max(options,key=lambda e:float(np.mean(vertices[list(e),2]-vertices[np.array(e)+n,2])))
    neighbours={}
    for edge in boundary:
        for v in edge:
            neighbours.setdefault(v, []).append(edge)
    pairs = [peak]
    for direction in peak:
        edge, head = peak, direction
        for _ in range(2):
            edge, = [e for e in neighbours[head] if e!=edge]
            pairs.append(edge)
            head, = [v for v in edge if v!=head]
    return sorted(pairs,key=lambda e:u[list(e)].mean()), peak, boundary


def art_anchor(path):
    from scipy.ndimage import distance_transform_edt
    rgb = Image.open(path).convert('RGBA')
    m = np.asarray(rgb)[:,:,3] >= 128
    yy, xx = np.where(m)
    h = yy.max() - yy.min() + 1
    xs = np.flatnonzero(m[int(yy.min()+.08*h)])
    field = (distance_transform_edt(m)-distance_transform_edt(~m))/h
    return rgb, m, int(yy.min()), float(h), (xs[0]+xs[-1])/2., field


def number(x, digits=4):
    return round(float(x), digits)


def run(args):
    d = args.out; d.mkdir(parents=True,exist_ok=True)
    data = np.load(args.baseline/'candidate-array.npz')
    v, f = data['positions'].astype('f8'), data['faces']
    n = len(v)//2
    H, hi = np.ptp(v[:, 1]), v[:,1].max()
    seg = segment_at_height(v[f],hi-.08*H).reshape(-1,2)
    xroot, zroot = (seg.min(0)+seg.max(0))/2.
    vraw,fraw,_,_ = arrays(args.raw)
    chain,peak,face_in = boundary_chain(data)
    # No correction previously changed any vertex of these five left-side rim segments.
    used=np.unique(np.array(chain).ravel())
    assert np.max(np.abs(v[used]-data['raw_envelope'][used]))<1e-6
    assert np.max(np.abs(v[used+n]-data['raw_envelope'][used+n]))<1e-6
    low = v[used,1].min()-.025*H; high=v[used,1].max()+.025*H
    rt = slab_mesh(vraw,fraw,low,high)
    ct = np.asarray(v[f],dtype='f8')
    zc=lambda z: number((z-zroot)/H)
    rows=[]
    for edge in chain:
        ix=np.array(edge)
        xy=v[ix,:2].mean(0)
        tangent=v[ix[1],:2]-v[ix[0],:2]
        inward=np.array([-tangent[1],tangent[0]])
        if np.dot(inward,v[face_in[edge],:2]-xy)<0: inward=-inward
        inward/=np.linalg.norm(inward)
        samples=[]
        for offset in [-.004,0.,.003,.010,.020]:
            p=xy+inward*H*offset
            rz=xy_rays(rt,p); cz=xy_rays(ct,p)
            samples.append({'inward_offset_H':offset,
                            'raw_depth_H_relative_root_and_facing':[[zc(z),sign] for z,sign in rz],
                            'retained_mesh_depths_H_relative_root':[zc(z) for z,_ in cz]})
        rows.append({'peak':edge==peak,'boundary_vertices':list(edge),'u':number((hi-xy[1])/H),
                     'lateral_x_H_from_root':number((xy[0]-xroot)/H),
                     'wall_H':number(np.mean(v[ix,2]-v[ix+n,2])/H),'samples':samples})
    i=np.array(peak); xy=v[i,:2].mean(0)
    lo,up = v[i+n,2].mean(),v[i,2].mean()
    zpoints=np.linspace(lo,up,11)
    ends=np.stack([np.full(11,xy[0]),np.full(11,xy[1]),zpoints],axis=1)
    raw_section=segment_at_height(rt,xy[1])
    az=raw_section[:,0];dirs=raw_section[:,1]-az;length2=np.maximum((dirs*dirs).sum(1),1e-20)
    side=[]
    for idx,pt in enumerate(ends):
        intersections=xy_rays(ct,pt[[2,1]],plane=(2,1),depth=0)
        if not intersections: raise ValueError('No lateral sightline hit on inspected wall')
        xs=[x for x,_ in intersections]
        rr=xy_rays(rt,pt[[2,1]],plane=(2,1),depth=0)
        if not rr: raise ValueError('Missing original source surface on this opposite-side ray.')
        local=np.array([pt[0],pt[2]])
        t=np.clip(((local-az)*dirs).sum(1)/length2,0,1)
        distance=np.linalg.norm(az+t[:,None]*dirs-local,axis=1).min()/H
        side.append({'fraction_lo_to_hi':number(idx/10),
                     'nearest_raw_surface_in_same_physical_cut_distance_H':number(distance),
                     'raw_minusX_exterior_lateral_to_retained_H':number((min(x for x,_ in rr)-pt[0])/H),
                     'closest_plusX_surface_in_front_H':number((max(xs)-pt[0])/H),
                     'closest_minusX_surface_in_front_H':number((pt[0]-min(xs))/H)})
    refs={}; panels=[]
    for view,metric in [('front',lambda p:(p[:,0]-xroot)/H),
                        ('back',lambda p:-(p[:,0]-xroot)/H),
                        ('left',lambda p:-(p[:,2]-zroot)/H)]:
        image,m,top,ah,cx,field=art_anchor(args.views/(view+'_mat.png'))
        ref_xy=np.stack([cx+metric(ends)*ah,top+(hi-ends[:,1])/H*ah],axis=1)
        r=np.rint(ref_xy).astype(int); row=r[0,1]
        starts=np.flatnonzero(np.diff(np.r_[False,m[row],False].astype('i1'))==1)
        stops=np.flatnonzero(np.diff(np.r_[False,m[row],False].astype('i1'))==-1)-1
        margin=field[r[:,1],r[:,0]]
        refs[view]={'foreground_intervals_at_height_H_from_view_root':[[number((a-cx)/ah),number((b-cx)/ah)] for a,b in zip(starts,stops)],
                    'projection_range_H':number(np.ptp(metric(ends))),
                    'signed_inside_margin_H_ventral_mid_dorsal':[number(margin[k]) for k in (0,5,10)],
                    'number_of_eleven_projected_points_inside_mask':int(np.count_nonzero(margin>0))}
        im=Image.new('RGB',image.size,(125,124,128));im.paste(image,mask=image.getchannel('A'))
        pen=ImageDraw.Draw(im);pen.line(tuple(map(tuple,r[[0,-1]])),fill=(244,191,32),width=5)
        for idx,radius,colour in [(0,11,'#F6CC54'),(10,6,'#D64046')]:
            x,y=r[idx];pen.ellipse([x-radius,y-radius,x+radius,y+radius],outline=colour,width=3)
        img=im.resize((240,240),Image.Resampling.LANCZOS);panels.append((view,img))
    # Physical cut of the raw and retained surfaces: show actual segments, not filled inferred volume.
    cut=Image.new('RGB',(480,240),(32,38,45))
    lab=ImageDraw.Draw(cut)
    for (tris,colour) in [(rt,(137,182,197)),(ct,(242,196,111))]:
        lines=segment_at_height(tris,xy[1])
        for e in lines:
            x=(e[:,0]-xroot)/H;z=(e[:,1]-zroot)/H
            if x.min()>(xy[0]-xroot)/H+.115 or x.max()<(xy[0]-xroot)/H-.065: continue
            # X horizontal and local depth vertical; undistorted common scale.
            xx=232+((e[:,0]-xy[0])/H)*490; yy=116-((e[:,1]-(lo+up)/2)/H)*490
            lab.line([xx[0],yy[0],xx[1],yy[1]],fill=colour,width=1)
    xx=232;yy1=116+(up-lo)/2/H*490;yy0=116-(up-lo)/2/H*490
    lab.line([xx,yy1,xx,yy0],fill='#EA6672',width=2)
    panel=Image.new('RGB',(720,522),(30,33,42));pen=ImageDraw.Draw(panel)
    for j,(name,im) in enumerate(panels):
        panel.paste(im,(j*240,24));pen.text((7+240*j,6),{'front':'Dorsal original','back':'Ventral original','left':'Lateral original'}[name],fill='white')
    panel.paste(cut,(0,272))
    pen.multiline_text((446,290),'Actual XZ cut at peak return\nblue: raw triangles\nyellow: corrected exterior\nred: return under test\n\nUpper row: projected ventral\nand dorsal endpoints; they\ncoincide in front/back.',fill='white',spacing=6)
    panel.save(d/'return-registration.png')
    out={'test':'One left distal return, original uncalibrated three-view sheet and actual mesh intersections. Positive-X is the sole lateral artist view; ventral/dorsal axis is Z.','retained_mesh':{'vertices':len(v),'triangles':len(f)},
         'source_raw_triangles':len(fraw),'source_triangles_in_physical_y_slab':len(rt),'peak':next(row for row in rows if row['peak']),
         'five_neighbouring_boundary_segments':rows,'actual_artist_silhouette_registration':refs,
         'side_view_occlusion_at_eleven_physical_wall_points':side,
         'ray_note':'Raw signed hit orientation is relative to plane XY, not a medical-volume label. Merged depths tolerance 2e-6 in GLB units. Native drawing heights: 137–139 px; registration is by top, root cross-section and displayed height, not a solved 3D camera.'}
    (d/'return-layers.json').write_text(json.dumps(out,indent=2)+'\n')
    print('peak:',out['peak']);print('ref:',refs);print('side:',side)
    return out


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--baseline',type=Path,required=True)
    p.add_argument('--views',type=Path,required=True)
    p.add_argument('--raw',type=Path,required=True)
    p.add_argument('--out',type=Path,required=True)
    run(p.parse_args())
