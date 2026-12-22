"""List the pinned public Pixal weights or explicitly fetch them into the private model directory."""
from pathlib import Path
import argparse,json,subprocess
from local_paths import CODE,WORK
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--fetch',action='store_true',help='Download missing public weights (8.84 GB); default prints a plan only.');p.add_argument('--write-constraints',type=Path,help='Write the tested Comfy package versions into this private workspace.');a=p.parse_args()
cfg=json.loads((CODE/'manifests/pixal-environment.json').read_text(encoding='utf8'))
root=WORK/'comfy-models';revision=cfg['upstream']['Comfy-Org/Pixal3D']
if a.write_constraints:
 dest=a.write_constraints.resolve()
 if not dest.is_relative_to(WORK):p.error('Write constraints only inside AQUA_3D_WORKSPACE.')
 dest.parent.mkdir(parents=True,exist_ok=True)
 dest.write_text('\n'.join(f'{k}=={v}' for k,v in cfg['observed_packages'].items())+'\n',encoding='utf8')
for key,size in cfg['weights_bytes'].items():
 url=f'https://huggingface.co/Comfy-Org/Pixal3D/resolve/{revision}/{key}'
 print(key,size,url)
 if not a.fetch:continue
 target=root/key
 if target.exists():
  if target.stat().st_size!=size:raise SystemExit(f'Existing wrong-size file: {target}; inspect it before retrying.')
  continue
 part=target.with_suffix(target.suffix+'.part');target.parent.mkdir(parents=True,exist_ok=True)
 subprocess.run(['curl','--fail','--silent','--show-error','--location','--retry','3','--continue-at','-','--output',str(part),url],check=True)
 if part.stat().st_size!=size:raise SystemExit(f'Incomplete file retained at {part}; rerun to resume.')
 part.replace(target)
