"""Assertions for existing isolated native receipts; never initiates a desktop or a model."""
import base64,struct
from pathlib import Path
Q='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d'
M='95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe'
M_ROUNDED='b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b'
M_HEEL='04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809'
HEEL_WALK_PROFILE='r18-contact-phase-mature-heel-support'
HEEL_IDLE_PROFILE='qm-quiet-30hz-mature-heel-support'
CHART='21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d'
def need(v,msg):
    if not v:raise RuntimeError(msg)
def receipt(r,form,expect,*,mature_sha=M):
    need(isinstance(r,dict) and r.get('form')==form and r.get('stale') is False,'Wrong or stale actual rear paint owner')
    ready=expect=='painted' and form=='chibi'
    need(r.get('ready') is ready,'Wrong actual uploaded rear paint state')
    if expect in ('painted','classic'):
        need(r.get('available') is True and r.get('sourceSha256')=={'chibi':Q,'mature':mature_sha}[form] and r.get('classic') is (expect=='classic'),'Wrong signed original Q/M or classic admission')
    if ready:
        t=r.get('texture') or {}
        need(r.get('owner')=={'form':'chibi','modelEpoch':r.get('modelEpoch')} and r.get('chartSha256')==CHART and r.get('requested') is True,'Unbound actual rear chart')
        need(t.get('ready') is True and (t.get('textureWidth'),t.get('textureHeight'))==(512,768) and t.get('attributeBytes')==101700 and t.get('logicalRGBA8MipBytes')==2097148,'Missing actual rear texture receipt')
    else:
        need(r.get('owner') is None and r.get('chartSha256') is None and not (r.get('texture') or {}).get('ready'),'Classic/Mature unexpectedly painted')
    return r
def verify_desk_switches(rows,expect,*,mature_sha=M):
    need(isinstance(rows,list) and len(rows)>=2,'Missing actual model-switch sequence')
    last=-1;forms=[]
    for row in rows:
        form=row.get('form');need(form in ('chibi','mature'),'Bad form')
        r=receipt(row.get('rearHair'),form,expect,mature_sha=mature_sha);epoch=r.get('modelEpoch')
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

def compare_native_idle_pair(active,full):
    """One executable, same draw target/material; measure job CPU and submitted draws."""
    for report,mode in ((active,'active'),(full,'rollback')):
        need(report.get('passed') is True and report.get('expectedProfile')==mode and report.get('rearHairQuietIdleTrial') is True,'Missing passed painted native profile')
        need(len(report['rearHairChecks'])==9 and report['idleTouch']['accepted']==report['idleTouch']['receipts']==1,'Missing actual material ownership or one click')
    need(all(active[k]==full[k] for k in ('adapter','raster','dpi','textureUploadInfo')),'Painted idle host, raster or texture changed between runs')
    finish=active.get('figureFinish','painted')
    need(finish in ('painted','skin-contact') and full.get('figureFinish','painted')==finish,'Different actual rendering finish')
    if finish=='skin-contact':
        for report in (active,full):
            evidence=report.get('finishEvidence',[])
            need([r.get('form') for r in evidence]==['chibi','mature'] and all(r.get('passed') is True and r.get('figureFinish')==finish and r.get('sameRaster') is True for r in evidence),'Missing actual same-finish visible body-mask receipts')
            need(all((w.get('poseEvidence') or {}).get('figureFinish')==finish for w in report['windows'] if w['visible']),'Measured window changed actual finish')
    expected={'qm-quiet-30hz':M,'qm-quiet-30hz-mature-rounded':M_ROUNDED,HEEL_IDLE_PROFILE:M_HEEL}
    dual=active.get('idleProfile') in expected
    mature_sha=expected.get(active.get('idleProfile'),M)
    rows=[]
    for a,b in zip(active['windows'],full['windows'],strict=True):
        need(a['name']==b['name'] and min(a['elapsedMs'],b['elapsedMs'])>=30000,'Native windows do not match')
        rates=[w['draws']*1000/w['elapsedMs'] for w in (a,b)]
        cpu=[w['resource']['cpuOneLogicalCorePercent'] for w in (a,b)]
        if a['name']=='b':
            need(rates==[0,0],'Hidden pet still drawing')
        elif a['name']!='mature' or dual:
            need(0<rates[0]<rates[1] and cpu[0]<cpu[1],'Quiet paint did not reduce both successful draws and native job CPU')
        else:
            need(a['paired']==b['paired']==0,'Q-only policy reduced Mature')
        if dual and a['visible']:
            x,y=(w.get('poseEvidence') or {} for w in (a,b))
            need(all(x.get(k)==y.get(k) for k in ('form','sourceSha256','raster','textures','bindingNodes','bindingCount')) and
                 x.get('sourceSha256')=={'chibi':Q,'mature':mature_sha}.get(x.get('form')) and x.get('bindingCount',0)>0 and
                 all(p.get('profileDraws')==p.get('draws') and p.get('maxRecords',0)>0 and p.get('mixed')==0 for p in (x,y)),
                 'Quiet/full runs changed cranial binding or the original loaded rig')
        rows.append((a['name'],*(round(v,1) for v in rates+cpu)))
    names=[r[0] for r in rows]
    need(names==['a','b','a2','mature'] or not dual and names==['a','b','a2'],'Wrong visible/hidden/visible sequence')
    return rows

def compare_settled_floor_pair(active,full):
    """Match the already recorded owning floor rig and native process samples. No GUI rerun."""
    build=active.get('candidateBuild') or {}
    need(bool(build.get('id') and build.get('version')) and build==full.get('candidateBuild'),'Floor windows came from different candidates')
    for report,mode in ((active,'active'),(full,'rollback')):
        need(report.get('passed') is True and report.get('floorCadence') is True and report.get('rateSetting')==mode
             and report.get('reductionExpected') is (mode=='active'),'Missing settled floor policy / full-rate control')
        need([r.get('form') for r in report['rows']]==['chibi','mature'],'Missing actual floor form')
    rows=[]
    expected=active.get('expectedMatureSha',M_ROUNDED)
    need(expected in (M_ROUNDED,M_HEEL) and full.get('expectedMatureSha',M_ROUNDED)==expected,'Different requested floor asset')
    for a,b,name,source in zip(active['rows'],full['rows'],('a','a2'),(Q,expected),strict=True):
        x,y=a['cadence'],b['cadence']
        need(all(x.get(k)==y.get(k) and x.get(k) for k in ('source','raster','dpi','rendererAdapter')) and x['source']==source
             and a['textureUploadInfo']==b['textureUploadInfo'],'Different floor model, raster, adapter, or sampled material')
        for row,c,reduced in ((a,x,True),(b,y,False)):
            need(c['allHeld'] and c['sameModel'] and c['breathRange']>.01 and (row['paired']>0)==reduced
                 and row['peaks']>=4 and row['reopens']>=4 and abs(c['bodyElapsedMs']-row['elapsedMs'])<250,'Floor clock, support, or natural blink changed')
            for edge in ('quietAtStart','quietAtEnd'):
                v=c[edge]
                need(v['floorDrawn'] and v['owner']['held'] and v['owner']['activity']=='sit'
                     and v['planRevision']==v['receiptRevision']==row['receiptRevision']
                     and v['modelEpoch']==v['receiptModelEpoch']==c['epoch']
                     and v['quietScopeReady'] is reduced,'Stale or wrong floor, life, or model owner')
            t=row['touch']
            need(t['accepted']==t['receipts']==1 and t['startedReduced'] is reduced and t['resumed'] is reduced
                 and t['busyDrawPaired'] is False,'Touch did not interrupt and return to the expected cadence')
        resources=[r['jobWindows'][name] for r in (active,full)]
        need(all(30<=r['wallSeconds']<=33 and r['completePrivateWorkingSetSamples']>=30 for r in resources),'Incomplete floor resource window')
        rates=[row['draws']*1000/row['elapsedMs'] for row in (a,b)]
        cpu=[r['cpuOneLogicalCorePercent'] for r in resources]
        need(0<rates[0]<rates[1] and 0<cpu[0]<cpu[1],'Settled floor failed to lower both native job CPU and submitted draws')
        rows.append((a['form'],*(round(v,1) for v in rates+cpu)))
    return rows

def verify_skin_finish(report,windows,mature_sha,runtime,idle_file):
    """Actual same-finish frame receipts and native pair image retention."""
    import io
    from PIL import Image
    rows=report['finishEvidence']
    need(report.get('figureFinish')=='skin-contact' and [r['form'] for r in rows]==['chibi','mature'],'Missing same-finish actual form receipts')
    expected={'chibi':Q,'mature':mature_sha}
    valid=True
    for row in rows:
        form=row['form'];normal=row.pop('normalPng',None)
        if normal:
            raw=base64.b64decode(normal,validate=True)
            with Image.open(io.BytesIO(raw)) as im:
                im.load()
                need(im.format=='PNG' and im.size==tuple(row['raster']) and im.getchannel('A').getextrema()[1]>0,'Incorrect actual finish raster')
            name=f'{idle_file}-{form}.png';(runtime/name).write_bytes(raw);row['png']=name
        valid=valid and row.get('passed') is True and row.get('figureFinish')=='skin-contact' and row.get('sourceSha256')==expected[form] and row.get('scope')=='body-layout' and row.get('sameRaster') is True and row.get('shadowPixels',0)>0 and row.get('shadow',{}).get('part') is None and row.get('shadow',{}).get('editorHit') is False and row.get('background',{}).get('part') is None and row.get('background',{}).get('editorHit') is False and row.get('body',{}).get('part') in ('head','body','tail') and row.get('body',{}).get('editorHit') is True and bool(normal)
    return valid and all((w.get('poseEvidence') or {}).get('figureFinish')=='skin-contact' for w in windows if w['visible'])

if __name__=='__main__':
    import json,sys
    if len(sys.argv)!=3:raise SystemExit('usage: rear_hair_review.py active.json rollback.json')
    reports=[json.loads(Path(x).read_text(encoding='utf-8-sig')) for x in sys.argv[1:]]
    compare=compare_settled_floor_pair if any(r.get('floorCadence') for r in reports) else compare_native_idle_pair
    print('Window: quiet/full submitted draws per second, quiet/full job CPU percent (one logical core)',compare(*reports))
