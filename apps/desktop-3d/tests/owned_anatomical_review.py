"""Validate case-specific receipts from the existing native owned-window anatomy runner."""
import json
import math
import re
from pathlib import Path
import shutil


def _receipt(profile, exit_code, missing):
    path = Path(profile) / 'anatomical-live-result.json'
    saved = json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {}
    try:
        report = json.loads(saved.get('report', 'null'))
    except (TypeError, ValueError):
        report = {'error': saved.get('report')}
    if not isinstance(report, dict):
        report = {'error': missing}
    report['nativeExitCode'] = exit_code
    report['nativePassed'] = saved.get('passed', False)
    return report


def _keep(root, study, report, image, verified, failure):
    destination = root / '.local' / 'reviews' / study / 'native'
    if not verified:
        destination = destination / 'rejected'
    destination.mkdir(parents=True, exist_ok=True)
    witness = destination / 'actual-live.json'
    witness.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    if _png(image):
        shutil.copyfile(image, destination / image.name)
    if not verified:
        raise RuntimeError(f'{failure}; retained: {witness}')


def _png(path):
    if not path.is_file():
        return False
    with path.open('rb') as stream:
        return stream.read(8) == bytes.fromhex('89504e470d0a1a0a')


def verify_cheek(root, profile, exit_code):
    report = _receipt(profile, exit_code, 'No structured private cheek witness')
    normal=report.get('normal',{});actual=normal.get('actual',{});gen=report.get('generation',{});cs=gen.get('counts',{})
    clicks=[c for c in report.get('clicks',[]) if c.get('label','').startswith('normal')]
    accepted=[c for c in clicks if c.get('timing',{}).get('accepted') is True]
    rejected=[c for c in clicks if c.get('timing',{}).get('accepted') is False]
    image=Path(profile)/'Aqua-anatomical-live-mature.png'
    verified=(exit_code==0 and report['nativePassed'] is True and report.get('inputMode')=='native-owned-child'
        and report.get('form')=='mature' and report.get('side')=='R' and not report.get('issues') and report.get('draws',0)>0
        and 3<=normal.get('acceptedCount',0)<=4 and len(accepted)==normal.get('acceptedCount') and len(rejected)==1 and normal.get('shortRejected') is True
        and rejected[0]['counts']['accepted']==0 and rejected[0]['timing']['actuator'] is None and normal.get('ledger') is True
        and all(c['counts']['accepted']==1 and c['counts']['attempts']==1 and c['counts']['receipts']==1 and all(e['trusted'] and e['region']=='face' and e['side']=='R' and e['native']['posted'] for e in c['events']) for c in accepted)
        and all(c['timing']['receiptInterval']>=2000 and 2300<=c['timing']['interval']<=2800 for c in accepted[1:])
        and normal.get('first',{}).get('phase') is None and normal.get('notice',{}).get('weight')==0 and normal.get('notice',{}).get('gaze',0)>.055
        and actual.get('raiseMm',0)>180 and actual.get('visibleHand',{}).get('count',0)>0 and actual.get('otherWristMm',999)<45
        and actual.get('rootMm',999)<2 and actual.get('ankleMm',999)<2 and actual.get('contactStable') is True
        and normal.get('recovered',{}).get('phase') is None and sum(x.get('phase')=='notice' for x in normal.get('phases',[]))==1
        and gen.get('cancelled') is True and gen.get('oldFrame',{}).get('weight',0)>.04
        and gen['old']['form']=='mature' and gen['newQ']['form']=='chibi' and gen['restoredM']['form']=='mature'
        and gen['old']['epoch']<gen['newQ']['epoch']<gen['restoredM']['epoch']
        and all(cs.get(k,-1)==0 for k in ('attempts','receipts','accepted','bubbleRequests','bubbleReceipts','dragRequests','directedTouches'))
        and _png(image))
    _keep(root, 'contact-phrase', report, image, verified, 'Private Mature cheek click/owner gate failed')
    print('Verified actual accepted right-face clicks, visible near-side hand and native generation cancellation.', flush=True)



def _actual_tail_rest(tail, draw_id, epoch=None):
    """Six fixed weighted low-surface samples, not a whole-tail collision claim."""
    def finite_vec(v, size):
        return isinstance(v, list) and len(v) == size and all(isinstance(x, (int, float)) and math.isfinite(x) for x in v)
    try:
        if (tail['ok'] is not True or tail['authoredRest'] is not True or tail['drawId'] != draw_id
                or not isinstance(tail['meshEpoch'], int) or (epoch is not None and epoch!=tail['meshEpoch']) or tail['material'] != 'Aqua Mature v2 | Sapphire whale tail'
                or not finite_vec(tail['camera']['vp'],16) or min(tail['camera']['width'],tail['camera']['height']) <= 0):
            return False
        shoe=tail['soles'];floor=min(shoe['L'],shoe['R'])
        if shoe['valid'] is not True or not all(-5 <= shoe[s] <= 8 for s in ('L','R')) or abs(tail['floorMm']-floor)>1e-6:
            return False
        vertices=[]
        for side in ('L','R'):
            leaf=tail['leaves'][side];pts=leaf['points']
            if leaf['bone'] != 'Aqua_fluke.'+side or len(pts)!=3:
                return False
            heights=[]
            for p in pts:
                if (not isinstance(p['vertex'],int) or not .6 <= p['weight'] <= 1.000001
                        or not finite_vec(p['bind'],3) or not finite_vec(p['world'],3) or not finite_vec(p['uv'],2)):
                    return False
                vertices.append(p['vertex']);y=p['world'][1]*1000-floor
                if abs(y-p['clearanceMm'])>1e-6:return False
                heights.append(y)
            if not (0<=min(heights)<=30 and abs(min(heights)-leaf['minMm'])<=1e-6):
                return False
        return len(set(vertices))==6 and all(finite_vec(tail['feet'][k],3) for k in ('foot.L','foot.R'))
    except (KeyError,TypeError,ValueError,IndexError):
        return False


def _same_rest_binding(a,b):
    try:
        return (b['drawId']>a['drawId'] and a['meshEpoch']==b['meshEpoch']
            and a['owner']==b['owner'] and a['mesh']==b['mesh'] and a['primitive']==b['primitive']
            and all([x['vertex'] for x in a['leaves'][s]['points']]==[x['vertex'] for x in b['leaves'][s]['points']] for s in ('L','R'))
            and all(math.dist(a['feet'][k],b['feet'][k])<=.002 for k in ('foot.L','foot.R')))
    except (KeyError,TypeError,ValueError):
        return False


def _mature_tail_rest(row, exit_page):
    try:
        stages=[row['stages'][i] for i in (0,2,3)]
        tails=[s['anchors']['tailRest'] for s in stages]
        end=exit_page['tailRest']
        if not (row['pageAttention']['tailRest']['ok'] is True and
                all(_actual_tail_rest(t,s['id'],s['meshEpoch']) for t,s in zip(tails,stages))
                and _same_rest_binding(tails[0],tails[1]) and _same_rest_binding(tails[1],tails[2])
                and all(s['footContacts']==stages[0]['footContacts'] for s in stages)
                and _actual_tail_rest(end,exit_page['drawId'],exit_page['meshEpoch']) and _same_rest_binding(tails[2],end)):
            return False
        tap=exit_page['tailTouch']
        if tap['tested'] is False:
            return tap['reason']=='no tail material exposed in normal idle camera'
        a=tap['before'];b=tap['restored'];claim=tap['claim'];c=tap['counts']
        return (tap['tested'] is True and tap['ok'] is True and tap['trusted'] is True
            and tap['detail']['region'] in ('leaf','shaft','tail') and
            all(c[k]==1 for k in ('attempts','receipts','accepted')) and not c['bubbleRequests'] and not c['dragRequests']
            and _actual_tail_rest(a,a['drawId']) and _actual_tail_rest(b,b['drawId']) and _same_rest_binding(end,a) and _same_rest_binding(a,b)
            and a['meshEpoch']==claim['meshEpoch']==b['meshEpoch'] and a['drawId']<claim['drawId']<b['drawId']
            and claim['authoredRest'] is False and (claim['tailMotionOwned'] is True or claim['matchedTactile'] is True))
    except (KeyError,TypeError,ValueError,IndexError):
        return False


def verify_reading_page(root, profile, exit_code, *, expected_profile="r18-contact-phase-mature-rounded"):
    report = _receipt(profile, exit_code, 'No structured private Mature read-page witness')
    rows=report.get('cases',[]);row=rows[0] if len(rows)==1 else {}
    page=row.get('pageAttention') or {};exit_page=report.get('pageExit') or {}
    image=Path(profile)/'Aqua-anatomical-live-mature.png'
    verified=(exit_code==0 and report['nativePassed'] is True and report.get('inputMode')=='native-owned-child'
        and report.get('pageOnly') is True and report.get('verifiedReadProfile')==expected_profile and not report.get('issues')
        and row.get('form')=='mature' and row.get('posture')=='read' and row.get('detail',{}).get('region')=='sleeve'
        and row.get('raw',{}).get('trusted') is True and row.get('counts',{}).get('accepted')==1 and not row.get('fail')
        and all(row.get('readingGates',{}).get(k) is True for k in ('control','actual','samePhase'))
        and page.get('ok') is True and page.get('bookCurrent') is True and exit_page.get('ok') is True
        and _mature_tail_rest(row,exit_page) and _png(image))
    _keep(root, 'reading-attention', report, image, verified, 'Mature reading page native gate failed')
    print('Verified actual standing Mature book-page aim, one trusted sleeve cue, recovery, page retirement and the actual six authored-tail skin witnesses.', flush=True)
    print('Tail touch: '+('actual contact and authored-rest return verified' if exit_page['tailTouch']['tested'] else 'not exposed in normal idle camera'),flush=True)


def verify_q_courtesy(root, profile, exit_code, package):
    report = _receipt(profile, exit_code, 'No structured Q courtesy receipt')
    image = Path(profile) / 'Aqua-anatomical-live-chibi.png'
    rows=report.get('results',[]);row=rows[0] if len(rows)==1 else {};capture=report.get('capture') or {}
    ids=capture.get('frameIds',[])
    good=(exit_code==0 and report.get('nativePassed') is True and report.get('qCourtesy') is True and report.get('inputMode')=='native-webview2-local-move' and report.get('buttonEvents')==0 and not report.get('issues')
        and row.get('passed') is True and row.get('form')=='chibi' and row.get('ledger') is True and row.get('unchanged') is True and row.get('dwell',{}).get('passed') is True and row.get('dwell',{}).get('dwellMs',0)>=1200
        and row.get('body',{}).get('passed') is True and row.get('body',{}).get('starts')==1 and row.get('body',{}).get('footMm',999)<=2 and row.get('body',{}).get('readOwner') is True
        and row.get('reading',{}).get('stable') is True and row.get('counts',{}).get('passive')==1 and all(row.get('counts',{}).get(k)==0 for k in ('attempts','receipts','accepted','bubbleRequests','dragRequests'))
        and capture.get('cols')==capture.get('rows')==2 and len(ids)==4 and all(a<b for a,b in zip(ids,ids[1:])) and _png(image))
    seal=json.loads((Path(package).parent/'.aqua-preview.json').read_text(encoding='utf-8-sig'))
    version, build=seal.get('version',''), seal.get('buildId','')
    if not re.fullmatch(r'[0-9a-f]{7,40}',version) or not re.fullmatch(r'[0-9a-f]{32}',build):
        raise ValueError('The Q visit evidence needs a sealed preview identity')
    report['package']={'version':version,'buildId':build,'kind':seal['kind']}
    destination = root / '.local/reviews/motion-acquisition/q-courtesy/native' / version
    if not good:
        destination /= 'rejected'
    destination.mkdir(parents=True, exist_ok=True)
    report['passed'] = bool(good)
    witness = destination / 'actual-live.json'
    witness.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    if _png(image):
        shutil.copyfile(image, destination / 'native-courtesy-frames.png')
    if not good:
        raise RuntimeError(f'Actual Q courtesy / reading handoff witness incomplete: {witness}')
    print('Verified one actual Q sided dwell, native courtesy and release before supported reading.', flush=True)
