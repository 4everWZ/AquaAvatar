import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

const phases = ['idle', 'read'];
const required = ['world', 'palette', 'soleModelMinimumY', 'soleModelX', 'tail', 'anchors', 'activity', 'contact'];
// Exact serialized floating-point values required for matrices and palette.
// Only derived geometry witnesses may differ by rounding across engines.
const approximate = new Set(['soleModelMinimumY', 'soleModelX', 'tail', 'anchors']);

export function compareBinding(base, live, form) {
    assert.equal(live.form, form);
    assert.deepEqual(live.coldCache.soleSamples, base.shoeSamples);
    assert.equal(live.geometryTypedArrayBytes, base.geometryTypedArrayBytes);
    let count = 0;
    let exact = 0;
    const categoryMaxAbs = {};
    function compare(a, b, p, category) {
        if (typeof a === 'number') {
            assert(Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b), p);
            count++;
            const d = Math.abs(a - b);
            if (Object.is(a, b)) exact++;
            if (d > (categoryMaxAbs[category]?.maxAbs ?? 0)) {
                categoryMaxAbs[category] = {maxAbs: d, path: p};
            }
            if (approximate.has(category)) {
                assert(d <= 2e-6 * Math.max(1, Math.abs(a), Math.abs(b)), p);
            } else {
                assert.equal(a, b, p);
            }
        } else if (a === null || typeof a !== 'object') {
            assert.equal(a, b, p);
        } else if (Array.isArray(a)) {
            assert(Array.isArray(b) && a.length === b.length, p);
            a.forEach((x, i) => compare(x, b[i], p + '[' + i + ']', category));
        } else {
            assert(b && typeof b === 'object' && !Array.isArray(b), p);
            assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), p);
            for (const k of Object.keys(a)) compare(a[k], b[k], p + '.' + k, category);
        }
    }
    for (const phase of phases) {
        const a = base.checkpoints?.[phase];
        const b = live.checkpoints?.[phase];
        assert(a && b, phase + ': missing checkpoint');
        assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), phase);
        for (const key of required) assert(Object.hasOwn(a, key), phase + ': missing ' + key);
        for (const k of Object.keys(a)) compare(a[k], b[k], phase + '.' + k, k);
    }
    return {
        form, numericLeaves: count, exactNumericLeaves: exact, categoryMaxAbs,
        categoricalExact: true, worldAndPaletteExact: true,
        scope: 'two stage endpoint numeric equivalence (not timing or raster)',
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [stage, form, report] = process.argv.slice(2);
    if (process.argv.length !== 5 || !['chibi', 'mature'].includes(form)) {
        throw Error('usage: node compare-binding.mjs STAGE chibi|mature GJS_REPORT_JSON');
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'geometry-manifest.json'), 'utf8'));
    assert.equal(manifest.complete, true, 'incomplete preparation stage');
    const base = JSON.parse(fs.readFileSync(path.join(stage, 'node-binding-equivalence.json'), 'utf8'))[form];
    const live = JSON.parse(fs.readFileSync(report, 'utf8'));
    console.log(JSON.stringify(compareBinding(base, live, form)));
}
