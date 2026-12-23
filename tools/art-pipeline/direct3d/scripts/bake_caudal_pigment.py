"""Bake a single seam-padded, body-relative RGB atlas from the real posed skin and export it on the original weighted rig."""
import argparse, json, math, struct, sys, zlib
from pathlib import Path
import bpy
import numpy as np
HERE=Path(__file__).resolve().parent;sys.path.insert(0,str(HERE))
from runtime_review_skin import RuntimeSkin
from study_outer_pivot import ROOT,FORMS,matrices,norm,skin_matrices,write_glb,capture
from tailor_rear_lining import add,ease_chibi_turn_opening
from caudal_pigment import CaudalFrame,PaintedFlukes,rounded_shape,fit_fluke_displacement,transferred_normals,fields,pigment,surface_normals

def unwrap(p,f):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m=bpy.data.meshes.new('caudal atlas');m.from_pydata(p.tolist(),[],f.tolist());m.update()
    ob=bpy.data.objects.new('caudal atlas',m);bpy.context.scene.collection.objects.link(ob);bpy.context.view_layer.objects.active=ob;ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(68),island_margin=.002,area_weight=.5)
    bpy.ops.object.mode_set(mode='OBJECT')
    if len(m.loops)!=f.size:raise ValueError('UV topology differs from source triangles')
    uv=np.empty(len(m.loops)*2,dtype=np.float32);m.uv_layers.active.data.foreach_get('uv',uv)
    refs=np.empty(len(m.loops),dtype=np.int32);m.loops.foreach_get('vertex_index',refs)
    if not np.array_equal(refs.reshape(-1,3),f):raise ValueError('source triangle order changed at unwrap')
    return uv.reshape(-1,3,2)

def raster(uv,f,attributes,size,reference):
    # Group projected triangle extents so each NumPy batch has only useful pixels; evaluate the pigment on the surface rather than averaging stripes per vertex.
    uv=uv*size;lo=np.clip(np.floor(uv.min(1)).astype(int),0,size-1);hi=np.clip(np.floor(uv.max(1)).astype(int),0,size-1)
    ext=hi-lo+1;bin0=np.ceil(np.log2(ext)).astype(int);code=bin0[:,0]*32+bin0[:,1]
    rgb=np.zeros((size,size,3),np.uint8);used=np.zeros((size,size),bool)
    for key in np.unique(code):
        ids=np.flatnonzero(code==key);dx,dy=ext[ids].max(0);batch=max(1,min(3000,170000//(dx*dy)))
        offx=np.arange(dx)[None,:,None];offy=np.arange(dy)[None,None,:]
        for start in range(0,len(ids),batch):
            ii=ids[start:start+batch];a,b,c=uv[ii,0],uv[ii,1],uv[ii,2];x=lo[ii,0,None,None]+offx;y=lo[ii,1,None,None]+offy
            den=(b[:,1]-c[:,1])*(a[:,0]-c[:,0])+(c[:,0]-b[:,0])*(a[:,1]-c[:,1])
            safe=np.where(abs(den)>1e-8,den,1.);X=x+.5-c[:,0,None,None];Y=y+.5-c[:,1,None,None]
            w0=((b[:,1]-c[:,1])[:,None,None]*X+(c[:,0]-b[:,0])[:,None,None]*Y)/safe[:,None,None]
            w1=((c[:,1]-a[:,1])[:,None,None]*X+(a[:,0]-c[:,0])[:,None,None]*Y)/safe[:,None,None];w2=1-w0-w1
            mask=(w0>=-1e-5)&(w1>=-1e-5)&(w2>=-1e-5)&(abs(den[:,None,None])>1e-8)&(x<size)&(y<size)
            t,px,py=np.nonzero(mask)
            if not len(t):continue
            xs=lo[ii[t],0]+px;ys=lo[ii[t],1]+py;face=f[ii[t]];w=np.c_[w0[mask],w1[mask],w2[mask]]
            va=np.einsum('nk,nkc->nc',w,attributes[face]);rgb[ys,xs]=pigment(va,reference);used[ys,xs]=True
    count=used.sum()
    for _ in range(7):
        nr=rgb.copy();nu=used.copy()
        for yy,xx in ((-1,0),(0,-1),(1,0),(0,1)):
            neigh=np.roll(used,(yy,xx),(0,1));taking=neigh&~nu
            if yy<0:taking[-1,:]=False
            if yy>0:taking[0,:]=False
            if xx<0:taking[:,-1]=False
            if xx>0:taking[:,0]=False
            nr[taking]=np.roll(rgb,(yy,xx),(0,1))[taking];nu|=taking
        used=nu;rgb=nr
    rgb[~used]=[33,68,150]
    if count<.12*size*size:raise ValueError('insufficient atlas coverage')
    return rgb,int(count)

def png(rgb):
    h,w,_=rgb.shape
    def chunk(k,x):return struct.pack('>I',len(x))+k+x+struct.pack('>I',zlib.crc32(k+x)&0xffffffff)
    raw=b''.join(b'\0'+r.tobytes() for r in rgb)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,6))+chunk(b'IEND',b'')

def load_reference(path):
    im=bpy.data.images.load(str(path));im.colorspace_settings.name='Non-Color'
    w,h=im.size
    if (w,h)!=(1024,1536):raise ValueError('unexpected reference size')
    px=np.empty(w*h*4,np.float32);im.pixels.foreach_get(px)
    rgb=np.uint8(np.clip(np.rint(px.reshape(h,w,4)[::-1,:,:3]*255),0,255));bpy.data.images.remove(im)
    return PaintedFlukes(rgb)

def run(form,size,reference_path):
    base=ROOT/form/'lining-fit';out=ROOT/form/'water-silk';out.mkdir(exist_ok=True)
    r=RuntimeSkin(base/'Aqua.glb');j=r.json;buf=bytearray(r.bin[:j['buffers'][0]['byteLength']]);names=[n.get('name','') for n in j['nodes']]
    name=FORMS[form][0];node=j['nodes'][names.index(name)];ps=j['meshes'][node['mesh']]['primitives']
    if len(ps)!=1:raise ValueError('one original caudal surface expected')
    pr=ps[0];a=pr['attributes'];sk=j['skins'][node['skin']];ind=r.a(a['JOINTS_0']);rawW=r.a(a['WEIGHTS_0']);ws=rawW/rawW.sum(1,keepdims=True)
    ref=json.loads((base/'guide-review-poses.json').read_text());rest=matrices(ref['poses']['neutral']);pal=rest[np.asarray(sk['joints'])]@r.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1);mp=skin_matrices(pal,ind,ws)
    old=r.a(a['POSITION']);p=np.einsum('nij,nj->ni',mp[:,:,:3],old)+mp[:,:,3];srcN=r.a(a['NORMAL']);normal=norm(np.einsum('nij,nj->ni',mp[:,:,:3],srcN));f=r.a(pr['indices']).reshape(-1,3)
    blades=['Q fluke.L','Q fluke.R'] if form=='chibi' else ['Aqua_fluke.L','Aqua_fluke.R']
    spine=[f'J_Opt_C_FoxTail{k}_01' for k in range(1,6)]+['J_Opt_C_FoxTail5_end_01'] if form=='chibi' else [f'Aqua_caudal_{k:02}' for k in range(1,8)]
    fork=rest[[names.index(k) for k in blades],:3,3].mean(0);chain=rest[[names.index(k) for k in spine],:3,3]
    if np.linalg.norm(chain[-1]-fork)>.01:chain=np.vstack([chain,fork])
    local=CaudalFrame(p,fork);shape=rounded_shape(p,f,local)
    # Cap curvature changes at any single original fan; retain the artist-smoothed source normals away from the edited surface.
    goal,sculpt=fit_fluke_displacement(p,shape,f);ns,worst=transferred_normals(p,goal,f,normal)
    if worst<=.15:raise ValueError('unstable surface normals')
    uv=unwrap(goal,f);info=fields(goal,ns,local,chain)
    reference=load_reference(reference_path);rgb,painted=raster(uv,f,info,size,reference);im=png(rgb);(out/'caudal-pigment.png').write_bytes(im)
    # Write seams as standard glTF vertices so the file also renders correctly outside the desktop client.
    key=np.c_[f.ravel(),np.rint(uv.reshape(-1,2)*1e7).astype('int64')];uniq,fi,ix=np.unique(key,axis=0,return_index=True,return_inverse=True);pos=uniq[:,0]
    inv=np.linalg.inv(mp[:,:,:3]);nlocal=norm(np.einsum('nij,nj->ni',inv,ns));newp=np.einsum('nij,nj->ni',inv,goal-mp[:,:,3])
    attrs={'POSITION':add(j,buf,newp[pos].astype('<f4'),5126,'VEC3',34962,True),'NORMAL':add(j,buf,nlocal[pos].astype('<f4'),5126,'VEC3',34962),'TEXCOORD_0':add(j,buf,uv.reshape(-1,2)[fi].astype('<f4'),5126,'VEC2',34962),'JOINTS_0':add(j,buf,ind[pos].astype('<u2'),5123,'VEC4',34962),'WEIGHTS_0':add(j,buf,ws[pos].astype('<f4'),5126,'VEC4',34962)}
    idx=add(j,buf,ix.astype('<u4'),5125,'SCALAR',34963);buf.extend(bytes((-len(buf))%4));bv=len(j['bufferViews']);j['bufferViews'].append({'buffer':0,'byteOffset':len(buf),'byteLength':len(im)});buf.extend(im)
    images=j.setdefault('images',[]);images.append({'name':'Aqua | hand-shaped water threads','bufferView':bv,'mimeType':'image/png'})
    ts=j.setdefault('textures',[]);ts.append({'source':len(images)-1})
    m=j['materials'];m.append({'name':'Aqua | caudal cobalt, pearl and water silk','pbrMetallicRoughness':{'baseColorTexture':{'index':len(ts)-1},'metallicFactor':0.,'roughnessFactor':.46},'doubleSided':False,'extras':{'aquaOutline':False}})
    pr.update(attributes=attrs,indices=idx,material=len(m)-1)
    seam=ease_chibi_turn_opening(r,j,buf,rest) if form=='chibi' else None
    if form=='mature':j['nodes'][names.index('hips')].setdefault('extras',{})['aquaSeatFit']={'radiusPerThigh':.527,'dropPerThigh':.53}
    j['buffers'][0]['byteLength']=len(buf);write_glb(out/'Aqua.glb',j,buf)
    # Match the renderer's actual weights, unmodified rig and pose input via reprojecting the exported triangles by original material-corner correspondence.
    new=RuntimeSkin(out/'Aqua.glb');v2,f2,_=new.project(ref['poses']['neutral']['world'])[name]
    corner_error=float(np.linalg.norm(v2[f2].reshape(-1,3)-goal[f].reshape(-1,3),axis=1).max());shift=np.linalg.norm(goal-p,axis=1)
    _,u,_,leaf,_=local.sample(p);body=(leaf<.01)|(u<.18)
    if corner_error>.00001 or shift[body].max()>.00001:raise ValueError('outside intended anatomical scope or export differs from shape')
    marker=lambda points: [round(np.ptp(points[:,k])*1000,2) for k in (0,1,2)]
    envelope={}
    for at in (.35,.55,.75,.90):
        sel=(u>at-.025)&(u<at+.025)&(leaf>.5);envelope[str(at)]={'priorXYZmm':marker(p[sel]),'workingXYZmm':marker(goal[sel])}
    packed={'form':form,'source':'lining-fit','pigmentReference':reference_path.name,'realTriangles':len(f),'sourceVertices':len(old),'uvSplitVertices':len(pos),'atlasSize':size,'surfacePixels':painted,'addedPNGBytes':len(im),'localSculpt':sculpt,'outerSkirtTurnEase':seam,'minNormalFanDot':round(worst,5),'maxDistalChangeMm':round(float(shift.max())*1000,3),'maxProximalChangeMm':round(float(shift[body].max())*1000,5),'exportPosedCornerMaxMm':round(corner_error*1000,5),'priorXYZmm':marker(p),'workingXYZmm':marker(goal),'spanSections':envelope}
    (out/'surface.json').write_text(json.dumps(packed,indent=2)+'\n',encoding='utf8')
    measured=capture(base/'Aqua.glb',form,None,out/'original-review-poses.json',sweep=True)
    capture(out/'Aqua.glb',form,measured['poses']['midlift']['liftSample']['tick60Hz'],out/'guide-review-poses.json',sweep=True)
    print('AQUA_WATER',form,packed,flush=True)

if __name__=='__main__':
    arg=argparse.ArgumentParser();arg.add_argument('--silk-reference',type=Path,required=True,help='the selected Mature rear new-back.png in ImageGen aqua-assets');arg.add_argument('--form',choices=FORMS,required=True);arg.add_argument('--size',type=int,choices=[512,1024,1536,2048],default=1024);a=arg.parse_args(sys.argv[sys.argv.index('--')+1:]);run(a.form,a.size,a.silk_reference)
