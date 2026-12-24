"""Validate case-specific receipts from the existing native owned-window anatomy runner."""
import json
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


def verify_reading_page(root, profile, exit_code):
    report = _receipt(profile, exit_code, 'No structured private Mature read-page witness')
    rows=report.get('cases',[]);row=rows[0] if len(rows)==1 else {}
    page=row.get('pageAttention') or {};exit_page=report.get('pageExit') or {}
    image=Path(profile)/'Aqua-anatomical-live-mature.png'
    verified=(exit_code==0 and report['nativePassed'] is True and report.get('inputMode')=='native-owned-child'
        and report.get('pageOnly') is True and report.get('verifiedReadProfile')=='r18-contact-phase-mature-rounded' and not report.get('issues')
        and row.get('form')=='mature' and row.get('posture')=='read' and row.get('detail',{}).get('region')=='sleeve'
        and row.get('raw',{}).get('trusted') is True and row.get('counts',{}).get('accepted')==1 and not row.get('fail')
        and all(row.get('readingGates',{}).get(k) is True for k in ('control','actual','samePhase'))
        and page.get('ok') is True and page.get('bookCurrent') is True and exit_page.get('ok') is True
        and _png(image))
    _keep(root, 'reading-attention', report, image, verified, 'Mature reading page native gate failed')
    print('Verified actual standing Mature book-page aim, one trusted sleeve cue, recovery and page owner retirement.', flush=True)
