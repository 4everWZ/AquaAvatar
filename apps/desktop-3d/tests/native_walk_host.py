"""Run exactly one private packaged native ground-walk verification and preserve its own receipts.

Does not switch desktop, access the screen/other HWNDs, inject input, or launch
the ordinary persistent app. The native preview-only test performs its real menu
action; the only image source is its own actual RGBA WebGL canvas.
"""
from __future__ import annotations

import argparse
import ctypes as C
from ctypes import wintypes as W
import json
import math
import msvcrt
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
H, D, S, Q = W.HANDLE, W.DWORD, W.LPWSTR, C.c_void_p

class Startup(C.Structure):
    _fields_ = [('cb', D), ('reserved', S), ('desktop', S), ('title', S),
                *[(n, D) for n in ('x', 'y', 'w', 'h', 'cx', 'cy', 'fill', 'flags')],
                ('show', W.WORD), ('reserved2size', W.WORD), ('reserved2', Q),
                ('stdin', H), ('stdout', H), ('stderr', H)]

class Process(C.Structure):
    _fields_ = [('process', H), ('thread', H), ('pid', D), ('tid', D)]

def need(ok, message):
    if not ok:
        raise RuntimeError(message)

def near(a, b, tol=.002):
    return (isinstance(a, list) and isinstance(b, list) and len(a) == len(b)
            and all(isinstance(x, (int,float)) and math.isfinite(x)
                    and isinstance(y, (int,float)) and math.isfinite(y)
                    and abs(x-y) <= tol for x, y in zip(a,b)))

def regular(p, limit):
    # Never follow a substituted file or directory link outside our fresh profile.
    return not p.is_symlink() and p.is_file() and 0 < p.stat().st_size <= limit

def read_png(path, dimensions):
    need(regular(path, 4_000_000), 'Missing/bounded own PNG: '+path.name)
    # Full decode using existing local Pillow (no screenshot or automation library).
    from PIL import Image
    with Image.open(path) as im:
        need(im.format == 'PNG' and im.mode == 'RGBA' and
             list(im.size)==dimensions, 'Own image source/size: '+path.name)
        im.load()
        lo,hi=im.getchannel('A').getextrema()
        need(lo==0 and hi>0, 'Blank/opaque substitute image: '+path.name)
        return [lo,hi]

def valid_preset(form, mode, mirrored=False, desk=False, finish='painted'):
    return (form in ('chibi','mature') and mode in ('baseline','scale','body','support','footfall','qslow','qstride','package')
            and (mode!='footfall' or form=='mature') and (mode not in ('qslow','qstride') or form=='chibi')
            and finish in ('painted','skin-contact','skin-only') and (finish!='skin-only' or form=='mature' and mode=='package' and not desk)
            and (not desk or (form=='chibi' and mode in ('support','package') and not mirrored and finish=='painted')))

def validate(profile, form, mode, mirrored=False, desk=False, finish='painted'):
    need(valid_preset(form,mode,mirrored,desk,finish),'Unsupported private walk preset')
    root=profile/'walk-check'
    need(root.is_dir() and not root.is_symlink() and root.resolve()==root,
         'Private walk receipt directory missing or substituted')
    rp=root/'walk-report.json'
    need(regular(rp, 16_000_000), 'Missing own bounded walk report')
    r=json.loads(rp.read_text(encoding='utf-8-sig'))
    need(r.get('schema')=='private-native-walk-v1','Unexpected report schema')
    cfg=r['cfg']
    need(cfg.get('form')==form and cfg.get('mode')==mode and cfg.get('seed')==(1 if mirrored else 0) and cfg.get('deskHandoff') is desk and cfg.get('figureFinish')==finish,
         'Wrong real run preset')
    need(near(cfg['start'],[.6 if mirrored else .4,1],1e-8) and near(cfg['target'],[.4 if mirrored else .6,1],1e-8),
         'Not frozen ground route')
    n=r['actualEnd']; rec=r['actualReceipt']
    need(rec.get('outcome')=='arrived' and near(rec['point'],n['location'])
         and near(n['location'],cfg['target']), 'No matching real native arrival receipt')
    frames=r['frames']; need(3<=len(frames)<=140,'Unexpected real frame count')
    need({'before','moving','after'}<={f['phase']for f in frames},'Incomplete visible lifecycle')
    need(all(f['t']>a['t'] and f['sourceDraw']>a['sourceDraw']
             for a,f in zip(frames,frames[1:])), 'Stale actual draw/time')
    need(all(f['native']['visible'] is True and len(f['native']['client'])==4
             and len(f['native']['rect'])==4 and len(f['native']['work'])==4
             and f['native']['work']==frames[0]['native']['work']
             and f['native']['dpi']==frames[0]['native']['dpi']
             for f in frames),'Changed/missing physical geometry')
    need(near(frames[0]['native']['location'],cfg['start']) and
         near(frames[-1]['native']['location'],cfg['target']),'Actual native route missing endpoints')
    need(any(not near(f['native']['rect'],frames[0]['native']['rect'],1)
             for f in frames),'No real own HWND displacement')
    need(all(f['locomotion']=='ground' for f in frames if f['phase']=='moving'),
         'Requested floor route was another locomotion mode')
    paths=[root/f'walk-frame-{i:03}.png'for i in range(len(frames))]
    need({p.name for p in root.iterdir() if re.fullmatch(r'walk-frame-\d{3}\.png',p.name)}
         =={p.name for p in paths},'Missing/excess PNG sequence')
    for f,p in zip(frames,paths):
        size=f['rgba']; need(isinstance(size,list) and len(size)==2 and
            all(isinstance(v,int) and 40<=v<=1600 for v in size), 'Invalid output raster')
        read_png(p,size)
    if mode=='package':
        travel=[f['rigPose'] for f in frames if f['phase']=='moving' and (f.get('rigPose',{}).get('routeSupport') or {}).get('phase')=='travel']
        need(travel and not any(f['routeSupport'].get('qCruise') for f in travel),'Wrong ordinary package policy')
        need(any(f['routeSupport'].get('plannedSwing') for f in travel)==(form=='mature'),'Wrong form-specific footfall')
        if form=='chibi':need(all((f.get('walkPelvisDrape') or {}).get('mode')=='owned' for f in travel),'Q garment ownership not observed')
        need(any((f.get('rigPose',{}).get('routeSupport') or {}).get('settled') for f in frames),'Ordinary final support unobserved')
    if mode in ('qslow','qstride'):
        travel=[f['rigPose']['routeSupport'] for f in frames if f['phase']=='moving' and (f.get('rigPose',{}).get('routeSupport') or {}).get('phase')=='travel']
        need(travel and all(f.get('qCruise',{}).get('mode')==mode and .09<=f.get('qCruise',{}).get('shoeChordM',0)<=.13 for f in travel)
             and any(f.get('plannedSwing') for f in travel)==(mode=='qstride'),'Wrong actual Q travel speed/footfall mode')
    if desk:
        w=r.get('deskHandoff',{})
        need(w.get('cancelledWithoutOffer') is True and w.get('held') is True and w.get('retired') is True
             and w.get('stableFeet') is True and isinstance(w.get('nativeTicket'),int) and w['nativeTicket']>0
             and abs(w.get('initialYaw',0))>1 and abs(w.get('placementYaw',10))<.075,
             'Missing actual cancelled turn / redrawn dual-forearm table / retirement')
    if mode=='package' and desk:
        rows=r.get('ownerLifecycle',{}).get('rows',[])
        need(len(rows)==6 and all(row.get('oldGrantRejected') is True for row in rows),
             'Owner form and revocation lifecycle missing')
        need([(row.get('target'),row.get('interrupt'),row.get('resume')) for row in rows]==[
            ('mature',None,None),('chibi',None,None),('mature','#lock',None),
            (None,None,'#lock'),('chibi','#pause',None),(None,None,'#pause')],
             'Incomplete actual owner activation sequence')
        for row in rows:
            a,b=row['before'],row['after']
            need(b['native']['generation']>a['native']['generation'] and
                 b['native']['generation']==b['local']['grant'] and
                 b['native']['allowed']==(row.get('interrupt') is None) and
                 b['load']['model_epoch']==b['local']['modelEpoch'],
                 'Stale owner control or wrong model receipt')
    return r,[rp,*paths]

def copy_partial(profile, out):
    # Preserve actual partial evidence on a failed run, but keep it explicitly
    # partial and never reuse it as a successful matched receipt.
    root=profile/'walk-check'
    if not root.is_dir() or root.is_symlink() or root.resolve()!=root:
        return []
    dst=out/'partial';dst.mkdir()
    saved=[]
    for path in sorted(root.iterdir()):
        limit=16_000_000 if path.name=='walk-report.json' else 4_000_000
        if path.name!='walk-report.json' and not re.fullmatch(r'walk-frame-\d{3}\.png',path.name):
            continue
        if len(saved)>=113 or not regular(path,limit):
            continue
        shutil.copyfile(path,dst/path.name);saved.append(path.name)
    return saved

def parse_args(argv=None):
    ap=argparse.ArgumentParser(description=__doc__,allow_abbrev=False)
    ap.add_argument('--exe',required=True,type=Path)
    ap.add_argument('--classic-paint',action='store_true',help='Original color while retaining ordinary exact walking/desk package')
    ap.add_argument('--expect-rear-hair',choices=['painted','classic','absent'],help='Python-only actual color and owner expectation')
    ap.add_argument('--desk-handoff',action='store_true',help='Click the actual signed Q table after a private support walk')
    ap.add_argument('--mirror',action='store_true',help='Use the fixed right-to-left floor route and its actual seeded Life request')
    ap.add_argument('--form',required=True,choices=['chibi','mature'])
    ap.add_argument('--figure-finish', choices=['painted','skin-contact','skin-only'], default='painted', help='Select the isolated optional renderer finish')
    ap.add_argument('--mode',required=True,choices=['baseline','scale','body','support','footfall','qslow','qstride','package'])
    ap.add_argument('--output',type=Path,help='New evidence directory under the repo native-walk review root or system TEMP')
    ap.add_argument('--system-renderer',action='store_true',help='Use the normal system WebView2 renderer instead of isolated SwiftShader')
    ap.add_argument('--timeout',type=int,default=120,help='One bounded run, 30–180 seconds')
    given=list(sys.argv[1:] if argv is None else argv)
    keys=[w.split('=',1)[0] for w in given if w.startswith('--') and w!='--']
    if len(keys)!=len(set(keys)): ap.error('duplicate argument')
    a=ap.parse_args(given)
    if not valid_preset(a.form,a.mode,a.mirror,a.desk_handoff,a.figure_finish): ap.error('unsupported private walk preset')
    if a.classic_paint and (a.mode!='package' or a.figure_finish!='painted'):ap.error('--classic-paint uses ordinary painted package lane, not skin-contact')
    if a.expect_rear_hair in ('painted','classic') and (a.form!='chibi' or a.mode!='package' or a.classic_paint!=(a.expect_rear_hair=='classic')):ap.error('rear paint expectation does not match this real package Q lane')
    return a

def main():
    a=parse_args()
    need(sys.platform=='win32' and 30<=a.timeout<=180,'Windows / bounded timeout required')
    repo=Path(__file__).resolve().parents[3]
    local=(repo/'.local').resolve(strict=True)
    runtime=(local/'reviews/runtime').resolve(strict=True)
    deliveries=(local/'deliveries').resolve(strict=True)
    exe=a.exe.resolve(strict=True)
    need(exe.is_file() and exe.name.lower()=='aqua.exe' and exe.parent.parent==deliveries and
         re.fullmatch(r'[a-f0-9]{7,40}-preview',exe.parent.name,re.I), 'Expected ordinary packaged preview executable, not an arbitrary process')
    need(exe.parent.resolve()==exe.parent and not (exe.parent/'models').is_symlink(), 'Substituted package')
    for name in ('chibi.glb','mature.glb','navigation-policy.json'):
        need(regular(exe.parent/'models'/name,100_000_000),'Incomplete packaged models: '+name)

    root=local/'reviews/native-walk'
    root.mkdir(exist_ok=True)
    root=root.resolve(strict=True)
    tmp=Path(tempfile.gettempdir()).resolve(strict=True)
    out=(a.output or root/(exe.parent.name+'-'+a.form+'-'+a.mode+('-mirror' if a.mirror else '')+'-'+str(time.time_ns()))).resolve()
    need(not out.exists() and out.parent.is_dir() and
         (out.is_relative_to(root) or out.is_relative_to(tmp)) and out not in (root,tmp),
         'Use a new output under the known review root or actual TEMP')
    out.mkdir()

    sys.path.insert(0,str(repo/'apps/desktop-3d/tests'))
    from owned_window_encounter import K, U, fn, checked, create_desktop, close_desktop
    from job_scope import ResourceJob
    launch=fn(K,'CreateProcessW',W.BOOL,S,S,Q,Q,W.BOOL,D,Q,S,C.POINTER(Startup),C.POINTER(Process))
    wait=fn(K,'WaitForSingleObject',D,H,D)
    exitcode=fn(K,'GetExitCodeProcess',W.BOOL,H,C.POINTER(D))
    terminate=fn(K,'TerminateProcess',W.BOOL,H,W.UINT)
    close=fn(K,'CloseHandle',W.BOOL,H)
    getinfo=fn(U,'GetUserObjectInformationW',W.BOOL,H,C.c_int,Q,D,C.POINTER(D))

    args=['--verify-actions','--require-isolated-preview','--with-ground-walk-check',
          '--with-walk-form='+a.form,'--with-walk-mode='+a.mode]
    if a.mirror: args.append('--with-walk-mirror')
    if a.desk_handoff: args.append('--with-walk-desk-handoff')
    if a.figure_finish in ('skin-contact','skin-only'): args.append('--figure-finish='+a.figure_finish)
    if a.classic_paint: args.append('--classic-paint')
    if a.mode=='baseline':
        args.append('--with-walk-control')
    name=f'AquaConsent-{os.getpid()}-{time.monotonic_ns()}'
    desktop=checked(create_desktop(name,None,None,0,0x83,None),'own non-input private desktop')
    start=time.monotonic();result={'schema':'private-native-walk-runner-v1','passed':False,
         'form':a.form,'mode':a.mode,'exe':str(exe),'args':args,
         'rendererRequested':'system WebView2' if a.system_renderer else 'SwiftShader',
         'scope':'fresh private non-input desktop; app-owned RGBA and physical own HWND receipts only'}
    envnames=['AQUA_VERIFY_PRIVATE_DESKTOP','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']
    previous={k:os.environ.get(k) for k in envnames}
    try:
      receiving=W.BOOL(True);needed=D()
      checked(getinfo(desktop,6,C.byref(receiving),C.sizeof(receiving),C.byref(needed)),'own desktop input state')
      need(not receiving.value,'Refusing input desktop')
      with tempfile.TemporaryDirectory(prefix='bubble-edge-check-',dir=runtime,ignore_cleanup_errors=True) as raw:
        profile=Path(raw).resolve(strict=True)
        # Match the real Rust gate: one newly-created child of reviews/runtime.
        need(profile.parent==runtime and profile.name.startswith('bubble-edge-check-'),'Wrong native profile root')
        os.environ['AQUA_VERIFY_PRIVATE_DESKTOP']=name
        os.environ['WEBVIEW2_USER_DATA_FOLDER']=str(profile)
        os.environ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']='--disable-background-networking --disable-sync --disable-crash-reporter'+('' if a.system_renderer else ' --use-angle=swiftshader --enable-unsafe-swiftshader --renderer-process-limit=1 --num-raster-threads=1')
        code=None
        try:
          with ResourceJob() as job, (out/'stdout.log').open('xb') as log, open(os.devnull,'rb') as null:
            for f in(log,null):os.set_inheritable(f.fileno(),True)
            si=Startup(cb=C.sizeof(Startup),desktop=name,flags=0x100,
                       stdin=msvcrt.get_osfhandle(null.fileno()),stdout=msvcrt.get_osfhandle(log.fileno()),stderr=msvcrt.get_osfhandle(log.fileno()))
            child=Process()
            checked(launch(str(exe),C.create_unicode_buffer(subprocess.list2cmdline([str(exe),*args])),
                           None,None,True,4|0x08000000|0x00004000,None,str(out),C.byref(si),C.byref(child)),
                    'launch approved private preview')
            try:
              job.adopt_suspended(child.process,child.thread);close(child.thread);child.thread=None
              state=wait(child.process,a.timeout*1000)
              if state==0x102:raise TimeoutError('Bounded native walk timed out')
              need(state==0,'Unexpected process wait result')
              val=D();checked(exitcode(child.process,C.byref(val)),'exit code');code=val.value
              result['exitCode']=code
            finally:
              if child.thread:terminate(child.process,1);close(child.thread)
              close(child.process)
          # Job teardown has happened before reading source profile outputs.
          need(code==0, 'Native host exited unsuccessfully; see stdout.log')
          report, paths=validate(profile,a.form,a.mode,a.mirror,a.desk_handoff,a.figure_finish)
          if bool(report['cfg'].get('classicPaint'))!=a.classic_paint:raise RuntimeError('wrong classic paint lane')
          if a.expect_rear_hair:
              from rear_hair_review import verify_walk_rear_hair
              verify_walk_rear_hair(report,a.expect_rear_hair,a.form,out)
          if a.figure_finish=='skin-only':
              from review_native_mature_skin import review
              review(report,out/'skin-pairs')
          for p in paths:shutil.copyfile(p,out/p.name)
          need(report.get('swingSoleClearance') is (a.mode!='baseline'), 'Wrong shoe-clearance counterfactual')
          need(report.get('figureFinish')==a.figure_finish, 'Actual compiled renderer finish differs from request')
          result.update(passed=True,frames=len(report['frames']),rendererActual=report.get('rendererActual'),figureFinish=report['figureFinish'],
                        actualReceipt=report['actualReceipt'],actualEnd=report['actualEnd'])
        except BaseException as e:
          result['failure']=str(e)
          result['partialFiles']=copy_partial(profile,out)
    except BaseException as e:
      result['failure']=str(e)
    finally:
      for k,v in previous.items():
        if v is None:os.environ.pop(k,None)
        else:os.environ[k]=v
      close_desktop(desktop)
      result['elapsedWallSeconds']=time.monotonic()-start
      (out/'runner-result.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    print(json.dumps(result,ensure_ascii=False),flush=True)
    return 0 if result['passed'] else 1

if __name__=='__main__':raise SystemExit(main())
