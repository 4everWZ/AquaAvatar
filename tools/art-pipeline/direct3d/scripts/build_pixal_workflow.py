"""Build reproducible official ComfyUI Pixal3D views without demo crops/online calls/false right-view."""
import argparse,copy,json
from pathlib import Path
R=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--source',type=Path,default=R/'workflows/aqua-pixal-multiview.json')
p.add_argument('--asset',choices=['mature-fullbody','mature-tail','chibi-fullbody','chibi-tail'],default='mature-fullbody');p.add_argument('--condition',choices=['front-left-back','front-back','front-only'],default='front-back');p.add_argument('--mode',choices=['colored1024','shape512'],default='colored1024');p.add_argument('--ui',type=Path);p.add_argument('--api',type=Path);a=p.parse_args()
J=json.loads(a.source.read_text());nodes={n['id']:n for n in J['nodes']};links={l[0]:l for l in J['links']}
def connect(parent,out,child,inp):
 childnode=nodes[child];i=next(i for i,x in enumerate(childnode['inputs']) if x['name']==inp);idx=max(links)+1
 links[idx]=[idx,parent,out,child,i,nodes[parent]['outputs'][out]['type']];childnode['inputs'][i]['link']=idx
def disconnect(child,inp):next(x for x in nodes[child]['inputs'] if x['name']==inp)['link']=None
# Use same-frame, pre-matted real panels. Coordinates come from the source artist's named views.
for n,(name,id_) in enumerate([('front',381),('left',382),('back',383)]):
 q=nodes[id_]=copy.deepcopy(nodes[id_] if id_ in nodes else nodes[381] if 381 in nodes else nodes[364]);q['id']=id_;q['title']='Aqua | '+name+' (real view)';q['pos']=[-2800,380+510*n];q['widgets_values']=[name+'.png','image'];q['widgets_values_named']={'image':name+'.png','upload':'image'};connect(id_,0,324,name)
disconnect(324,'right')
if a.condition in ('front-back','front-only'):disconnect(324,'left')
if a.condition=='front-only':disconnect(324,'back')
# Output original colored surface. Defer remesh, UV, AO/bake, decimate until art acceptance: no silent cleanup of a missing tail.
connect(282,0,372,'model_3d')
if a.mode=='colored1024':
 connect(92,0,252,'mesh');connect(252,0,282,'mesh')
 nodes[94]['widgets_values'][0]=1024;nodes[94]['widgets_values_named']['target_resolution']=1024
else:
 connect(18,0,92,'samples');connect(92,0,282,'mesh')
nodes[372]['title']='Local candidate | review before rigging'
suffix='' if a.condition=='front-left-back' else '-'+a.condition
nodes[372]['widgets_values'][0]=('mature-pixal' if a.asset=='mature-fullbody' else a.asset)+'/'+a.mode+suffix
nodes[372]['widgets_values_named']['filename_prefix']=('mature-pixal' if a.asset=='mature-fullbody' else a.asset)+'/'+a.mode+suffix
nodes[372]['properties']={'Node name for S&R':'Save3DAdvanced'}
keep=set();used={}
def walk(k):
 if k in keep:return
 keep.add(k)
 for i in nodes[k].get('inputs',[]):
  if (li:=i.get('link')) is not None:
   l=links[li];assert l[3]==k;used[li]=l;walk(l[1])
walk(372)
for n in nodes.values():
 if n['id'] not in keep:continue
 for i,out in enumerate(n.get('outputs',[])):
  out['links']=[l[0] for l in used.values() if l[1]==n['id'] and l[2]==i] or None
 q=n.get('properties',{});q.pop('Last Time Model File',None)
for k in ['groups']:J[k]=[]
J['nodes']=[n for n in nodes.values() if n['id'] in keep];J['links']=[used[i] for i in sorted(used)]
J['last_node_id']=max(keep);J['last_link_id']=max(used)
J['extra']={'source':'Comfy-Org/workflow_templates@413543c5d469526da711a17f47ca27565c129525/templates/3d_pixal3d_multi_views.json','frontendVersion':'1.62.3'}
api={}
for k in sorted(keep):
 n=nodes[k];widgets={key:v for key,v in n.get('widgets_values_named',{}).items() if key not in ('control_after_generate','fixed','upload')}
 for i in n.get('inputs',[]):
  if (li:=i.get('link')) is not None:
   l=used[li];widgets[i['name']]=[str(l[1]),l[2]]
 api[str(k)]={'class_type':n['type'],'inputs':widgets}
conn={k for k in api['324']['inputs'] if k in ('front','left','back','right')}
assert conn=={'front-left-back':{'front','left','back'},'front-back':{'front','back'},'front-only':{'front'}}[a.condition]
assert all(api[api['324']['inputs'][v][0]]['inputs']['image']==v+'.png' for v in conn)
for path,model in [(a.ui,J),(a.api,api)]:
 if path:path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(model,indent=2)+'\n')
print('Nodes:',len(keep),'edges',len(used),'profile',a.mode)
