"""Run the ordinary no-argument portable app on an unactivated private NT desktop.
Only the state folder is isolated. Use the actual wall clock, package and UI.
No user window, storage, input desktop, global cursor or external service is read.
"""
import argparse,ctypes as C,hashlib,json,os,sys,subprocess,tempfile,time
from pathlib import Path
from ctypes import wintypes as W
sys.dont_write_bytecode=True
from bubble_geometry_host import Startup,Process,launch,close
from owned_window_encounter import U,fn,checked,create_desktop,close_desktop
from job_scope import ResourceJob

ROOT=Path(__file__).resolve().parents[3]
runtime=(ROOT/'.local/reviews/runtime').resolve()
def form_recovery_files(exe):
    # Deliberately only the sole disposable TrialOnly candidate, NEVER current,
    # rollback or another package. Resolve both directory and file identity.
    candidate=(ROOT/'.local/deliveries/candidate-preview').resolve(strict=True)
    if exe.resolve(strict=True)!=candidate/'Aqua.exe' or candidate.parent!=(ROOT/'.local/deliveries').resolve() or candidate.name!='candidate-preview':
        raise RuntimeError('Missing-model test requires the exact disposable candidate')
    seal=json.loads((candidate/'.aqua-preview.json').read_text(encoding='utf8'))
    build=seal.get('buildId','')
    if seal.get('kind')!='trial' or seal.get('state')!='prepared' or len(build)!=32 or any(c not in '0123456789abcdef' for c in build):
        raise RuntimeError('Refuse non-TrialOnly package')
    models=candidate/'models'
    if models.resolve(strict=True)!=models:raise RuntimeError('Model directory redirect refused')
    entries=[x for x in seal['inventory'] if x['path']=='models/mature.glb']
    if len(entries)!=1:raise RuntimeError('No exact candidate Mature manifest entry')
    return build,models/'mature.glb',models/('mature.glb.aqua-recovery-'+build),entries[0]

def form_recovery_move(exe,action,expected_build):
    build,original,held,entry=form_recovery_files(exe)
    if build!=expected_build:raise RuntimeError('Candidate changed during test')
    def verify(p):
        if p.resolve(strict=True)!=p or p.stat().st_size!=entry['bytes'] or hashlib.sha256(p.read_bytes()).hexdigest()!=entry['sha256']:
            raise RuntimeError('Unexpected Mature file identity')
    if action=='hide':
        if held.exists() or not original.is_file():raise RuntimeError('Missing-model fixture already active')
        verify(original);original.rename(held)
        if original.exists() or not held.is_file():raise RuntimeError('Missing-model rename not confirmed')
    elif action=='restore':
        if held.exists():
            if original.exists():raise RuntimeError('Refuse overwrite of an unexpected model')
            verify(held);held.rename(original)
        verify(original)
        if held.exists():raise RuntimeError('Missing-model fixture was not removed')
    else:raise RuntimeError('Unknown missing-model action')
    return dict(action=action,buildId=build,missing=not original.exists(),sha256=entry['sha256'],bytes=entry['bytes'])

def validate_form_recovery_images(out):
    from PIL import Image
    for name in ('initial-Q','recovered-Q','restored-M'):
        with Image.open(out/(name+'.png')) as image:
            image.load()
            if image.format!='PNG' or image.mode!='RGBA' or image.getchannel('A').getextrema()[1]==0:
                raise RuntimeError('Blank actual recovery picture '+name)

def validate_local_rest_capture(out):
    from PIL import Image
    proof=json.loads((out/'ordinary-local-rest.json').read_text(encoding='utf8'))
    expected=[form+'-'+phase for form in ('chibi','mature') for phase in ('stand','sit','rise','nap','wake','eat','finish')]
    if proof.get('argv')!=[] or proof.get('complete') is not True or proof.get('restResult',{}).get('passed') is not True or [r.get('name') for r in proof.get('rows',[])]!=expected:
        raise RuntimeError('Ordinary two-form rest/action proof incomplete')
    for row in proof['rows']:
        files=row.get('draw',{}).get('files',[])
        if len(files)!=(3 if row['name'].endswith('-sit') else 1):raise RuntimeError('Missing actual rest draw '+row['name'])
        for f in files:
            name=f.get('file','')
            if not name.startswith(row['name']+'-') or Path(name).name!=name or not name.endswith('.png'):raise RuntimeError('Unexpected rest draw basename')
            file=out/name
            if file.stat().st_size!=f['bytes']:raise RuntimeError('Incomplete rest draw '+name)
            with Image.open(file) as im:
                if im.format!='PNG' or im.mode!='RGBA' or im.size!=(f['width'],f['height']):raise RuntimeError('Wrong actual rest raster '+name)
                im.verify()
            # Pillow verify must run before decoding; reopen to check actual alpha.
            with Image.open(file) as im:
                if im.getchannel('A').getextrema()[1]==0:raise RuntimeError('Blank actual rest raster '+name)
    return proof

def read_owned_shell():
    # This subprocess belongs to the parent-created non-input desktop only.
    # No input-desktop join, external HWND or cursor query. The parent exports
    # exactly its new launched child PID, and command input does not choose it.
    name=os.environ['AQUA_VERIFY_PRIVATE_DESKTOP']
    pid=int(os.environ['AQUA_ORDINARY_OWNER_PID'])
    if not name.startswith('AquaConsent-') or pid<=0:raise RuntimeError('Not the private owner')
    open_desk=fn(U,'OpenDesktopW',W.HANDLE,W.LPCWSTR,W.DWORD,W.BOOL,W.DWORD)
    desk=checked(open_desk(name,0,False,0x81),'own desktop read')
    try:
        info=fn(U,'GetUserObjectInformationW',W.BOOL,W.HANDLE,C.c_int,C.c_void_p,W.DWORD,C.POINTER(W.DWORD))
        active=W.BOOL(True); got=W.DWORD()
        checked(info(desk,6,C.byref(active),C.sizeof(active),C.byref(got)),'own non-input desktop')
        if active.value:raise RuntimeError('Refuse input desktop')
        cb=C.WINFUNCTYPE(W.BOOL,W.HANDLE,C.c_ssize_t)
        enum=fn(U,'EnumDesktopWindows',W.BOOL,W.HANDLE,cb,C.c_ssize_t)
        owner=fn(U,'GetWindowThreadProcessId',W.DWORD,W.HANDLE,C.POINTER(W.DWORD))
        vis=fn(U,'IsWindowVisible',W.BOOL,W.HANDLE)
        title=fn(U,'GetWindowTextW',C.c_int,W.HANDLE,W.LPWSTR,C.c_int)
        hwnds=[]
        @cb
        def each(hwnd,_):
            actual=W.DWORD();owner(hwnd,C.byref(actual))
            if actual.value==pid and vis(hwnd):
                text=C.create_unicode_buffer(32);title(hwnd,text,32)
                if text.value=='Aqua':hwnds.append(hwnd)
            return True
        checked(enum(desk,each,0),'own desktop enumeration')
        if len(hwnds)!=1:raise RuntimeError('Ambiguous self HWND')
        h=hwnds[0]
        from owned_window_encounter import bounds,get_dpi,set_dpi
        old=set_dpi(W.HANDLE(-4))
        try:
            outer=bounds(h)
            client_rect=fn(U,'GetClientRect',W.BOOL,W.HANDLE,C.POINTER(W.RECT))
            client_to_screen=fn(U,'ClientToScreen',W.BOOL,W.HANDLE,C.POINTER(W.POINT))
            client=W.RECT();xy=W.POINT()
            checked(client_rect(h,C.byref(client)),'own client')
            checked(client_to_screen(h,C.byref(xy)),'own client origin')
            class MonitorInfo(C.Structure):
                _fields_=[('cbSize',W.DWORD),('monitor',W.RECT),('work',W.RECT),('flags',W.DWORD)]
            m=fn(U,'MonitorFromWindow',W.HANDLE,W.HANDLE,W.DWORD)(h,2)
            mi=MonitorInfo(cbSize=C.sizeof(MonitorInfo))
            checked(fn(U,'GetMonitorInfoW',W.BOOL,W.HANDLE,C.POINTER(MonitorInfo))(m,C.byref(mi)),'own monitor')
            rect_values=lambda q:[q.left,q.top,q.right,q.bottom]
            dwm=C.WinDLL('dwmapi'); color=W.DWORD()
            hr=fn(dwm,'DwmGetWindowAttribute',C.c_long,W.HANDLE,W.DWORD,C.c_void_p,W.DWORD)(h,34,C.byref(color),4)
            maximized=bool(fn(U,'IsZoomed',W.BOOL,W.HANDLE)(h))
            read_style=fn(U,'GetWindowLongPtrW',C.c_ssize_t,W.HANDLE,C.c_int)
            def style_at(index):
                C.set_last_error(0);value=read_style(h,index);error=C.get_last_error()
                if value==0 and error:raise OSError(error,'own style readback')
                return value & 0xffffffff
            style,ex_style=style_at(-16),style_at(-20)
            forbidden=style & 0x00c40000 # WS_CAPTION (BORDER|DLGFRAME), WS_THICKFRAME
            forbidden_ex=ex_style & 0x00000301 # WINDOWEDGE, CLIENTEDGE, DLGMODALFRAME
            return dict(pid=pid,outer=outer,client=[xy.x,xy.y,client.right,client.bottom],dpi=get_dpi(h),
                        monitor=rect_values(mi.monitor),work=rect_values(mi.work),dwmBorder=None if hr<0 else color.value,
                        dwmHresult=hr,maximized=maximized,styleHex=hex(style),exStyleHex=hex(ex_style),
                        nonClientMask=forbidden,nonClientExMask=forbidden_ex,
                        nonClientFrameless=not (forbidden or forbidden_ex),
                        topmost=bool(ex_style & 8),borderComposition='unverified')
        finally:
            if old:set_dpi(old)
    finally:close_desktop(desk)


def compose_local_stroll(out,form):
    """Actual owned client PNGs on a fixed coordinate grid. Choose
    an observed real HWND bracket (no interpolated motion)."""
    import math,shutil,statistics
    from PIL import Image,ImageDraw
    folder=out/('ordinary-stroll-'+form);report=folder/'report.json'
    if not report.is_file():return None
    data=json.loads(report.read_text(encoding='utf8'));frames=data['frames']
    if len(frames)<2:return None
    assert all(a['captureMidMs']<b['captureMidMs'] for a,b in zip(frames,frames[1:]))
    loc=[min((f['nativeBefore'],f['nativeAfter']),key=lambda q:abs(q['clockMs']-f['captureMidMs']))for f in frames]
    dpi=loc[0]['dpi'];client=loc[0]['client'][2:]
    if not all(x['dpi']==dpi and x['client'][2:]==client and x['work']==loc[0]['work']for x in loc):
        raise RuntimeError('Actual client/monitor geometry changed during recorded route')
    sc=96/dpi
    x0=math.floor(min(q['client'][0]for q in loc)/50)*50;y0=math.floor(min(q['client'][1]for q in loc)/50)*50
    x1=math.ceil(max(q['client'][0]+q['client'][2]for q in loc)/50)*50;y1=math.ceil(max(q['client'][1]+q['client'][3]for q in loc)/50)*50
    w=round((x1-x0)*sc);h=round((y1-y0)*sc)+48;w+=w%2;h+=h%2
    tile=Image.new('RGB',(w,h),(242,245,249));draw=ImageDraw.Draw(tile)
    for x in range(x0,x1+1,50):
        a=round((x-x0)*sc);draw.line((a,48,a,h),fill=(215,222,231));draw.text((a+2,50),str(x),fill=(120,130,140))
    for y in range(y0,y1+1,50):
        b=round((y-y0)*sc)+48;draw.line((0,b,w,b),fill=(215,222,231));draw.text((3,b+2),str(y),fill=(120,130,140))
    ffmpeg=shutil.which('ffmpeg')
    if not ffmpeg:raise RuntimeError('Actual source PNGs retained; ffmpeg unavailable for review clip')
    gaps=[b['captureMidMs']-a['captureMidMs']for a,b in zip(frames,frames[1:])]
    if not all(0<g<2000 for g in gaps):raise RuntimeError('Ordinary source capture stopped or restarted')
    bracket=[math.hypot(f['nativeAfter']['client'][0]-f['nativeBefore']['client'][0],f['nativeAfter']['client'][1]-f['nativeBefore']['client'][1])for f in frames]
    with tempfile.TemporaryDirectory(prefix='ordinary-grid-',dir=folder)as tmp:
        td=Path(tmp);playlist=[]
        for i,(f,q) in enumerate(zip(frames,loc)):
            with Image.open(folder/f['file']) as im:
                if im.mode!='RGBA':raise RuntimeError('Ordinary source transparency missing')
                img=im.copy()
            if tuple(img.size)!=tuple(f['pngSize'])or img.getchannel('A').getextrema()[1]==0:raise RuntimeError('Blank/wrong actual capture')
            if any(abs(img.size[k]-client[k])>3 for k in (0,1)) and any(abs(img.size[k]-client[k]*sc)>3 for k in (0,1)):
                raise RuntimeError('Actual PNG does not describe its own client')
            target=tuple(round(v*sc)for v in client)
            if img.size!=target:img=img.resize(target,Image.Resampling.LANCZOS)
            frame=tile.copy();frame.paste(img,(round((q['client'][0]-x0)*sc),round((q['client'][1]-y0)*sc)+48),img)
            d=ImageDraw.Draw(frame);elapsed=(f['captureMidMs']-frames[0]['captureMidMs'])/1000
            d.text((8,6),f'{form} | ordinary zero argv | {elapsed:.2f}s | nearest real HWND bracket {bracket[i]:.1f}px',fill=(24,42,64))
            d.text((8,22),'Actual client samples on fixed grid; not per-frame DWM present.',fill=(60,82,104))
            name=f'f-{i:03}.png';frame.save(td/name)
            hold=(gaps[i]if i<len(gaps)else statistics.median(gaps))/1000
            playlist.extend([f"file '{name}'",f'duration {hold:.6f}'])
        playlist.append(f"file 'f-{len(frames)-1:03}.png'");(td/'frames.txt').write_text('\n'.join(playlist)+'\n',encoding='ascii')
        subprocess.run([ffmpeg,'-y','-v','error','-f','concat','-safe','0','-i',str(td/'frames.txt'),'-vf','fps=30','-c:v','libx264','-threads','2','-preset','veryfast','-crf','20','-pix_fmt','yuv420p',str(folder/'ordinary-fixed-grid.mp4')],check=True,timeout=60)
    info={'rawFrames':len(frames),'observedDurationSeconds':(frames[-1]['captureMidMs']-frames[0]['captureMidMs'])/1000,'actualSamplingGapMsMedianMax':[statistics.median(gaps),max(gaps)],'nativeBracketDisplacementPxMedianMax':[statistics.median(bracket),max(bracket)],'actualDpi':dpi,'gridOriginPhysicalPx':[x0,y0],'normalUiScale':sc,'video':'ordinary-fixed-grid.mp4','scope':'Actual held client frames at observed wall times, closest measured native rect around capture; not per-frame DWM presentation.'}
    data['fixedGrid']=info;report.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')
    return info


def main():
    if sys.argv[1:] in (['--hide-own-mature'],['--restore-own-mature']):
        print(json.dumps(form_recovery_move(Path(os.environ['AQUA_FORM_RECOVERY_EXE']), 'hide' if sys.argv[1]=='--hide-own-mature' else 'restore',os.environ['AQUA_FORM_RECOVERY_BUILD'])));return
    if sys.argv[1:]==['--read-owned-shell']:
        print(json.dumps(read_owned_shell()));return
    if sys.argv[1:]==['--stream-owned-shell']:
        # Same exact owner PID and non-input desktop gate. One process
        # for the short capture; each answer is a fresh Win32 reading.
        for line in sys.stdin:
            if line.strip()!='sample':raise RuntimeError('Unknown own shell request')
            a=time.time_ns();v=read_owned_shell();b=time.time_ns()
            v.update(clockMs=(a+b)/2e6,readDurationMs=(b-a)/1e6)
            print(json.dumps(v),flush=True)
        return
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--package',type=Path,required=True);ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--observe-seconds',type=int,default=70)
    ap.add_argument('--with-cheek-response',action='store_true',help='Use the ordinary renderer and three trusted local face clicks after the real form switch')
    ap.add_argument('--with-q-binding',action='store_true',help='Read the exact ordinary Q grooming admission during a genuine form round-trip; no cursor or actuator.')
    ap.add_argument('--with-q-courtesy-binding',action='store_true',help='Observe actual ordinary courtesy admission and Q/M/Q quiet draws, no physical or synthetic pointer input.')
    ap.add_argument('--with-local-play',action='store_true',help='Private ordinary gift/read/bookmark, bead round and fluke bubble observation; no external services')
    ap.add_argument('--mature-reading-only',action='store_true',help='Only Mature standing, gift, read/stop/same book resume in the ordinary local-play observer')
    ap.add_argument('--with-local-rest',action='store_true',help='Ordinary two-form local standing, awake floor sit, nap/menu wake and presented snack')
    ap.add_argument('--with-local-functions',action='store_true',help='Ordinary local UI, same private main and its own conversation; no external backend, device or browser')
    ap.add_argument('--with-local-stroll',action='store_true',help='In the same ordinary layout/form roundtrip, capture actual non-bottom ordinary stroll for each form')
    ap.add_argument('--with-skin-contact-binding',choices=('active','rollback'),help='Short actual ordinary user flags, Q/M model and policy binding; no resource replay')
    ap.add_argument('--with-form-recovery',action='store_true',help='Disposable TrialOnly candidate: actual missing Mature model, one fresh Q recovery, restore file and explicit switch')
    ap.add_argument('--with-window-layout',action='store_true',help='Actual ordinary editor/content/native workspace roundtrip, no physical pointer injection')
    ap.add_argument('--expect-mature-heel-support',action='store_true',help='Python-only exact new pair expectation for ordinary Q/M/Q binding observation')
    a=ap.parse_args(); exe=a.package.resolve(strict=True);out=a.output.resolve()
    if a.mature_reading_only and not a.with_local_play:ap.error('Mature reading uses the ordinary local-play observer')
    if a.with_local_stroll and not a.with_window_layout:ap.error('Local stroll uses the existing ordinary layout/form roundtrip')
    if a.expect_mature_heel_support and not (a.with_q_binding or a.with_q_courtesy_binding or a.with_window_layout or a.with_form_recovery or a.with_skin_contact_binding):ap.error('Heel-support pair expectation belongs to an ordinary model-binding observation')
    if sum((a.with_cheek_response,a.with_q_binding,a.with_q_courtesy_binding,a.with_window_layout,a.with_local_functions,a.with_local_play,a.with_local_rest,a.with_form_recovery,bool(a.with_skin_contact_binding)))>1:ap.error('Select one independent ordinary contact observation')
    awake=a.with_cheek_response or a.with_q_binding or a.with_q_courtesy_binding or a.with_window_layout or a.with_local_functions or a.with_local_play or a.with_form_recovery or a.with_skin_contact_binding or a.with_local_rest
    app_args=['--figure-finish=skin-contact']+(['--full-rate'] if a.with_skin_contact_binding=='rollback' else []) if a.with_skin_contact_binding else []
    if exe.name.lower()!='aqua.exe' or not exe.parent.name.endswith('-preview') or exe.parent.parent!=(ROOT/'.local/deliveries').resolve() or not 5<=a.observe_seconds<=125:raise SystemExit('Expected a local preview package and a bounded observation.')
    if not out.is_relative_to((ROOT/'.local/reviews').resolve()):raise SystemExit('Expected a private review output.')
    recovery_build=None
    if a.with_form_recovery:
        recovery_build,original,held,_=form_recovery_files(exe)
        if held.exists():raise SystemExit('Existing held model: inspect and restore first')
        form_recovery_move(exe,'restore',recovery_build) # validate existing bytes, no rename
        os.environ.update(AQUA_FORM_RECOVERY_EXE=str(exe),AQUA_FORM_RECOVERY_BUILD=recovery_build)
    if (a.with_local_functions or a.with_local_play or a.with_form_recovery or a.with_skin_contact_binding or a.with_local_rest) and out.exists() and any(out.iterdir()):raise SystemExit('Use fresh local function evidence directory')
    out.mkdir(exist_ok=True,parents=True);runtime.mkdir(exist_ok=True)
    name=f'AquaConsent-{os.getpid()}-{time.monotonic_ns()}'
    desk=checked(create_desktop(name,None,None,0,0x83,None),'private desktop')
    try:
        query=fn(U,'GetUserObjectInformationW',W.BOOL,W.HANDLE,C.c_int,C.c_void_p,W.DWORD,C.POINTER(W.DWORD))
        receiving=W.BOOL(True); n=W.DWORD()
        checked(query(desk,6,C.byref(receiving),C.sizeof(receiving),C.byref(n)),'private desktop input check')
        if receiving.value:raise RuntimeError('Refuse active desktop')
        with tempfile.TemporaryDirectory(dir=runtime,prefix='bubble-edge-check-',ignore_cleanup_errors=True) as tmp:
            prof=Path(tmp).resolve()
            if prof.parent!=runtime:raise RuntimeError('Unsafe test storage')
            # Legacy schema, recreation of the screenshot condition; no owner records copied.
            now=int(time.time())
            # The cheek response owns only a free, stationary hand. A freshly
            # saved awake rest uses the normal owner timetable, never a forced
            # daytime/pose. The separate ordinary restart retains its previous
            # unattended-nap fixture and actual nighttime wake assertions.
            old=now if awake else now-35
            previous='idle' if awake else 'desktop_nap'
            pet=prof/'ordinary-state/desktop-v2/pets/pet-1';pet.mkdir(parents=True)
            state=pet/'life.json'; state.write_text(json.dumps(dict(version=1,life=dict(revision=44,seed=17,activity=previous,outcome='idle',changed_at=old,settled_at=old,next_at=old+(64 if awake else 900),energy_ticks=70*600),affect=[0,0,0],mood='',saved_at=old)),encoding='utf8')
            if a.with_q_binding or a.with_q_courtesy_binding or a.with_local_functions or a.with_local_play or a.with_form_recovery or a.with_skin_contact_binding or a.with_local_rest:
                # This private process never selects the anatomical fixture.
                for key in tuple(os.environ):
                    if key.startswith('AQUA_ANATOMICAL_') or key in ('AQUA_VERIFY_Q_AFFECTION','AQUA_VERIFY_Q_COURTESY'):os.environ.pop(key,None)
            os.environ.update(AQUA_OBSERVER_PYTHON=sys.executable,AQUA_VERIFY_PRIVATE_DESKTOP=name,WEBVIEW2_USER_DATA_FOLDER=str(prof),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --disable-background-networking --disable-sync')
            with ResourceJob() as job:
                child=Process();si=Startup(cb=C.sizeof(Startup),desktop=name,flags=0)
                checked(launch(str(exe),C.create_unicode_buffer(subprocess.list2cmdline([str(exe),*app_args])),None,None,False,4|0x08000000|0x00004000,None,str(exe.parent),C.byref(si),C.byref(child)),'launch ordinary preview')
                try:
                    job.adopt_suspended(child.process,child.thread);close(child.thread);child.thread=None
                    if a.with_window_layout or a.with_form_recovery:os.environ['AQUA_ORDINARY_OWNER_PID']=str(child.pid)
                    result=subprocess.run(['node',str(Path(__file__).with_name('ordinary_presence_view.mjs')),str(prof),str(out),str(a.observe_seconds)]+(['--with-cheek-response'] if a.with_cheek_response else ['--with-q-binding'] if a.with_q_binding else ['--with-q-courtesy-binding'] if a.with_q_courtesy_binding else ['--with-skin-contact-binding'] if a.with_skin_contact_binding else ['--with-form-recovery'] if a.with_form_recovery else ['--with-window-layout'] if a.with_window_layout else ['--with-local-functions'] if a.with_local_functions else ['--with-local-rest'] if a.with_local_rest else ['--with-local-play'] if a.with_local_play else [])+(['--expect-mature-heel-support'] if a.expect_mature_heel_support else [])+(['--with-local-stroll'] if a.with_local_stroll else [])+(['--mature-reading-only'] if a.mature_reading_only else [])+(['--skin-rollback'] if a.with_skin_contact_binding=='rollback' else []),check=False,timeout=65+a.observe_seconds+(80 if a.with_local_stroll else 0)+(45 if a.with_local_play else 0)+(95 if a.with_local_rest else 0))
                    if a.with_local_stroll:
                        for form in ('chibi','mature'):
                            grid=compose_local_stroll(out,form)
                            if not grid and result.returncode==0:raise RuntimeError('Ordinary fixed-world recording missing '+form)
                    result.check_returncode()
                    if a.with_window_layout:
                        proof=json.loads((out/'ordinary-window-layout.json').read_text(encoding='utf8'))
                        if proof.get('argv')!=[] or proof.get('complete') is not True:
                            raise RuntimeError('No completed actual ordinary layout receipt')
                        walks=proof.get('walks',[])
                        if [w.get('form') for w in walks]!=(['chibi','mature'] if a.with_local_stroll else []):
                            raise RuntimeError('Expected ordinary two-form walk receipt is incomplete')
                        for w in walks:
                            f=w['form']
                            record=json.loads((out/('ordinary-stroll-'+f)/'report.json').read_text(encoding='utf8'))
                            if record.get('argv')!=[] or record.get('form')!=f or record.get('passed') is not True:
                                raise RuntimeError('Missing successful ordinary actual walk receipt '+f)
                    from PIL import Image
                    if a.with_skin_contact_binding:
                        proof=json.loads((out/'ordinary-skin-contact-binding.json').read_text(encoding='utf8'))
                        if proof.get('argv')!=app_args or not proof.get('passed') or [x.get('form') for x in proof.get('forms',[])]!=['chibi','mature']:raise RuntimeError('Actual ordinary user finish binding missing')
                        for name in ('skin-Q','skin-M'):
                            with Image.open(out/(name+'.png')) as im:
                                if im.mode!='RGBA' or im.getchannel('A').getextrema()[1]==0:raise RuntimeError('Blank actual ordinary figure capture')
                    elif a.with_form_recovery:
                        proof=json.loads((out/'ordinary-form-recovery.json').read_text(encoding='utf8'))
                        if proof.get('argv')!=[] or not proof.get('passed') or proof.get('restoredFile',{}).get('missing') is not False:raise RuntimeError('Missing actual form recovery witness')
                        validate_form_recovery_images(out)
                    elif a.with_local_rest:
                        validate_local_rest_capture(out)
                    elif a.with_local_functions or a.with_local_play:
                        proof=json.loads((out/('ordinary-local-play.json' if a.with_local_play else 'ordinary-local-functions.json')).read_text(encoding='utf8'))
                        expected=['open','draft-tabs','local-send','cancel-clear','unavailable-media','settings-lock','settings-quiet','settings-pause','settings-restored','home-denied','draft-reopened','gift-book']
                        if a.with_local_play:
                            expected=['gift-book','read-book','stop-book','resume-book','stand','offer-beads','beads-arrived','beads-away','bubble-natural','bubble-cancel']
                        if a.mature_reading_only:
                            expected=['stand','gift-book','read-book','stop-book','resume-book']
                            p=proof.get('playResult',{})
                            if proof.get('form')!='mature' or proof.get('readingOnly') is not True or p.get('readingPreparationConfirmed') is not True or p.get('support',{}).get('passed') is not True:
                                raise RuntimeError('Mature actual reading or ground support receipt is incomplete')
                        if proof.get('argv')!=[] or proof.get('complete') is not True or proof.get('failure') is not None or [r.get('name') for r in proof.get('rows',[])]!=expected:
                            raise RuntimeError('Ordinary local functions did not complete')
                        if [r.get('stage') for r in proof.get('screens',[])]!=expected:raise RuntimeError('Missing actual local function pictures')
                        for r in proof['screens']:
                            file=out/(r['stage']+'.png')
                            if r.get('file')!=file.name or file.stat().st_size!=r.get('bytes'):raise RuntimeError('Incomplete local UI picture '+r['stage'])
                            with Image.open(file) as im:
                                if im.format!='PNG' or im.size!=(r['width'],r['height']):raise RuntimeError('Wrong local UI raster '+r['stage'])
                                im.verify()
                        if a.with_local_play:
                            for row in proof['rows']:
                                for f in row.get('draw',{}).get('files',[]):
                                    name=f.get('file','')
                                    if not name.startswith(row['name']) or Path(name).name!=name or not name.endswith('.png'):raise RuntimeError('Unexpected private draw basename')
                                    file=out/name
                                    if file.stat().st_size!=f['bytes']:raise RuntimeError('Incomplete actual draw '+name)
                                    with Image.open(file) as im:
                                        if im.format!='PNG' or im.size!=(f['width'],f['height']):raise RuntimeError('Wrong actual draw raster')
                                        im.verify()
                            # Completion is the observation, not approval of read semantics or full features.
                            print(json.dumps(dict(localPlay=proof.get('playResult'),functionalityComplete=proof.get('functionalityComplete'))))
                    else:
                        # Existing ordinary geometry modes: don't confuse client transparency with native input.
                        corners={}
                        for stage in ('opened','switched','settled'):
                            with Image.open(out/(stage+'.png')) as im:
                                if im.mode!='RGBA':raise RuntimeError('Ordinary capture has no alpha channel')
                                w,h=im.size
                                corners[stage]=[im.getpixel((x,y))[3] for x,y in ((0,0),(24,16),(w-2,3),(2,h-3),(w-2,h-2))]
                                if any(corners[stage]):raise RuntimeError('A supposedly empty corner painted over the desktop: '+stage)
                        ordinary=json.loads((out/'ordinary.json').read_text(encoding='utf8'))
                        ordinary['emptyCornerAlpha']=corners
                        (out/'ordinary.json').write_text(json.dumps(ordinary,ensure_ascii=False,indent=2),encoding='utf8')
                    life=json.loads(state.read_text(encoding='utf8'))['life']
                    if life['activity']=='desktop_nap' or (not awake and life['revision']<=44):
                        raise RuntimeError('Unexpected persisted resting state or missing ordinary wake')
                    if a.with_q_binding:
                        bind=json.loads((out/'ordinary-q-binding.json').read_text(encoding='utf8'))
                        if bind.get('argv')!=[] or not bind.get('passed') or bind.get('final',{}).get('verifying') is not False:
                            raise RuntimeError('Actual ordinary source admission witness missing')
                    if a.with_q_courtesy_binding:
                        bind=json.loads((out/'ordinary-q-courtesy-binding.json').read_text(encoding='utf8'))
                        if bind.get('argv')!=[] or not bind.get('passed') or bind.get('final',{}).get('verifying') is not False or [x.get('form') for x in bind.get('confirmations',[])]!=['chibi','mature','chibi']:
                            raise RuntimeError('Actual ordinary Q visit admission / silent ownership witness missing')
                    print(json.dumps({'argv':app_args,'data':'private '+previous,'localHour':time.localtime().tm_hour,'revision':life['revision'],'activity':life['activity']},ensure_ascii=False))
                finally:
                    try:
                        if recovery_build is not None:form_recovery_move(exe,'restore',recovery_build)
                    finally:
                        if child.thread:close(child.thread)
                        close(child.process)
    finally:close_desktop(desk)
if __name__=='__main__':main()
