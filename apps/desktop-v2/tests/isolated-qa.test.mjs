import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectReport, parseRequest } from '../tools/isolated-qa/run.mjs';

test('offline QA accepts only the supported forms of packaged synthetic verification', () => {
  const version = 'alpha.15';
  for (const n of [1, 2, 4]) {
    assert.deepEqual(parseRequest([version, '--verify', '--pets', String(n)]),
      { version, scenario: 'probe-' + n, pets: n });
  }
  for (const mode of ['stride', 'life']) {
    assert.deepEqual(parseRequest([version, '--verify-' + mode, '--pets', '1']),
      { version, scenario: mode + '-1', pets: 1 });
  }
  for (const mode of ['', '-life']) {
    assert.deepEqual(parseRequest([version, '--character', 'drop-demo', '--verify' + mode]),
      { version, scenario: 'character' + mode + '-1', pets: 1 });
  }
  for (const args of [
    [], [version], ['../alpha.15', '--verify', '--pets', '1'],
    [version, '--verify --pets 1'], [version, '--verify', '--pets', '3'],
    [version, '--verify', '--pets', '1', '--capture'], [version, '--verify-voice', '--pets', '1'],
    [version, '--verify-jetson', '--pets', '1'], [version, '--verify-life', '--pets', '2'],
    [version, '--character', 'other', '--verify'], [version, '--character', 'drop-demo', '--verify-stride'],
  ]) assert.throws(() => parseRequest(args), /offline verification/);
});

async function fixture(t) {
  const base = fileURLToPath(new URL('../../../tmp/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await realpath(base);
  const output = await mkdtemp(join(root, 'qa-report-'));
  t.after(async () => {
    assert.equal(dirname(await realpath(output)), root);
    await rm(output, { recursive: true });
  });
  const folder = join(output, 'worker', 'verification');
  await mkdir(folder, { recursive: true });
  const request = parseRequest(['alpha.15', '--verify', '--pets', '2']);
  const file = request.scenario + '.json';
  return { request, output, source: join(folder, file), result: join(output, file) };
}

test('verification requires private launch completion and a matching report', async t => {
  const { output, request, source, result } = await fixture(t);
  await writeFile(source, '{"pets":1,"ok":true}');
  await assert.rejects(collectReport(output, request, 0), /format/);
  const report = { pets: 2, ok: true, restored: true };
  await writeFile(source, JSON.stringify(report));
  await assert.rejects(collectReport(output, request, 73), /stopped/);
  assert.equal(await collectReport(output, request, 0), result);
  assert.deepEqual(JSON.parse(await readFile(result, 'utf8')), report);
  await assert.rejects(collectReport(output, request, 0), { code: 'EEXIST' });
});

test('an unexpected report link is rejected and a failed verification keeps its own report', async t => {
  const { output, request, source, result } = await fixture(t);
  const other = join(output, 'other.json');
  await writeFile(other, '{"pets":2,"ok":true}');
  await link(other, source);
  await assert.rejects(collectReport(output, request, 0), /location/);
  await rm(source);
  await writeFile(source, '{"pets":2,"ok":false}');
  await assert.rejects(collectReport(output, request, 1), /Verification failed/);
  assert.equal(JSON.parse(await readFile(result, 'utf8')).ok, false);
});
