"""Own non-input desktop, exact process Job. Godot benchmark only; no other windows queried."""
import argparse,ctypes as C,ctypes.wintypes as W,sys,subprocess,time,json,os,statistics
from pathlib import Path
P=Path(__file__).resolve().parent
p=argparse.ArgumentParser();p.add_argument('--repo',type=Path,required=True);p.add_argument('--godot',type=Path,required=True);p.add_argument('--form',choices=['chibi','mature'],required=True);p.add_argument('--mode',choices=['pbr','toon','spring','toon-released'],required=True);a=p.parse_args();sid=f'{a.form}-{a.mode}'
sys.dont_write_bytecode=True;sys.path.insert(0,str(a.repo/'apps/desktop-3d/tests'))
from owned_window_encounter import K,fn,checked,create_desktop,close_desktop
from job_scope import ResourceJob
H,D,S,Q=W.HANDLE,W.DWORD,W.LPWSTR,C.c_void_p
class Startup(C.Structure):
 _fields_=[('cb',D),('reserved',S),('desktop',S),('title',S),*[(n,D) for n in ('x','y','w','h','cx','cy','fill','flags')],('show',W.WORD),('reserved2size',W.WORD),('reserved2',Q),('stdin',H),('stdout',H),('stderr',H)]
class Process(C.Structure):_fields_=[('process',H),('thread',H),('pid',D),('tid',D)]
launch=fn(K,'CreateProcessW',W.BOOL,S,S,Q,Q,W.BOOL,D,Q,S,C.POINTER(Startup),C.POINTER(Process));wait=fn(K,'WaitForSingleObject',D,H,D);close=fn(K,'CloseHandle',W.BOOL,H);terminate=fn(K,'TerminateProcess',W.BOOL,H,W.UINT);exit_code=fn(K,'GetExitCodeProcess',W.BOOL,H,C.POINTER(D))
dest=P/'actual';dest.mkdir(exist_ok=True)
marker=dest/(sid+'-phase.json');report=dest/(sid+'-report.json');log=dest/(sid+'.log')
assert not any(p.exists() for p in (marker,report,log))
os.environ['APPDATA']=str(P/'private-appdata');os.environ['LOCALAPPDATA']=str(P/'private-appdata')
exe=a.godot.resolve(strict=True);name=f'AquaGodot-{os.getpid()}-{time.monotonic_ns()}'
d=checked(create_desktop(name,None,None,0,0x83,None),'private non-input desktop')
snap=[];start=time.monotonic()
try:
 with ResourceJob() as job:
  c=Process();si=Startup(cb=C.sizeof(Startup),desktop=name)
  cmd=subprocess.list2cmdline([str(exe),'--path',str(P/'project'),'--script','benchmark.gd','--rendering-method','mobile','--rendering-driver','vulkan','--audio-driver','Dummy','--resolution','400x400','--max-fps','30','--log-file',str(log),'--',a.form,a.mode,str(dest),str(P/(a.form+'-png-transport.glb')),str(P)])
  checked(launch(str(exe),C.create_unicode_buffer(cmd),None,None,False,4,None,str(P),C.byref(si),C.byref(c)),'launch Godot on private desktop')
  try:
   job.adopt_suspended(c.process,c.thread);close(c.thread);c.thread=None
   while wait(c.process,0)!=0:
    if time.monotonic()-start>60:raise RuntimeError('Godot bounded run timeout')
    try:phase=json.loads(marker.read_text())['phase'] if marker.exists() else 'load'
    except (json.JSONDecodeError,PermissionError):phase='transition'
    snapshot=job.snapshot();snapshot['phase']=phase;snap.append(snapshot);time.sleep(.25)
   ec=D();checked(exit_code(c.process,C.byref(ec)),'Godot exit')
  finally:
   if c.thread:terminate(c.process,1);close(c.thread)
   close(c.process)
finally:close_desktop(d)
(dest/(sid+'-process.json')).write_text(json.dumps({'scope':'own process Job only; non-input desktop; 400 physical px draw replay; .25s samples','samples':snap,'exitCode':ec.value,'wallSeconds':time.monotonic()-start},indent=2))
if ec.value or not report.exists():raise RuntimeError(f'{sid} failed: exit {ec.value}; '+(log.read_text(errors='replace')[-3000:] if log.exists() else 'no log'))
r=json.loads(report.read_text());print(sid,r['adapter'],r['method'],r['driver'],'frames',len(r['frames']),'pose error',r['maxSourceBonePointErrorMm'],'morph',r['maxMorphError'],'spring',r['springEvents'],flush=True)
