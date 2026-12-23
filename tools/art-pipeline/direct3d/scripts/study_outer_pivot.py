"""Test moving only the first articulating caudal pivots outside the real pelvic opening.

All candidates use the same existing skin, distal surface, hip attachment and controls. Only the chosen local candidate is kept. Run under Blender for the triangle BVHs.
"""
import argparse
from copy import deepcopy
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from runtime_review_skin import RuntimeSkin, TYPES, SIZE
from socket_kinematics import audit as kinematics
from waist_geometry import contacts, hole_test, loop_radius, unique_boundary

ROOT = HERE.parents[3] / '.local/reviews/volume-graft'
FORMS = {
    'chibi': ('Aqua Q reference caudal skin', 'J_Bip_C_Hips', ['J_Opt_C_FoxTail1_01', 'J_Opt_C_FoxTail2_01', 'J_Opt_C_FoxTail3_01']),
    'mature': ('Aqua Mature | Pelvis-to-flukes', 'hips', ['Aqua_caudal_01', 'Aqua_caudal_02', 'Aqua_caudal_03']),
}

class FoldedNeutral(ValueError):
    pass

def matrices(state):
    return np.asarray(state['world'], dtype=np.float64).reshape(-1, 4, 4).transpose(0, 2, 1)

def transform(n):
    if 'matrix' in n: return np.array(n['matrix'], dtype=float).reshape(4, 4).T
    x,y,z,w = n.get('rotation', [0,0,0,1])
    r = np.array([[1-2*y*y-2*z*z,2*x*y-2*z*w,2*x*z+2*y*w],
                  [2*x*y+2*z*w,1-2*x*x-2*z*z,2*y*z-2*x*w],
                  [2*x*z-2*y*w,2*y*z+2*x*w,1-2*x*x-2*y*y]])
    m = np.eye(4); m[:3,:3] = r * np.array(n.get('scale',[1,1,1]))[None,:]; m[:3,3] = n.get('translation',[0,0,0])
    return m

def bind_world(nodes):
    parents = {child:i for i,n in enumerate(nodes) for child in n.get('children',[])}
    allm = {}
    def visit(i):
        if i not in allm: allm[i] = (visit(parents[i]) if i in parents else np.eye(4)) @ transform(nodes[i])
        return allm[i]
    return np.array([visit(i) for i in range(len(nodes))]),parents

def replace(j,buf,idx,data):
    a = j['accessors'][idx]; v=j['bufferViews'][a['bufferView']]; typ=np.dtype(TYPES[a['componentType']]); width=SIZE[a['type']]
    target=np.ndarray((a['count'],width),dtype=typ,buffer=buf,offset=v.get('byteOffset',0)+a.get('byteOffset',0),
                      strides=(v.get('byteStride',typ.itemsize*width),typ.itemsize))
    if data.shape != target.shape: raise ValueError('accessor shape changed')
    target[:]=data
    if 'min' in a: a['min']=target.min(0).tolist()
    if 'max' in a: a['max']=target.max(0).tolist()

def write_glb(path,j,buf):
    b=bytes(buf); size=j['buffers'][0]['byteLength']; b=b[:size]+bytes((-size)%4)
    h=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode(); h+=b' '*(-len(h)%4)
    with path.open('wb') as f:
        f.write(struct.pack('<4sII',b'glTF',2,28+len(h)+len(b)))
        f.write(struct.pack('<I4s',len(h),b'JSON'));f.write(h)
        f.write(struct.pack('<I4s',len(b),b'BIN\0'));f.write(b)

def norm(v):
    return v / np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-12)

def skin_matrices(pal,ids,ww):
    return sum(pal[ids[:,k],:3]*ww[:,k,None,None] for k in range(4))

def capture(file,form,tick,out,sweep=False):
    args=['node',str(HERE/'runtime_waist_poses.mjs'),'--single',str(file),'--form',form,'--output',str(out)]
    if tick is not None:args+=['--mid-tick',str(tick)]
    subprocess.run(args+(['--sweep'] if sweep else []),check=True,stdout=subprocess.DEVNULL)
    return json.loads(out.read_text())

class PivotStudy:
    def __init__(self,form):
        self.form=form; self.base=ROOT/form/'waist-fit';self.out=ROOT/form/'outer-flex';self.out.mkdir(exist_ok=True)
        self.path=self.base/'Aqua.glb';self.r=RuntimeSkin(self.path); j=self.r.json; self.n=j['nodes']; names=[n.get('name') for n in self.n]
        name,hip,bones=FORMS[form];self.name=name;self.hip=names.index(hip);self.bones=[names.index(b) for b in bones]
        self.tnode=self.n[names.index(name)];pr=j['meshes'][self.tnode['mesh']]['primitives'][0];a=pr['attributes']
        self.attrs=a;self.sk=j['skins'][self.tnode['skin']];self.jj=np.asarray(self.sk['joints'])
        self.ids=self.r.a(a['JOINTS_0']);self.ww=self.r.a(a['WEIGHTS_0']).astype(float);self.ww/=self.ww.sum(1,keepdims=True)
        self.idx=self.r.a(pr['indices']).reshape(-1,3); self.bind,self.parents=bind_world(self.n)
        self.old_ibm=self.r.a(self.sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
        self.old=json.loads((self.base/'guide-review-poses.json').read_text());self.tick=self.old['poses']['midlift']['liftSample']['tick60Hz']
        self.rest=matrices(self.old['poses']['neutral']);self.parts=self.r.project(self.old['poses']['neutral']['world']);self.verts=self.parts[name][0]
        self.section=json.loads((self.base/'fit.json').read_text())['export']['sections']
        sx=self.section;self.rings=np.arange(sx['first'],sx['first']+sx['count']*sx['stride']).reshape(sx['count'],sx['stride'])
        if self.rings[-1,-1]!=len(self.verts)-1:raise ValueError('section map does not address the same tail')
        self.center=self.verts[self.rings].mean(1);self.ap=sx['aperture']
        bv,bf,_=next(item for item in self.parts.values() if item[2]=='bloomers')
        welt=next(item[0] for item in self.parts.values() if item[2]=='rim');w0=(welt.min(0)+welt.max(0))*.5
        self.loop=min(unique_boundary(bv,bf),key=lambda u:np.linalg.norm((u.max(0)+u.min(0))*.5-w0))
        self._ensure_only_tail_uses_pivots()
        refm=skin_matrices(self.rest[self.jj]@self.old_ibm,self.ids,self.ww)
        self.old_norm=norm((refm[:,:,:3]@self.r.a(a['NORMAL'])[:,:,None])[:,:,0])
        self.old_geonorm=self.surface_normals(self.verts)

    def _ensure_only_tail_uses_pivots(self):
        for n in self.n:
            if n is self.tnode or 'mesh' not in n or 'skin' not in n:continue
            sk=self.r.json['skins'][n['skin']];changed=[i for i,k in enumerate(sk['joints']) if k in self.bones]
            for pr in self.r.json['meshes'][n['mesh']]['primitives']:
                a=pr['attributes']; wt=self.r.a(a['WEIGHTS_0']);ids=self.r.a(a['JOINTS_0'])
                if np.any(wt[np.isin(ids,changed)]>1e-6):raise ValueError('other surface uses the proposed pivot: '+n.get('name',''))

    def surface_normals(self,pos):
        ff=self.idx;out=np.zeros_like(pos)
        tri=np.cross(pos[ff[:,1]]-pos[ff[:,0]],pos[ff[:,2]]-pos[ff[:,0]])
        for k in range(3):np.add.at(out,ff[:,k],tri)
        return norm(out)
    def normal_target(self,pos):
        # Transport the authored normals by the local change of neutral surface, preserving pre-existing fluke smoothing.
        old=self.old_geonorm;new=self.surface_normals(pos);axis=np.cross(old,new);c=(old*new).sum(1)
        n=self.old_norm;rot=n+np.cross(axis,n)+np.cross(axis,np.cross(axis,n))/np.maximum(1.+c[:,None],1e-8)
        if c.min()<0:raise FoldedNeutral(f'{int((c<0).sum())} vertex fans turn through more than 90 degrees in the neutral surface')
        return norm(rot)
    def target(self,fill,outset=0,guard=False):
        # Enlarge only loose sectors toward the measured textile opening. Keep at least 3.5 mm of radial sewing allowance.
        v=self.verts.copy();o=self.loop.mean(0);_,_,axes=np.linalg.svd(self.loop-o,full_matrices=False);ex,ez=axes[:2]
        rays=self.verts[self.rings[self.ap]]-o;angles=np.arctan2(rays@ez,rays@ex)
        old=np.hypot(rays@ex,rays@ez);available=loop_radius(self.loop,o,ex,ez,angles)-.0035-old
        if not np.isfinite(available).all():raise ValueError('unclear aperture topology')
        extra=np.maximum(0,available)
        # Four angular neighbours remove sewing-edge polygonization without exceeding individual measured room.
        extra=np.minimum(extra,sum(np.roll(extra,k)*w for k,w in [(-2,1),(-1,2),(0,3),(1,2),(2,1)])/9)
        inward=np.r_[0,0,0,.48,1.];post=axes[-1];post*=np.sign(post@(self.center[self.ap+3]-self.center[self.ap]))
        # Thin only the added clearance in sectors in which the existing 3-D seam would be crossed.
        welt,tri,_=next(part for part in self.parts.values() if part[2]=='rim')
        from waist_geometry import tree
        limits=np.ones(self.section['stride'])
        def build():
            rr=self.verts.copy()
            for i,ring in enumerate(self.rings):
                t=np.clip((i-13)/20,0,1);blend=(1-(3*t*t-2*t**3))*(inward[i] if i<5 else 1.)
                rr[ring]=self.center[i]+(self.verts[ring]-self.center[i])*(1+fill*blend*extra/old*limits)[:,None]
                # An ambient deformation displaces the exterior surface smoothly in physical space. A ring-index bump can fold skinny triangles when adjacent toroidal sections nearly touch.
                smooth=lambda x:(lambda q:q*q*(3-2*q))(np.clip(x,0.,1.))
                distance=(rr[ring]-o)@post;below=o[1]-rr[ring,1]
                mask=smooth((distance-.001)/.011)*(1-smooth((distance-.030)/.075))*smooth((below-.018)/.033)*(1-smooth((below-.086)/.048))
                rr[ring]+=post*(outset*.001*mask)[:,None]
            return rr
        v=build()
        if guard and fill:
            wt=tree(welt,tri);start=self.rings[0,0];stride=self.section['stride']
            for _ in range(4):
                pairs=tree(v,self.idx).overlap(wt)
                hit=np.unique(self.idx[[i for i,_ in pairs]]) if pairs else np.array([],dtype=int)
                hit=hit[(hit>=start+2*stride)&(hit<start+8*stride)]
                fold=np.flatnonzero((self.surface_normals(v)*self.old_geonorm).sum(1)<.75)
                fold=fold[(fold>=start)&(fold<start+26*stride)]
                hit=np.union1d(hit,fold)
                if not len(hit):break
                cols=np.unique((hit-start)%stride)
                for col in cols:
                    delta=np.minimum((np.arange(stride)-col)%stride,(col-np.arange(stride))%stride)
                    u=np.clip((delta-1)/7,0,1);limits=np.minimum(limits,u*u*(3-2*u))
                v=build()
        return v

    def configure_pivots(self,j,buf,gain,first):
        root=self.bind[self.hip]@np.linalg.inv(self.rest[self.hip])
        want=self.bind.copy()
        # At the free root use the measured external shaft. Subsequent axes stay close to their original axial heights.
        second=20; third=int(np.argmin(abs(self.center[26:,1]-self.rest[self.bones[2],1,3])))+26
        for b,where,alpha in zip(self.bones,(first,second,third),(gain,gain,.55*gain)):
            p=(root@np.r_[self.center[where],1.])[:3]; want[b,:3,3]=(1-alpha)*self.bind[b,:3,3]+alpha*p
        touched=set(self.bones)|set(i for b in self.bones for i in self.n[b].get('children',[]))
        for i in touched:
            if 'matrix' in j['nodes'][i]:raise ValueError('expected TRS caudal child')
            j['nodes'][i]['translation']=(np.linalg.inv(want[self.parents[i]])@want[i])[:3,3].tolist()
        actual,_=bind_world(j['nodes'])
        if np.max(abs(actual-want))>2e-7:raise ValueError('nonselected bind changed')
        ni=np.linalg.inv(actual[self.jj])@self.bind[self.jj]@self.old_ibm
        replace(j,buf,self.sk['inverseBindMatrices'],ni.transpose(0,2,1).reshape(-1,16))
        return ni

    def make(self,trial,pose,gain,first,fill,outset=0,guard=False,sweep=False):
        j=deepcopy(self.r.json); buf=bytearray(self.r.bin); ni=self.configure_pivots(j,buf,gain,first)
        target=self.target(fill,outset,guard);normal_target=self.normal_target(target);write_glb(trial,j,buf)
        # Keep the approved distal neutral surface while allowing the actual motion engine to discover its new rest axes.
        for it in range(3):
            loaded=capture(trial,self.form,self.tick,pose);w=matrices(loaded['poses']['neutral']); mp=skin_matrices(w[self.jj]@ni,self.ids,self.ww)
            position=self.r.a(self.attrs['POSITION']) if it==0 else position
            visible=(mp[:,:,:3]@position[:,:,None])[:,:,0]+mp[:,:,3];err=np.linalg.norm(visible-target,axis=1)
            if err.max()<.00013 and (it or (gain==0 and not fill)):break
            position=np.linalg.solve(mp[:,:,:3],(target-mp[:,:,3])[:,:,None])[:,:,0]
            # WebGL transforms normals forward by the same blended linear matrix; solve for the authored posed normal.
            normals=norm(np.linalg.solve(mp[:,:,:3],normal_target[:,:,None])[:,:,0])
            replace(j,buf,self.attrs['POSITION'],position);replace(j,buf,self.attrs['NORMAL'],normals)
            write_glb(trial,j,buf)
        data=capture(trial,self.form,self.tick,pose,sweep)
        w=matrices(data['poses']['neutral']);m=skin_matrices(w[self.jj]@ni,self.ids,self.ww)
        x=(m[:,:,:3]@position[:,:,None])[:,:,0]+m[:,:,3];err=np.linalg.norm(x-target,axis=1)
        cut=self.rings[0,0]-1
        actual_norm=norm((m[:,:,:3]@RuntimeSkin(trial).a(self.attrs['NORMAL'])[:,:,None])[:,:,0])
        distangle=np.degrees(np.arccos(np.clip((actual_norm[:cut]*self.old_norm[:cut]).sum(1),-1,1)))
        return data,{'neutralTargetErrorMaxMm':round(float(1000*err.max()),3),'originalDistalNeutralErrorMaxMm':round(float(1000*np.max(np.linalg.norm(x[:cut]-self.verts[:cut],axis=1))),3),'distalAuthoredNeutralNormalP99Deg':round(float(np.quantile(distangle,.99)),4),'distalNormalsReversed':int((distangle>90).sum())}

    def samples(self,p,states):
        r=RuntimeSkin(p);out={};kin=kinematics(p,self.form,states)
        for mode in ('neutral','seated','midlift'):
            parts=r.project(states[mode]['world']); hits,_=contacts(parts,[]);layers={}
            for h in hits.values():layers[h['role']]=layers.get(h['role'],0)+len(h['faces'])
            gap=hole_test(parts)
            out[mode]={'contacts':layers,'clearanceMm':gap.get('projectedClearanceMmQ0Q50Q100'),
              'outside':gap.get('skinOutsideProjectedOpening'),'covered':gap.get('raysWithBothCurves'),
              **kin['poses'][mode]}
        return out

    def run(self):
        ref=self.samples(self.path,self.old['poses']);rows=[]
        def assess(tag,rpt,stats):
            rows.append({'hypothesis':tag,**rpt,'poses':stats})
            print('AQUA_OUTER',self.form,tag,[(k,v['contacts']['bloomers'],v['contacts']['overskirt'],v['shaftEdgeP01P50P99'][2],v['clearanceMm']) for k,v in stats.items()],flush=True)
        assess([0,6,0],{'baseline':True},ref)
        with tempfile.TemporaryDirectory(dir=self.out) as td:
            trial=Path(td)/'trial.glb';pose=Path(td)/'trial.json'
            # Factorial comparison: pivot alone, opening alone, combined; a later first pivot tests a stronger set-back.
            hypotheses=[(.55,6,0),(1,6,0),(1,10,0),(0,6,.55),(.55,6,.55),(1,6,.55),(1,10,.55)]
            if self.form=='chibi':hypotheses.extend([(1,10,.20),(1,10,.32),(1,10,.42),(1,10,.20,4,True),(1,10,.32,8,True),(1,10,.42,12,True),(1,10,.55,16,True)])
            else:hypotheses.extend([(1,6,.32,0,True),(1,6,.55,0,True),(1,10,.70,0,True)])
            if self.form=='chibi':hypotheses.extend([(1,10,0,6,True),(1,10,0,12,True)])
            for hyp in hypotheses:
                try:s,err=self.make(trial,pose,*hyp)
                except FoldedNeutral as err:
                    rows.append({'hypothesis':list(hyp),'eligible':False,'rejected':str(err)})
                    print('AQUA_OUTER',self.form,hyp,'REJECT',err,flush=True);continue
                assess(list(hyp),err,self.samples(trial,s['poses']))
        for i,r in enumerate(rows):
            if 'rejected' in r:continue
            v=r['poses'];bad=any(q['contacts']['bloomers'] or q['contacts']['overskirt'] or q['covered']!=128 or q['outside'] or q['clearanceMm'][0]<.8 for q in v.values())
            worst=max(max(q['shaftEdgeP01P50P99'][2],1/q['shaftEdgeP01P50P99'][0]) for q in v.values())
            # Do not buy a smaller opening by adding clashes in the welt or historical lining at the same pose.
            material_regression=any(v[k]['contacts'][role]>ref[k]['contacts'][role] for k in v for role in ('lining','rim'))
            r.update(eligible=not (bad or material_regression) and r.get('neutralTargetErrorMaxMm',0)<1 and not r.get('distalNormalsReversed',0),worstStretch=round(worst,4))
        eligible=[i for i,x in enumerate(rows) if x['eligible']]
        if not eligible:raise RuntimeError('no candidate preserves the current opening')
        step=min(rows[i]['worstStretch'] for i in eligible)
        short=[i for i in eligible if rows[i]['worstStretch']<=step+.055]
        pick=min(short,key=lambda i:(rows[i]['poses']['neutral']['clearanceMm'][2], rows[i]['worstStretch'], sum(z['contacts']['rim'] for z in rows[i]['poses'].values())))
        config=rows[pick]['hypothesis'];s,e=self.make(self.out/'Aqua.glb',self.out/'guide-review-poses.json',*config,sweep=True)
        capture(self.path,self.form,self.tick,self.out/'original-review-poses.json',sweep=True)
        (self.out/'study.json').write_text(json.dumps({'form':self.form,'selected':pick,'trials':rows,'finalNeutralCheck':e,'criterion':'Zero pants/overskirt and no increase in rim/lining contacts at any of the three poses; valid 128-ray aperture and distal authored normals. Within 0.055 of best worst edge ratio, select smallest worst neutral opening gap.'},indent=2)+'\n',encoding='utf-8')
        print('AQUA_PICK',self.form,pick,config,e,flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--form',choices=FORMS,required=True)
    opt=parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    PivotStudy(opt.form).run()
