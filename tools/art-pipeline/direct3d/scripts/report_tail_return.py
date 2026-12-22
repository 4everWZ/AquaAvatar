"""Compare the bounded left-side trial to its physical source and its actual collision result."""
from pathlib import Path
import argparse
import json

import numpy as np
import trimesh
from PIL import Image, ImageDraw
from read_glb import arrays
from trace_tail_return import slab_mesh, xy_rays


def load(path):
    return json.loads(path.read_text())


def seam_degrees(points,faces,edges):
    mesh=trimesh.Trimesh(vertices=points,faces=faces,process=False)
    keys={tuple(e):j for j,e in enumerate(mesh.face_adjacency_edges)}
    jj=[keys[tuple(sorted(e))] for e in edges]
    ang=np.degrees(mesh.face_adjacency_angles[jj])
    edges=np.array(edges)
    w=np.linalg.norm(points[edges[:,1]]-points[edges[:,0]],axis=1)
    sort=np.argsort(ang);cum=np.cumsum(w[sort])
    return [round(float(np.interp(q*cum[-1],cum,ang[sort])),2) for q in (.5,.9,1.)]


def crop_cameras(d,points,peak_points):
    box=(points.min(0)+points.max(0))*.5
    unit=.89*512/max(points.max(0)-points.min(0))
    views=[('right',270,0),('opposite-above',-75,22),('opposite-below',-115,-24)]
    rows=[('baseline','Current shape'),('rounded','Rejected edge thinning'),('local','Local return trial'),('local_pose','Local / right leaf -12 deg')]
    W=182;M=132;top=46
    out=Image.new('RGB',(M+len(views)*W,top+len(rows)*W+31),(29,34,45));draw=ImageDraw.Draw(out)
    draw.text((7,6),'One left-side return: fixed cameras / true clay surfaces',fill='white')
    for j,(name,az,el) in enumerate(views):
        az,el=np.deg2rad([az,el]);forward=np.array([np.sin(az)*np.cos(el),np.sin(el),np.cos(az)*np.cos(el)])
        right=np.array([np.cos(az),0.,-np.sin(az)]);up=np.cross(forward,right)
        targets=peak_points-box
        cx=round(256+unit*np.mean(targets@right));cy=round(256-unit*np.mean(targets@up))
        # The crop is identical across all test conditions for each of the three cameras.
        bb=(cx-90,cy-90,cx+90,cy+90)
        draw.text((M+j*W,top-20),name,fill='white')
        for i,(row,label) in enumerate(rows):
            a=Image.open(d/('review-'+row)/(name+'-clay.png')).convert('RGBA').crop(bb)
            g=Image.new('RGB',a.size,(119,122,127));g.paste(a,mask=a.getchannel('A'))
            out.paste(g,(M+j*W,top+i*W))
            if j==0:draw.text((4,top+i*W+20),label,fill='white')
    draw.text((7,out.height-21),'Opposite-side / oblique views are measurements of the mesh, not extra drawings.',fill='white')
    out.save(d/'return-clay-review.jpg',quality=93)


def run(a):
    z=a.finish;d=z/'return-strip';tr=d/'trial'
    trace=load(d/'return-layers.json');built=load(tr/'return-build.json')
    g0,f0,_,_=arrays(z/'pigment-only.glb');g1,f1,_,_=arrays(tr/'return-trial.glb')
    g0,g1=np.asarray(g0,dtype='f8'),np.asarray(g1,dtype='f8')
    H=np.ptp(g0[:,1]);n=len(g0)//2
    faces=[row['boundary_vertices'] for row in trace['five_neighbouring_boundary_segments']]
    indices=np.unique(faces)
    raw_v,raw_f,_,_=arrays(a.raw)
    pieces={'raw':slab_mesh(raw_v,raw_f,g0[indices,1].min()-.002*H,g0[indices,1].max()+.002*H)}
    for name,path in [('baseline',z/'pigment-only.glb'),('rounded',z/'edge-trial.glb'),('local',tr/'return-trial.glb')]:
        v,f,_,_=arrays(path);pieces[name]=np.array(v[f],dtype='f8')
    errs={k:[] for k in pieces if k!='raw'}
    for edge in faces:
        u=np.array(edge)
        y=g0[u,1].mean();lo,hi=g0[u+n,2].mean(),g0[u,2].mean()
        for t in np.linspace(.07,.93,11):
            az=(1-t)*lo+t*hi
            near={name:min((x for x,_ in xy_rays(mesh,[az,y],plane=(2,1),depth=0)),default=None) for name,mesh in pieces.items()}
            if any(v is None for v in near.values()):continue
            for name in errs: errs[name].append(abs(near[name]-near['raw'])/H)
    if len(errs['local'])!=55:raise ValueError(f"Expected 55 common held-between-stations samples, got {len(errs['local'])}")
    metrics={k:np.round(np.percentile(v,[50,90,100]),5).tolist() for k,v in errs.items()}
    original=load(z/'right_span/blender-audit.json');trial=load(tr/'blender-audit.json')
    assert original['same_reference_rest_bones']==trial['same_reference_rest_bones']
    collisions={}
    for k in ('neutral','shaft_bend','right_leaf'):
        p,q=original['poses'][k],trial['poses'][k]
        collisions[k]={'retained_vs_trial_nonadjacent_pairs':[p['nonadjacent_BVH_pairs'],q['nonadjacent_BVH_pairs']],
                       'trial_crossed_face_indices':q['example_nonadjacent_face_pairs'],
                       'retained_vs_trial_reversed_normals':[p['relative_normal_dot_below_zero'],q['relative_normal_dot_below_zero']],
                       'area_ratio_min_p01_p99_max_retained_trial':[p['area_ratio_min_p01_p99_max'],q['area_ratio_min_p01_p99_max']]}
    edges=built['unchanged_seam_edges']
    seam={'retained':seam_degrees(g0,f0,edges),'local':seam_degrees(g1,f1,edges)}
    peak=np.array(trace['peak']['boundary_vertices']);peak_pts=(g0[peak].mean(0),g0[peak+n].mean(0));crop_cameras(d,g0,np.asarray(peak_pts))
    cut0=load(z/'pigment-only-review/section-receipt.json');cut1=load(d/'review-local/section-receipt.json')
    mapping=lambda v:[[s['width_over_height'],s['depth_over_height']] for s in v['actual_mesh_planes_xz']]
    assert mapping(cut0)==mapping(cut1)
    edge=load(d/'review-local/edge-audit.json')
    tmesh=trimesh.Trimesh(vertices=g1,faces=f1,process=False)
    topo={'vertices':len(g1),'faces':len(f1),'components':len(trimesh.graph.connected_components(tmesh.face_adjacency,nodes=np.arange(len(f1)))),
          'boundary_edges':edge['boundary'],'edges_degree_gt2':edge['nonmanifold_edges_degree_gt2'],
          'winding_consistent':bool(tmesh.is_winding_consistent),'euler':int(tmesh.euler_number),'positive_signed_volume':bool(tmesh.volume>0)}
    samples=trace['side_view_occlusion_at_eleven_physical_wall_points']
    risks=[v['closest_plusX_surface_in_front_H'] for v in samples]
    dx=[v['raw_minusX_exterior_lateral_to_retained_H'] for v in samples]
    out={'decision':'Reject the single locally reconnected return. It is closed and preserves the gross form but the same new triangle crosses two retained faces in all three poses. Retain the prior shape, ventral working pigment and right-span weight candidate.',
         'source':'Three neutral root-aligned artist views. Dorsal and ventral project the two depth endpoints onto the same pixel; the original positive-X lateral projection hides the tested left return. The actual raw GLB is a geometric comparator, not ground-truth artwork.',
         'peak_wall_H':trace['peak']['wall_H'],'peak_u_and_x_over_actual_height':[trace['peak']['u'],trace['peak']['lateral_x_H_from_root']],
         'drawing_projection':trace['actual_artist_silhouette_registration'],
         'positive_side_occlusion_min_max_over_H':np.round([min(risks),max(risks)],4).tolist(),
         'negative_side_raw_visible_at_depth_fractions':[float(x['fraction_lo_to_hi']) for x in samples],
         'negative_side_retained_wall_outward_of_raw_H':dx,
         'art_intervention':{'unchanged_original_vertices':len(g0),'original_dorsal_and_ventral_faces_immutable':True,
                             'old_sidewall_triangles_replaced':built['replaced_sidewall_faces'],'new_sidewall_triangles':built['new_sidewall_faces'],
                             'unchanged_original_faces':built['unchanged_original_faces']},
         'opposite_surface':{'measure':'Abs lateral distance to first raw triangle seen from negative X, normalized by height. Evaluated at five edge midpoints (not the fitting stations) times eleven depths, same y/z for all three meshes.',
                             'samples':len(errs['local']),'p50_p90_max_abs_H':metrics},
         'same_original_lip_edges_geometric_dihedral_length_weighted_p50_p90_max_deg':seam,
         'clay_review':'Same-camera negative-X and upper negative-X oblique crops show a narrow darker crease at the new return, also present in the fixed right-leaf pose; the body and outer blade silhouette read alike at this scale.',
         'topology':topo,'station_wd_over_H_retained_and_trial':[mapping(cut0),mapping(cut1)],
         'pose_checks_on_identical_five_bones':collisions,
         'next_decision':'Do not guess a new reconnection from these neutral views. If exact left edge anatomy matters, request a reverse-lateral or under-oblique same-pose sketch of that leaf, then trace both junctions by hand. This is not an A1/A3 or deployment asset.'}
    (d/'return-decision.json').write_text(json.dumps(out,indent=2)+'\n')
    if a.merge:
        summary=load(a.merge);summary['left_return_strip']=out
        a.merge.write_text(json.dumps(summary,indent=2)+'\n')
    print('unseen midpoint contours (p50/p90/max) [H]:',metrics)
    print('lip dihedral [deg]:',seam);print('crossed indices:',collisions['neutral']['trial_crossed_face_indices'])


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--finish',type=Path,required=True)
    p.add_argument('--raw',type=Path,required=True);p.add_argument('--merge',type=Path)
    run(p.parse_args())
