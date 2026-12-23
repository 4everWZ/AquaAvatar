"""CPU-only four-view review of actual Pixal/static GLB, no held-out fitting.
Usage: python review_selected_mesh.py --repo REPO --views VIEWBOOK_DIR [--slots SLOTS]
       --mesh ACTUAL_GLB --out NEW_PRIVATE_DIR [--depth-origin 0] [--axes gltf]
If --slots is omitted, the registered viewbook must have lossless alpha files.
Use --material-blender BLENDER to score alpha-masked or blended glTF surfaces with a CPU Cycles render under the same camera.
"""
import argparse,ctypes,json,math,os,subprocess,sys,hashlib,struct
from pathlib import Path,PurePosixPath
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as nd
ANGLES={"front":0,"front-oblique":45,"rear-oblique":135,"back":180}
INPUTS=("front","back")

CHUNK=150000
def project(v,yaw,n,scale,origin):
    # Same right-handed horizontal orbit as direct3d review_mesh --up y.
    # v = forward, lateral, up. +azimuth camera sees positive lateral side.
    a=math.radians(yaw);co,si=math.cos(a),math.sin(a)
    P=np.empty((len(v),3),np.float32)
    for i in range(0,len(v),CHUNK):
        q=(v[i:i+CHUNK]-origin).T;f,x,y=q
        P[i:i+CHUNK,0]=n/2+scale*(-si*f+co*x)
        P[i:i+CHUNK,1]=n/2-scale*y
        P[i:i+CHUNK,2]=co*f+si*x
    return P

def bbox(mask):
    y,x=np.where(mask)
    if not len(y):raise ValueError("Empty artwork or render mask")
    return [int(x.min()),int(y.min()),int(x.max()+1),int(y.max()+1)]

def register(v,masks,n,depth_origin=0.):
    if set(masks)!=set(INPUTS):raise ValueError("Registration accepts conditioning masks only.")
    b=[bbox(masks[k]) for k in INPUTS]
    # Fit global scale and vertical/lateral translation to the two input
    # full-ink bounds; no per-angle size, shift, flip or camera optimization.
    # Their stance height (from marked crown/sole) is the metric denominator.
    h_px=np.mean([p[3]-p[1] for p in b]);centre_y=np.mean([(p[3]+p[1])/2 for p in b])
    model_min,model_max=v.min(0),v.max(0);h_model=model_max[2]-model_min[2]
    if not np.isfinite(h_model) or h_model<=0:raise ValueError("Invalid full mesh stature")
    scale=h_px/h_model
    # Front/back image centres are opposite projections of one lateral axis.
    target_x=((b[0][0]+b[0][2])-(b[1][0]+b[1][2]))/4
    origin=np.array([depth_origin,(model_min[1]+model_max[1])/2-target_x/scale,(model_min[2]+model_max[2])/2+(centre_y-n/2)/scale])
    return scale,origin,{"input_bounds":dict(zip(INPUTS,b)),"model_bounds":np.stack((model_min,model_max)).tolist(),"scale_px_per_model_unit":float(scale),"origin_forward_lateral_up":origin.tolist(),"scale_rule":"fit single uniform scale and vertical/lateral translation from two conditioned full-ink bounds; forward origin is explicit model convention, not observable from these views"}

def scores(ref,actual,H):
    a=ref.astype(bool);b=actual.astype(bool);bb=bbox(b);rr=bbox(a)
    ae=a&~nd.binary_erosion(a);be=b&~nd.binary_erosion(b)
    dt_a=nd.distance_transform_edt(~ae);dt_b=nd.distance_transform_edt(~be)
    r2m=dt_b[ae]/H;m2r=dt_a[be]/H;both=np.r_[r2m,m2r]
    return {"iou":float((a&b).sum()/(a|b).sum()),"boundary_symmetric_mean_per_H":float(both.mean()),"boundary_symmetric_p95_per_H":float(np.quantile(both,.95)),"art_to_mesh_p50_p95_per_H":np.quantile(r2m,[.5,.95]).tolist(),"mesh_to_art_p50_p95_per_H":np.quantile(m2r,[.5,.95]).tolist(),"art_bbox_px":rr,"mesh_bbox_px":bb}

def rasterizer(repo,out,compiler):
    lib=out/("review_raster.dll" if os.name=="nt" else "libreview_raster.so")
    cmd=[compiler,"-O3","-std=c++17","-shared"]
    if os.name!="nt":cmd.append("-fPIC")
    else:cmd+=['-static-libgcc','-static-libstdc++','-static']
    cmd += [str(repo/"tools/art-pipeline/direct3d/scripts/mesh_raster.cpp"),"-o",str(lib)]
    subprocess.run(cmd,check=True)
    draw=ctypes.CDLL(str(lib)).draw;draw.argtypes=[ctypes.c_int,ctypes.c_int]+[ctypes.c_void_p]*4;draw.restype=None
    def render(n,proj,faces,colors):
        faces=np.ascontiguousarray(faces,np.int32);colors=np.ascontiguousarray(colors,np.uint8);img=np.zeros((n,n,4),np.uint8)
        draw(n,len(faces),*[x.ctypes.data for x in (proj,faces,colors,img)])
        return img
    return render

def local_matrix(node):
    if "matrix" in node:return np.asarray(node["matrix"],float).reshape(4,4).T
    x,y,z,w=node.get("rotation",[0,0,0,1]);s=np.asarray(node.get("scale",[1,1,1]),float)
    R=np.array([[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)],[2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)],[2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]])
    M=np.eye(4);M[:3,:3]=R*s[None,:];M[:3,3]=node.get("translation",[0,0,0]);return M

def filter_geometry(v,f,c=None):
    """Only referenced, nonzero-area triangles; bounded temporary allocations."""
    v=np.asarray(v,dtype=np.float32);f=np.asarray(f)
    if not len(v) or not len(f) or len(v)>np.iinfo(np.int32).max:raise ValueError("Invalid triangle mesh size")
    for i in range(0,len(v),CHUNK):
        if not np.isfinite(v[i:i+CHUNK]).all():raise ValueError("Nonfinite vertex")
    mask=np.empty(len(f),bool);used=np.zeros(len(v),bool)
    for i in range(0,len(f),CHUNK):
        q=f[i:i+CHUNK]
        if q.min()<0 or q.max()>=len(v):raise ValueError("Invalid triangle index")
        a,b,d=(v[q[:,k]] for k in range(3))
        cross=np.cross(b-a,d-a)
        on=np.linalg.norm(cross,axis=1)>1e-16
        mask[i:i+len(q)]=on;used[q[on]]=True
    count=int(mask.sum())
    if not count:raise ValueError("Mesh has no nondegenerate triangles")
    if used.all():
        remap=None
    else:
        remap=np.cumsum(used,dtype=np.int32)-1
        v=v[used];c=None if c is None else np.asarray(c)[used]
    if count==len(f) and remap is None:
        f=np.ascontiguousarray(f,dtype=np.int32)
    else:
        output=np.empty((count,3),np.int32);k=0
        for i in range(0,len(f),CHUNK):
            q=f[i:i+CHUNK][mask[i:i+CHUNK]]
            output[k:k+len(q)]=q if remap is None else remap[q]
            k+=len(q)
        f=output
    return v,f,c

def load_mesh(mesh):
    from read_glb import arrays,normals as vertex_normals
    from runtime_review_skin import RuntimeSkin
    # Only load the JSON header for the large raw Pixal path. read_glb
    # memory-maps actual binary accessors; RuntimeSkin copies binary data
    # and is reserved for the smaller static scene-transform fallback.
    with mesh.open("rb") as fh:
        magic,ver,_=struct.unpack("<4sII",fh.read(12))
        n,tag=struct.unpack("<I4s",fh.read(8))
        if magic!=b"glTF" or ver!=2 or tag!=b"JSON":raise ValueError("Expected GLB v2")
        j=json.loads(fh.read(n))
    if any("skin" in n for n in j["nodes"]):raise ValueError("Skinned GLB needs an actual baked pose; raw bind vertices are not visible geometry.")
    if any(p.get("targets") for m in j["meshes"] for p in m["primitives"]):raise ValueError("Unbaked morph geometry; provide the actual resolved static GLB.")
    try:
        if len(j['nodes'])!=1 or j['scenes'][j.get('scene',0)]['nodes']!=[0]:raise ValueError('Need full scene traversal')
        v,f,c,_=arrays(mesh);reader="direct3d.read_glb: raw identity primitive"
    except (ValueError,AssertionError,KeyError):
        # Reuse the repo accessor for static multi-primitive GLBs with actual
        # scene transforms. No skin guessing or material texture recreation.
        source=RuntimeSkin(mesh)
        vertices=[];faces=[];colors=[];offset=0;all_colours=True
        def walk(i,parent):
            nonlocal offset,all_colours
            node=j["nodes"][i];world=parent@local_matrix(node)
            if "mesh" in node:
                for p in j["meshes"][node["mesh"]]["primitives"]:
                    if p.get("mode",4)!=4:raise ValueError("Non-triangle primitive cannot be reviewed.")
                    a=p["attributes"];V=source.a(a["POSITION"]);V=V@world[:3,:3].T+world[:3,3]
                    F=source.a(p["indices"]).reshape(-1,3) if "indices" in p else np.arange(len(V)).reshape(-1,3)
                    if "COLOR_0" in a:colors.append(source.a(a["COLOR_0"])[:,:3])
                    else:all_colours=False
                    vertices.append(V);faces.append(np.asarray(F,np.int64)+offset);offset+=len(V)
            for child in node.get("children",[]):walk(child,world)
        for i in j["scenes"][j.get("scene",0)]["nodes"]:walk(i,np.eye(4))
        v=np.vstack(vertices);f=np.asarray(np.vstack(faces),np.int32);c=np.vstack(colors) if all_colours else None
        reader="direct3d.RuntimeSkin accessor + static scene-node transforms"
    v,f,c=filter_geometry(v,f,c)
    # Actual COLOR_0 review needs no vertex normal allocation. Clay for
    # uncoloured meshes uses the repo's chunked normal accumulation.
    normals=None if c is not None else vertex_normals(v,f)
    modes={m.get("alphaMode","OPAQUE") for m in j.get("materials",[])} or {"OPAQUE"}
    transmissive=any('KHR_materials_transmission' in m.get('extensions',{}) for m in j.get('materials',[]))
    opacity={'material_modes':sorted(modes),'opaque_for_silhouette':modes=={'OPAQUE'} and not transmissive,'transmission_extension':transmissive}
    return v,f,c,normals,reader,opacity

def load_panel(book,name,slotsrow,registered):
    from prepare_selected_turnaround import frame_source
    r,path=slotsrow
    b=book["panels"][name]
    if b["landmarks"]!=r["landmarks"] or b["source"]!=r["source"]:raise ValueError("Selected artist registration changed: "+name)
    mat,x,top,h,_=frame_source(r,path);width=book["frame"]["width_per_stance_height"];y=book["frame"]["vertical_centre_per_stance_height"];n=book["size"]
    extent=(x-width*h/2,top+(y-width/2)*h,x+width*h/2,top+(y+width/2)*h)
    frame=mat.transform((n,n),Image.Transform.EXTENT,extent,resample=Image.Resampling.BICUBIC)
    alpha=frame.getchannel("A")
    if b.get("alpha_digest") and hashlib.sha256(alpha.tobytes()).hexdigest()!=b["alpha_digest"]:
        raise ValueError("Registered alpha no longer matches selected source: "+name)
    black=Image.new("RGB",(n,n));black.paste(frame,mask=alpha)
    with Image.open(registered/(name+".png")) as im:
        # Validate same actual matte registration rather than interpreting all black RGB as background.
        if im.mode!="RGB" or im.size!=(n,n) or black.tobytes()!=im.tobytes():raise ValueError("Registered panel no longer matches selected alpha reconstruction: "+name)
    return frame,np.asarray(frame.getchannel("A"))>=128

def load_packed_panel(book,name,registered):
    """Portable RGB already composited on black + the original lossless alpha."""
    with Image.open(registered/(name+".png")) as im:rgb=np.asarray(im.convert("RGB"),dtype=np.uint8)
    with Image.open(registered/(name+"-alpha.png")) as im:alpha=np.asarray(im,dtype=np.uint8)
    if hashlib.sha256(alpha.tobytes()).hexdigest()!=book["panels"][name]["alpha_digest"]:raise ValueError("Registered alpha changed: "+name)
    if hashlib.sha256(rgb.tobytes()).hexdigest()!=book["panels"][name]["rgb_digest"]:raise ValueError("Registered RGB changed: "+name)
    # RGB on black was already rounded to 8 bit. Unpremultiplication is
    # only for visual presentation; original fractional edge RGB cannot
    # be recovered exactly. Threshold the true alpha, never RGB darkness.
    denom=alpha.astype(np.float32)/255
    restored=np.uint8(np.rint(np.clip(np.divide(rgb,denom[:,:,None],out=np.zeros_like(rgb,dtype=np.float32),where=denom[:,:,None]>0),0,255)))
    return Image.fromarray(np.dstack((restored,alpha))),alpha>=128

def srgb(c):
    target=np.empty((len(c),3),np.uint8)
    for i in range(0,len(c),CHUNK):
        q=np.asarray(c[i:i+CHUNK,:3])
        if np.issubdtype(q.dtype,np.integer):q=q.astype(np.float32)/np.iinfo(q.dtype).max
        target[i:i+len(q)]=np.uint8(np.rint(np.clip(np.where(q<=.0031308,q*12.92,1.055*np.maximum(0,q)**(1/2.4)-.055),0,1)*255))
    return target

def color_rgba(c):
    target=np.empty((len(c),4),np.uint8);target[:,:3]=srgb(c);target[:,3]=255
    return target

def clay_rgba(nr,yaw):
    az=math.radians(yaw);co,si=math.cos(az),math.sin(az)
    light=np.array([co*.8+si*.35,si*.8-co*.35,.8]);light/=np.linalg.norm(light)
    out=np.empty((len(nr),4),np.uint8);out[:,3]=255
    for i in range(0,len(nr),CHUNK):
        q=nr[i:i+CHUNK];facing=np.where(co*q[:,0]+si*q[:,1]>=0,1.,-1.)
        lum=.37+.57*np.maximum(0,(q@light)*facing)
        out[i:i+len(q),:3]=np.uint8(np.clip(lum[:,None]*np.array([216,211,201]),0,255))
    return out

def compose(ref,mesh):
    a=np.zeros((*ref.shape,3),np.uint8)+45;a[ref&mesh]=[112,190,135];a[ref&~mesh]=[245,148,62];a[mesh&~ref]=[67,179,247];return Image.fromarray(a)

def self_test(repo,out,compiler):
    # Directional GLB: body plus red nose forward and blue tail aft,
    # asymmetrical tips mark physical sign. No artwork or generated claim.
    sys.path.insert(1,str(repo/"tools/art-pipeline/direct3d/scripts"))
    from write_colored_glb import write
    def box(lo,hi):
        v=np.array([[x,y,z] for x in (lo[0],hi[0]) for y in (lo[1],hi[1]) for z in (lo[2],hi[2])],float)
        f=np.array([[0,2,1],[1,2,3],[4,5,6],[5,7,6],[0,1,4],[1,5,4],[2,6,3],[3,6,7],[0,4,2],[2,4,6],[1,3,5],[3,7,5]],int)
        return v,f
    vs=[];fs=[];cs=[]
    for lo,hi,c in [([-.18,0,-.12],[.18,1,.12],[.5,.5,.5]),([-.06,.65,.12],[.06,.78,.3],[1,0,0]),([-.09,.12,-.56],[.09,.28,-.12],[0,0,1]),([.18,.3,-.03],[.32,.44,.04],[0,1,0])]:
        v,f=box(lo,hi);fs.append(f+sum(len(x) for x in vs));vs.append(v);cs.append(np.tile(c,(len(v),1)))
    write(out/"axis-fixture.glb",np.vstack(vs),np.vstack(fs),np.vstack(cs))
    v,f,c,nr,_,_=load_mesh(out/"axis-fixture.glb");v=v[:,[2,0,1]]
    render=rasterizer(repo,out,compiler)
    n=256;scale=128.;origin=np.array([0,0,.5]);points=np.array([[.3,0,.7],[-.56,0,.2],[0,.32,.4]])
    assert project(points,45,n,scale,origin)[0,0]<n/2<project(points,45,n,scale,origin)[1,0]
    assert project(points,0,n,scale,origin)[2,0]>n/2>project(points,180,n,scale,origin)[2,0]
    masks={};board=Image.new("RGB",(4*n,n+28),(45,45,45));dr=ImageDraw.Draw(board)
    C=np.column_stack((srgb(c),np.full(len(v),255,np.uint8)))
    for i,(name,az) in enumerate(ANGLES.items()):
        p=project(v,az,n,scale,origin);im=render(n,p,f,C);m=im[:,:,3]>0
        box_=bbox(m);assert box_[0]>0 and box_[1]>0 and box_[2]<n and box_[3]<n
        if name in INPUTS:masks[name]=m
        assert scores(m,m,scale)["iou"]==1 and scores(m,m,scale)["boundary_symmetric_p95_per_H"]==0
        tile=Image.new("RGB",(n,n),"#888888");q=Image.fromarray(im);tile.paste(q,mask=q.getchannel("A"));board.paste(tile,(i*n,28));dr.text((i*n+4,8),str(az)+" deg",fill="white")
    recovered,anchor,_=register(v,masks,n,0);assert abs(recovered-scale)<1 and np.linalg.norm(anchor-origin)<.01
    shifted=np.roll(masks["front"],3,axis=1);assert scores(masks["front"],shifted,scale)["iou"]<1
    board.save(out/"axis-fixture.png")
    (out/"axis-fixture.json").write_text(json.dumps({"scope":"synthetic direction, masks and input-only registration test; not Aqua or new generation","expectedScale":scale,"recoveredScale":recovered,"expectedOrigin":origin.tolist(),"recoveredOrigin":anchor.tolist(),"tests":"front/back sign, nose/tail at 45, no clipping, input-only registration, perfect-mask metric, shifted-mask metric"},indent=2))
    print("axis fixture PASS",recovered,anchor)

def receipt_mesh_path(receipt,mesh,book):
    rr=json.loads(receipt.read_text());ref=rr.get("input_reference",{})
    if rr.get("status",{}).get("status_str")!="success" or rr.get("asset")!=book["asset"] or rr.get("condition")!="front-back" or ref.get("set_id")!=book["set_id"] or ref.get("inputs")!={"front":0,"back":180} or ref.get("held_out")!={"front-oblique":45,"rear-oblique":135}:
        raise ValueError("Receipt is not the completed selected-turnaround front/back sample")
    # Sources can be revised in place under the same set/slot names. Bind the
    # two generated-from RGB images and two reserved evaluation masks separately.
    panels=book["panels"]
    for field,key,views in (("conditioned_rgb","rgb_digest",("front","back")),("held_out_alpha","alpha_digest",("front-oblique","rear-oblique"))):
        registered={name:panels[name].get(key) for name in views}
        if not all(registered.values()) or ref.get(field)!=registered:
            raise ValueError("Receipt and review use different registered "+field+" planes")
    def files(value):
        if isinstance(value,dict):
            if isinstance(value.get("filename"),str):yield value
            for child in value.values():yield from files(child)
        elif isinstance(value,list):
            for child in value:yield from files(child)
    def relative(value,empty=False):
        if empty and value=="":return PurePosixPath()
        if not isinstance(value,str):raise ValueError("Invalid output receipt path")
        value=value.replace(chr(92),"/")
        if not value or ":" in value or chr(0) in value or any(x in ("","..",".") for x in value.split("/")):
            raise ValueError("Unsafe output receipt path")
        return PurePosixPath(value)
    root=receipt.resolve(strict=True).parent
    requested=mesh.resolve(strict=True)
    lexical=Path(os.path.abspath(mesh))
    matches=set()
    for item in files(rr.get("outputs",{})):
        if item.get("type","output")!="output":continue
        sub=relative(item.get("subfolder",""),empty=True)
        rel=sub/relative(item["filename"])
        if rel.suffix.lower()!=".glb":continue
        expected=root.joinpath(*rel.parts)
        current=root
        for part in rel.parts:
            current=current/part
            if current.is_symlink():raise ValueError("Receipt output path uses a symlink")
        if expected.is_file() and expected==lexical and expected.resolve(strict=True)==requested and requested.is_relative_to(root):
            matches.add(rel.as_posix())
    if len(matches)!=1:raise ValueError("Mesh must be at its exact receipt output subfolder/filename; keep receipt-relative layout on transfer")
    return next(iter(matches))

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--repo",type=Path,required=True);p.add_argument("--slots",type=Path);p.add_argument("--views",type=Path);p.add_argument("--mesh",type=Path);p.add_argument("--out",type=Path,required=True);p.add_argument("--axes",choices=["gltf","legacy-z-up"],default="gltf");p.add_argument("--depth-origin",type=float,default=0.);p.add_argument("--compiler",default="c++");p.add_argument("--self-test",action="store_true");p.add_argument("--scope",choices=["new-sample","historical-control"],default="historical-control");p.add_argument("--result-receipt",type=Path,help="Required successfully completed Pixal front-back receipt for new-sample label")
    p.add_argument("--material-blender",help="Optional Blender executable for actual textured MASK/BLEND silhouette")
    p.add_argument("--material-samples",type=int,default=8,choices=range(1,33),metavar="1..32")
    a=p.parse_args();repo=a.repo.resolve(strict=True);out=a.out.resolve();scripts=repo/"tools/art-pipeline/direct3d/scripts";sys.path.insert(1,str(scripts))
    if out.is_relative_to(repo) and not out.is_relative_to(repo/".local"):raise ValueError("Use private review output")
    if out.exists():raise ValueError("Output directory must be new")
    if a.self_test:
        out.mkdir(parents=True);self_test(repo,out,a.compiler);return
    if not all([a.views,a.mesh]):p.error("Review requires views and mesh; original slots optional if alpha pack exists")
    from prepare_selected_turnaround import check,choose
    book=json.loads((a.views/"viewbook.json").read_text());form=book["asset"].split("-")[0];check(a.views,book["asset"],"front-back",require_alpha=a.slots is None);slots=choose(a.slots.resolve(strict=True),form) if a.slots else None
    if a.scope=="new-sample":
        if a.result_receipt is None:p.error("new-sample requires successful result receipt")
        if a.axes!='gltf' or a.depth_origin!=0:p.error('new Pixal sample must keep native Y-up/+Z-forward and origin 0')
        output_relative=receipt_mesh_path(a.result_receipt,a.mesh,book)
    else:output_relative=None
    out.mkdir(parents=True);v,f,c,nr,reader,opacity=load_mesh(a.mesh)
    if a.axes=="gltf":
        v=v[:,[2,0,1]]
        if nr is not None:nr=nr[:,[2,0,1]]
    n=book["size"];H=n/book["frame"]["width_per_stance_height"]
    # Camera registration happens before opening/reconstructing actual held-out mattes.
    panel=lambda k:load_panel(book,k,slots[k],a.views) if slots else load_packed_panel(book,k,a.views)
    art={k:panel(k) for k in INPUTS};scale,origin,registration=register(v,{k:x[1] for k,x in art.items()},n,a.depth_origin)
    (out/"camera-registration.json").write_text(json.dumps({**registration,"axes":a.axes,"stance_height_px":H,"orbit_degrees":ANGLES,"depth_origin_rule":"raw Pixal/model origin 0 unless explicit known model anchor supplied independently of held-out views"},indent=2))
    material_dir=None
    if a.material_blender:
        if a.axes!="gltf" or opacity["transmission_extension"]:p.error("Material alpha evaluation expects native glTF axes and no transmissive/refractive surfaces")
        material_dir=out/"original-material"
        subprocess.run([a.material_blender,"--background","--factory-startup","--disable-autoexec","--threads","4","--python-exit-code","2","--python",str(scripts/"render_registered_material.py"),"--","--mesh",str(a.mesh.resolve()),"--registration",str(out/"camera-registration.json"),"--out",str(material_dir),"--size",str(n),"--samples",str(a.material_samples)],check=True)
    for k in ("front-oblique","rear-oblique"):art[k]=panel(k)
    render=rasterizer(repo,out,a.compiler);results={};shared_color=color_rgba(c) if c is not None else None
    tile=256;board=Image.new("RGB",(4*tile,3*(tile+24)+44),"#263041");dr=ImageDraw.Draw(board)
    dr.text((8,7),form+" | "+a.scope+" | input 0/180, withheld 45/135; no 90 reference",fill="white");dr.text((8,22),"Overlay: orange artwork-only / cyan mesh-only / green intersection",fill="white")
    for i,(name,yaw) in enumerate(ANGLES.items()):
        p=project(v,yaw,n,scale,origin)
        color=shared_color if shared_color is not None else clay_rgba(nr,yaw)
        mesh=Image.fromarray(render(n,p,f,color));mask=np.asarray(mesh.getchannel("A"))>0;ref,reference=art[name]
        geometry_mask=mask
        if material_dir:
            with Image.open(material_dir/(name+".png")) as plane:
                if plane.mode!="RGBA" or plane.size!=(n,n):raise ValueError("Wrong registered material render: "+name)
                mesh=plane.copy()
            mask=np.asarray(mesh.getchannel("A"))>=128
        box=np.stack((p[:,:2].min(0),p[:,:2].max(0)));clipped=bool((box[0]<0).any() or (box[1]>n).any())
        metric=scores(reference,mask,H);metric.update(role=book["panels"][name]["role"],yaw=yaw,clipped=clipped,valid_for_comparison=not clipped and (bool(material_dir) or opacity["opaque_for_silhouette"]),projected_bounds_px=box.tolist())
        if material_dir:
            metric["geometry_only_iou"]=scores(reference,geometry_mask,H)["iou"]
            metric["geometry_foreground_excluded_by_material_px"]=int((geometry_mask&~mask).sum())
            metric["material_foreground_beyond_triangle_centres_px"]=int((mask&~geometry_mask).sum())
        results[name]=metric;ov=compose(reference,mask);mesh.save(out/(name+"-mesh.png"));ov.save(out/(name+"-overlay.png"));Image.fromarray(np.uint8(reference)*255).save(out/(name+"-reference-mask.png"));Image.fromarray(np.uint8(mask)*255).save(out/(name+"-mesh-mask.png"))
        for j,img in enumerate((ref,mesh,ov)):
            q=Image.new("RGB",(n,n),"#9c9c9c");q.paste(img,mask=img.getchannel("A") if img.mode=="RGBA" else None);q=q.resize((tile,tile),Image.Resampling.LANCZOS)
            y=44+j*(tile+24);board.paste(q,(tile*i,y+24));label=(f"{yaw} {metric['role']} | artwork" if j==0 else "actual mesh "+("material" if material_dir else "color" if c is not None else "clay") if j==1 else f"IoU {metric['iou']:.3f} | P95 {metric['boundary_symmetric_p95_per_H']:.3f} H"+(" CLIPPED" if clipped else "")+(" GEOM ONLY" if not (material_dir or opacity["opaque_for_silhouette"]) else ""))
            dr.text((tile*i+4,y+4),label,fill="white")
    board.save(out/"four-angle-review.png")
    report={"scope":a.scope,"mesh":str(a.mesh),"source_set":book["set_id"],"receipt_relative_mesh":output_relative,"art_display":"source-reconstructed RGBA" if slots else "registered alpha plus unpremultiplied black RGB; fractional boundary RGB is display approximation, mask is original alpha","reader":reader,"opacity":opacity,"vertices":len(v),"triangles":len(f),"render":"actual vertex colors" if c is not None else "clay; no texture accuracy claim","camera_registration":"camera-registration.json","stance_height_px":H,"mask_threshold":"same registered alpha >=128; actual z-buffer triangle coverage","held_out_scores":{k:results[k] for k in ("front-oblique","rear-oblique")},"all_views":results,"missing_view":"No accepted 90° art; no score or fit for this orientation.","interpretation":"Independent silhouette/edge disagreement only. Matte uncertainty, unequal artist poses, occlusion and anatomical identity/clothing/texture require visual review. A clipped metric is incomplete. Nonopaque MASK/BLEND/transmission materials are not rendered by this CPU triangle raster; their geometry scores are not valid visible-silhouette comparisons."}
    if material_dir:
        report.update(render="Blender Cycles CPU, original imported glTF materials",mask_threshold="registered reference and actual material render both use alpha >=128",material_render="original-material/material-render.json",
            interpretation="Non-refractive silhouette with the actual imported texture alpha and the same input-registered cameras. The secondary geometry-only scores treat cutout/transparent polygons as filled; RGB uses fixed neutral light and is not a recreation of the desktop cel shader. Artist pose, matte and depth uncertainty remain.")
    (out/"review.json").write_text(json.dumps(report,indent=2));print(json.dumps(report["held_out_scores"],indent=2))
if __name__=="__main__":main()
