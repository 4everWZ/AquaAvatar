"""Check and retain pointer-routing observations from the private Windows test host."""
import json
import shutil


def verify_packaged_editor_report(report):
    """Reject a generic --verify-actions exit; require the same actual HWND fixture."""
    if report.get('scope')!='own private main + bottom' or report.get('input')!='OS hit-test only, no physical click':
        raise RuntimeError('Incorrect packaged editor verification scope.')
    rows=report['rows'];anchors=report['anchors']
    fixed={'opaque body','grip-ne','grip-nw','grip-se','grip-sw','top-drawn-line','outside-margin','done-button','exit-transparent','ordinary-transparent'}
    phases={'before','rejected','recover-rejected','timeout','late-result','recover-timeout'}
    pass_through={'outside-margin','exit-transparent','ordinary-transparent','inside-gap-0','inside-gap-1','inside-gap-2'} | {f'{mode}-cursor-{phase}' for mode in ('edit','ordinary') for phase in ('rejected','timeout','late-result')}
    for form in ('chibi','mature'):
        entries=[r for r in rows if r.get('form')==form]
        names={r['name'] for r in entries}
        required=fixed|{'inside-gap-0','inside-gap-1'}|{f'{mode}-cursor-{phase}' for mode in ('edit','ordinary') for phase in phases}
        if len(entries)!=len(names) or not required<=names or names-required-{'inside-gap-2'}:
            raise RuntimeError('Incomplete packaged editor routing cases.')
        for row in entries:
            ignore=row['name'] in pass_through
            if (row.get('ignore') is not ignore or row.get('transparent') is not ignore or row.get('destination')!=('bottom' if ignore else 'aqua')
                or row.get('actualMouseDown')!=0 or (row.get('bottomNativeHitTests',0)<1 if ignore else row.get('bottomNativeHitTests')!=0)):
                raise RuntimeError('Wrong packaged native route or input receipt.')
        cues=[r for r in anchors if r.get('form')==form]
        expected={(f,v) for f in ('upper','ground','airborne-sit') for v in (85,100)}
        if len(cues)!=len(expected) or {(r['fixture'],r['percent']) for r in cues}!=expected or not all(0<=r['drift']<=2 and r['before']['kind']==r['after']['kind'] for r in cues):
            raise RuntimeError('Missing packaged support anchor or excessive drift.')
    if len(rows)!=len([r for r in rows if r.get('form') in ('chibi','mature')]) or len(anchors)!=12:
        raise RuntimeError('Unexpected packaged editor receipt.')


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def verify_held_drag(report, profile, runtime):
    forms = report['forms']
    require(report['passed'] and len(forms) == 2 and {f['form'] for f in forms} == {'chibi', 'mature'}, 'Missing both real drag forms.')
    for form in forms:
        cases = form['scenarios']
        require(len(cases) == 2 and {s['body'] for s in cases} == {True, False}, 'Missing matched window-only control.')
        for s in cases:
            require(s['pass'] and all(s[k] for k in ('noSecondaryDamage', 'effect', 'bounded', 'restored', 'ledger', 'lifeStayed')), 'Incomplete held-drag recovery.')
            require(s['native']['begins'] == s['native']['ends'] == 1 and s['native']['range'] >= 48, 'Native grab did not carry its own window.')
            if s['body']:
                rows = [s['witnesses'][key] for key in ('forward', 'reverse')]
                require(all(row and row['exactBase'] and row['hairMm'] > .1 and row['bookDraws'] > 0 for row in rows) and rows[0]['load'] * rows[1]['load'] < 0, 'Missing distinct same-pose forward/reverse hair and book draws.')
            else:
                require(not any(s['draws'][key] for key in ('hold', 'forward', 'reverse')), 'Moving only the window created a body response.')
    sheet = profile / 'held-drag-response.png'
    require(sheet.is_file() and sheet.read_bytes()[:8] == bytes.fromhex('89504e470d0a1a0a'), 'Missing actual held drags frame sheet.')
    dst = runtime / 'held-drag-response'
    if report.get('carrierTrace'):
        from held_drag_carrier import validate_carrier_traces
        validate_carrier_traces(forms)
        dst = dst / 'carrier'  # Preserve the last accepted program's original visual receipt.
    dst.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(sheet, dst / sheet.name)
    (dst / 'actual-native.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Verified same owner HWND drag in both forms, cranial-only overlay and ordinary no-response control; actual submitted front frame sheet.', flush=True)


def verify_ball_pointer(witness, runtime):
    pair = witness['direct']
    require([d['form'] for d in pair] == ['chibi', 'mature'], 'Missing same-window two-form bubble taps.')
    for direct in pair:
        require(direct['revision'] == 2 and direct['nudges'] == 1 and direct['chatTurnsAdded'] == 0 and not any(direct['body'].values()), 'Ball tap leaked to another action.')
        require(direct['route'] is False and direct['receipt']['lease'] == direct['lease'] and direct['receipt']['spent'] is True, 'Ball tap missed its own visible lease.')
        require(all(direct[k]['trusted'] and direct[k]['part'] == 'hand-ball' and direct[k]['posted'] for k in ('down', 'up')), 'Ball has no actual pointer pair.')
        require(all(x > 0 for x in direct['projectedSphereDip']), 'Ball was not projected in the window.')
    neg = pair[1]['negative']
    require(pair[0]['negative'] is None and neg['route'] is True and all(neg[k]['trusted'] and neg[k]['part'] is None and neg[k]['posted'] for k in ('down', 'up')), 'The spent ball did not release the old hit position.')
    dst = runtime / 'hand-play-initiative' / 'direct-pointer'
    dst.mkdir(parents=True, exist_ok=True)
    (dst / 'actual-native.json').write_text(json.dumps(witness, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Verified both forms: direct mouse nudges before hand contact and blank click-through; six owned child messages total.', flush=True)
