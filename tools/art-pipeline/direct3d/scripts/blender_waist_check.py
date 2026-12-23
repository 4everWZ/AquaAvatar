"""Three-pose, matched-camera wardrobe audit of the exported rigs. Run the runtime pose exporter first."""
import argparse
import json
import math
import sys
import tempfile
from pathlib import Path
import bpy
import bmesh
import numpy as np
from mathutils import Vector
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from runtime_review_skin import RuntimeSkin, classify
from waist_geometry import contacts, compare, hole_test, slice_segments
REPO=HERE.parents[3]
COL={'tail':(.14,.61,.69),'bloomers':(.88,.8,.61),'rim':(1,.38,.06),'overskirt':(.08,.15,.36),'tier 1':(.73,.35,.81),'tier 2':(.48,.25,.70),'lining':(.59,.30,.67),'inner flounce':(.65,.30,.82),'outer flounce':(.52,.50,.78),'edge trim':(.54,.42,.73),'seat':(.18,.38,.50)}
B=lambda a:np.column_stack((a[:,0],-a[:,2],a[:,1]))

def matte(name,col):
    m=bpy.data.materials.new(name);m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*col,1);p.inputs['Roughness'].default_value=.7
    return m

def geo(name,v,f,material):
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(v.tolist(),[],f.tolist());mesh.update()
    o=bpy.data.objects.new(name,mesh);bpy.context.scene.collection.objects.link(o);mesh.materials.append(material)
    return o

def show_section(name,v,tri,role,cutx,mat,H):
    # The sagittal plane clips actual posed triangles, not an artist's interpretation. Keep only the far half.
    pts=B(v);o=geo(name,pts,tri,mat);bm=bmesh.new();bm.from_mesh(o.data)
    bmesh.ops.bisect_plane(bm,geom=list(bm.verts)+list(bm.edges)+list(bm.faces),dist=1e-8,plane_co=(cutx,0,0),plane_no=(1,0,0),clear_outer=True,clear_inner=False)
    bm.to_mesh(o.data);bm.free()
    for p in o.data.polygons:p.use_smooth=True
    seg=slice_segments(pts,tri,np.array([cutx,0,0]),np.array([1,0,0]));seg=seg[np.linalg.norm(seg[:,1]-seg[:,0],axis=1)>.00004]
    if len(seg):
        cr=bpy.data.curves.new(name+' slice','CURVE');cr.dimensions='3D';cr.resolution_u=1;cr.bevel_resolution=0;cr.bevel_depth=.0011*H
        cr.materials.append(mat)
        for line in seg:
            s=cr.splines.new('POLY');s.points.add(1);s.points[0].co=(*line[0],1);s.points[1].co=(*line[1],1)
        q=bpy.data.objects.new(name+' cut edge',cr);bpy.context.scene.collection.objects.link(q)

def render_pose(tmp,out,form,name,parts,support,H):
    bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.gltf(filepath=str(tmp),import_pack_images=True)
    sc=bpy.context.scene;allobjs=[o for o in sc.objects if o.type=='MESH']
    mats={k:matte(k,v) for k,v in COL.items()}
    for o in allobjs:
        if classify(o.name)=='tail':
            o.data.materials.clear();o.data.materials.append(mats['tail'])
            for p in o.data.polygons:p.material_index=0
    for idx,s in enumerate(support):
        a=B(np.asarray(s['vertices']));allobjs.append(geo('runtime support '+str(idx),a,np.arange(len(a)).reshape(-1,3),mats['seat']))
    rim=next(v for v,_,role in parts.values() if role=='rim');center=B(np.median(rim,axis=0).reshape(1,3))[0]
    # Same yaw, scale, focus and crop for all three layer treatments. Between poses only the actual cloth-hole centre tracks the pelvis.
    target=Vector(center+np.array([0,0,-.016*H]));az=math.radians(139);elev=.18
    cd=bpy.data.cameras.new('locked rear three-quarter');cam=bpy.data.objects.new(cd.name,cd);sc.collection.objects.link(cam)
    cam.location=target+Vector((math.sin(az)*math.cos(elev),-math.cos(az)*math.cos(elev),math.sin(elev)))*3*H
    cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler();cd.type='ORTHO';cd.ortho_scale=.57*H;sc.camera=cam
    for vec,power,size in [((1.5,-.7,2),110,1.5),((-.7,1.5,1.3),110,.9),((1,2,.4),75,1.2)]:
        d=bpy.data.lights.new('area','AREA');d.energy=power*H**2;d.shape='DISK';d.size=size*H;o=bpy.data.objects.new(d.name,d);sc.collection.objects.link(o)
        o.location=target+Vector(vec)*H;o.rotation_euler=(target-o.location).to_track_quat('-Z','Y').to_euler()
    if not sc.world:sc.world=bpy.data.worlds.new('world')
    sc.world.use_nodes=True;sc.world.node_tree.nodes['Background'].inputs['Color'].default_value=(.64,.70,.77,1)
    sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value=.60;sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=4;sc.cycles.use_denoising=True
    sc.render.threads_mode='FIXED';sc.render.threads=4;sc.render.film_transparent=True;sc.render.resolution_percentage=100;sc.render.resolution_x=440;sc.render.resolution_y=380
    sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGBA'
    def draw(view):
        sc.render.filepath=str(out/f'{name}-{view}.png');bpy.ops.render.render(write_still=True)
    draw('dressed')
    for o in allobjs:
        if classify(o.name) in ('overskirt','edge trim'):o.hide_render=True
    draw('overskirt-hidden')
    for o in allobjs:o.hide_render=True
    cutx=float(center[0]+.0011*H)
    for obj,(v,f,role) in parts.items():
        if role in mats:show_section(obj+' QA',v,f,role,cutx,mats[role],H)
        # The legacy one-piece and full-body mixed atlas have measured rows, but are omitted from the isolated garment section.
    for idx,s in enumerate(support):
        a=np.asarray(s['vertices']);show_section('support '+str(idx),a,np.arange(len(a)).reshape(-1,3),'seat',cutx,mats['seat'],H)
    draw('section')
    return {'yawDeg':139,'trackedHoleCenterBlenderM':np.round(center,6).tolist(),'orthoScaleM':cd.ortho_scale,'sagittalSectionXM':cutx}

def main():
    cli=argparse.ArgumentParser();cli.add_argument('--form',choices=['chibi','mature'],required=True);cli.add_argument('--metrics-only',action='store_true');cli.add_argument('--socket',action='store_true');arg=cli.parse_args(sys.argv[sys.argv.index('--')+1:])
    form=arg.form;base=REPO/'.local/reviews/volume-graft'/form;dest=base/'waist-fit' if arg.socket else base;out=dest/'waist';out.mkdir(exist_ok=True)
    src=REPO/'.local/models'/f'{form}_milestones/r18_flow';H=json.loads((src/'metrics.json').read_text(encoding='utf8'))['body_anchors']['crown_z_m']
    old=RuntimeSkin(base/'Aqua.glb' if arg.socket else src/f'aqua_{form}_r18_flow.glb');new=RuntimeSkin(dest/'Aqua.glb')
    states={v:json.loads((dest/f'{v}-review-poses.json').read_text(encoding='utf8')) for v in ['original','guide']}
    for mesh,what in ((old,'original'),(new,'guide')):
        if states[what]['nodeNames']!=[n.get('name',f'Node_{i}') for i,n in enumerate(mesh.json['nodes'])]:raise ValueError('pose/GLB node identities changed')
    result={'form':form,'units':'millimetres unless field says otherwise','poses':{},'legacy':'Chibi native one-piece by material and Mature mixed upper-body atlas are independent source-geometry rows, not the authored overskirt. Outer-hidden removes the authored outer panels and edge trims only. Section isolates the named construction layers.', 'count':'unique posed garment triangles touching the tail; same unchanged garment topology across original and working. Derived from original physical primitives, no linework or outline shell.'}
    with tempfile.TemporaryDirectory(dir=out) as temp:
        for name in ('neutral','seated','midlift'):
            po=states['original']['poses'][name];pn=states['guide']['poses'][name];tmp=Path(temp)/'posed.glb'
            a=old.project(po['world']);b=new.project(pn['world'],None if arg.metrics_only else tmp)
            oh,oc=contacts(a,po['support']);nh,nc=contacts(b,pn['support'])
            expected={'bloomers','rim','overskirt','lining','tail'}
            if not expected<={v[2] for v in b.values()}:raise ValueError('missing real layer')
            row={'liftSample':pn.get('liftSample'),'garments':compare(oh,nh),'cushion':{'present':bool(pn['support']),'original':oc,'working':nc},'physicalBloomerOpening':{'original':hole_test(a),'working':hole_test(b)}}
            if not arg.metrics_only:row['camera']=render_pose(tmp,out,form,name,b,pn['support'],H)
            result['poses'][name]=row
            print('AQUA_WAIST',form,name,'layers',row['garments']['byLayer'],'hole',row['physicalBloomerOpening']['working'],flush=True)
    (out/'measurements.json').write_text(json.dumps(result,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
if __name__=='__main__':main()
