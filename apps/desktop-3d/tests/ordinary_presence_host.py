"""Run the ordinary no-argument portable app on an unactivated private NT desktop.
Only the state folder is isolated. Use the actual wall clock, package and UI.
No user window, storage, input desktop, global cursor or external service is read.
"""
import argparse,ctypes as C,json,os,sys,subprocess,tempfile,time
from pathlib import Path
from ctypes import wintypes as W
sys.dont_write_bytecode=True
from bubble_geometry_host import Startup,Process,launch,close
from owned_window_encounter import U,fn,checked,create_desktop,close_desktop
from job_scope import ResourceJob

ROOT=Path(__file__).resolve().parents[3]
runtime=(ROOT/'.local/reviews/runtime').resolve()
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
            return dict(pid=pid,outer=outer,client=[xy.x,xy.y,client.right,client.bottom],dpi=get_dpi(h),
                        monitor=rect_values(mi.monitor),work=rect_values(mi.work),dwmBorder=None if hr<0 else color.value,
                        dwmHresult=hr,maximized=maximized)
        finally:
            if old:set_dpi(old)
    finally:close_desktop(desk)

def main():
    if sys.argv[1:]==['--read-owned-shell']:
        print(json.dumps(read_owned_shell()));return
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--package',type=Path,required=True);ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--observe-seconds',type=int,default=70)
    ap.add_argument('--with-cheek-response',action='store_true',help='Use the ordinary renderer and three trusted local face clicks after the real form switch')
    ap.add_argument('--with-q-binding',action='store_true',help='Read the exact ordinary Q grooming admission during a genuine form round-trip; no cursor or actuator.')
    ap.add_argument('--with-q-courtesy-binding',action='store_true',help='Observe actual ordinary courtesy admission and Q/M/Q quiet draws, no physical or synthetic pointer input.')
    ap.add_argument('--with-window-layout',action='store_true',help='Actual ordinary editor/content/native workspace roundtrip, no physical pointer injection')
    ap.add_argument('--expect-mature-heel-support',action='store_true',help='Python-only exact new pair expectation for ordinary Q/M/Q binding observation')
    a=ap.parse_args(); exe=a.package.resolve(strict=True);out=a.output.resolve()
    if a.expect_mature_heel_support and not (a.with_q_binding or a.with_q_courtesy_binding or a.with_window_layout):ap.error('Heel-support pair expectation belongs to an ordinary model-binding observation')
    if sum((a.with_cheek_response,a.with_q_binding,a.with_q_courtesy_binding,a.with_window_layout))>1:ap.error('Select one independent ordinary contact observation')
    awake=a.with_cheek_response or a.with_q_binding or a.with_q_courtesy_binding or a.with_window_layout
    if exe.name.lower()!='aqua.exe' or not exe.parent.name.endswith('-preview') or exe.parent.parent!=(ROOT/'.local/deliveries').resolve() or not 5<=a.observe_seconds<=125:raise SystemExit('Expected a local preview package and a bounded observation.')
    if not out.is_relative_to((ROOT/'.local/reviews').resolve()):raise SystemExit('Expected a private review output.')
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
            if a.with_q_binding or a.with_q_courtesy_binding:
                # This private process never selects the anatomical fixture.
                for key in tuple(os.environ):
                    if key.startswith('AQUA_ANATOMICAL_') or key in ('AQUA_VERIFY_Q_AFFECTION','AQUA_VERIFY_Q_COURTESY'):os.environ.pop(key,None)
            os.environ.update(AQUA_OBSERVER_PYTHON=sys.executable,AQUA_VERIFY_PRIVATE_DESKTOP=name,WEBVIEW2_USER_DATA_FOLDER=str(prof),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --disable-background-networking --disable-sync')
            with ResourceJob() as job:
                child=Process();si=Startup(cb=C.sizeof(Startup),desktop=name,flags=0)
                checked(launch(str(exe),C.create_unicode_buffer(subprocess.list2cmdline([str(exe)])),None,None,False,4|0x08000000|0x00004000,None,str(exe.parent),C.byref(si),C.byref(child)),'launch ordinary preview')
                try:
                    job.adopt_suspended(child.process,child.thread);close(child.thread);child.thread=None
                    if a.with_window_layout:os.environ['AQUA_ORDINARY_OWNER_PID']=str(child.pid)
                    subprocess.run(['node',str(Path(__file__).with_name('ordinary_presence_view.mjs')),str(prof),str(out),str(a.observe_seconds)]+(['--with-cheek-response'] if a.with_cheek_response else ['--with-q-binding'] if a.with_q_binding else ['--with-q-courtesy-binding'] if a.with_q_courtesy_binding else ['--with-window-layout'] if a.with_window_layout else [])+(['--expect-mature-heel-support'] if a.expect_mature_heel_support else []),check=True,timeout=65+a.observe_seconds)
                    # Check the same ordinary composite the owner sees. Empty corners must
                    # not paint a blue panel; routing through to an owned lower HWND is checked
                    # separately by the native editor gate.
                    from PIL import Image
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
                    print(json.dumps({'argv':[],'data':'private '+previous,'localHour':time.localtime().tm_hour,'revision':life['revision'],'activity':life['activity']},ensure_ascii=False))
                finally:
                    if child.thread:close(child.thread)
                    close(child.process)
    finally:close_desktop(desk)
if __name__=='__main__':main()
