"""Explicit local-only study runner; no downloads, package installs or source mutation."""
import argparse,hashlib,os,shutil,subprocess,sys
from pathlib import Path
SRC=Path(__file__).resolve().parent
APPROVED={
 'chibi.glb':'27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d',
 'mature.glb':'b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b',
}
def repo_root(path):
 if path:return path.resolve(strict=True)
 for cwd in (Path.cwd(),SRC):
  try:return Path(subprocess.check_output(['git','rev-parse','--show-toplevel'],cwd=cwd,stderr=subprocess.DEVNULL,text=True).strip())
  except subprocess.CalledProcessError:pass
 raise SystemExit('Cannot locate Aqua repository; set --repo <project-root>.')
def run(args,cwd):subprocess.run([str(v) for v in args],cwd=cwd,check=True)
def main():
 p=argparse.ArgumentParser(description=__doc__)
 p.add_argument('action',choices=['prepare','godot','webgl','summarize'])
 p.add_argument('--repo',type=Path)
 p.add_argument('--work',type=Path,help='Private study directory; defaults to repo/.local/reviews/godot-figure-comparison')
 p.add_argument('--models',type=Path,help='Private source folder containing chibi.glb, mature.glb, navigation-policy.json')
 p.add_argument('--godot',type=Path,help='Verified Godot 4.5.1 stable native executable, no install/download by this tool')
 p.add_argument('--browser',type=Path,help='Authorized Chromium-family browser executable, e.g. msedge.exe')
 p.add_argument('--commit',default='679fb89',help='Exact shipped source commit used for this replay')
 p.add_argument('--form',choices=['chibi','mature'])
 p.add_argument('--mode',choices=['pbr','toon','spring','toon-released'])
 a=p.parse_args();repo=repo_root(a.repo);work=(a.work or repo/'.local/reviews/godot-figure-comparison').resolve()
 models=(a.models or repo/'.local/deliveries/current/models').resolve()
 if a.action in ['prepare','webgl']:
  for name in (*APPROVED,'navigation-policy.json'):
   path=models/name
   if not path.is_file():p.error(f'Missing private source {name}; set --models <folder>.')
   if name in APPROVED and hashlib.sha256(path.read_bytes()).hexdigest()!=APPROVED[name]:p.error(f'{name} differs from approved study source; use exact source folder, not unrelated assets.')
 if a.action=='prepare':
  if work==SRC or (work.exists() and any(work.iterdir())):p.error('Choose a new empty private --work directory; never overwrite prior evidence.')
  work.mkdir(parents=True,exist_ok=True)
  for f in SRC.iterdir():
   if f.name=='project':shutil.copytree(f,work/f.name)
   elif f.suffix in ('.py','.mjs','.md'):shutil.copyfile(f,work/f.name)
  run([sys.executable,'stage_runtime.py','--repo',repo,'--commit',a.commit],work)
  run(['node','trace.mjs',models,work],work)
  run([sys.executable,'prepare_transport.py',models],work)
  run([sys.executable,'compact_trace.py'],work)
  run([sys.executable,'add_webgl_pose.py'],work)
 elif a.action=='godot':
  if not a.godot or not a.godot.is_file():p.error('Set --godot <local verified Godot 4.5.1 standard executable>.')
  if not a.form or not a.mode:p.error('Set --form and --mode for one measured Godot window.')
  if not (work/'run_godot.py').is_file():p.error('Prepare a new study first, or select its existing --work.')
  run([sys.executable,'run_godot.py','--repo',repo,'--godot',a.godot.resolve(),'--form',a.form,'--mode',a.mode],work)
 elif a.action=='webgl':
  if not a.form:p.error('Set --form for one measured WebGL processing job.')
  if not a.browser:
   found=shutil.which('msedge') or shutil.which('chrome')
   candidates=[Path(os.environ.get(k,''))/'Microsoft/Edge/Application/msedge.exe' for k in ['ProgramFiles(x86)','ProgramFiles']]
   a.browser=Path(found) if found else next((q for q in candidates if q.is_file()),None)
  if not a.browser or not a.browser.is_file():p.error('Set --browser <authorized local executable>.')
  if not (work/'run_webgl.py').is_file():p.error('Prepare the private study first or select its --work.')
  run([sys.executable,'run_webgl.py','--repo',repo,'--models',models,'--browser',a.browser.resolve(),'--form',a.form],work)
 else:
  if not (work/'summarize.py').is_file():p.error('Select the private --work which has actual receipts.')
  run([sys.executable,'summarize.py'],work)
if __name__=='__main__':main()
