import { requireEvidence as check } from './realtime.mjs';
import { negotiatedDuplex } from '../../plugins/voice/index.mjs';

const delta = e => e.type === 'response.audio.delta' || e.type === 'response.output_audio.delta';
const input = e => e.type === 'input_audio_buffer.append';
const ack = e => e.type === 'playback.ack';
const natural = n => Number.isSafeInteger(n) && n >= 0;
const id = s => typeof s === 'string' && s.trim().length > 0;
const p95 = values => values.toSorted((a, b) => a - b)[Math.ceil(values.length * .95) - 1];
const sameItem = (a, b) => a.response_id === b.response_id && a.item_id === b.item_id;
const active = e => e.peak > 500;

function playback(trace, start, stop, after, overlap) {
  check(sameItem(start, stop) && id(start.response_id) && id(start.item_id), '播放起止未对应');
  const stream = trace.filter(e => sameItem(start, e));
  const audio = stream.filter(delta);
  check(audio.length && audio[0].ms >= after &&
    audio.some(e => e.ms <= start.ms && active(e)), '缺少本轮有声 PCM 或实际出声早于数据');
  let sent = 0, played = 0;
  for (const e of stream) {
    if (delta(e)) sent += e.samples;
    if (ack(e)) {
      check(e.ms > start.ms && e.ms <= stop.ms && e.played_ms > played &&
        natural(e.played_ms) && e.committed_ms === e.played_ms &&
        e.played_ms <= Math.ceil(e.ms - start.ms) && e.played_ms <= Math.ceil(sent / 24),
      '播放回执超出 24kHz PCM 或未实际播放');
      played = e.played_ms;
    }
  }
  check(played > 0 && played <= Math.ceil(stop.ms - start.ms), '没有实播回执或播放时长异常');
  if (overlap) check(start.ms + played > overlap.ms, '实播样本未覆盖插话起点');
}

function resources(samples, begin, end) {
  check(samples.length >= 3 && samples[0].ms <= begin && samples.at(-1).ms >= end, '缺少覆盖通话的独立设备采样');
  let swapStreak = 0, maxSwapStreak = 0;
  for (const [i, sample] of samples.entries()) {
    check(['availableKiB', 'swapIn', 'swapOut', 'oomKill'].every(key => natural(sample[key])) &&
      sample.availableKiB > 0 && sample.availableKiB <= 8 * 1024 ** 2, '设备内存或换页数据缺失');
    if (!i) continue;
    const prev = samples[i - 1];
    check(sample.ms - prev.ms <= 2000 &&
      ['swapIn', 'swapOut', 'oomKill'].every(key => sample[key] >= prev[key]), '采样中断或累计计数回退');
    swapStreak = sample.swapIn > prev.swapIn || sample.swapOut > prev.swapOut ? swapStreak + 1 : 0;
    maxSwapStreak = Math.max(maxSwapStreak, swapStreak);
  }
  return {
    minAvailableMiB: Math.min(...samples.map(s => s.availableKiB)) / 1024,
    oomKills: samples.at(-1).oomKill - samples[0].oomKill,
    swapInPages: samples.at(-1).swapIn - samples[0].swapIn,
    swapOutPages: samples.at(-1).swapOut - samples[0].swapOut,
    maxSwapStreak,
  };
}

function evaluate({ plan, trace, samples, reviews }) {
  const { turns, runId } = plan;
  check(id(runId) && turns.length === 2 && turns[0].id === 'A' && turns[1].id === 'B' &&
    turns.every(t => typeof t.number === 'string' && /^[1-9]\d{3}$/.test(t.number)) &&
    turns[0].number !== turns[1].number &&
    turns.map(t => t.status).sort().join() === 'FAIL,PASS', '需要两幅不同编号和状态的模拟桌面');
  check([trace, samples, reviews].every(rows => Array.isArray(rows) && rows.length), '缺少通话、监控或盲听记录');
  const { sessionId, source } = trace[0];
  check(id(sessionId) && ['simulation', 'nano'].includes(source) &&
    !(source === 'nano' && sessionId.startsWith('simulation-')), '缺少有效来源或会话标识');
  for (const rows of [trace, samples, reviews]) {
    check(rows.every(r => r.runId === runId && r.sessionId === sessionId && r.source === source),
      '不允许跨试验、跨会话或混合模拟与实机');
  }
  for (const rows of [trace, samples]) {
    check(rows.every((e, i) => Number.isFinite(e.ms) && e.ms >= 0 &&
      (!i || (rows === samples ? e.ms > rows[i - 1].ms : e.ms >= rows[i - 1].ms))), '时间轴无效');
  }
  const implementation = negotiatedDuplex(trace[0].session);
  check(trace[0].type === 'session.created' && implementation && trace[0].implementation === implementation &&
    trace[0].referenceAttached === true && trace[0].ackOnly === true, '缺少双工协商、参考音色或实播回执配置');
  const marks = trace.slice(1).filter(e => !(input(e) || delta(e) || ack(e)));
  const order = ['ask.end', 'speaker.start', 'screen.changed', 'barge.start',
    'speaker.stop', 'barge.end', 'speaker.start', 'speaker.stop'];
  check(marks.length === order.length * turns.length && reviews.length === turns.length &&
    marks.every((e, i) => e.type === order[i % order.length] && (!i || e.ms > marks[i - 1].ms)),
  '必须在同一通话完整覆盖两组普通短答、出声时切图、插话与后续回答');
  const starts = marks.filter(e => e.type === 'speaker.start');
  for (const e of trace) {
    if (input(e) || delta(e)) {
      check(natural(e.samples) && e.samples > 0 && natural(e.peak) && e.peak <= 32768, '音频统计无效');
    }
    if (input(e) && e.frame) {
      const visible = marks.findLast(m => m.type === 'screen.changed' && m.ms <= e.ms);
      check(e.frame === visible?.frame, '提前发送或重放过期画面');
    }
    if (ack(e) || delta(e)) check(starts.filter(s => sameItem(s, e)).length === 1, '重用或错配播放条目');
  }
  const trials = turns.map((turn, i) => {
    const [ask, start, change, overlap, stopped, end, answer, done] = marks.slice(order.length * i);
    const from = i ? marks[i * order.length - 1].ms : trace[0].ms;
    const spoken = (a, b) => trace.some(e => input(e) && active(e) && e.ms > a && e.ms <= b);
    check(spoken(from, ask.ms) && spoken(overlap.ms, stopped.ms) && spoken(stopped.ms, end.ms),
      '用户提问、重叠插话或更正语音缺失');
    const frames = trace.filter(e => input(e) && e.frame && e.ms >= change.ms && e.ms < answer.ms);
    check(change.frame === turn.id && frames.every(e => e.frame === turn.id) &&
      frames.some(e => e.ms < stopped.ms) && frames.some(e => e.ms >= stopped.ms),
    '未在出声期间和插话后持续送入正确画面');
    playback(trace, start, stopped, ask.ms, overlap);
    playback(trace, answer, done, overlap.ms);
    const heard = reviews[i];
    check(sameItem(heard, answer) && heard.heardNumber === turn.number && heard.heardStatus === turn.status &&
      heard.heardCorrection === '周五' && heard.sameVoice === true && heard.noAccumulatingLag === true,
    '盲听结果未证实画面、改口、专属音色或持续实时性');
    return {
      frame: turn.id, firstVoiceMs: start.ms - ask.ms, silenceMs: stopped.ms - overlap.ms,
      visualReplyMs: answer.ms - change.ms, frameUploadMs: frames[0].ms - change.ms,
    };
  });
  const memory = resources(samples, marks[0].ms, marks.at(-1).ms);
  const firstVoiceP95Ms = p95(trials.map(t => t.firstVoiceMs));
  const silenceP95Ms = p95(trials.map(t => t.silenceMs));
  const issues = [];
  if (firstVoiceP95Ms > 1500) issues.push('普通短答首音 P95 超过 1500ms');
  if (silenceP95Ms > 250) issues.push('插话实播停音 P95 超过 250ms');
  if (memory.oomKills) issues.push('发生 OOM');
  if (memory.maxSwapStreak > 1) issues.push('连续采样区间发生换页，须复核');
  // A JSON file cannot attest hardware, model implementation, or the human listener.
  const status = issues.length ? 'blocked' : source === 'simulation' ? 'simulation_only' : 'review_required';
  return { status, source, implementation, trials, firstVoiceP95Ms, silenceP95Ms, memory, issues };
}

export function audit(data) {
  try {
    return evaluate(data);
  } catch (error) {
    return { status: 'blocked', issues: [error instanceof TypeError ? '记录结构不完整' : error.message] };
  }
}
