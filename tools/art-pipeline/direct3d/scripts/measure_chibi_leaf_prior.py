"""Independent physical fluke sections. No mesh welding, remeshing, hole filling or image-estimated thickness."""
from pathlib import Path
from collections import defaultdict
import argparse,json
import numpy as np
from read_glb import arrays

def unit(a):
    a=np.asarray(a,float);n=np.linalg.norm(a)
    if n<1e-12:raise ValueError('Degenerate or unregistered landmark direction')
    return a/n
def sections(v,faces,pt,normal,W):
    """A section endpoint is an INDEXED original triangle edge. Coordinate coincidence must not close an open surface."""
    ds=(np.asarray(v[:,0],float)-pt[0])*normal[0]+(v[:,1]-pt[1])*normal[1]+(v[:,2]-pt[2])*normal[2]
    key_chunks=[];pos_chunks=[]
    for start in range(0,len(faces),160000):
        f=np.asarray(faces[start:start+160000],dtype='i8');sf=ds[f]>=0
        f=f[sf.any(1)&~sf.all(1)]
        if not len(f):continue
        D=ds[f];keys=np.empty((len(f),2),np.int64);p=np.empty((len(f),2,3),float);cols=np.zeros(len(f),int)
        for a,b in ((0,1),(1,2),(2,0)):
            s=(D[:,a]>=0)!=(D[:,b]>=0);ii=np.flatnonzero(s);u=f[s,a];w=f[s,b];cc=cols[s]
            keys[ii,cc]=(np.minimum(u,w)<<32)|np.maximum(u,w)
            ratio=D[s,a]/(D[s,a]-D[s,b]);p[ii,cc]=v[u]+(v[w]-v[u])*ratio[:,None];cols[s]+=1
        key_chunks.append(keys);pos_chunks.append(p)
    if not key_chunks:return []
    keys=np.concatenate(key_chunks);p=np.concatenate(pos_chunks)
    nodes,first,inverse=np.unique(keys.ravel(),return_index=True,return_inverse=True)
    links=inverse.reshape(-1,2);xyz=p.reshape(-1,3)[first]
    adj=defaultdict(list)
    for a,b in links:adj[a].append(b);adj[b].append(a)
    untouched=set(adj);parts=[]
    while untouched:
        first=min(untouched);stack=[first];part=set()
        while stack:
            j=stack.pop()
            if j in part:continue
            part.add(j);untouched.discard(j);stack.extend(k for k in adj[j] if k not in part)
        order=sorted(part);isring=len(part)>2 and all(len(adj[j])==2 for j in part)
        if isring:
            order=[first];prev=-1;j=first
            while True:
                nx=next(i for i in adj[j] if i!=prev)
                if nx==first:break
                if nx in order: isring=False;break
                order.append(nx);prev,j=j,nx
        q=xyz[order]
        if isring:segs=np.stack([q,np.roll(q,-1,axis=0)],axis=1)
        else:segs=np.stack([(xyz[j],xyz[k]) for j in part for k in adj[j] if j<=k])
        parts.append({'q':q,'seg':segs,'closed':isring,'bad_degrees':sum(len(adj[j])!=2 for j in part),'span':float(np.linalg.norm(np.ptp(q,axis=0))/W)})
    return parts

def simple(poly):
    """2D segment sweep; disallow crossed/overlapping non-neighbours, without repairing contours."""
    a=poly;b=np.roll(poly,-1,axis=0);lo=np.minimum(a,b);hi=np.maximum(a,b);order=np.argsort(lo[:,0]);eps=1e-10
    def det(x,y):return x[...,0]*y[...,1]-x[...,1]*y[...,0]
    for ix,i in enumerate(order):
        n=np.searchsorted(lo[order,0],hi[i,0]+eps,side='right');j=order[ix+1:n]
        j=j[(abs(i-j)!=1)&(abs(i-j)!=len(a)-1)&(hi[j,1]>=lo[i,1]-eps)&(lo[j,1]<=hi[i,1]+eps)]
        if not len(j):continue
        d1=det(b[i]-a[i],a[j]-a[i]);d2=det(b[i]-a[i],b[j]-a[i]);d3=det(b[j]-a[j],a[i]-a[j]);d4=det(b[j]-a[j],b[i]-a[j])
        if np.any((d1*d2<=0)&(d3*d4<=0)):return False
    return True
def ring_stats(q,pt,normal,W,preferred):
    aux=preferred if abs(normal@preferred)<.95 else np.eye(3)[int(np.argmin(abs(normal)))]
    p=unit(np.cross(normal,aux))
    z=unit(np.cross(normal,p))
    xy=np.stack([(q-pt)@p,(q-pt)@z],axis=1)/W
    if not simple(xy):return None,'selfcrossing_contour'
    seg=np.linalg.norm(np.roll(xy,-1,axis=0)-xy,axis=1);length=seg.sum();cum=np.r_[0.,seg.cumsum()];grid=np.arange(512)*length/512
    arc=np.vstack([xy,xy[0]]);ar=np.column_stack([np.interp(grid,cum,arc[:,k]) for k in (0,1)])
    ev,ax=np.linalg.eigh(np.cov(ar.T));a=xy@ax[:,1];b=xy@ax[:,0]
    if not ev[0]>1e-13:return None,'degenerate_contour'
    samples=[]
    for t in (.25,.5,.75):
        pos=a.min()+np.ptp(a)*t;aa=np.roll(a,-1);bb=np.roll(b,-1);hits=(a>pos)!=(aa>pos)
        at=np.sort(b[hits]+(pos-a[hits])/(aa[hits]-a[hits])*(bb[hits]-b[hits]));at=at[np.r_[True,np.diff(at)>1e-6]] if len(at) else at
        samples.append({'at_chord_fraction':t,'hits':len(at),'paired_depth_over_span':round(float(np.ptp(at)),6) if len(at)==2 else None})
    area=abs(float(np.sum(xy[:,0]*np.roll(xy[:,1],-1)-xy[:,1]*np.roll(xy[:,0],-1))*.5))
    return {'section_area_over_full_fluke_span_sq':round(area,6),'leading_trailing_size_over_span':round(float(np.ptp(a)),6),
            'minor_caliper_over_span':round(float(np.ptp(b)),6),'axis_variance_ratio':round(float(ev[-1]/ev[0]),3),
            'paired_chord_depths':samples},None
def raw_landmarks(v,W):
    H=float(np.ptp(v[:,1]));y0=float(v[:,1].max());neck=v[abs(v[:,1]-(y0-.56*H))<.002*H]
    if len(neck)<6:raise ValueError('Missing measured Q neck region')
    rr={}
    for key,sign in (('x_plus',1),('x_minus',-1)):
        u=sign*neck[:,0];support=neck[u>=u.max()-.012*W]
        end=sign*v[:,0];tip=v[end>=end.max()-.002*W]
        rr[key]={'root_xyz':np.mean(support,axis=0,dtype=float).tolist(),'tip_xyz':np.mean(tip,axis=0,dtype=float).tolist(),'source':'Actual outer neck support at 56% source axial height, and actual distal outer X support. Registration proxy, not a bone or known homologous joint.'}
    return rr
def local_frame(anchors,dorsal):
    root=np.mean([p['root_xyz'] for p in anchors.values()],axis=0);tips=np.asarray([anchors[k]['tip_xyz'] for k in ('x_minus','x_plus')])
    x=unit(tips[1]-tips[0]);d=tips.mean(0)-root;z=unit(d-x*(x@d));y=unit(np.cross(z,x))
    if y@dorsal<0:y=-y;x=-x
    return np.stack([x,y,z],axis=1),root+.48*(tips.mean(0)-root)
def run(path,prior,out,explicit=None):
    from PIL import Image,ImageDraw
    out.mkdir(exist_ok=True,parents=True);v,f,_,_=arrays(path);current_W=float(np.ptp(v[:,0]))
    rec=json.loads(prior.read_text()) if prior else None
    cfg=json.loads(explicit.read_text()) if explicit else None
    if cfg and (rec or cfg.get('source')!='December_Q_hypothesis_pair'):raise ValueError('Ambiguous source landmarks')
    W=float(cfg['neutral_full_transverse_span']) if cfg else current_W
    anchors=cfg['leaf_landmarks'] if cfg else (rec['leaf_landmarks'] if rec else raw_landmarks(v,W))
    dv=np.array(cfg['dorsal_axis'] if cfg else ([0,1,0] if rec else [0,0,1]),float);basis,focus=local_frame(anchors,dv)
    info={'source':cfg['source'] if cfg else ('accepted_standing_C2' if rec else 'December_rejected_detached_Pixal3D'),'full_fluke_span_source_units':W,'current_transverse_extent':current_W,
      'span_over_visible_body_height':W/rec['full_visible_height'] if rec else None,'anchors':anchors,'orthonormal_frame_xyz_columns':basis.tolist(),'local_focus':focus.tolist(),
      'station_definition':'25/50/75% of each true-or-proxy root-to-tip chord. Plane perpendicular to that chord. Within each exact simple closed contour use uniform-arclength PCA axes and paired hits on three major-chord slices; invalid or ambiguous layers stay null.',
      'role':'Historical shape prior versus a different detached illustration pose; span is the only common local size, not body height, tissue softness or anatomical truth.',
      'note':'Segment graphs use original indexed mesh edges; no weld, cap or hole fill. Minor specks below 1.2% span are listed in total counts but do not define an exterior.', 'leaves':{}}
    panels=[]
    for key,a in anchors.items():
        h=np.asarray(a['root_xyz'],float);t=np.asarray(a['tip_xyz'],float);normal=unit(t-h);rows=[]
        for frac in (.25,.5,.75):
            pt=h+frac*(t-h);sect=sections(v,f,pt,normal,W)
            ex=unit(np.cross(normal,dv));ey=unit(np.cross(normal,ex))
            # Isolate the expected leaf in the plane. A remote cut through the upstream shaft can be present.
            for k in sect:
                xy=np.column_stack([(k['q']-pt)@ex,(k['q']-pt)@ey])/W
                k['lo']=xy.min(0);k['hi']=xy.max(0);k['cd']=np.linalg.norm((k['lo']+k['hi'])/2)
            sig=[k for k in sect if k['span']>=.012]
            valid=sorted([k for k in sig if k['closed'] and k['cd']<.25 and k['span']>.04],key=lambda k:k['cd'])
            spans=[(float(k['q'][:,0].min()),float(k['q'][:,0].max())) for k in sig if k['closed']]
            # This fixture's central bridge stays anchored at x=0. A loop sweeping onto the other leaf
            # is a real closed cut, but not an individual blade measurement. Never substitute its width.
            shared=bool(cfg and spans and all((p[0]<-.02*W and p[1]>.02*W) for p in spans))
            chosen=valid[0] if valid and not shared else None;why=None;measured=None
            if shared:why='closed_cut_crosses_opposite_leaf'
            elif chosen is None:why='no_identifiable_closed_outer_loop'
            else:
                # Refuse an apparent loop if other substantial sheet/edge traces occupy its bounding box.
                near=[k for k in sig if k is not chosen and np.all(k['lo']<=chosen['hi']+.012) and np.all(k['hi']>=chosen['lo']-.012)]
                if near:why='overlapping_closed_or_open_layers'
                else:measured,why=ring_stats(chosen['q'],pt,normal,W,dv)
            if measured and not all(a['hits']==2 for a in measured['paired_chord_depths']):why='not_exactly_two_hits_at_all_three_chord_samples';measured=None
            rows.append({'along_leaf_chord':frac,'exact_components':len(sect),'significant_components':len(sig),'significant_closed':sum(k['closed'] for k in sig),'degree_anomalies':sum(k['bad_degrees'] for k in sig),
                         'status':why or 'paired_simple_outer_loop','measurement':measured,**({'closed_loop_x_ranges_H':spans} if cfg else {})})
            panels.append((key,frac,sect,pt,ex,ey,chosen,why))
        info['leaves'][key]=rows
    sheet=Image.new('RGB',(780,480),(40,44,49));dr=ImageDraw.Draw(sheet)
    for i,(key,fraction,ss,pt,p,q,chosen,why) in enumerate(panels):
        ix=i%3;iy=i//3;cx=130+260*ix;cy=103+240*iy
        dr.line([cx-117,cy,cx+117,cy],fill=(68,73,78));dr.line([cx,cy-91,cx,cy+91],fill=(68,73,78))
        for comp in ss:
            segs=comp['seg'];A=(segs-pt)@p/W;B=(segs-pt)@q/W;lines=np.stack([cx+295*A,cy-295*B],axis=2)
            for vv in lines:
                if np.max(abs(vv[:,0]-cx))>124 or np.max(abs(vv[:,1]-cy))>94:continue
                dr.line(tuple(vv.ravel()),fill=(126,230,194) if comp is chosen and not why else (221,152,113),width=1)
        dr.text((cx-120,cy+96),f'{key} {fraction:.0%} / '+('paired' if not why else 'no scalar'),fill='white')
    sheet.save(out/'independent-sections.png');(out/'leaf-sections.json').write_text(json.dumps(info,indent=2)+'\n');return info
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--mesh',type=Path,required=True);g=p.add_mutually_exclusive_group();g.add_argument('--prior-frame',type=Path);g.add_argument('--candidate-landmarks',type=Path,help='Explicit surface landmarks and fixed NEUTRAL span of the Q fluke-pair experiment.');p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    j=run(a.mesh,a.prior_frame,a.out,a.candidate_landmarks)
    print([(leg,[(r['along_leaf_chord'],r['status'],r['measurement']['paired_chord_depths'][1]['paired_depth_over_span'] if r['measurement'] else None) for r in rr]) for leg,rr in j['leaves'].items()])
