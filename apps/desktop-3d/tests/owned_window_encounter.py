"""Sample HWND geometry on a private, never-switched Windows desktop. No other apps are read.

Run the opt-in JS integration test (or run this file to obtain its bounded JSON trace).
The native desktop is created and destroyed by this process; no window titles, contents,
input hooks, screenshots or real desktop observations are used.
"""
import ctypes as C
from ctypes import wintypes as W
import json
import queue
import os
import sys
import threading
import time

if sys.platform != 'win32':
    raise SystemExit('requires Windows')

U, K = C.WinDLL('user32', use_last_error=True), C.WinDLL('kernel32', use_last_error=True)
H, I, D, S, P, B = W.HANDLE, C.c_int, W.DWORD, W.LPCWSTR, C.c_void_p, W.BOOL


def fn(dll, name, result, *args):
    f = getattr(dll, name)
    f.restype, f.argtypes = result, args
    return f


def checked(value, operation):
    if not value:
        code = C.get_last_error()
        raise OSError(code, operation + ': ' + C.FormatError(code))
    return value


create_desktop = fn(U, 'CreateDesktopW', H, S, S, P, D, D, P)
get_desktop = fn(U, 'GetThreadDesktop', H, D)
set_desktop = fn(U, 'SetThreadDesktop', B, H)
close_desktop = fn(U, 'CloseDesktop', B, H)
tid = fn(K, 'GetCurrentThreadId', D)
set_dpi = fn(U, 'SetThreadDpiAwarenessContext', H, H)
get_dpi = fn(U, 'GetDpiForWindow', D, H)
create = fn(U, 'CreateWindowExW', H, D, S, S, D, I, I, I, I, H, H, H, P)
destroy = fn(U, 'DestroyWindow', B, H)
move = fn(U, 'SetWindowPos', B, H, H, I, I, I, I, W.UINT)
show = fn(U, 'ShowWindow', B, H, I)
rect = fn(U, 'GetWindowRect', B, H, C.POINTER(W.RECT))
screen_to_client = fn(U, 'ScreenToClient', B, H, C.POINTER(W.POINT))
child_at = fn(U, 'ChildWindowFromPointEx', H, H, W.POINT, W.UINT)
shown = fn(U, 'IsWindowVisible', B, H)
iconic = fn(U, 'IsIconic', B, H)
module = fn(K, 'GetModuleHandleW', H, S)


def bounds(hwnd):
    r = W.RECT()
    checked(rect(hwnd, C.byref(r)), 'GetWindowRect')
    return [r.left, r.top, r.right, r.bottom]


def collect(serve=None):
    original = checked(get_desktop(tid()), 'GetThreadDesktop')
    # DESKTOP_READOBJECTS | CREATEWINDOW | WRITEOBJECTS; deliberately no SWITCHDESKTOP.
    desktop = checked(create_desktop(f'AquaOwned-{os.getpid()}-{time.monotonic_ns()}', None, None, 0, 0x83, None), 'CreateDesktop')
    parent = old_dpi = None
    joined = False
    try:
        checked(set_desktop(desktop), 'SetThreadDesktop')
        joined = True
        old_dpi = checked(set_dpi(H(-4)), 'per-monitor V2 DPI')
        instance = checked(module(None), 'GetModuleHandle')
        def window(style, geom, owner=None):
            return checked(create(0, 'STATIC', None, style, *geom, owner, None, instance, None), 'CreateWindow')
        parent = window(0x80000000, (40, 40, 3000 if serve else 900, 3000 if serve else 640))
        show(parent, 4)  # WS_POPUP, shown only on our non-input desktop.
        dpi = checked(get_dpi(parent), 'GetDpiForWindow')
        scale = dpi / 96
        def geom(x, y, w, h):
            return tuple(round(v * scale) for v in (x,y,w,h))
        body = window(0x50000000, geom(160,120,100,100), parent)
        target = window(0x50000000, geom(425,90,130,175), parent)
        cover = window(0x40000000, geom(268,82,38,192), parent)
        def place(hwnd, x, y, w, h, front=False):
            checked(move(hwnd, 0, *geom(x,y,w,h), 0x10 | (0 if front else 4)), 'SetWindowPos')
        def place_body(near):
            place(body, 160 if near else 0, 120, 100, 100)
        def place_window(near):
            place(target, 274 if near else 425, 90, 130, 175)
        def covering(on):
            if on:
                place(cover, 269, 82, 34, 194, True)
            show(cover, 4 if on else 0)
        def observe(start):
            b, w = bounds(body), bounds(target)
            cx, cy = (b[0]+b[2])//2, (b[1]+b[3])//2
            px, py = min(max(cx,w[0]+1),w[2]-2), min(max(cy,w[1]+1),w[3]-2)
            visible = {}
            for side, xy in dict(left=(w[0]+1,py),right=(w[2]-2,py),top=(px,w[1]+1),bottom=(px,w[3]-2)).items():
                p = W.POINT(*xy)
                checked(screen_to_client(parent,C.byref(p)), 'ScreenToClient')
                # Only children of the known controlled parent, not global WindowFromPoint.
                visible[side] = child_at(parent,p,1|4) == target
            eligible = bool(shown(parent) and shown(target) and shown(body) and not iconic(parent))
            return dict(at=round((time.monotonic()-start)*1000), eligible=eligible, space='private-primary',
                        scope='controlled-target', pxPerDip=scale, body=b, rect=w, visible=visible)
        if serve is not None:
            mode, bw, bh = serve
            if mode not in ('far','near','self') or not all(1 <= n <= 1000 for n in (bw,bh)):
                raise ValueError('invalid scoped verification input')
            # The hidden host supplies just the measured DIP width/height of its rendered
            # silhouette. Place a proxy of that size in THIS private coordinate frame.
            x,y=280,110
            def setup_body(far):
                place(body,x-140 if far else x,y,bw,bh)
            def setup_window(far):
                place(target,x+bw+(155 if far else 14),y-10,145,bh+20)
            setup_body(mode=='self'); setup_window(mode=='far')
            started=time.monotonic()
            def reply():
                print(json.dumps(observe(started),separators=(',',':')),flush=True)
            reply()
            # A disconnected/abandoned source closes even if no further JS or Rust poll runs.
            commands=queue.Queue(maxsize=2)
            def read_pipe():
                while True:
                    line=sys.stdin.readline(32)
                    commands.put(line.strip())
                    if not line or line.strip()=='close': return
            threading.Thread(target=read_pipe,daemon=True).start()
            while time.monotonic()-started < 8:
                try: op=commands.get(timeout=max(.001,8-(time.monotonic()-started)))
                except queue.Empty: break
                if op in ('','close'): break
                if op=='near': setup_window(False)
                elif op=='far': setup_window(True)
                elif op=='self_near': setup_body(False)
                elif op=='cover':
                    place(cover,x+bw+10,y-16,40,bh+32,True);show(cover,4)
                elif op=='uncover': show(cover,0)
                elif op=='minimize': show(parent,6)
                elif op=='sample': time.sleep(.045)
                else: raise ValueError('unrecognized verification step')
                reply()
            return None
        scenarios={}
        for case in ('moved','self','startup','covered','minimized','leave_reenter','covered_after_glance'):
            show(parent,9)  # restore; parent and all its children are ours
            covering(False)
            place_body(case!='self')
            place_window(case in ('startup','self'))
            start=time.monotonic()
            frames=[observe(start)]
            def read_for(milliseconds):
                end=time.monotonic()+milliseconds/1000
                frames.append(observe(start))
                while True:
                    wait=end-time.monotonic()
                    if wait<=0: break
                    time.sleep(min(.080,wait)); frames.append(observe(start))
            place_window(True)
            if case=='self': place_body(True)
            if case=='covered': covering(True)
            if case=='minimized':
                show(parent,6)
                if not iconic(parent): raise RuntimeError('native parent did not minimize')
            read_for(590)
            if case=='leave_reenter':
                place_window(False); read_for(90)
                place_window(True); read_for(590)
            if case=='covered_after_glance':
                covering(True); read_for(40)
            scenarios[case]=frames
        return dict(platform='win32-owned-private-desktop',dpi=dpi,scenarios=scenarios)
    finally:
        # Destroying the parent destroys these three children. Do not destroy any borrowed handle.
        try:
            if parent: checked(destroy(parent),'DestroyWindow')
        finally:
            try:
                if old_dpi: checked(set_dpi(old_dpi),'restore thread DPI')
                if joined: checked(set_desktop(original),'restore thread desktop')
            finally:
                checked(close_desktop(desktop),'CloseDesktop')


if __name__=='__main__':
    result, errors = [], []
    def run():
        try:
            args=sys.argv[1:]
            if args and (len(args)!=4 or args[0]!='--serve'): raise ValueError('invalid arguments')
            result.append(collect((args[1],int(args[2]),int(args[3])) if args else None))
        except Exception as exc: errors.append(exc)
    # SetThreadDesktop requires a fresh windowless thread.
    worker=threading.Thread(target=run); worker.start(); worker.join()
    if errors: raise errors[0]
    if result[0] is not None: print(json.dumps(result[0],separators=(',',':')))
