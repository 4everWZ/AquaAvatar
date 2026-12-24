"""Assertions for existing isolated native receipts; never initiates a desktop or a model."""
import base64,struct
from pathlib import Path
Q='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d'
M='95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe'
CHART='21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d'
def need(v,msg):
    if not v:raise RuntimeError(msg)
def receipt(r,form,expect):
    need(isinstance(r,dict) and r.get('form')==form and r.get('stale') is False,'Wrong or stale actual rear paint owner')
    ready=expect=='painted' and form=='chibi'
    need(r.get('ready') is ready,'Wrong actual uploaded rear paint state')
    if expect in ('painted','classic'):
        need(r.get('available') is True and r.get('sourceSha256')=={'chibi':Q,'mature':M}[form] and r.get('classic') is (expect=='classic'),'Wrong signed original Q/M or classic admission')
    if ready:
        t=r.get('texture') or {}
        need(r.get('owner')=={'form':'chibi','modelEpoch':r.get('modelEpoch')} and r.get('chartSha256')==CHART and r.get('requested') is True,'Unbound actual rear chart')
        need(t.get('ready') is True and (t.get('textureWidth'),t.get('textureHeight'))==(512,768) and t.get('attributeBytes')==101700 and t.get('logicalRGBA8MipBytes')==2097148,'Missing actual rear texture receipt')
    else:
        need(r.get('owner') is None and r.get('chartSha256') is None and not (r.get('texture') or {}).get('ready'),'Classic/Mature unexpectedly painted')
    return r
def verify_desk_switches(rows,expect):
    need(isinstance(rows,list) and len(rows)>=2,'Missing actual model-switch sequence')
    last=-1;forms=[]
    for row in rows:
        form=row.get('form');need(form in ('chibi','mature'),'Bad form')
        r=receipt(row.get('rearHair'),form,expect);epoch=r.get('modelEpoch')
        need(isinstance(epoch,int) and epoch>last,'Stale actual model epoch');last=epoch;forms.append(form)
    need('mature' in forms and 'chibi' in forms[forms.index('mature')+1:],'Missing actual Mature-to-Q reload')
def packet_bytes(p):
    need(isinstance(p,dict) and p.get('encoding')=='AQF3/base64' and p.get('wireBytes')==58768 and p.get('sourceSha256')==Q,'Wrong original AQF3 receipt')
    raw=base64.b64decode(p.get('data',''),validate=True)
    need(len(raw)==58768,'Wrong AQF3 wire length')
    x=struct.unpack_from('<11I',raw)
    need(x[:3]==(0x33465141,1,58756) and x[3:8]==(p.get('requestId'),p.get('assetEpoch'),p.get('poseFrameId'),p.get('weightFrameId'),3) and x[8:]==(3,329,33),'Wrong exact actual pose/weight packet')
    need(x[3]>0 and x[4]>0 and x[5]>0 and x[5]==x[6],'Stale actual AQF3 identity')
    return raw
def picture_bytes(p):
    need(p.get('encoding')=='png/base64','Missing native canvas image')
    x=base64.b64decode(p.get('data',''),validate=True)
    need(33<=len(x)<=1_000_000 and x[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack_from('>II',x,16)==(p.get('width'),p.get('height')),'Wrong actual source raster')
    return x
def verify_walk_rear_hair(report,expect,form,out:Path):
    hair=report.get('rearHair') or {};a=receipt(hair.get('initial'),form,expect);b=receipt(hair.get('final'),form,expect)
    need(a.get('modelEpoch')==b.get('modelEpoch') and hair.get('framesChecked')==len(report.get('frames',[])),'Incomplete owner trace')
    if expect not in ('painted','classic'):return
    n=hair.get('native') or {};native=receipt(n.get('owner'),form,expect)
    need(native.get('modelEpoch')==a.get('modelEpoch'),'Rear diagnostic came from another load')
    panels=n.get('panels') or [];need([p.get('kind')for p in panels]==['front','back'],'Missing actual front/back image pair')
    for p in panels:
        picks=p.get('picks') or {}
        for name,want in [('head','head'),('body','body'),('blank',None)]:
            r=picks.get(name) or {};need(r.get('part','missing')==want and isinstance(r.get('alpha'),int),'Missing true source picking witness')
        picture=picture_bytes(p.get('picture')or {})
        with (out/f'rear-hair-proof-{p["kind"]}.png').open('xb') as fd:fd.write(picture)
        if expect=='painted':
            ctl=p.get('sameDrawClassic')or {}
            need(ctl.get('sameOriginalSurface') is True and ctl.get('vp')==p.get('vp') and ctl.get('picks')==p.get('picks'),'Same actual native color control changed geometry/picking')
            other=picture_bytes(ctl.get('picture')or {})
            with (out/f'rear-hair-proof-{p["kind"]}-same-draw-classic.png').open('xb') as fd:fd.write(other)
    packet=n.get('packet') or {};need(packet.get('poseFrameId')==panels[-1].get('sourceDraw') and packet.get('assetEpoch')==panels[-1].get('meshEpoch'),'AQF3 not from actual back draw')
    with (out/'rear-hair-surface.aqf3').open('xb') as fd:fd.write(packet_bytes(packet))
