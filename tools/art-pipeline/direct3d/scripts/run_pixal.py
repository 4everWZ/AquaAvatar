"""Run the official local Comfy nodes via loopback, use only the explicitly selected GPU, write art and logs to the private workspace."""
import argparse,json,os,socket,subprocess,sys,time,urllib.error,urllib.request,uuid
from pathlib import Path
from local_paths import CODE as R, WORK as L, COMFY as C
p=argparse.ArgumentParser();p.add_argument('--art-source',choices=['selected-turnaround','sheet-control','current','legacy-control'],default='selected-turnaround',help='Generate from the selected 0/180 standing turnarounds. The earlier six 4K sheets and design sheets are explicit controls; current is a legacy alias for sheet-control.');p.add_argument('--check-views',action='store_true',help='Validate registered source panels on CPU without checkpoints, ComfyUI or GPU.');p.add_argument('--asset',choices=['mature-fullbody','mature-tail','chibi-fullbody','chibi-tail'],default='mature-fullbody');p.add_argument('--condition',choices=['front-left-back','front-back','front-only']);p.add_argument('--mode',choices=['colored1024','shape512'],default='colored1024');p.add_argument('--views',type=Path);p.add_argument('--gpu',type=int,help='One free physical CUDA device index; existing incompatible masks are rejected.');p.add_argument('--check-inputs',action='store_true',help='Check code, view files and complete weights without starting a server or using GPU.')
p.add_argument('--matte',choices=['illustrated-ground','shadow-separated'],default='illustrated-ground',help='Use a separate stable output directory for the matched Chibi shadow intervention.');p.add_argument('--wait-weights',type=int,default=0,help='Wait at most this many seconds for another local downloader');a=p.parse_args()
a.condition=a.condition or ('front-back' if a.art_source=='selected-turnaround' else 'front-left-back')
label=a.mode+('' if a.condition=='front-left-back' else '-'+a.condition)
if not a.check_views:
 if a.gpu is None or a.gpu<0:raise SystemExit('--gpu must be one nonnegative physical index.')
 if os.environ.get('CUDA_VISIBLE_DEVICES') not in (None,'',str(a.gpu)):raise SystemExit('Existing CUDA_VISIBLE_DEVICES conflicts with --gpu; refusing to change the device.')
 os.environ['CUDA_VISIBLE_DEVICES']=str(a.gpu)
if a.check_views and a.art_source=='legacy-control':raise SystemExit('--check-views checks registered source panels; use --check-inputs for explicit legacy controls.')
current_receipt=None
if a.art_source=='selected-turnaround':
 from prepare_selected_turnaround import check
 if a.matte=='shadow-separated':raise SystemExit('Shadow separation is a legacy control.')
 a.views=Path(a.views or L/'calibration'/('turnaround-'+a.asset.split('-')[0])).resolve()
 try:current_receipt=check(a.views,a.asset,a.condition,require_alpha=True)
 except (ValueError,KeyError,OSError) as e:raise SystemExit(str(e)) from None
 if a.check_views:
  print(json.dumps(current_receipt,ensure_ascii=False,indent=2));raise SystemExit(0)
elif a.art_source in ('sheet-control','current'):
 if a.condition=='front-back':raise SystemExit('Use the selected-turnaround registry for the front/back route.')
 sys.path.insert(0,str(R.parent/'harness'))
 from art_sources import check_current_book
 if a.matte=='shadow-separated':raise SystemExit('That matched intervention belongs to --art-source legacy-control; current panels already separate external floor shadows.')
 a.views=Path(a.views or L/'calibration'/('current-'+a.asset.split('-')[0])).resolve()
 try:current_receipt=check_current_book(a.views,a.asset,a.condition)
 except (ValueError,KeyError,OSError) as e:raise SystemExit(str(e)) from None
 if a.check_views:
  print(json.dumps(current_receipt,ensure_ascii=False,indent=2));raise SystemExit(0)
elif a.views and (Path(a.views)/'viewbook.json').is_file() and json.loads((Path(a.views)/'viewbook.json').read_text()).get('art_source') in ('current','selected-turnaround'):raise SystemExit('A registered-art receipt cannot be run as a legacy control.')
if a.matte=='shadow-separated' and (a.asset,a.condition,a.mode)!=('chibi-fullbody','front-left-back','colored1024'):
 raise SystemExit('Shadow separation reuses the Chibi three-view colored1024 control.')
if a.matte=='shadow-separated' and not a.views:a.views=L/'calibration/chibi-shadow-separated'
a.views=(a.views or L/'calibration'/{'mature-fullbody':'mature','mature-tail':'mature-tail','chibi-fullbody':'chibi','chibi-tail':'chibi-tail'}[a.asset]).resolve()
if a.asset=='chibi-tail':
 if a.condition!='front-left-back' or a.mode!='colored1024' or not (a.views/'viewbook.json').is_file() or json.loads((a.views/'viewbook.json').read_text()).get('form')!='chibi-tail':
  raise SystemExit('The isolated Chibi tail requires its own authentic three-view specimen registration and colored1024 profile.')
if a.matte=='shadow-separated' and not (a.views/'contact-shadow-change.json').is_file():raise SystemExit('Missing registered ground-only input change receipt.')
os.environ['CUDA_DEVICE_ORDER']='PCI_BUS_ID';os.environ['HF_HUB_OFFLINE']='1';os.environ['TRANSFORMERS_OFFLINE']='1'
os.environ.setdefault('OMP_NUM_THREADS','3');os.environ.setdefault('MKL_NUM_THREADS','3')
manifest=json.loads((R/'manifests/pixal-environment.json').read_text(encoding='utf8'));required=manifest['weights_bytes'];where=L/'comfy-models'
chosen=[k for k in required if a.mode=='colored1024' or 'texture_vae' not in k]
def invalid_weights():
 return [k for k in chosen if not (where/k).is_file() or (where/k).stat().st_size!=required[k]]
views={'front-only':['front'],'front-back':['front','back'],'front-left-back':['front','left','back']}[a.condition]
missing=[str(a.views/(v+'.png')) for v in views if not (a.views/(v+'.png')).is_file()]
if missing:raise SystemExit('Missing actual conditioned views: '+', '.join(missing))
if not (C/'main.py').is_file():raise SystemExit('Missing pinned ComfyUI checkout: '+str(C))
head=subprocess.run(['git','-C',str(C),'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
if head!=manifest['upstream']['Comfy-Org/ComfyUI']:raise SystemExit('ComfyUI checkout differs from verified revision; allocate a separate checkout.')
t=time.monotonic()
while invalid_weights():
 if a.check_inputs or time.monotonic()-t>=a.wait_weights:raise SystemExit('Missing or incomplete public checkpoint files: '+', '.join(invalid_weights()))
 time.sleep(3)
if a.check_inputs:
 print('OK: pinned ComfyUI, selected real views and expected public checkpoint sizes. Did not start inference.');raise SystemExit(0)
db=L/'comfy-runtime';out=L/'runs'/{'mature-fullbody':'pixal','mature-tail':'pixal-tail','chibi-fullbody':'pixal-chibi','chibi-tail':'pixal-chibi-tail'}[a.asset]
if a.matte=='shadow-separated':
 out=L/'runs/pixal-chibi-shadow-separated'
 if (out/(label+'-result.json')).is_file():raise SystemExit('A counterfactual receipt already exists; inspect it rather than overwriting it.')
if current_receipt:
 out=L/'runs'/('pixal-'+current_receipt['set_id']+'-'+a.asset)
 if (out/(label+'-result.json')).is_file():raise SystemExit('A result for this current art/pose/condition already exists; inspect it instead of resampling.')
if a.asset=='chibi-tail' and (out/(label+'-result.json')).is_file():raise SystemExit('Existing private isolated-tail receipt; inspect it instead of overwriting the original run.')
out.mkdir(parents=True,exist_ok=True);db.mkdir(exist_ok=True)
for d in ('user','temp'): (db/d).mkdir(exist_ok=True)
api=out/(label+'-api.json');subprocess.run([sys.executable,str(R/'scripts/build_pixal_workflow.py'),'--asset',a.asset,'--mode',a.mode,'--condition',a.condition,'--api',str(api)],check=True)
prompt=json.loads(api.read_text())
s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close()
base='http://127.0.0.1:'+str(port);client=uuid.uuid4().hex;LOG=out/(label+'-comfy.log')
cmd=[sys.executable,'-u',str(C/'main.py'),'--listen','127.0.0.1','--port',str(port),'--offline','--disable-all-custom-nodes','--disable-auto-launch','--disable-assets','--disable-metadata','--models-directory',str(L/'comfy-models'),'--base-directory',str(db),'--input-directory',str(a.views.resolve()),'--output-directory',str(out),'--user-directory',str(db/'user'),'--temp-directory',str(db/'temp')]
def req(route,payload=None):
 data=None if payload is None else json.dumps(payload).encode()
 r=urllib.request.Request(base+'/api'+route,data=data,headers={'Content-Type':'application/json'})
 try:
  with urllib.request.urlopen(r,timeout=20) as resp:return json.load(resp)
 except urllib.error.HTTPError as e:
  raise RuntimeError(f'{e.code} {route}: '+e.read().decode()[:4500]) from e
with LOG.open('w') as log:
 server=subprocess.Popen(cmd,cwd=C,stdout=log,stderr=subprocess.STDOUT)
 try:
  for _ in range(100):
   if server.poll() is not None:raise RuntimeError('Server startup failed; inspect '+str(LOG))
   try:
    if req('/system_stats'):break
   except (OSError,RuntimeError):pass
   time.sleep(2)
  else:raise TimeoutError('Local server readiness')
  print('Started local offline Comfy, device',a.gpu,'port',port,flush=True)
  schema=req('/object_info');needed={n['class_type'] for n in prompt.values()};missing=needed-set(schema)
  if missing:raise RuntimeError('Missing actual installed graph nodes: '+str(sorted(missing)))
  print('Verified',len(needed),'runtime node classes and all pinned weights; queueing',a.mode,flush=True)
  t=time.monotonic();ans=req('/prompt',{'prompt':prompt,'client_id':client});pid=ans['prompt_id'];print('prompt',pid,flush=True)
  (out/(label+'-prompt-id.txt')).write_text(pid)
  peak=0;initial=None
  while True:
   if server.poll() is not None:raise RuntimeError('Comfy exited while the requested job was running; see '+str(LOG))
   h=req('/history/'+pid)
   try:
    v=int(subprocess.check_output(['nvidia-smi','-i',str(a.gpu),'--query-gpu=memory.used','--format=csv,noheader,nounits'],text=True).strip());peak=max(v,peak)
    if initial is None:initial=v
   except Exception:pass
   if pid in h:
    item=h[pid];status=item.get('status',{});slim={'asset':a.asset,'matte':'isolated-specimen-clean' if a.asset=='chibi-tail' else a.matte,'profile':a.mode,'condition':a.condition,'prompt_id':pid,'elapsed_s':round(time.monotonic()-t,2),'physical_gpu':a.gpu,'gpu_total_smi_initial_mib':initial,'gpu_total_smi_sampled_peak_mib':peak,'status':status,'outputs':item.get('outputs',{})}
    slim['art_source']=a.art_source
    if current_receipt:slim.update(input_reference=current_receipt,matte='selected-ink-on-black' if a.art_source=='selected-turnaround' else 'current-ink-rim-separated')
    (out/(label+'-result.json')).write_text(json.dumps(slim,indent=2)+'\n')
    if status.get('status_str')!='success':raise RuntimeError('Pipeline stopped: '+str([(m[1].get('node_id'),m[1].get('exception_message')) for m in status.get('messages',[]) if m[0]=='execution_error'])[:950])
    print('SUCCESS',a.mode,'wall_s',slim['elapsed_s'],'device sampled peak MiB',peak,'outputs',slim['outputs'],flush=True);break
   if time.monotonic()-t>3600:raise TimeoutError('Pipeline time budget, 3600s.')
   time.sleep(2)
 finally:
  server.terminate()
  try:server.wait(timeout=20)
  except subprocess.TimeoutExpired:server.kill();server.wait()
