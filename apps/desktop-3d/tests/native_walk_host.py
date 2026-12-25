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

def verify_contact_phase(r, form, expected):
    if not expected:return
    need(expected in ('source','rounded-mature','heel-support-mature') and r['cfg'].get('sourceSteps') is True,
         'Requested contact-phase package silently fell back to the previous walk')
    if expected in ('rounded-mature','heel-support-mature'):
        from rear_hair_review import Q as chibi, M_ROUNDED, M_HEEL
        mature=M_HEEL if expected=='heel-support-mature' else M_ROUNDED
        pair=r.get('rearHair') or {}; start,end=pair.get('initial') or {},pair.get('final') or {}
        need(isinstance(start.get('modelEpoch'),int) and start['modelEpoch']>0 and
             all(x.get('stale') is False and x.get('form')==form and x.get('sourceSha256')=={'chibi':chibi,'mature':mature}[form]
                 and x.get('modelEpoch')==start['modelEpoch'] for x in (start,end)), 'Wrong actual rig or reloaded rig during the rounded contact walk')

def verify_heel_material(report):
    """Same submitted draw and actual native ACK; geometry, not inferred load."""
    from rear_hair_review import M_HEEL
    reg=report.get('shoeMaterialRegistration') or {}
    need(report['cfg'].get('shoeMaterials') is True and reg.get('schema')=='mature-full-shoe-material-v1'
         and reg.get('sourceSha256')==M_HEEL and reg.get('indexedSourceCount')==1118
         and reg.get('positionCount')==1118 and reg.get('node')==255 and reg.get('mesh')==15 and reg.get('primitive')==4,
         'No exact complete heel-support material registration')
    sides=('foot.L','foot.R')
    cap,front=reg['cap'],reg['forefoot']
    need([len(cap[s]) for s in sides]==[41,24] and [len(front[s]) for s in sides]==[22,15]
         and reg.get('capWeldedPositions')==dict.fromkeys(sides,24)
         and reg.get('legacySorted')=={'foot.R':'L','foot.L':'R'},
         'Missing true rear cap / fixed forefoot / anatomical owner')
    actual=(report.get('rearHair') or {}).get('initial') or {}
    need(reg.get('modelEpoch')==actual.get('modelEpoch') and actual.get('sourceSha256')==M_HEEL,
         'Heel material is not bound to the same actual model owner')
    trace=report['ordinaryRaf']['trace']
    acknowledged={e['id']:e['sample'] for e in trace if e.get('kind')=='sample' and e.get('matched') is True}
    prior=0;calibrated=0;settled=[]
    for f in report['frames']:
        m=f.get('shoeMaterial') or {}
        need(m.get('sourceSha256')==M_HEEL and m.get('modelEpoch')==reg['modelEpoch']
             and m.get('sourceDraw')==f['sourceDraw'] and m.get('meshEpoch')==f['meshEpoch']
             and m.get('ordinaryId')==f['ordinaryId'] and m.get('raster')==f['sourceCanvas']
             and acknowledged.get(f['ordinaryId'])==f['native']
             and isinstance(m.get('surfaceDraw'),int) and m['surfaceDraw']>prior,
             'Stale or unmatched actual shoe material draw')
        prior=m['surfaceDraw']
        rows=m.get('rows') or []
        ids=[r[0] for r in rows]
        need(len(ids)==len(set(ids)) and all(isinstance(i,int) and 0<=i<1118 for i in ids)
             and all(len(row)==4 and all(isinstance(v,(int,float)) and math.isfinite(v) for v in row[1:]) for row in rows),
             'Invalid compact actual source material rows')
        by_id={r[0]:r[1:] for r in rows}
        tracked=set().union(*(cap[s]+front[s] for s in sides))
        for k in ('nearFloorIds','belowPlaneIds','below3mmIds'):
            raw=m.get(k)
            need(isinstance(raw,list) and len(raw)==len(set(raw)) and set(raw)<=set(ids),'Unbound actual full-shoe floor classification')
            tracked.update(raw)
        need(tracked<=set(ids),'Fixed contact material missing from submitted draw')
        minima=m['minima']
        need(math.isfinite(minima['all']['worldM'][1]),'Missing true full-shoe minimum')
        for s in sides:
            for patch,source in (('cap',cap),('forefoot',front)):
                v=minima['byOwner'][s][patch]
                need(v['sourceIndex'] in source[s] and v['sourceIndex'] in by_id
                     and near(v['worldM'],by_id[v['sourceIndex']],2e-7),'Heel cap/front point does not belong to this actual submitted draw')
            need(m['logicalPlanted'][s]==(f['foot'][reg['legacySorted'][s]]['planted'] if f['locomotion']=='ground' else None),
                 'Source anatomy and logical support owner are mixed')
        route=(f['rigPose'].get('routeSupport') or {})
        if f['locomotion']=='ground' and route.get('geometryCalibrated') is True and route.get('failed') is False:
            calibrated+=1
            need(minima['all']['worldM'][1]>=-.003 and not m['below3mmIds'],
                 'Actual calibrated complete shoe material crosses ground by more than 3mm')
            if f['phase']=='after' and route.get('settled') is True and all(m['logicalPlanted'].values()):
                need(all(abs(minima['byOwner'][s][patch]['worldM'][1])<=.003 for s in sides for patch in ('cap','forefoot')),
                     'Actual settled heel cap and forefoot are not both near the same floor')
                settled.append(f['sourceDraw'])
    need(calibrated>2 and len(settled)>=2,'No repeated actual calibrated settled complete-shoe evidence')


def validate(profile, form, mode, mirrored=False, desk=False, finish='painted', raf_mode=None, expected_phase=None):
    need(valid_preset(form,mode,mirrored,desk,finish),'Unsupported private walk preset')
    root=profile/'walk-check'
    need(root.is_dir() and not root.is_symlink() and root.resolve()==root,
         'Private walk receipt directory missing or substituted')
    rp=root/'walk-report.json'
    need(regular(rp, 16_000_000), 'Missing own bounded walk report')
    r=json.loads(rp.read_text(encoding='utf-8-sig'))
    need(r.get('schema')=='private-native-walk-v1','Unexpected report schema')
    cfg=r['cfg']
    if raf_mode:
        need(cfg.get('rafMode')==raf_mode and r.get('ordinaryRaf',{}).get('mode')==raf_mode,
             'Ordinary RAF witness missing')
        trace=r['ordinaryRaf']['trace']; draws=[x for x in trace if x['kind']=='draw']
        writes=r.get('nativePlacementWitnesses',[])
        need(len(draws)>20 and all(b['raf']>a['raf'] for a,b in zip(draws,draws[1:])),
             'No genuine monotonic ordinary RAF draws')
        need(writes and all(w['sample']['visible'] is True and w['requestedQpc']<=w['returnedQpc']
             for w in writes if w.get('sample') and w.get('actual')), 'Missing real native HWND/write clock')
        need(any(w.get('sample') and w.get('actual') and w['sample'].get('clock',{}).get('frequency')
             for w in writes),'Native QPC witness unavailable')
    else: need(cfg.get('rafMode') is None,'unexpected private RAF mode')
    need(cfg.get('form')==form and cfg.get('mode')==mode and cfg.get('seed')==(1 if mirrored else 0) and cfg.get('deskHandoff') is desk and cfg.get('figureFinish')==finish,
         'Wrong real run preset')
    if raf_mode:
        actual=r['actualEnd'];travel=actual['work'][2]-actual['work'][0]-(actual['rect'][2]-actual['rect'][0])
        need(all(abs(d['physicalTravelPx']-travel)<=1 for d in draws),
             'Ground chart physical width differs from own HWND/workspace')
        if raf_mode=='commit':
            committed=[d for d in draws if d.get('route')=='travel' and d.get('mode')=='commit']
            need(committed and all(abs(d['desired'][0]-d['measured'][0])*travel<=1.01 for d in committed),
                 'Committed display pose exceeds physical acknowledged position')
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
        verify_contact_phase(r,form,expected_phase)
        travel=[f['rigPose'] for f in frames if f['phase']=='moving' and (f.get('rigPose',{}).get('routeSupport') or {}).get('phase')=='travel']
        need(travel and not any(f['routeSupport'].get('qCruise') for f in travel),'Wrong ordinary package policy')
        source=cfg.get('sourceSteps') is True
        need(any(f['routeSupport'].get('plannedSwing') for f in travel)==(form=='mature' or source),'Wrong form-specific footfall')
        swings=[f for f in travel if (f.get('phaseMotion') or {}).get('mode')=='swing' and (f['routeSupport'].get('plannedSwing') or {}).get('phaseArc')]
        need(bool(swings)==source and all(f['phaseMotion'].get('form')==form for f in swings),'Wrong signed source-step rig or swing')
        if source:
            need(any((f['routeSupport'].get('supportRoot') or {}).get('x') is not None for f in travel),'No observed source-owned world root')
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
    ap.add_argument('--expect-contact-phase',choices=['source','rounded-mature','heel-support-mature'],help='Python-only expectation for the existing source-step/signed model. Never selects policy in Aqua.')
    ap.add_argument('--expect-rear-hair',choices=['painted','classic','absent'],help='Python-only actual color and owner expectation')
    ap.add_argument('--with-shoe-material',action='store_true',help='Verify true complete shoe material on this one exact heel-support ordinary Mature route.')
    ap.add_argument('--sole-rocker',action='store_true',help='Same private ordinary RAF and pose, using this form’s measured heel-to-forefoot profile.')
    ap.add_argument('--soft-hem',action='store_true',help='Private same-model Q package cloth-only candidate; ordinary startup unchanged.')
    ap.add_argument('--desk-handoff',action='store_true',help='Click the actual signed Q table after a private support walk')
    ap.add_argument('--raf-mode',choices=['legacy','commit'],help='Actual ordinary requestAnimationFrame ground route, same private package')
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
    if a.expect_contact_phase and (a.mode!='package' or a.sole_rocker or a.soft_hem or a.figure_finish!='painted'):ap.error('contact phase needs the ordinary unmodified walking package')
    if a.with_shoe_material and not (a.form=='mature' and a.mode=='package' and a.raf_mode in ('legacy','commit') and a.expect_contact_phase=='heel-support-mature' and a.system_renderer and not a.sole_rocker):ap.error('Heel material requires an exact heel-support Mature package ordinary RAF system-renderer route')
    if a.sole_rocker and (a.mode!='package' or a.raf_mode!='legacy' or a.desk_handoff or a.soft_hem):ap.error('sole rocker requires the ordinary legacy RAF package fixture alone')
    if a.raf_mode and (a.mode!='package' or a.desk_handoff or a.classic_paint or a.figure_finish!='painted'):ap.error('ordinary RAF requires the same painted package and no other fixture')
    if a.soft_hem and (a.form!='chibi' or a.mode!='package' or a.figure_finish!='painted' or a.desk_handoff or a.classic_paint or a.raf_mode=='legacy'):ap.error('soft hem requires isolated painted Q package, no competing fixture')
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
    package_preview=exe.parent.parent==deliveries and (re.fullmatch(r'[a-f0-9]{7,40}-preview',exe.parent.name,re.I) or exe.parent.name=='candidate-preview')
    # Only this exact isolated, pre-authorized research executable and only
    # for ordinary-RAF comparison. Preserve all existing private desktop gates.
    private_raf=a.raf_mode is not None and exe.parent==runtime/'body-contact-preview'
    need(exe.is_file() and exe.name.lower()=='aqua.exe' and (package_preview or private_raf),
         'Expected ordinary packaged preview or exact private RAF candidate, not an arbitrary process')
    need(exe.parent.resolve()==exe.parent and not (exe.parent/'models').is_symlink(), 'Substituted package')
    for name in ('chibi.glb','mature.glb','navigation-policy.json'):
        need(regular(exe.parent/'models'/name,100_000_000),'Incomplete packaged models: '+name)

    root=local/'reviews/native-walk'
    root.mkdir(exist_ok=True)
    root=root.resolve(strict=True)
    tmp=Path(tempfile.gettempdir()).resolve(strict=True)
    out=(a.output or root/(exe.parent.name+'-'+a.form+'-'+a.mode+('-mirror' if a.mirror else '')+'-'+str(time.time_ns()))).resolve()
    # Only the explicit RAF fixture can write one new child of its exact
    # private research directory, preserving the existing no-overwrite gate.
    raf_root=local/'reviews/ground-walk/ordinary-raf'
    private_raf_out=(a.raf_mode is not None and raf_root.is_dir() and
                     raf_root.resolve()==raf_root and out.parent==raf_root)
    need(not out.exists() and out.parent.is_dir() and
         (out.is_relative_to(root) or out.is_relative_to(tmp) or private_raf_out) and out not in (root,tmp),
         'Use a new output under the known review root, exact private RAF review, or actual TEMP')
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
    if a.raf_mode: args.append('--with-walk-raf='+a.raf_mode)
    if a.desk_handoff: args.append('--with-walk-desk-handoff')
    if a.figure_finish in ('skin-contact','skin-only'): args.append('--figure-finish='+a.figure_finish)
    if a.classic_paint: args.append('--classic-paint')
    if a.soft_hem: args.append('--with-walk-soft-hem')
    if a.mode=='baseline':
        args.append('--with-walk-control')
    name=f'AquaConsent-{os.getpid()}-{time.monotonic_ns()}'
    desktop=checked(create_desktop(name,None,None,0,0x83,None),'own non-input private desktop')
    start=time.monotonic();result={'schema':'private-native-walk-runner-v1','passed':False,
         'form':a.form,'mode':a.mode,'exe':str(exe),'args':args,
         'rendererRequested':'system WebView2' if a.system_renderer else 'SwiftShader',
         'scope':'fresh private non-input desktop; app-owned RGBA and physical own HWND receipts only'}
    envnames=['AQUA_VERIFY_SOLE_ROCKER','AQUA_VERIFY_SHOE_MATERIAL','AQUA_VERIFY_PRIVATE_DESKTOP','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']
    previous={k:os.environ.get(k) for k in envnames}
    try:
      receiving=W.BOOL(True);needed=D()
      checked(getinfo(desktop,6,C.byref(receiving),C.sizeof(receiving),C.byref(needed)),'own desktop input state')
      need(not receiving.value,'Refusing input desktop')
      with tempfile.TemporaryDirectory(prefix='bubble-edge-check-',dir=runtime,ignore_cleanup_errors=True) as raw:
        profile=Path(raw).resolve(strict=True)
        # Match the real Rust gate: one newly-created child of reviews/runtime.
        need(profile.parent==runtime and profile.name.startswith('bubble-edge-check-'),'Wrong native profile root')
        os.environ['AQUA_VERIFY_SOLE_ROCKER']='1' if a.sole_rocker else '0'
        os.environ['AQUA_VERIFY_SHOE_MATERIAL']='1' if a.with_shoe_material else '0'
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
          report, paths=validate(profile,a.form,a.mode,a.mirror,a.desk_handoff,a.figure_finish,a.raf_mode,a.expect_contact_phase)
          if a.with_shoe_material:verify_heel_material(report)
          else:need(not report['cfg'].get('shoeMaterials',False),'Unexpected material observer in the control')
          if bool(report['cfg'].get('classicPaint'))!=a.classic_paint:raise RuntimeError('wrong classic paint lane')
          if bool(report['cfg'].get('softHem'))!=a.soft_hem:raise RuntimeError('wrong soft hem lane')
          profiles=[f['rigPose'].get('clothKinematic') for f in report['frames']]
          if a.soft_hem:
              need(any(any(sum(x*x for x in e['angles'])>.0001 for e in (profile or {}).values()) for profile in profiles), 'No actual active lower hem angles in native frames')
          else: need(not any(profiles), 'Unexpected cloth profile in control')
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
