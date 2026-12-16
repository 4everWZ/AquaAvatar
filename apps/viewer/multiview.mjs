import { mountStudy, studyViews } from '../../characters/dafeiyu/multiview.mjs';

const byId = id => document.getElementById(id);
const canvas = byId('avatar');
const stage = byId('stage');
const slider = byId('yaw');
const modes = [...document.querySelectorAll('[data-mode]')];
const mouths = [...document.querySelectorAll('[data-speech]')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const hints = {
  follow: '在预览区移动指针，或用手指拖动。',
  demo: '正在演示转头与视线变化。点选关键形可暂停。',
  manual: '点选下方关键形，或拖动滑条微调朝向。',
  portrait: '歪头看向你。点「指针跟随」恢复追视。',
};
const labels = {farLeft:'左侧',midLeft:'左转',left:'偏左',front:'正面',right:'偏右',midRight:'右转',farRight:'右侧'};
const views = studyViews.map(({id:key,yaw}) => {
  const button = document.createElement('button');
  const thumbnail = document.createElement('canvas');
  thumbnail.width = 128;
  thumbnail.height = 144;
  thumbnail.setAttribute('aria-hidden', 'true');
  button.dataset.view = key;
  button.append(thumbnail, labels[key]);
  button.addEventListener('click', () => manual(yaw));
  byId('views').append(button);
  return { button, thumbnail, key };
});

let pet;
let mode = reduced.matches ? 'manual' : 'follow';
let target = { x: 0, y: 0 };
let yaw = 0;
let speech = 1;
let clock = 0;
let demoStart = 0;
let blinkStart = -1;
let previous;
let frame;
let pose;

function pressed(button, active) {
  const value = String(active);
  if (button.getAttribute('aria-pressed') !== value) button.setAttribute('aria-pressed', value);
}

function changeMode(next) {
  mode = next;
  if (next === 'demo') demoStart = clock;
  if (next === 'portrait') speech = 1;
  target = { x: 0, y: 0 };
  stage.dataset.mode = next;
  byId('hint').textContent = hints[next];
  for (const button of modes) pressed(button, button.dataset.mode === next);
  resume();
}

function manual(value) {
  if (mode !== 'manual') changeMode('manual');
  yaw = value;
  slider.value = String(value);
  resume();
}

for (const button of modes) {
  button.addEventListener('click', () => {
    if (button.dataset.mode === 'manual') manual(pose?.yaw ?? 0);
    else changeMode(button.dataset.mode);
  });
}
slider.addEventListener('input', () => manual(slider.valueAsNumber));
byId('reset').addEventListener('click', () => manual(0));
byId('blink').addEventListener('click', () => {
  if (mode === 'demo') {
    speech = pose?.speech ?? speech;
    manual(pose?.yaw ?? 0);
  }
  blinkStart = clock;
  resume();
});
for (const button of mouths) {
  button.addEventListener('click', () => {
    if (mode === 'demo') manual(pose?.yaw ?? 0);
    if (mode === 'portrait') changeMode('follow');
    speech = Number(button.dataset.speech);
    resume();
  });
}

function point(event) {
  if (mode !== 'follow') return;
  const bounds = stage.getBoundingClientRect();
  const relative = (delta, size) => Math.max(-1, Math.min(1, 2 * delta / size - 1));
  target = {
    x: relative(event.clientX - bounds.left, bounds.width),
    y: relative(event.clientY - bounds.top, bounds.height),
  };
}
stage.addEventListener('pointermove', point);
stage.addEventListener('pointerdown', point);
stage.addEventListener('pointerleave', () => { target = { x: 0, y: 0 }; });

function readout(id, text) {
  if (byId(id).textContent !== text) byId(id).textContent = text;
}

function display(state) {
  if (mode !== 'manual') slider.value = String(state.yaw);
  const gap = view=>Math.abs(slider.valueAsNumber-view.yaw);
  const selected = studyViews.reduce((a,b)=>gap(a)<gap(b)?a:b);
  views.forEach(({ button, key }) => pressed(button, key === selected.id));
  for (const button of mouths) pressed(button, mode !== 'portrait' && Number(button.dataset.speech) === Number(state.speech >= .5));
  const percent = value => Math.round(value * 100) + '%';
  readout('head', percent(state.yaw));
  readout('turn', percent(state.turn));
  readout('gaze', percent(state.gazeX) + ' / ' + Math.round(state.roll) + '°');
}

function fail(loading) {
  byId('controls').disabled = true;
  byId('status').dataset.state = 'error';
  byId('status').value = loading ? '加载失败' : '预览中断';
  byId('reason').textContent = loading ? '未能加载模型' : '无法继续渲染动作';
  byId('error').hidden = false;
  stage.setAttribute('aria-busy', 'false');
  dispose();
}

function draw(now) {
  if (!pet) return;
  const dt = previous === undefined ? 0 : Math.min((now - previous) / 1000, .08);
  previous = now;
  clock += dt;
  const phase = (clock - blinkStart) / .24;
  const blink = phase < 1 ? Math.sin(Math.PI * phase) ** 2 : reduced.matches ? 0 : undefined;
  try {
    pose = mode === 'demo'
      ? pet.demo(clock - demoStart, dt)
      : pet.render({ dt, target, portrait: mode === 'portrait', yaw: mode === 'manual' ? yaw : null, blink, speech });
    display(pose);
    if (mode !== 'manual' || phase < 1) frame = requestAnimationFrame(draw);
  } catch (error) {
    console.error(error);
    fail(false);
  }
}

function resume() {
  cancelAnimationFrame(frame);
  previous = undefined;
  if (pet && !document.hidden) frame = requestAnimationFrame(draw);
}

function dispose() {
  cancelAnimationFrame(frame);
  pet?.dispose();
  pet = undefined;
}

async function load() {
  try {
    const embedded = byId('local-model');
    const source = embedded ? { ...JSON.parse(embedded.textContent), url: location.href } : undefined;
    embedded?.remove();
    pet = await mountStudy(canvas, { source });
    views.forEach(({ thumbnail }, i) => pet.thumbnail(studyViews[i].yaw, thumbnail));
    pet.render({ dt: 0, yaw: 0 });
    changeMode(mode);
    byId('controls').disabled = false;
    byId('status').dataset.state = 'ready';
    byId('status').value = 'Live2D 已就绪';
    stage.setAttribute('aria-busy', 'false');
    resume();
  } catch (error) {
    console.error(error);
    fail(true);
  }
}

document.addEventListener('visibilitychange', resume);
window.addEventListener('pagehide', event => {
  if (event.persisted) cancelAnimationFrame(frame);
  else dispose();
});
window.addEventListener('pageshow', event => { if (event.persisted) resume(); });
byId('retry').addEventListener('click', () => location.reload());
load();
