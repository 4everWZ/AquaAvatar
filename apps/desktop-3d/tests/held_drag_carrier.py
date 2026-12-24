"""Validate the optional motion-authoring input from the existing owned-window drag replay."""
import base64
import math
import struct


def check(ok, message):
    if not ok:
        raise ValueError('Held carrier: ' + message)


def validate_carrier_traces(forms):
    check({r['form'] for r in forms} == {'chibi', 'mature'}, 'both actual models required')
    for f in forms:
        ids = set()
        for scenario in f['scenarios']:
            trace = scenario['carrierTrace']
            b, samples = trace['base'], trace['samples']
            model = b['binding']
            ids.add((model['sourceSha256'], model['modelEpoch'], b['meshEpoch']))
            digest = model['sourceSha256']
            check(model['form'] == f['form'] and len(digest) == 64 and all(c in '0123456789abcdef' for c in digest), 'unknown model identity')
            n = b['nodeCount']
            check(0 < n <= 768 and 0 <= b['waistNode'] < n and b['waistName'] in ('hips', 'J_Bip_C_Hips'), 'unknown waist anchor')
            raw = base64.b64decode(b['worldMatricesF32LE'], validate=True)
            check(len(raw) == 64 * n, 'incomplete submitted node transforms')
            m = struct.unpack('<' + 'f' * (16 * n), raw)
            h = b['waistNode'] * 16 + 12
            check(all(map(math.isfinite, m)) and math.dist(m[h:h+3], b['waistWorld']) < 1e-6, 'wrong material coordinate frame')
            vp, area = b['viewProjection'], b['physicalCanvasPixels']
            def screen(p):
                clip = [sum(vp[4*c+j] * a for c, a in enumerate([*p, 1])) for j in range(4)]
                return [(1 + clip[0]/clip[3]) * area[0]/2, (1 - clip[1]/clip[3]) * area[1]/2]
            p, d = b['waistWorld'], b['worldMetresPerPhysicalRightPixel']
            p0, p1 = screen(p), screen([x+y for x, y in zip(p, d)])
            check(math.dist([p1[0]-p0[0], p1[1]-p0[1]], [1, 0]) < 1e-4, 'physical pixel is not a same-depth horizontal world displacement')
            activity = b['activity']
            check(activity['read'] > .9 and activity['bookDraws'] > 0 and activity['seatDraws'] == 0 and b['locomotion'] == 'ground', 'not the actual grounded reading base')
            reads = [k for k in samples if k['action'] != 'route']
            check(reads[0]['action'] == 'begin' and reads[-1]['action'] == 'end' and reads[-1]['released'] and reads[-1]['ended'], 'missing owned begin/release')
            check(all(0 <= k['at'] <= k['returned'] for k in reads) and all(a['returned'] <= b['at'] for a, b in zip(reads, reads[1:])), 'overlapping or reordered native inputs')
            moves = reads[1:-1]
            check(len(moves) == 9 and all(k['action'] == 'move' and k['scaleFactor'] > 0 for k in moves), 'incomplete acknowledged path')
            check(all(k['size'] == moves[0]['size'] and k['scaleFactor'] == moves[0]['scaleFactor'] and k['work'] == moves[0]['work'] for k in moves), 'viewport rebase is not physical excitation')
            check(all(k['beforePosition'] == last['position'] for last, k in zip(reads, moves)), 'native origin discontinuity')
            check([k['position'][0] for k in moves] == scenario['native']['x'] and moves[0]['position'] == moves[-1]['position'], 'actual travel mismatch')
            submitted = trace['submitted']
            check(all(a['draw'] < b['draw'] and a['at'] <= b['at'] for a, b in zip(submitted, submitted[1:])), 'duplicated or reordered material draw')
            if not scenario['body']:
                check(not any(r['phase'] == 'held' or r['exactBase'] for r in submitted), 'window-only motion gained a body owner')
        check(len(ids) == 1, 'paired cases did not use the same committed model and renderer')
