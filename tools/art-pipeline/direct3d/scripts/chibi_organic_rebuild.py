"""Build a reusable private Chibi organic-Y tail candidate in an existing GLB.

Usage:
  python chibi_organic_rebuild.py --source <water-silk/Aqua.glb> \
    --poses <guide-review-poses.json> --palette <pigment.json> \
    --blender <blender.exe> --output <candidate.glb>

The CLI uses the existing Chibi neutral world pose, actual source triangles and
four-weight LBS skin. It does not install or replace assets. Only the caudal
primitive is replaced; no previous generated atlas/image or private artwork is
required. Python needs NumPy/SciPy; Blender supplies its own NumPy and bmesh.
"""
import argparse
import json
import struct
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import scipy.sparse as sp

from runtime_review_skin import RuntimeSkin
from caudal_pigment import CaudalFrame, fields, smooth, mix, unit
from chibi_organic_surface import build_surface


def source_tail(path,poses):
    skin=RuntimeSkin(path)
    j=skin.json
    found=[(node,primitive) for node in j['nodes'] if 'mesh' in node
           for primitive in j['meshes'][node['mesh']]['primitives']
           if 'caudal cobalt' in j['materials'][primitive['material']].get('name','')]
    if len(found)!=1:
        raise ValueError("expected precisely one Chibi caudal skin primitive")
    node,primitive=found[0]
    if node.get('name')!='Aqua Q reference caudal skin' or 'skin' not in node:
        raise ValueError("source is not the expected skinned Chibi tail")
    ws=json.loads(poses.read_text(encoding='utf-8'))['poses']['neutral']['world']
    world=np.asarray(ws,dtype=np.float64).reshape(-1,4,4).transpose(0,2,1)
    if len(world)!=len(j['nodes']) or not np.isfinite(world).all():
        raise ValueError("neutral matrix data does not match source node order")
    P,F,_=skin.project(ws)[node['name']]
    # Confirm one primitive so the source triangle index remains its exact index.
    attrs=primitive['attributes']
    if not np.array_equal(F,skin.a(primitive['indices']).reshape(-1,3)):
        raise ValueError("source tail is not a single indexed surface")
    weights=skin.a(attrs['WEIGHTS_0']).astype(float)
    if np.any(weights.sum(axis=1)<=0):
        raise ValueError("source caudal skin has unweighted vertices")
    weights/=weights.sum(axis=1)[:,None]
    ids=skin.a(attrs['JOINTS_0'])
    rig=j['skins'][node['skin']]
    pal=world[rig['joints']]@skin.a(rig['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    oldm=np.einsum('nk,nkij->nij',weights,pal[ids])
    oldP=np.einsum('nij,nj->ni',oldm[:,:3,:3],skin.a(attrs['POSITION']))+oldm[:,:3,3]
    if np.max(np.abs(oldP-P))>5e-6:
        raise ValueError("neutral skin projection mismatch")
    return skin,node,primitive,world,P,F,weights,ids,rig,pal


def rebind(P,N,face,dist,tri,bary,ow,ids,s,pal):
    """Barycentric source triangle transfer; diffuse only over new physical edges."""
    full=np.zeros((len(P),len(s['joints'])))
    for k in range(3):
     for l in range(4):
      np.add.at(full,(np.arange(len(P)),ids[tri[:,k],l]),bary[:,k]*ow[tri[:,k],l])
    # Extend closest original influence fields smoothly away from the source only; no cross-surface links.
    ed=np.unique(np.sort(np.vstack([face[:,[0,1]],face[:,[1,2]],face[:,[2,0]]]),axis=1),axis=0);rr,cc=np.r_[ed[:,0],ed[:,1]],np.r_[ed[:,1],ed[:,0]];val=1/np.maximum(.0003,np.linalg.norm(P[rr]-P[cc],axis=1));val/=np.bincount(rr,weights=val,minlength=len(P))[rr];L=sp.csr_matrix((val,(rr,cc)),shape=(len(P),len(P)))
    w=.56*np.clip((dist-.002)/.018,0,1)
    for _ in range(9):full+=(L@full-full)*w[:,None]
    I=np.argsort(full,axis=1)[:,-4:][:,::-1].astype(np.uint16);WW=np.take_along_axis(full,I,axis=1);WW/=WW.sum(1)[:,None]
    m=np.einsum('nk,nkij->nij',WW,pal[I]);inv=np.linalg.inv(m[:,:3,:3]);RP=np.einsum('nij,nj->ni',inv,P-m[:,:3,3]);RN=unit(np.einsum('nij,nj->ni',inv,N));sg=np.cross(P[face[:,1]]-P[face[:,0]],P[face[:,2]]-P[face[:,0]]);dot=np.einsum('ni,ni->n',sg,N[face].mean(1));vol=np.einsum('ij,ij->i',P[face[:,0]],np.cross(P[face[:,1]],P[face[:,2]])).sum()/6
    if vol<0 or dot.mean()<0:raise ValueError('inverse mesh winding')

    if (WW<0).any() or not np.isfinite(RP).all() or not np.isfinite(RN).all():
        raise ValueError("invalid rebased skin attributes")
    return I,WW,RP,RN,vol


def pigment(P,N,world,j,palette):
    # New continuous positional color on actual reconstructed Chibi surface.
    names=[n.get('name','') for n in j['nodes']]
    fork=world[[names.index(k) for k in ['Q fluke.L','Q fluke.R']],:3,3].mean(0)
    chain=world[[names.index(k) for k in [f'J_Opt_C_FoxTail{i}_01' for i in range(1,6)]+['J_Opt_C_FoxTail5_end_01']],:3,3]
    if np.linalg.norm(chain[-1]-fork)>.01:
        chain=np.vstack([chain,fork])
    chart=CaudalFrame(P,fork);info=fields(P,N,chart,chain);u,c,leaf,dor,up,along,lat,side,vert=info.T;u=np.clip(u,0,1);c=np.clip(c,0,1)
    # Use positional ventral azimuth relative to the continuous shaft center rather than
    # its fast-changing geometric normal. It avoids a false pigment discontinuity at collar folds.
    ci=np.argsort(chain[:,1]);cx=np.interp(P[:,1],chain[ci,1],chain[ci,0]);cz=np.interp(P[:,1],chain[ci,1],chain[ci,2])
    dx=P[:,0]-cx;dz=P[:,2]-cz;radius=np.sqrt(dx*dx+dz*dz);bellyAz=dz/np.sqrt(radius*radius+.033**2);lat=dx/np.sqrt(radius*radius+.033**2);dor=-bellyAz
    deep,base,mid,bright=np.asarray(palette['blade']['quartile']);sd,sb,sm,sh=np.asarray(palette['shaft']['quartile'])
    # One smooth local material transition, independent of camera and lighting. Soft pearl only in the proximal shaft belly.
    shaft=mix(np.repeat([sd],len(u),axis=0),sb,.50+.33*np.abs(lat));shaft=mix(shaft,[219,226,246],.94*smooth(.26,-.43,dor)*smooth(.055,.145,P[:,1]))
    # Broad deep proximal blue joining the trunk; blue rises smoothly towards the free edge. Never import a painted shadow or outline.
    dors=mix(np.repeat([sb],len(u),axis=0),deep,.22+.48*smooth(.08,.78,u))
    dors=mix(dors,base,.40*smooth(.18,.8,c)+.16*smooth(.4,1,u))
    dors=mix(dors,mid,.81*smooth(.40,.94,c)*smooth(.10,.5,u))
    # The ventral flukes remain blue, not a pearl flood. The pale sea-rim is truly on the last local chord arc.
    vent=mix(np.repeat([[58.,88.,173.]],len(u),axis=0),[105.,157.,227.],.66*smooth(.10,.99,c)+.12*smooth(.12,.96,u))
    dorsal=.86*smooth(.76,.20,vert)+.14*smooth(-.30,.34,up);body=mix(vent,dors,dorsal)
    rim=smooth(.73,.98,c)*smooth(.14,.54,u)*(.28+.72*dorsal)
    body=mix(body,bright,.72*rim)
    # Individual organically curved tapered strands on each leaf. Their parameter is each leaf's own measured chord/span.
    # The physical mesh grid is 4.5 mm: broad soft halos and 6-8 mm cores keep curves continuous in the real low-cost geometry.
    R=(np.array(chart.span)[(side>0).astype(int)]*1000);core=np.zeros(len(u));halo=np.zeros(len(u))
    for k,(su,eu,cs,ce,w0,pause) in enumerate([
     (.075,.32,.16,.94,5.2,.52),(.105,.49,.24,.91,4.8,.61),(.155,.65,.20,.88,5.5,.43),
     (.225,.77,.29,.81,4.6,.72),(.31,.88,.34,.78,4.0,.55),(.43,.96,.39,.68,4.1,.37)]):
     # Separate actual shape/material branch on each side, quiet roots and staggered ends.
     shift=np.where(side>0,.012*np.sin(k*2.4),-.009*np.cos(k*1.9));t=np.clip((c-cs)/(ce-cs),0,1)
     center=su+(eu-su)*(t**1.23)+(.023+.009*np.sin(k))*np.sin(np.pi*t)*np.sin(1.4*t+k*.84)+shift
     envelope=smooth(cs,cs+.13,c)*(1-smooth(ce-.13,ce,c));taper=.65+.35*np.sin(np.pi*t)
     # Pauses are continuous local attenuation, never segments/rectangles or periodic texture.
     quiet=1-(.23+.12*(k%2))*np.exp(-((t-pause)/(.085+.015*(k%3)))**2)
     amp=(.56+.14*np.sin(k*1.9+side))*envelope*quiet*dorsal
     dist=(u-center)*R;w=(w0+2.2)*(.84+.16*np.sin(np.pi*t))
     q=amp*np.exp(-(dist/w)**2);core=np.maximum(core,q);halo=np.maximum(halo,.55*amp*np.exp(-(dist/(w*2.3))**2))
    body=mix(body,[149.,215.,253.],np.clip(halo*.70,0,.36));body=mix(body,[187.,235.,254.],np.clip(core*.72,0,.49))
    # Two long quiet trunk strands; only an actual surface-local centerline coordinate.
    g=smooth(.14,.62,dor)*smooth(.12,.32,along)*(1-smooth(.68,.92,along))
    for seed,w0 in [(-.24,.065),(.16,.048)]:
     center=seed+.15*np.sin(2.5*along-.2);energy=.18*g*np.exp(-((lat-center)/w0)**2)
     shaft=mix(shaft,sm,energy)
    rgb=np.clip(mix(shaft,body,leaf),0,255).astype(np.float32)

    return rgb


def write_candidate(skin,node,pr,world,P,N,face,uv,indices,weights,Rp,Rn,rgb,output):
    j=skin.json
    # Keep the true physical manifold; GPU duplication is only at UV seams.
    keys=np.c_[face.ravel(),np.rint(uv.reshape(-1,2)*1e6).astype(int)]
    un,first,reverse=np.unique(keys,axis=0,return_index=True,return_inverse=True)
    V=un[:,0]; UV=uv.reshape(-1,2)[first]
    colors=np.c_[rgb[V]/255,np.ones(len(V))].astype('<f4')
    bb=bytearray(skin.bin[:j['buffers'][0]['byteLength']])
    def view(data,target):
        data=bytes(data);bb.extend(b'\0'*(-len(bb)%4));idx=len(j['bufferViews'])
        j['bufferViews'].append({'buffer':0,'byteOffset':len(bb),'byteLength':len(data),'target':target})
        bb.extend(data);return idx
    def acc(values,ty,ctype,dtype,target=34962,bounds=False):
        values=np.ascontiguousarray(values,dtype=dtype)
        info={'bufferView':view(values.tobytes(),target),'componentType':ctype,'count':len(values),'type':ty}
        if bounds:info.update(min=np.atleast_1d(values.min(0)).tolist(),max=np.atleast_1d(values.max(0)).tolist())
        j['accessors'].append(info);return len(j['accessors'])-1
    pr['attributes']={'POSITION':acc(Rp[V],'VEC3',5126,'<f4',bounds=True),
      'NORMAL':acc(Rn[V],'VEC3',5126,'<f4'),'TEXCOORD_0':acc(UV,'VEC2',5126,'<f4'),
      'JOINTS_0':acc(indices[V],'VEC4',5123,'<u2'),'WEIGHTS_0':acc(weights[V],'VEC4',5126,'<f4')}
    pr['indices']=acc(reverse.ravel(),'SCALAR',5125,'<u4',34963,bounds=True)
    pr['attributes']['COLOR_0']=acc(colors,'VEC4',5126,'<f4')
    mat=j['materials'][pr['material']]['pbrMetallicRoughness']
    mat.pop('baseColorTexture',None);mat['baseColorFactor']=[1,1,1,1]
    j['buffers']=[{'byteLength':len(bb)}]
    h=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode();h+=b' '*(-len(h)%4)
    bb.extend(b'\0'*(-len(bb)%4))
    # Never overwrite even if the caller accidentally names an installed asset.
    with output.open('xb') as stream:
        stream.write(struct.pack('<4sII',b'glTF',2,28+len(h)+len(bb)))
        stream.write(struct.pack('<I4s',len(h),b'JSON'));stream.write(h)
        stream.write(struct.pack('<I4s',len(bb),b'BIN\0'));stream.write(bb)
    result=RuntimeSkin(output).project(world.transpose(0,2,1).reshape(-1,16))[node['name']][0]
    error=np.linalg.norm(result-P[V],axis=1)*1000
    if error.max()>=.01:
        raise ValueError("candidate neutral LBS rebase residual exceeded 0.01 mm")
    edge=np.unique(np.sort(np.vstack([face[:,[0,1]],face[:,[1,2]],face[:,[2,0]]]),axis=1),axis=0)
    length=np.linalg.norm(P[edge[:,1]]-P[edge[:,0]],axis=1)*1000
    close=(length>.25)&(length<8)
    delta=np.max(np.abs(rgb[edge[:,1]]-rgb[edge[:,0]]),axis=1)
    return {'renderVertices':len(V),'physicalVertices':len(P),'triangles':len(face),
      'maxNeutralResidualMm':float(error.max()),'weightSumMaxError':float(np.max(abs(weights.sum(1)-1))),
      'samePhysicalDuplicateVertices':int(np.sum(np.bincount(V,minlength=len(P))>1)),
      'nearNeighborRgbP50P95P99Max':np.quantile(delta[close],[.5,.95,.99,1]).tolist(),
      'material':'continuous surface-local vertex pigment; no source artwork or extra atlas'}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('source','poses','palette','blender','output'):
        parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--scratch-dir',type=Path)
    parser.add_argument('--report',type=Path)
    args=parser.parse_args()
    source,poses,palette_path,blender,output=[getattr(args,n).resolve() for n in ('source','poses','palette','blender','output')]
    if output.exists() or (args.report and args.report.exists()):
        raise FileExistsError("candidate/report must be new files")
    if not output.parent.is_dir() or not blender.is_file():
        raise FileNotFoundError("output directory or Blender executable is missing")
    if args.report and not args.report.resolve().parent.is_dir():
        raise FileNotFoundError("report directory is missing")
    palette=json.loads(palette_path.read_text(encoding='utf-8'))['palette']
    if palette.get('form')!='chibi':
        raise ValueError("palette must belong to Chibi")
    skin,node,pr,world,source_world,source_faces,ow,ids,rig,pal=source_tail(source,poses)
    P,Q,_,geometry=build_surface(source_world,source_faces)
    print(json.dumps({'surface':geometry}),flush=True)
    with tempfile.TemporaryDirectory(prefix='chibi-organic-',dir=args.scratch_dir) as scratch:
        tmp=Path(scratch);surface=tmp/'surface.npz';mesh=tmp/'mesh.npz'
        np.savez_compressed(surface,points=P,quads=Q,source=source_world,sourceFaces=source_faces)
        worker=Path(__file__).with_name('chibi_organic_blender.py')
        subprocess.run([str(blender),'--background','--factory-startup','--python-exit-code','1','--python',str(worker),
            '--','--surface',str(surface),'--mesh',str(mesh)],check=True)
        with np.load(mesh) as data:
            P=data['points'];N=unit(data['normal']);face=data['faces'];uv=data['uv']
            I,W,RP,RN,volume=rebind(P,N,face,data['dist'],data['sourceTri'],data['bary'],ow,ids,rig,pal)
    rgb=pigment(P,N,world,skin.json,palette)
    report=write_candidate(skin,node,pr,world,P,N,face,uv,I,W,RP,RN,rgb,output)
    report.update(surface=geometry,volumeL=float(volume*1000),outputBytes=output.stat().st_size)
    if args.report:
        with args.report.resolve().open('x',encoding='utf-8') as file:
            json.dump(report,file,indent=2);file.write('\n')
    print(json.dumps(report,indent=2),flush=True)


if __name__=='__main__':
    main()
