"""Exact same source renderer, actual hardware ANGLE D3D11, own private non-input desktop."""
import argparse,ctypes as C,ctypes.wintypes as W,sys,subprocess,time,json,os,secrets,threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
P=Path(__file__).resolve().parent
p=argparse.ArgumentParser();p.add_argument('--repo',type=Path,required=True);p.add_argument('--models',type=Path,required=True);p.add_argument('--browser',type=Path,required=True);p.add_argument('--form',choices=['chibi','mature'],required=True);a=p.parse_args();form=a.form
sys.dont_write_bytecode=True;sys.path.insert(0,str(a.repo/'apps/desktop-3d/tests'))
from owned_window_encounter import K,fn,checked,create_desktop,close_desktop
from job_scope import ResourceJob
H,D,S,Q=W.HANDLE,W.DWORD,W.LPWSTR,C.c_void_p
class Startup(C.Structure):
 _fields_=[('cb',D),('reserved',S),('desktop',S),('title',S),*[(n,D) for n in ('x','y','w','h','cx','cy','fill','flags')],('show',W.WORD),('reserved2size',W.WORD),('reserved2',Q),('stdin',H),('stdout',H),('stderr',H)]
class Process(C.Structure):_fields_=[('process',H),('thread',H),('pid',D),('tid',D)]
launch=fn(K,'CreateProcessW',W.BOOL,S,S,Q,Q,W.BOOL,D,Q,S,C.POINTER(Startup),C.POINTER(Process));wait=fn(K,'WaitForSingleObject',D,H,D);close=fn(K,'CloseHandle',W.BOOL,H);terminate=fn(K,'TerminateProcess',W.BOOL,H,W.UINT)
dest=P/'actual'/('webgl-'+form);dest.mkdir(exist_ok=False)
# Frozen-pose review hook preserves all draw/material/camera code, and the original production morph cache.
src=P/'runtime/packages/aqua-avatar-runtime/src/preview_gl.mjs';shader=src.read_text('utf8')
assert shader.count('toySphere=null, restoreMorphs=null)')==1
shader=shader.replace('toySphere=null, restoreMorphs=null)','toySphere=null, restoreMorphs=null, reviewWorld=null)')
assert shader.count('const world = evaluatePoseWorldMatrices(asset.nodes, pose);')==1
shader=shader.replace('const world = evaluatePoseWorldMatrices(asset.nodes, pose);','const world = reviewWorld??evaluatePoseWorldMatrices(asset.nodes, pose);')
tokens={}
mime='text/javascript; charset=utf-8'
for f in (P/'runtime').rglob('*'):
 if f.is_file():tokens[f.relative_to(P).as_posix()]=(f.read_bytes(),mime if f.suffix=='.mjs' else'application/json')
tokens['runtime/packages/aqua-avatar-runtime/src/preview_gl_review.mjs']=(shader.encode(),mime)
tokens.update({'driver.mjs':((P/'webgl_driver.mjs').read_bytes(),mime),'config.json':(json.dumps({'form':form}).encode(),'application/json'),'meta.json':((P/(form+'-meta.json')).read_bytes(),'application/json'),'mat.f32':((P/(form+'-mat.f32')).read_bytes(),'application/octet-stream'),'model.glb':((a.models/(form+'.glb')).read_bytes(),'model/gltf-binary'),'index.html':(b'<!doctype html><meta charset="utf-8"><style>body{margin:0;overflow:hidden;background:#eff2f7}canvas{width:400px;height:400px;display:block}</style><canvas></canvas><script type=module src=driver.mjs></script>','text/html; charset=utf-8')})
prefix='/'+secrets.token_hex(20)+'/';done=threading.Event();phase=['load']
class Hnd(BaseHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def log_message(self,*_):pass
 def do_GET(self):
  k=self.path[len(prefix):] if self.path.startswith(prefix) else None
  if k not in tokens:self.send_error(404);return
  b,m=tokens[k];self.send_response(200);self.send_header('Content-Type',m);self.send_header('Content-Length',str(len(b)));self.send_header('Cache-Control','no-store');self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");self.end_headers();self.wfile.write(b)
 def do_POST(self):
  k=self.path[len(prefix):] if self.path.startswith(prefix) else '';n=int(self.headers.get('Content-Length',0))
  if k not in ['phase.json','report.json','error.json','webgl-24.png','webgl-89.png','webgl-132.png','webgl-178.png'] or not 1<=n<=2000000:self.send_error(400);return
  b=self.rfile.read(n)
  if k=='phase.json':phase[0]=json.loads(b)['phase']
  else:(dest/k).write_bytes(b)
  self.send_response(200);self.send_header('Content-Length','0');self.end_headers()
  if k in ('report.json','error.json'):done.set()
server=ThreadingHTTPServer(('127.0.0.1',0),Hnd);server.daemon_threads=True;threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}{prefix}index.html'
exe=a.browser.resolve(strict=True);assert exe.is_file()
name=f'AquaWebGL-{os.getpid()}-{time.monotonic_ns()}';d=checked(create_desktop(name,None,None,0,0x83,None),'private non-input desktop')
snap=[];start=time.monotonic()
try:
 with ResourceJob() as job:
  c=Process();si=Startup(cb=C.sizeof(Startup),desktop=name)
  flags=['--app='+url,'--use-angle=d3d11','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-sync','--disable-background-networking','--disable-component-update','--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-features=CalculateNativeWinOcclusion','--renderer-process-limit=1','--num-raster-threads=1','--force-device-scale-factor=1','--window-size=440,480','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',f'--user-data-dir={dest/"browser-profile"}']
  cmd=subprocess.list2cmdline([str(exe),*flags])
  checked(launch(str(exe),C.create_unicode_buffer(cmd),None,None,False,4,None,str(dest),C.byref(si),C.byref(c)),'private hardware Edge')
  try:
   job.adopt_suspended(c.process,c.thread);close(c.thread);c.thread=None
   while not done.wait(.25):
    if time.monotonic()-start>70:raise RuntimeError('bounded hardware browser timeout')
    if wait(c.process,0)==0:raise RuntimeError('browser exited before result')
    r=job.snapshot();r['phase']=phase[0];snap.append(r)
  finally:
   if c.thread:terminate(c.process,1);close(c.thread)
   close(c.process)
finally:close_desktop(d);server.shutdown();server.server_close()
(dest/'process.json').write_text(json.dumps({'scope':'own process Job only; 400px actual GPU canvas; .25s samples','samples':snap,'wallSeconds':time.monotonic()-start},indent=2))
if (dest/'error.json').exists():raise RuntimeError((dest/'error.json').read_text())
r=json.loads((dest/'report.json').read_text());print(form,r['adapter'],len(r['rows']),r['extGpuTime'],sum(x['gpuDrawMs'] is not None for x in r['rows']),flush=True)
