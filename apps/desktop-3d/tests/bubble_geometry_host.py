"""Exercise real WebView2 settings on a newly created, never-activated Windows desktop.

From the checkout, build the locked debug desktop-tauri host before running this file.
Only the two windows created by the verification process are used; the program refuses
to show the bubble for this test if the native thread is not on the named private desktop.
"""
import argparse
import ctypes as C
from ctypes import wintypes as W
import msvcrt
import os
import shutil
from pathlib import Path
import tempfile
import threading
import time
from owned_window_encounter import K, fn, checked, create_desktop, close_desktop

ROOT = Path(__file__).resolve().parents[3]
EXE = ROOT / 'apps/desktop-3d/src-tauri/target/debug/aqua-desktop-3d.exe'
H, D, S, P = W.HANDLE, W.DWORD, W.LPWSTR, C.c_void_p

class Startup(C.Structure):
    _fields_ = [('cb',D),('reserved',S),('desktop',S),('title',S),
                *[(n,D) for n in ('x','y','w','h','cx','cy','fill','flags')],
                ('show',W.WORD),('reserved2size',W.WORD),('reserved2',P),
                ('stdin',H),('stdout',H),('stderr',H)]

class Process(C.Structure):
    _fields_ = [('process',H),('thread',H),('pid',D),('tid',D)]

launch = fn(K,'CreateProcessW',W.BOOL,S,S,P,P,W.BOOL,D,P,S,C.POINTER(Startup),C.POINTER(Process))
wait = fn(K,'WaitForSingleObject',D,H,D)
exitcode = fn(K,'GetExitCodeProcess',W.BOOL,H,C.POINTER(D))
terminate = fn(K,'TerminateProcess',W.BOOL,H,W.UINT)
close = fn(K,'CloseHandle',W.BOOL,H)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_mutually_exclusive_group()
    modes.add_argument("--home-entry",action="store_true",help="Private native settings controls and owned loopback house dispatch; never launches system browser.")
    modes.add_argument("--stomach-drop",action="store_true",help="Private native drop receipt + actual WebView skin/explicit target gate with one disposable file.")
    modes.add_argument("--leaf-hold",action="store_true",help="Real private desktop controls and native receipts on allowlisted organic-Y candidates.")
    modes.add_argument("--gestures",action="store_true",help="Run real WebView input handlers on the private desktop; no injected OS clicks or native drag.")
    modes.add_argument("--editor-routing",action="store_true",help="Exercise actual private WebView editor hit routes against an owned native bottom window (no input injection).")
    modes.add_argument("--toys",action="store_true",help="Verify two visible toy props and native route receipts on this non-input desktop.")
    modes.add_argument("--self-play",action="store_true",help="Watch one natural desktop nap and its result in real elapsed time, up to five minutes.")
    modes.add_argument("--support",action="store_true",help="Measure the actual skinned shoe against a second independently positioned native test window on the private desktop.")
    modes.add_argument("--contact",action="store_true",help="Verify visible skinned head, shoe and tail contacts and occluding props on both original GLBs.")
    modes.add_argument("--actions",action="store_true",help="Verify seven actual actions on both models with the current debug build on the private desktop.")
    modes.add_argument("--package",type=Path,help="Exercise seven real actions on both models inside a local packaged Aqua.exe on the same private desktop.")
    parser.add_argument('--touch-at',choices=('arrival','flight'),help='Touch Aqua once on arrival or during her spontaneous bubble; compare the rest of the same visit.')
    opts=parser.parse_args()
    if opts.touch_at and not opts.self_play: parser.error('--touch-at requires --self-play')
    flag="--verify-toy-play --with-ledge-support" if opts.support else "--verify-toy-play --with-contact-surface" if opts.contact else "--verify-toy-play --with-autonomous-wake" if opts.self_play else "--verify-toy-play" if opts.toys else "--verify-bubble-geometry"
    if opts.actions: flag='--verify-actions'
    if opts.home_entry: flag='--verify-bubble-geometry --with-home-entry'
    if opts.editor_routing: flag="--verify-toy-play --with-editor-routing"
    if opts.gestures: flag="--verify-toy-play --with-editor-routing --with-gesture-check"
    if opts.leaf_hold: flag="--verify-toy-play --with-editor-routing --with-leaf-hold"
    if opts.stomach_drop: flag="--verify-toy-play --with-editor-routing --with-stomach-drop"
    if opts.touch_at: flag+=f' --touch-at-{opts.touch_at}'
    exe=EXE
    if opts.package:
        exe=opts.package.resolve(strict=True)
        deliveries=(ROOT/'.local/deliveries').resolve()
        if exe.name.lower()!='aqua.exe' or exe.parent.parent!=deliveries:
            raise SystemExit('Choose an Aqua.exe in this checkout\'s .local/deliveries directory.')
        flag='--verify-actions'  # A non-input desktop has no Explorer notification tray.
        if exe.parent.name.endswith('-preview'): flag+=' --require-isolated-preview'
    if not exe.is_file():
        raise SystemExit('Build the desktop-tauri debug executable first.')
    name = f'AquaConsent-{os.getpid()}-{time.monotonic_ns()}'
    desktop = checked(create_desktop(name,None,None,0,0x83,None),'private desktop')  # no SWITCHDESKTOP access
    runtime = ROOT/'.local/reviews/runtime'
    runtime.mkdir(parents=True,exist_ok=True)
    profile = None
    try:
        with tempfile.TemporaryDirectory(prefix='bubble-edge-check-',dir=runtime,ignore_cleanup_errors=True) as profile, open(os.devnull,'rb') as null:
            os.environ.update(AQUA_VERIFY_PRIVATE_DESKTOP=name, WEBVIEW2_USER_DATA_FOLDER=profile,
                              WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--use-angle=swiftshader --enable-unsafe-swiftshader')
            r,w = os.pipe()
            os.set_inheritable(w,True)
            os.set_inheritable(null.fileno(),True)
            output = msvcrt.get_osfhandle(w)
            startup = Startup(cb=C.sizeof(Startup),desktop=name,flags=0x100|0x80,
                              stdin=msvcrt.get_osfhandle(null.fileno()),stdout=output,stderr=output)
            child = Process()
            try:
                checked(launch(str(exe),C.create_unicode_buffer(f'"{exe}" {flag}'),
                    None,None,True,0x08000000,None,str(ROOT),C.byref(startup),C.byref(child)), 'start private host')
            except BaseException:
                os.close(r)
                raise
            finally:
                os.close(w)
            close(child.thread)
            home_seen=threading.Event()
            def report():
                with os.fdopen(r,'rb') as source:
                    for line in source:
                        text=line.decode('utf-8','replace').rstrip()
                        if 'desktop verification true' in text and '"homeEntry":true' in text: home_seen.set()
                        print(text,flush=True)
            reader=threading.Thread(target=report,daemon=True)
            reader.start()
            try:
                # Contact renders multi-angle occlusion/deformation controls on two full skins in software WebGL;
                # this is the whole diagnostic budget, not the allowed latency of an individual input.
                budget_ms=310000 if opts.self_play else 240000 if opts.contact or opts.leaf_hold else 90000
                if wait(child.process,budget_ms)!=0:
                    checked(terminate(child.process,124),'stop timed-out verification host')
                    wait(child.process,3000)
                    raise RuntimeError('private desktop verification timed out')
                result=D()
                checked(exitcode(child.process,C.byref(result)),'read verification exit status')
                reader.join(1)
                if opts.home_entry and result.value==0 and not home_seen.is_set():
                    raise RuntimeError('private home entry was not exercised')
                return result.value
            finally:
                close(child.process)
    finally:
        checked(close_desktop(desktop),'close private desktop')
        # WebView2 utility processes sometimes release the scratch profile after the host.
        if profile is not None:
            scratch=Path(profile).resolve()
            if scratch.parent!=runtime.resolve() or not scratch.name.startswith('bubble-edge-check-'):
                raise RuntimeError('unexpected test profile path; not deleting it')
            for _ in range(28):
                if not scratch.exists(): break
                try: shutil.rmtree(scratch)
                except OSError: time.sleep(.25)
            if scratch.exists(): print('Temporary WebView2 profile is still in use:',scratch.name)


if __name__=='__main__':
    raise SystemExit(main())
