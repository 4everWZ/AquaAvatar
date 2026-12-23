"""Fit a pelvic exit and a free external shaft to the actual bloomers opening; keep the existing distal graft."""
import argparse
import json
import math
import sys
from pathlib import Path
import bpy
import bmesh
import numpy as np
from mathutils.kdtree import KDTree
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from blender_shared_volume import NAMES, make_bm, cut_pair, ring_order, radial_samples, zip_rims, install_tail_glb
from runtime_review_skin import RuntimeSkin
from waist_geometry import unique_boundary, loop_radius, tree
REPO=HERE.parents[3]
B=lambda q:np.column_stack((q[:,0],-q[:,2],q[:,1]))
G=lambda q:np.column_stack((q[:,0],q[:,2],-q[:,1]))
unit=lambda q:q/max(np.linalg.norm(q),1e-12)
def smooth(x):
    t=np.clip(x,0,1);return t*t*(3-2*t)

def closed_arclength(v,loop):
    xy=v[loop,:2];ctr=(xy.min(0)+xy.max(0))/2;xy=xy-ctr
    area=np.sum(xy[:,0]*np.roll(xy[:,1],-1)-xy[:,1]*np.roll(xy[:,0],-1))
    order=loop if area>0 else loop[::-1];xy=v[order,:2]-ctr
    nexty=np.roll(xy[:,1],-1);cross=np.where((xy[:,1]<=0)&(nexty>0))[0]
    start=int(max(cross,key=lambda i:xy[i,0])) if len(cross) else int(xy[:,0].argmax())
    order=np.roll(order,-start);edges=np.linalg.norm(np.roll(v[order],-1,axis=0)-v[order],axis=1)
    if edges.sum()<=1.e-8 or (edges<1.e-12).any():raise ValueError('degenerate lower attachment loop')
    return order,2*np.pi*np.r_[0,np.cumsum(edges[:-1])]/edges.sum()

class Fitter:
    def __init__(self,form):
        self.form=form;self.root=REPO/'.local/reviews/volume-graft'/form
        self.out=self.root/'waist-fit';self.out.mkdir(exist_ok=True)
        self.base=RuntimeSkin(self.root/'Aqua.glb');j=self.base.json
        self.H=json.loads((self.root/'fit-report.json').read_text())['anchors']['crownM']
        self.frames=json.loads((self.root/'guide-review-poses.json').read_text())['poses']
        self.cloths={};self.support={};self.parts={};self.pal={}
        self.node=next(n for n in j['nodes'] if n.get('name')==NAMES[form]);self.skin=j['skins'][self.node['skin']]
        self.names=[j['nodes'][i]['name'] for i in self.skin['joints']]
        self.hip=self.names.index('J_Bip_C_Hips' if form=='chibi' else 'hips')
        self.rootbone=self.names.index('J_Opt_C_FoxTail1_01' if form=='chibi' else 'Aqua_caudal_01')
        for label,pose in self.frames.items():
            w=np.asarray(pose['world']).reshape(-1,4,4).transpose(0,2,1)
            self.pal[label]=w[self.skin['joints']]@self.base.a(self.skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
            self.parts[label]=self.base.project(pose['world'])
            self.cloths[label]={name:(role,tree(v,f)) for name,(v,f,role) in self.parts[label].items() if role not in ('tail','base upper atlas')}
            if label=='neutral':self.pivot=B(w[self.skin['joints'][self.rootbone],:3,3][None,:])[0]
        attrs=j['meshes'][self.node['mesh']]['primitives'][0]['attributes']
        self.raw=self.base.a(attrs['POSITION']);self.ids=self.base.a(attrs['JOINTS_0']);self.ws=self.base.a(attrs['WEIGHTS_0'])
        v,f,role=self.parts['neutral'][NAMES[form]];self.v=B(v);self.f=f;self.bm=make_bm(self.v,f,'base volume')
        self.tree=KDTree(len(v))
        for i,pt in enumerate(self.v):self.tree.insert(pt,i)
        self.tree.balance()
        vv,ff,_=next(p for p in self.parts['neutral'].values() if p[2]=='bloomers')
        rim=next(p[0] for p in self.parts['neutral'].values() if p[2]=='rim');r0=(rim.min(0)+rim.max(0))/2
        loops=sorted(unique_boundary(vv,ff),key=lambda z:np.linalg.norm((z.max(0)+z.min(0))/2-r0))
        loop=B(loops[0]);self.o=loop.mean(0)
        _,_,vt=np.linalg.svd(loop-self.o,full_matrices=False);self.n=vt[-1]*np.sign(vt[-1,1])
        self.x=unit(np.array([1.,0,0])-self.n*self.n[0]);self.up=unit(np.cross(self.x,self.n))
        self.t=np.arange(112)*2*math.pi/112
        r=loop_radius(loop,self.o,self.x,self.up,self.t)
        if not np.isfinite(r).all():raise ValueError('physical sewing loop does not enclose frame on all rays')
        # The welt follows the 42-/30-point polygon; smooth only sub-edge sampling of its physical outline.
        self.radius=(np.roll(r,1)+2*r+np.roll(r,-1))/4
        self.weld=unit(self.n);self.original_contacts={}
    def weights(self,points):
        ids=np.zeros((len(points),4),dtype='int32');ww=np.zeros((len(points),4))
        for i,p in enumerate(points):
            hits=self.tree.find_n(p,4)
            if hits[0][2]<2e-7:
                j=hits[0][1];ids[i]=self.ids[j];ww[i]=self.ws[j];continue
            q={}
            for _,j,dist in hits:
                for b,w in zip(self.ids[j],self.ws[j]):
                    if w>1e-8:q[int(b)]=q.get(int(b),0)+w/max(dist*dist,1e-10)
            pairs=sorted(q.items(),key=lambda k:-k[1])[:4];s=sum(w for _,w in pairs)
            for k,(b,w) in enumerate(pairs):ids[i,k]=b;ww[i,k]=w/s
        return ids,ww
    def fit(self,zfrac,reach,free,coherent=False,fill=.985):
        lo=zfrac*self.H;v,faces,ring=cut_pair(self.bm,lo,True);ro=closed_arclength(v,ring)
        r=radial_samples(v,ro,self.t);C=(r.max(0)+r.min(0))*.5
        bv,_,br=cut_pair(self.bm,lo-.009*self.H,True)
        rb=radial_samples(bv,closed_arclength(bv,br),self.t);Cbelow=(rb.max(0)+rb.min(0))*.5
        tangent=unit(Cbelow-C);H=self.H;o=self.o;n=self.n;x=self.x;up=self.up
        # Fibres enter along the posterior normal of the BEARING HOLE before bending toward the retained shaft.
        # One closed surface, no external collar sphere. Distal triangles are never rescaled.
        inner=self.pivot*.64+(o-.068*H*n)*.36
        if coherent:
            # Fit the physical aperture with a smooth ellipse rather than embossing every polygonal sewing tooth on the skin.
            c,s=np.cos(self.t),np.sin(self.t);Q=np.column_stack([c*c,2*c*s,s*s]);coef=np.linalg.lstsq(Q,1/self.radius**2,rcond=None)[0]
            ellipse=1/np.sqrt(Q@coef);r0=ellipse*min(fill,float(np.quantile(self.radius/ellipse,.015))*fill)-.001*H
        else:r0=self.radius*.84-.001*H
        anchorvec=(np.cos(self.t)[:,None]*x+np.sin(self.t)[:,None]*up)*r0[:,None]
        p0=o;p1=o+n*reach*H;p3=C;p2=C-tangent*.065*H
        if coherent:p1[1]=min(p1[1],p2[1]+.003*H)
        rings=[]
        for u in [-.83,-.56,-.30,-.12,0.]:
            t=u+1;axis=inner*(1-t)+o*t
            rings.append((axis+(max(0,1-u*u)**.62)*anchorvec,0.))
        for t in np.linspace(0,1,35)[1:-1]:
            cen=(1-t)**3*p0+3*(1-t)**2*t*p1+3*(1-t)*t*t*p2+t**3*p3
            dt=3*(1-t)**2*(p1-p0)+6*(1-t)*t*(p2-p1)+3*t*t*(p3-p2)
            ux=unit(np.array([1.,0,0])-unit(dt)*unit(dt)[0]);uz=unit(np.cross(ux,unit(dt)))
            end=smooth((t-.69)/.31);ux=unit((1-end)*ux+end*np.array([1.,0,0]));uz=unit((1-end)*uz+end*np.array([0.,1.,0]))
            mix=smooth((t-.18)/.82)
            xx=(1-mix)*np.cos(self.t)*r0+mix*(r[:,0]-C[0]);zz=(1-mix)*np.sin(self.t)*r0+mix*(r[:,1]-C[1])
            rr=cen+xx[:,None]*ux+zz[:,None]*uz
            follow=smooth((t-free)/(1.-free-.035))
            rings.append((rr,float(follow)))
        vs=[v,inner[None,:]];cap=len(v);nxt=cap+1;srcwt=np.ones(len(v));fac=list(faces);rel=list(srcwt)+[0.];prev=None
        for pos,factor in rings:
            active=(np.arange(nxt,nxt+len(self.t)),self.t);nxt+=len(self.t)
            if prev is None:fac.extend((cap,int(active[0][(k+1)%len(self.t)]),int(active[0][k])) for k in range(len(self.t)))
            else:fac.extend(zip_rims(prev,active))
            prev=active;vs.append(pos);rel.extend([factor]*len(pos))
        fac.extend(zip_rims(prev,ro));v=np.vstack(vs);rel=np.asarray(rel)
        self.first_section=cap+1;self.section_count=len(rings)
        # Initial triangles copied from one clipped closed surface can include quads. Triangulate and keep vertex identity.
        m=bpy.data.meshes.new('candidate socket');m.from_pydata(v.tolist(),[],fac);bm=bmesh.new();bm.from_mesh(m);bpy.data.meshes.remove(m)
        bmesh.ops.triangulate(bm,faces=list(bm.faces));bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        if bm.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(bm,faces=list(bm.faces))
        bm.verts.ensure_lookup_table();ids0=np.array([pt.co[:] for pt in bm.verts]);bm.verts.index_update()
        if len(ids0)!=len(v) or np.max(np.abs(v-ids0))>2e-6:raise ValueError('vertex order changed')
        if any(not e.is_manifold or not e.is_contiguous for e in bm.edges) or len(bm.verts)-len(bm.edges)+len(bm.faces)!=2:raise ValueError('socket not a closed connected shell')
        f=np.asarray([[vv.index for vv in ff.verts] for ff in bm.faces]);bm.free()
        ids,ww=self.weights(v)
        if coherent:
            # A material cross-section should not shear into strands just because different sides found different nearest source vertices.
            # Build a longitudinal average of the inherited skin palette, then join its angular detail only at the untouched distal seam.
            starts=[cap+1+i*len(self.t) for i in range(len(rings))];mean=[]
            for start in starts:
                sl=slice(start,start+len(self.t));dist=np.zeros(len(self.names))
                for k in range(4):np.add.at(dist,ids[sl,k],ww[sl,k]/len(self.t))
                mean.append(dist)
            m=np.array(mean);kernel=np.array([1,2,3,2,1])/9.;pad=np.pad(m,((2,2),(0,0)),mode='edge')
            m=sum(w*pad[i:i+len(m)] for i,w in enumerate(kernel))
            for i,start in enumerate(starts):
                old=float(smooth((i/(len(starts)-1)-.83)/.17))
                for j in range(start,start+len(self.t)):
                    q=m[i].copy()*(1-old);np.add.at(q,ids[j],old*ww[j]);top=np.argsort(-q)[:4];ids[j]=top;ww[j]=q[top]/q[top].sum()
        for i in np.where(rel<.999999)[0]:
            q={int(b):w*rel[i] for b,w in zip(ids[i],ww[i]) if w>0}
            q[self.hip]=q.get(self.hip,0)+(1-rel[i]);pairs=sorted(q.items(),key=lambda e:-e[1])[:4];s=sum(x[1] for x in pairs)
            ids[i]=0;ww[i]=0
            for j,(b,w) in enumerate(pairs):ids[i,j]=b;ww[i,j]=w/s
        neutral=self.pal['neutral'];M=sum(neutral[ids[:,c]]*ww[:,c,None,None] for c in range(4));bind=np.linalg.solve(M[:,:3,:3],(G(v)-M[:,:3,3])[:,:,None])[:,:,0]
        return bind,f,ids,ww
    def evaluate(self,data):
        v,f,ids,ww=data;stats={};shape={};basepos=None;edges=None
        for mode,cset in self.cloths.items():
            pal=self.pal[mode]
            M=sum(pal[ids[:,c],:3]*ww[:,c,None,None] for c in range(4));g=np.einsum('nij,nj->ni',M[:,:,:3],v)+M[:,:,3];t=tree(g,f)
            stat={}
            for name,(role,ct) in cset.items():
                num=len({k for _,k in t.overlap(ct)});stat[role]=stat.get(role,0)+num
            stats[mode]=stat
            if mode=='neutral':
                basepos=g.copy();edges=np.unique(np.sort(np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]),axis=1),axis=0)
                length=np.linalg.norm(g[edges[:,1]]-g[edges[:,0]],axis=1);sel=(length>.001)&(g[edges].mean(1)[:,1]>(.2 if self.form=='chibi' else .54));edges=edges[sel];length=length[sel]
            elif edges is not None:
                ratio=np.linalg.norm(g[edges[:,1]]-g[edges[:,0]],axis=1)/length;shape[mode]=np.round(np.quantile(ratio,[.01,.50,.99]),3).tolist()
        return stats,shape
    def mount_rim(self):
        # The authored welt has two UV strips: keep the band/frill relief, move each shared circumferential
        # sector onto the sewn polygon, then attach to the same pelvis as the opening.
        reader=RuntimeSkin(self.out/'Aqua.glb');j=reader.json;node=next(n for n in j['nodes'] if 'Tail-hole ruffle' in n.get('name',''))
        pr=j['meshes'][node['mesh']]['primitives'][0];attr=pr['attributes'];uv=reader.a(attr['TEXCOORD_0']);neutral=self.parts['neutral']
        rv=B(neutral[node['name']][0]);bloom,bf,_=next(p for p in neutral.values() if p[2]=='bloomers');r0=(rv.min(0)+rv.max(0))*.5
        loop=min((B(ll) for ll in unique_boundary(bloom,bf)),key=lambda l:np.linalg.norm((l.min(0)+l.max(0))*.5-r0))
        band=uv[:,0]<.5;sector=np.rint((uv[:,0]-np.where(band,.04,.52))/.44*72).astype(int)%72
        centers=np.array([np.unique(np.round(rv[(sector==k)&band],7),axis=0).mean(0) for k in range(72)])
        orig=centers.mean(0);normal=np.linalg.svd(centers-orig,full_matrices=False)[2][-1];normal*=np.sign(normal@self.n)
        ex=unit(np.array([1.,0,0])-normal*normal[0]);ez=unit(np.cross(ex,normal));os=self.o;loopxy=np.column_stack(((loop-os)@self.x,(loop-os)@self.up))
        ends=np.roll(loopxy,-1,axis=0);delta=ends-loopxy;posed=np.empty_like(rv);dist=[];fitDist=[]
        for k,ctr in enumerate(centers):
            ray=unit(np.array([(ctr-orig)@ex,(ctr-orig)@ez]));cross=lambda a,b:a[...,0]*b[...,1]-a[...,1]*b[...,0]
            den=cross(ray,delta);good=abs(den)>1e-12;den=np.where(good,den,1);s=cross(loopxy,ray)/den;t=cross(loopxy,delta)/den
            hits=np.where(good&(s>=-1e-8)&(s<=1+1e-8)&(t>0))[0]
            if not len(hits):raise ValueError('welt sector is outside the sewing contour')
            i=hits[np.argmin(t[hits])];seam=(1-s[i])*loop[i]+s[i]*loop[(i+1)%len(loop)]
            # Keep the band centre one seam allowance just outside the aperture. Its actual inner/outward thickness is retained.
            radial=unit(ray[0]*self.x+ray[1]*self.up)
            target=seam+radial*.002*self.H+self.n*.0006*self.H
            offset=rv[sector==k]-ctr
            oldrad=unit(ray[0]*ex+ray[1]*ez);oldt=unit(np.cross(normal,oldrad));newt=unit(np.cross(self.n,radial))
            radialOffset=offset@oldrad;radialOffset=np.where(radialOffset<0,np.maximum(-.0012*self.H,.22*radialOffset),.88*radialOffset)
            heightOffset=np.clip(.42*(offset@normal),-.0013*self.H,.009*self.H)
            posed[sector==k]=target+radialOffset[:,None]*radial+(offset@oldt)[:,None]*newt+heightOffset[:,None]*self.n
            dist.append(np.linalg.norm(ctr-seam));fitDist.append(np.linalg.norm(target-seam))
        m=self.pal['neutral'][self.hip];p=(G(posed)-m[:3,3])@np.linalg.inv(m[:3,:3]).T
        ids=np.zeros((len(p),4),dtype='<u2');ids[:,0]=self.hip;weights=np.zeros((len(p),4),dtype='<f4');weights[:,0]=1
        ff=reader.a(pr['indices']).reshape(-1,3);n=np.zeros_like(p);area=np.cross(p[ff[:,1]]-p[ff[:,0]],p[ff[:,2]]-p[ff[:,0]])
        for k in range(3):np.add.at(n,ff[:,k],area)
        # Smooth UV seams by geometry; the UV coordinates and actual scalloped authored outline stay untouched.
        _,wi=np.unique(np.rint(p/1e-6).astype('int64'),axis=0,return_inverse=True);re=np.zeros((wi.max()+1,3));np.add.at(re,wi,n);n=re[wi];n/=np.maximum(np.linalg.norm(n,axis=1)[:,None],1e-10)
        b=bytearray(reader.bin[:j['buffers'][0]['byteLength']])
        for key,data,typ in [('POSITION',p.astype('<f4'),5126),('NORMAL',n.astype('<f4'),5126),('JOINTS_0',ids,5123),('WEIGHTS_0',weights,5126)]:
            b.extend(b'\x00'*(-len(b)%4));idx=len(j['bufferViews']);j['bufferViews'].append({'buffer':0,'byteOffset':len(b),'byteLength':data.nbytes,'target':34962});b.extend(np.ascontiguousarray(data).tobytes())
            a={'bufferView':idx,'componentType':typ,'count':len(data),'type':f'VEC{data.shape[1]}'}
            if key=='POSITION':a.update(min=data.min(0).tolist(),max=data.max(0).tolist())
            j['accessors'].append(a);attr[key]=len(j['accessors'])-1
        import struct
        j['buffers'][0]['byteLength']=len(b);js=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode();js+=b' '*(-len(js)%4);b.extend(b'\x00'*(-len(b)%4))
        (self.out/'Aqua.glb').write_bytes(struct.pack('<4sII',b'glTF',2,28+len(js)+len(b))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(b),b'BIN\x00')+b)
        return {'sectors':72,'neutralCenterToSewingLoopMmMedianBefore':round(1000*float(np.median(dist)),2),'neutralCenterToSewingLoopMmMedianAfter':round(1000*float(np.median(fitDist)),2)}
    def finish(self,data):
        pts,f,joints,weights=data;bpts=B(pts);bm=make_bm(bpts,f,'prepared socket')
        bm.normal_update();bm.verts.ensure_lookup_table();bm.verts.index_update()
        if len(bm.verts)!=len(pts) or np.max(np.abs(np.array([v.co[:] for v in bm.verts])-bpts))>2e-6:raise ValueError('post-fit weights not in order')
        final=np.array([[v.index for v in ff.verts] for ff in bm.faces]);norm=np.asarray([v.normal[:] for v in bm.verts]);bm.free()
        entry=[[(int(b),float(w)) for b,w in zip(j,ws) if w>0] for j,ws in zip(joints,weights)]
        export=install_tail_glb(self.root/'Aqua.glb',self.out/'Aqua.glb',self.form,bpts,final,norm,entry,self.names)
        export['sections']={'first':int(self.first_section),'count':int(self.section_count),'stride':len(self.t),'aperture':4}
        return export

def main():
    args=argparse.ArgumentParser();args.add_argument('--form',choices=['chibi','mature'],required=True);args.add_argument('--saved-fit',action='store_true');cli=args.parse_args(sys.argv[sys.argv.index('--')+1:]);f=Fitter(cli.form)
    if cli.saved_fit:
        cfg=json.loads((f.out/'fit.json').read_text());row=cfg['trials'][cfg['selected']];args=(row['cutHeight'],row['exitReach'],row['pelvisLock'],row['sectionWeights']=='smooth longitudinal',row['fillFraction']);out=f.finish(f.fit(*args));out['sewnRim']=f.mount_rim();cfg['export']=out;f.bm.free();(f.out/'fit.json').write_text(json.dumps(cfg,indent=2)+'\n',encoding='utf8');return
    opts=([(0.197,.12,.30),(.19,.16,.36),(.18,.18,.41)] if cli.form=='chibi' else [(.38,.14,.30),(.35,.20,.36),(.32,.22,.41)])
    best=None;rows=[]
    opts=[(*p,False,.84) for p in opts]+[(*p,True,fill) for p in opts for fill in (.985,.92)]+[(opts[1][0],opts[1][1],.18,True,.92)]
    for params in opts:
        data=f.fit(*params);result,shape=f.evaluate(data);pants=sum(r.get('bloomers',0) for r in result.values());other=sum(sum(r.values()) for r in result.values())
        stretch=max(max(hi,1/max(lo,.01)) for lo,_,hi in shape.values());key=(pants,round(stretch,2),other)
        rows.append({'cutHeight':params[0],'exitReach':params[1],'pelvisLock':params[2],'fillFraction':params[4],'sectionWeights':('smooth longitudinal' if params[3] else 'local transfer'),'byPose':result,'upperEdgeRatioP01P50P99':shape,'selectionScore':key})
        if best is None or key<best[0]:best=(key,data,len(rows)-1)
        print('AQUA_SOCKET',cli.form,params,key,json.dumps(result),flush=True)
    ex=f.finish(best[1]);ex['sewnRim']=f.mount_rim();f.bm.free();(f.out/'fit.json').write_text(json.dumps({'form':cli.form,'selected':best[2],'trials':rows,'export':ex},indent=2)+'\n',encoding='utf8')
if __name__=='__main__':main()
