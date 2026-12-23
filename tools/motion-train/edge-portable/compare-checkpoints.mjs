import fs from 'node:fs';
import assert from 'node:assert/strict';

const [nodeResult, boardResult] = process.argv.slice(2);
if (!nodeResult || !boardResult) throw Error('usage: node compare-checkpoints.mjs NODE_RESULT.json GJS_RESULT.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));
const baseline = read(nodeResult).cold;
const board = read(boardResult);
const tolerance = 1e-9;
let numericLeaves = 0;
let maxAbsoluteDifference = 0;

function compare(a, b, field) {
  if (typeof a === 'number') {
    assert.ok(Number.isFinite(a) && Number.isFinite(b), field);
    const delta = Math.abs(a - b);
    assert.ok(delta <= tolerance * Math.max(1, Math.abs(a), Math.abs(b)), field);
    maxAbsoluteDifference = Math.max(maxAbsoluteDifference, delta);
    numericLeaves++;
  } else if (a === null || typeof a !== 'object') {
    assert.equal(a, b, field);
  } else {
    assert.ok(b !== null && typeof b === 'object', field);
    assert.equal(Array.isArray(a), Array.isArray(b), field);
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), field);
    for (const key of Object.keys(a)) compare(a[key], b[key], field + '/' + key);
  }
}

assert.ok(baseline.results.length > 0, 'stages missing');
assert.equal(baseline.results.length, board.records.length);
for (const [i, expected] of baseline.results.entries()) {
  const actual = board.records[i];
  assert.equal(expected.name, actual.name);
  assert.equal(expected.n, actual.n);
  compare(expected.last, actual.last, expected.name);
}
compare(baseline.outcomes, board.behavior, 'outcomes');
console.log(JSON.stringify({ checkpoints: board.records.length, numericLeaves, maxAbsoluteDifference, tolerance }));
