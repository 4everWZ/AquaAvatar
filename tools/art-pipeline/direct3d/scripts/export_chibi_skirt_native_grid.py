"""Extract only the three original parameterized exterior garment grids, no asset changes."""
import bpy, argparse,sys,pathlib,numpy as np
ap=argparse.ArgumentParser();ap.add_argument('--source',type=pathlib.Path,required=True);ap.add_argument('--output',type=pathlib.Path,required=True)
a=ap.parse_args(sys.argv[sys.argv.index('--')+1:])
if a.output.exists():raise ValueError('Choose a new private grid output')
bpy.ops.wm.open_mainfile(filepath=str(a.source.resolve()))
D={}
for i,(name,rows) in enumerate((('Pleated navy overskirt • rear caudal opening',27),('Ruffled gathered petticoat tier 1',11),('Ruffled gathered petticoat tier 2',11))):
 obj=bpy.data.objects[name];m=obj.data
 if len(m.vertices)!=rows*355 or len(m.polygons)!=(rows-1)*354 or tuple(m.polygons[0].vertices)!=(0,355,356,1):
  raise ValueError('Unexpected native grid topology '+name)
 if any(len(f.vertices)!=4 for f in m.polygons):raise ValueError('Native quad grid required')
 D[f'v{i}']=np.array([tuple(obj.matrix_world@v.co)for v in m.vertices])[:,[0,2,1]]*[1,1,-1]
a.output.parent.mkdir(parents=True,exist_ok=True);np.savez_compressed(a.output,**D)
