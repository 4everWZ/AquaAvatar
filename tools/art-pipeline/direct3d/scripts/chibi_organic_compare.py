"""Read-only semantic comparison of a rebuilt Chibi organic-Y GLB.

Compare indexed neutral surface, bone/weight transfer, vertex colors, actual
retained primitive data and collar nearest-vertex samples against a working
reference. File size is informative only; unreferenced legacy atlas bytes
are not an identity requirement.
"""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
from runtime_review_skin import RuntimeSkin


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('source','reference','candidate','poses'):
        parser.add_argument('--'+key,type=Path,required=True)
    args=parser.parse_args()
    source=RuntimeSkin(args.source);current=RuntimeSkin(args.reference);new=RuntimeSkin(args.candidate)
    world=json.loads(args.poses.read_text(encoding='utf-8'))['poses']['neutral']['world']
    def tail(s,world):
     node,pr=next((node,p) for node in s.json['nodes'] if 'mesh' in node
        for p in s.json['meshes'][node['mesh']]['primitives']
        if 'caudal cobalt' in s.json['materials'][p['material']].get('name',''))
     P,F,_=s.project(world)[node['name']]
     return P,F,{key:s.a(attr) for key,attr in pr['attributes'].items()},s.json['materials'][pr['material']]
    def topology(P,F):
     _,idx,inv=np.unique(np.round(P*1e6).astype(np.int64),axis=0,return_index=True,return_inverse=True)
     faces=inv[F];edges,n=np.unique(np.sort(np.vstack([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]),axis=1),axis=0,return_counts=True)
     return {'physicalVertices':len(idx),'triangles':len(F),'badEdgeCount':int(np.sum(n!=2)),'Euler':len(idx)-len(edges)+len(F)}
    p,f,a,m=tail(current,world);q,g,c,n=tail(new,world);p0,f0,_,_=tail(source,world)
    d,match=cKDTree(p).query(q);rev,_=cKDTree(q).query(p)
    # Physical position correspondence ignores harmless texture seam ordering.
    def weight_fields(attrs):
     J=attrs['JOINTS_0'];W=attrs['WEIGHTS_0'];rank=np.argsort(J,axis=1);return np.take_along_axis(J,rank,axis=1),np.take_along_axis(W,rank,axis=1)
    ja,wa=weight_fields(a);jc,wc=weight_fields(c)
    report={'referenceFileBytes':args.reference.stat().st_size,'candidateFileBytes':args.candidate.stat().st_size,
     'approvedTopology':topology(p,f),'candidateTopology':topology(q,g),
     'renderVertices':[len(p),len(q)],'indexedFacesExactlyEqual':bool(np.array_equal(f,g)),
     'semanticGeometryBidirectionalMaxMm':float(max(d.max(),rev.max())*1000),
     'bindingJointRowsEqual':bool(np.array_equal(ja[match],jc)),
     'bindingWeightMax':float(np.max(np.abs(wa[match]-wc))),
     'normalMax':float(np.max(np.abs(a['NORMAL'][match]-c['NORMAL']))),
     'bindPositionMaxMm':float(np.max(np.linalg.norm(a['POSITION'][match]-c['POSITION'],axis=1))*1000),
     'uvIndexedMax':float(np.max(np.abs(a['TEXCOORD_0']-c['TEXCOORD_0']))) if len(p)==len(q) and np.array_equal(f,g) else None,
     'vertexColorMax255':float(np.max(np.abs(a['COLOR_0'][match]-c['COLOR_0']))*255),
     'vertexColorP95_255':float(np.quantile(np.max(np.abs(a['COLOR_0'][match]-c['COLOR_0']),axis=1)*255,.95)),
     'materialSame':m==n}
    # Compare true proximal collar to its original dense water-silk surface.
    for key,P in [('approved',p),('candidate',q)]:
     i=P[:,1]>=.34;source_i=p0[:,1]>=.34
     a0=cKDTree(p0[source_i]).query(P[i])[0]*1000
     b0=cKDTree(P[i]).query(p0[source_i])[0]*1000
     report[key+'CollarNearestVertexMmP95Max']=[np.quantile(a0,.95),a0.max(),np.quantile(b0,.95),b0.max()]
    # Non-tail geometry and skin are retained from the explicit input and matched to
    # accepted current output; compare actual arrays, not whole-file hashes.
    def others(s):
     out={}
     for node in s.json['nodes']:
      if 'mesh' not in node:continue
      for i,pr in enumerate(s.json['meshes'][node['mesh']]['primitives']):
       mat=s.json['materials'][pr['material']]
       if 'caudal cobalt' in mat.get('name',''):continue
       out[(node.get('name'),i)]=({key:s.a(attr) for key,attr in pr['attributes'].items()},s.a(pr['indices']) if 'indices' in pr else None,mat)
     return out
    def material_images(s,mat):
        references=[]
        for tex in [mat.get('pbrMetallicRoughness',{}).get('baseColorTexture'),
                    mat.get('pbrMetallicRoughness',{}).get('metallicRoughnessTexture'),
                    mat.get('normalTexture'),mat.get('occlusionTexture'),mat.get('emissiveTexture')]:
            if not tex:continue
            texture=s.json['textures'][tex['index']]
            image=s.json['images'][texture['source']]
            if 'bufferView' not in image:
                raise ValueError("expected embedded source GLB image")
            view=s.json['bufferViews'][image['bufferView']]
            start=view.get('byteOffset',0); references.append(s.bin[start:start+view['byteLength']])
        return references
    def compare_other(s1,s2):
     x,y=others(s1),others(s2);same=set(x)==set(y);issues=[];materials=[];images=[]
     for key in x.keys()&y.keys():
      a,idx,mat=x[key];b,idx2,mat2=y[key]
      if set(a)!=set(b) or any(not np.array_equal(a[k],b[k]) for k in a.keys()&b.keys()) or not np.array_equal(idx,idx2):issues.append(str(key))
      if mat!=mat2:materials.append(str(key))
      if material_images(s1,mat)!=material_images(s2,mat2):images.append(str(key))
     return {'sameKeys':same,'geometryMismatch':issues,'materialDefinitionsMismatch':materials,'usedImageBytesMismatch':images}
    report['preservedInputOtherPrimitives']=compare_other(source,new);report['currentOtherPrimitives']=compare_other(current,new)
    report['nodeAndSkinDefinitionsIdentical']=current.json['nodes']==new.json['nodes'] and current.json['skins']==new.json['skins']

    print(json.dumps(report,indent=2))


if __name__=='__main__':
    main()
