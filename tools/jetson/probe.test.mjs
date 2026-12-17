import test from 'node:test';
import assert from 'node:assert/strict';
import { audit } from './audit.mjs';
import { challenge, screen } from './challenge.mjs';
import { appendAudio, capture, sessionUpdate } from './realtime.mjs';
import { simulate } from './simulate.mjs';
import { procSample } from './proc.mjs';
import { ENGINEERED, NATIVE } from '../../plugins/voice/index.mjs';

const plan = challenge();
const demo = { plan, ...simulate(plan) };
const find = (trace, type) => trace.find(e => e.type === type);

test('two blind screen stimuli have different states and numbers and travel as PNG, not text', () => {
  const [a, b] = plan.turns;
  assert.notEqual(a.number, b.number);
  assert.notEqual(a.status, b.status);
  const png = screen(a);
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [640, 360]);
  assert.notDeepEqual(png, screen(b));
  const event = appendAudio(Buffer.alloc(3200), png);
  assert.deepEqual(Object.keys(event), ['type', 'format', 'sample_rate_hz', 'audio', 'video_frames']);
  assert.deepEqual(Buffer.from(event.video_frames[0], 'base64'), png);
});

test('rehearsal measures playout and screen changes without retaining raw media', () => {
  const result = audit(demo);
  assert.equal(result.implementation, NATIVE);
  assert.equal(result.status, 'simulation_only');
  assert.equal(result.firstVoiceP95Ms, 700);
  assert.equal(result.silenceP95Ms, 160);
  assert.equal(result.trials[0].visualReplyMs, 1870);
  assert.equal(result.memory.minAvailableMiB, 890);
  assert.doesNotMatch(JSON.stringify(demo.trace), /"audio"|"delta"|"ref_audio"|"video_frames"/);
});

test('engineered claims require the same reference, visual, timing and playback evidence', () => {
  const data = { plan, ...simulate(plan, ENGINEERED) };
  const result = audit(data);
  assert.equal(result.status, 'simulation_only');
  assert.equal(result.implementation, ENGINEERED);
  assert.equal(result.silenceP95Ms, 160);
  data.trace[0].session.capabilities.supports_audio_truncate = false;
  assert.equal(audit(data).status, 'blocked');
  assert.throws(() => simulate(plan, 'text_only'));
});

test('untrusted files can only qualify for review, never certify hardware', () => {
  const data = structuredClone(demo);
  for (const e of [...data.trace, ...data.samples, ...data.reviews]) e.source = 'nano';
  assert.equal(audit(data).status, 'blocked');
  for (const e of [...data.trace, ...data.samples, ...data.reviews]) e.sessionId = 'test-session';
  assert.equal(audit(data).status, 'review_required');
});

test('protocol refuses missing audio, raw marker injection and calls before setup', () => {
  assert.throws(() => sessionUpdate(Buffer.alloc(44)));
  assert.throws(() => appendAudio(Buffer.alloc(1)));
  const rec = capture(plan, 'simulation');
  assert.throws(() => rec.wire(0, { type: 'session.created', session: {} }));
  assert.throws(() => rec.mark(0, 'session.created'));
  assert.throws(() => rec.wire(0, appendAudio(Buffer.alloc(320), Buffer.from('other'))));
});

test('independent Linux monitor consumes actual kernel fields without logging unrelated data', () => {
  const identity = { ms: 10, runId: 'r', sessionId: 's' };
  const sample = procSample(identity, 'MemAvailable:   1000 kB\nBuffers: 1234 kB',
    'pgalloc 80\npswpin 7\npswpout 21\noom_kill 2\n');
  assert.deepEqual(sample, { ...identity, source: 'nano', availableKiB: 1000, swapIn: 7, swapOut: 21, oomKill: 2 });
  assert.throws(() => procSample(identity, 'MemFree: 900 kB', ''));
});

for (const [failure, change] of Object.entries({
  'empty input': data => { data.trace = []; },
  'missing memory': data => { data.samples = []; },
  'late memory start': data => { data.samples.shift(); },
  'counter rollback': data => { data.samples[5].swapIn = 1; },
  'continuous swapping': data => { data.samples.forEach((s, i) => { s.swapOut = i; }); },
  'oom': data => { data.samples.at(-1).oomKill++; },
  'mixed sessions': data => { data.trace.at(-1).sessionId = 'another'; },
  'stitched monitor': data => { data.samples[4].runId = 'earlier'; },
  'wrong case': data => { data.reviews[1].heardNumber = data.reviews[0].heardNumber; },
  'voice mismatch': data => { data.reviews[1].sameVoice = false; },
  'missed correction': data => { data.reviews[1].heardCorrection = '周三'; },
  'unbounded lag': data => { data.reviews[0].noAccumulatingLag = false; },
  'changed implementation label': data => { data.trace[0].implementation = ENGINEERED; },
  'missing negotiated state': data => { delete data.trace[0].session; },
  'wrong audio sample rate': data => { data.trace[0].session.outputRate = 16000; },
  'generated text commit': data => { data.trace[0].session.playback_commit_policy = 'generated'; },
  'missing reference': data => { delete data.trace[0].referenceAttached; },
  'visual replay': data => { data.trace.find(e => e.type === 'input_audio_buffer.append' && e.frame === 'B').frame = 'A'; },
  'single image': data => { data.trace = data.trace.filter(e => e.ms !== 2510); },
  'no overlapping microphone': data => { data.trace.find(e => e.ms === 1730).peak = 0; },
  'silent reply': data => { find(data.trace, 'response.output_audio.delta').peak = 0; },
  'generated but never played': data => { data.trace = data.trace.filter(e => e.type !== 'playback.ack'); },
  'bad receipt duration': data => { find(data.trace, 'playback.ack').played_ms = 2000; },
  'receipt before overlap': data => {
    Object.assign(find(data.trace, 'playback.ack'), { played_ms: 100, committed_ms: 100 });
  },
  'non-monotonic clock': data => { data.trace[5].ms = 1; },
  'truncated run': data => { data.trace = data.trace.slice(0, -1); },
})) {
  test('blocks ' + failure, () => {
    const data = structuredClone(demo);
    change(data);
    assert.equal(audit(data).status, 'blocked');
  });
}

test('latency limits include the exact boundary, count the slower trial and use speaker time', () => {
  const data = structuredClone(demo);
  for (const row of data.trace) if (row.ms >= 1160) row.ms += 800;
  for (const row of data.trace) if (row.ms >= 2610) row.ms += 90;
  data.samples.push({ ...data.samples.at(-1), ms: 11000 });
  const ok = audit(data);
  assert.equal(ok.status, 'simulation_only');
  assert.equal(ok.firstVoiceP95Ms, 1500);
  assert.equal(ok.silenceP95Ms, 250);
  for (const row of data.trace) if (row.ms >= 2600) row.ms++;
  find(data.trace, 'ask.end').ms--;
  const bad = audit(data);
  assert.equal(bad.status, 'blocked');
  assert.equal(bad.issues.length, 2);
});
