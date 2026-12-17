import { mountLocalDafeiyu } from '../../characters/dafeiyu/local.mjs';

const params = new URLSearchParams(location.search);
const samplesNode = document.querySelector('#samples');
const resultNode = document.querySelector('#result');
const status = document.querySelector('#status');
const start = document.querySelector('#start');
const download = document.querySelector('#download');

function option(key, fallback, min, max) {
  const number = Number(params.get(key) ?? fallback);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

const form = params.get('form') === 'mature' ? 'mature' : 'q';
const counts = [1, 2, 4].includes(Number(params.get('instances'))) ? [Number(params.get('instances'))] : [1, 2, 4];
const warmup = option('warmup', 30, 0, 60);
const seconds = option('seconds', 60, 1, 120);
const rounds = Math.trunc(option('rounds', 3, 1, 10));
const report = {
  form, counts, warmup, seconds, rounds, width: 304, height: 420, pixelRatio: 1,
  userAgent: navigator.userAgent, runs: [],
};

function p95(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

async function run(count, round) {
  const bucket = Array.from({ length: count }, () => []);
  const renderCosts = Array.from({ length: count }, () => []);
  const avatars = [];
  samplesNode.replaceChildren();
  let collect = false;
  let inForeground = !document.hidden;
  const watchVisibility = () => { if (document.hidden) inForeground = false; };
  document.addEventListener('visibilitychange', watchVisibility);
  try {
    status.textContent = `正在加载 ${count} 个实例 · 第 ${round} 轮`;
    for (let index = 0; index < count; index += 1) {
      const canvas = document.createElement('canvas');
      samplesNode.append(canvas);
      const avatar = await mountLocalDafeiyu(canvas, {
        assetBase: '/rig-assets/', form, pixelRatio: 1, pointer: false,
        onFrame: ({ dt, renderMs }) => {
          if (collect && dt > 0) {
            bucket[index].push(dt * 1000);
            renderCosts[index].push(renderMs);
          }
        },
      });
      avatars.push(avatar);
      avatar.setActivity('working');
    }
    status.textContent = `${count} 个实例 · 第 ${round} 轮 · 预热 ${warmup} 秒`;
    await new Promise(resolve => setTimeout(resolve, warmup * 1000));
    status.textContent = `${count} 个实例 · 第 ${round} 轮 · 测量 ${seconds} 秒`;
    collect = true;
    const startTime = performance.now();
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    const elapsedMs = performance.now() - startTime;
    collect = false;
    const instances = bucket.map((frameIntervalsMs, index) => ({
      frames: frameIntervalsMs.length,
      p95Ms: p95(frameIntervalsMs) ?? null,
      drawCpuP95Ms: p95(renderCosts[index]) ?? null,
      frameIntervalsMs,
    }));
    const health = avatars.map(avatar => avatar.health());
    const gl = samplesNode.firstElementChild.getContext('webgl2');
    const renderer = gl.getExtension('WEBGL_debug_renderer_info');
    report.runs.push({
      count, round, elapsedMs, inForeground, instances, health,
      gpu: renderer ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    });
  } finally {
    document.removeEventListener('visibilitychange', watchVisibility);
    for (const avatar of avatars) avatar.dispose();
  }
}

if (params.has('follow')) {
  start.hidden = true;
  document.title = '追视时序 · WebGL 像素对照';
  document.querySelector('h1').textContent = document.title;
  status.textContent = '正在重放两种形态的中性注视与左右转头…';
  try {
    const { checkFollow } = await import('./follow-check.mjs');
    const result = await checkFollow(Number(params.get('rate') ?? 60));
    resultNode.textContent = JSON.stringify(result, null, 2);
    status.textContent = result.ordered && !result.spikes
      ? '两种形态均按眼睛、头部、躯干顺序启动。模拟时间内，取样区域未检出孤立突变。'
      : '动作顺序或连续性异常，请复查 onsetMs 与 spikesMs 对应的模拟时间。';
  } catch (error) {
    status.textContent = '测量中断 · ' + error.message;
  }
} else start.addEventListener('click', async () => {
  start.disabled = true;
  try {
    for (const count of counts) {
      for (let round = 1; round <= rounds; round += 1) {
        await run(count, round);
      }
    }
    const summary = report.runs.map(({ count, round, inForeground, instances }) => (
      `${count} 个 · 第 ${round} 轮 · ${instances.map(instance => instance.p95Ms?.toFixed(2) ?? '无样本').join(' / ')} ms${inForeground ? '' : ' · 标签页曾离开前台'}`
    )).join('\n');
    resultNode.textContent = summary;
    download.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    download.hidden = false;
    status.textContent = '测量完成。摘要为每个实例的 P95 帧间隔。';
  } catch (error) {
    status.textContent = `测量中断 · ${error.message}`;
  }
}, { once: true });
