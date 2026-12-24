"""Compare exact old Q and isolated reviewed UV derivative. No source edits or authority grant.
Place beside runtime_review_skin.py or supply its directory through PYTHONPATH."""
from pathlib import Path
import argparse,hashlib,json,numpy as np
from runtime_review_skin import RuntimeSkin
def sha(p):
 with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--original',required=True,type=Path);parser.add_argument('--derivative',required=True,type=Path);parser.add_argument('--output',required=True,type=Path);q=parser.parse_args()
src=q.original.resolve(strict=True);dest=q.derivative.resolve(strict=True);out=q.output.resolve();assert out!=src and out!=dest and not out.exists()
a=RuntimeSkin(src);b=RuntimeSkin(dest);g=a.json;h=b.json;nb=g['buffers'][0]['byteLength'];assert b.bin[:nb]==a.bin[:nb]
# Byte identity of every old accessor/view and backing range establishes actual unchanged streams,
# including sparse morph bases/indices/deltas and animation data; no irrelevant whole-file equality claimed.
assert g['accessors']==h['accessors'][:len(g['accessors'])]
assert g['bufferViews']==h['bufferViews'][:len(g['bufferViews'])]
changed={k for k in set(g)|set(h) if g.get(k)!=h.get(k)};assert changed=={'accessors','bufferViews','buffers','meshes','materials','images','textures'},changed
assert len(g['buffers'])==len(h['buffers'])==1
assert g['materials']==h['materials'][:-1] and g['textures']==h['textures'][:-1] and g['images']==h['images'][:-1]
def only(x):assert len(x)==1;return x[0]
mi=only([i for i,m in enumerate(g['meshes']) if m.get('name')=='Original Body.asset mesh'])
mat=only([i for i,m in enumerate(g['materials']) if m.get('name')=='N00_000_Hair_00_HAIR_08'])
ma,mb=g['meshes'][mi],h['meshes'][mi];pi=only([i for i,p in enumerate(ma['primitives'])if p.get('material')==mat]);pa=ma['primitives'][pi];pb=mb['primitives'][pi];pn=mb['primitives'][-1]
assert len(mb['primitives'])==len(ma['primitives'])+1
assert {k:v for k,v in ma.items() if k!='primitives'}=={k:v for k,v in mb.items() if k!='primitives'}
assert {k:v for k,v in pa.items() if k!='indices'}=={k:v for k,v in pb.items() if k!='indices'}
samePrimitives=0;totalA=0;totalB=0
for i,(m,n) in enumerate(zip(g['meshes'],h['meshes'])):
 if i!=mi:assert m==n
 for j,(old,new) in enumerate(zip(m['primitives'],n['primitives'])):
  if (i,j)!=(mi,pi):assert old==new;samePrimitives+=1
 totalA+=len(m['primitives']);totalB+=len(n['primitives'])
P=pa['attributes'];x=a.a(P['POSITION']);uv=a.a(P['TEXCOORD_0']);tt=a.a(pa['indices']).reshape(-1,3)
_,inv=np.unique(np.round(x,5),axis=0,return_inverse=True);par=list(range(int(inv.max())+1))
def rt(i):
 while par[i]!=i:par[i]=par[par[i]];i=par[i]
 return i
for i,j in inv[tt][:,[0,1,1,2,2,0]].reshape(-1,2):par[rt(int(i))]=rt(int(j))
group=np.array([rt(i) for i in range(len(par))])[inv];assert len(np.unique(group))==17
parts=[np.where(group==group[first])[0]for first in [0,226]];assert all(len(p)==226 for p in parts)
sel=np.concatenate(parts);assert np.array_equal(sel,np.arange(452)) # independently recovered exact original two components
inside=np.isin(tt,sel).all(1);assert np.all(inside==np.isin(tt,sel).any(1));assert int(inside.sum())==520
newtri=b.a(pn['indices']).reshape(-1,3);assert np.array_equal(sel[newtri],tt[inside]);assert np.array_equal(b.a(pb['indices']).reshape(-1,3),tt[~inside])
# Every original triangle exactly once in unchanged winding including two remapped strands.
aa=pn['attributes'];attrs={}
for k,old in P.items():
 if k=='TEXCOORD_0':continue
 x0,x1=a.a(old)[sel],b.a(aa[k]);assert np.array_equal(x0,x1),k;attrs[k]={'matchedComponents':int(x0.size),'maxAbsDelta':0}
assert set(P)==set(aa)
uvb=b.a(aa['TEXCOORD_0']);assert np.array_equal(uv[sel,1],uvb[:,1]);expected=np.concatenate([(uv[parts[0],0]*768-704)/512,(uv[parts[1],0]*768-608+224)/512]);assert np.array_equal(expected,uvb[:,0])
assert len(pa['targets'])==len(pn['targets'])==141
nonzero=0;targetComponents=0
for old,new in zip(pa['targets'],pn['targets']):
 assert old.keys()==new.keys()
 for key in old:
  x0,x1=a.a(old[key])[sel],b.a(new[key]);assert np.array_equal(x0,x1),(key);targetComponents+=x0.size;nonzero+=int(np.count_nonzero(x1))
assert nonzero==0
# Skin joint arrays, IBM matrix accessors, node hierarchy, transforms, scene and every animation channel
# are directly inherited; also compare actual inverse matrix numerical data for the explicit claim.
assert g['nodes']==h['nodes'] and g['skins']==h['skins']
assert g.get('animations',[])==h.get('animations',[])
for s,t in zip(g['skins'],h['skins']):
 assert np.array_equal(a.a(s['inverseBindMatrices']),b.a(t['inverseBindMatrices']))
def count(rig):
 j=rig.json;out={'meshPrimitives':0,'drawParents':0,'triangles':0,'skinnedTriangles':0,'unskinnedTriangles':0,'morphParents':0,'morphSlots':0,'usedCornerReferences':0,'vertexRows':0,'skinnedVertexRows':0,'materialSlots':len(j['materials'])}
 for m in j['meshes']:out['meshPrimitives']+=len(m['primitives'])
 for node in j['nodes']:
  if 'mesh' not in node:continue
  for p in j['meshes'][node['mesh']]['primitives']:
   aa=p['attributes'];N=j['accessors'][aa['POSITION']]['count'];nr=j['accessors'][p['indices']]['count'] if 'indices' in p else N
   assert p.get('mode',4)==4 and nr%3==0
   sk='skin'in node and 'JOINTS_0'in aa and 'WEIGHTS_0'in aa
   out['drawParents']+=1;out['triangles']+=nr//3;out['skinnedTriangles' if sk else 'unskinnedTriangles']+=nr//3;out['usedCornerReferences']+=nr;out['vertexRows']+=N
   if sk:out['skinnedVertexRows']+=N
   n=len(p.get('targets',[]));out['morphParents']+=int(n>0);out['morphSlots']+=n
 return out
c0,c1=count(a),count(b);assert c0['triangles']==c1['triangles']==393863 and c0['skinnedTriangles']==c1['skinnedTriangles']
assert c0['usedCornerReferences']==c1['usedCornerReferences']
# Material/new texture difference is purely RGB source. Original names, material grouping and all other channels stay:
oldmat=g['materials'][mat];newmat=h['materials'][pn['material']];assert oldmat['alphaMode']==newmat['alphaMode'] if 'alphaMode'in oldmat else newmat.get('alphaMode','OPAQUE')=='OPAQUE'
om,nn=json.loads(json.dumps(oldmat)),json.loads(json.dumps(newmat));nn['name']=om['name'];nn['pbrMetallicRoughness']['baseColorTexture']=om['pbrMetallicRoughness']['baseColorTexture']
if 'emissiveTexture'in om:nn['emissiveTexture']=om['emissiveTexture']
assert om==nn
report={'original':{'path':str(src),'sha256':sha(src),'bytes':src.stat().st_size,'counts':c0},'derivative':{'path':str(dest),'sha256':sha(dest),'bytes':dest.stat().st_size,'counts':c1},'comparison':{'allOldAccessorAndBufferViewMetadataExact':True,'originalBinaryPrefixExactBytes':nb,'unchangedOldPrimitives':samePrimitives,'oldPrimitives':totalA,'newPrimitives':totalB,'allOriginalTriangleReferencesAndWindingPreserved':True,'allSkinnedTriangleAttributesAndOriginalMorphsExact':True,'originalNodeCount':len(g['nodes']),'skinCount':len(g['skins']),'jointCount':len(g['skins'][0]['joints']),'IBMCount':len(a.a(g['skins'][0]['inverseBindMatrices'])),'animationCount':len(g.get('animations',[])),'sourceBindingAndAnimationExact':True,'morphTargetNamesAndDefaultsExact':True,'sourceMesh':mi,'sourcePrimitive':pi,'sourceMaterial':mat,'newPrimitiveIndex':len(mb['primitives'])-1,'newMaterialIndex':pn['material'],'selectedStrands':[34,35],'selectedVertices':len(sel),'selectedTriangles':int(inside.sum()),'remapSelectedSourceIndicesRange':[int(sel.min()),int(sel.max())],'duplicatedAttributes':attrs,'duplicatedMorphTargetCount':141,'comparedMorphComponents':int(targetComponents),'nonzeroDuplicatedMorphComponents':nonzero,'selectedVExact':True,'selectedUAffineExact':True,'allOriginalOtherMaterialSemanticsExact':True,'newAlphaAndDoubleSidedUnchanged':True},'scope': 'Geometrical equivalence under the same skin matrices/morph weights and unchanged per-surface deformation binding; not a certificate, runtime receipt, pointer or physics admission.'}
out.parent.mkdir(parents=True,exist_ok=True)
with out.open('x',encoding='utf-8') as f:json.dump(report,f,indent=1)
print(json.dumps(report))
