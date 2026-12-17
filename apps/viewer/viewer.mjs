import { mountLocalDafeiyu } from '../../characters/dafeiyu/local.mjs';

const byId = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const embed = query.get('embed') === '1';
if (embed) document.documentElement.dataset.embed = '';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const stage = byId('stage');
const connection = byId('connection');
const errorBox = byId('stage-error');
const play = byId('play');
const timeline = byId('timeline');
const timecode = byId('timecode');
const formButtons = [...document.querySelectorAll('[data-form]')];
const sliders = [...document.querySelectorAll('[data-pose]')];
const actions = [...document.querySelectorAll('[data-react]')];
const formNames = { q: 'Q 版', mature: '成熟版' };
let selected = query.get('form') === 'mature' ? 'mature' : 'q';
let controller;
let request = 0;
let previousTenth = -1;

function setConnection(state, text) {
  connection.dataset.state = state;
  connection.value = text;
  stage.setAttribute('aria-busy', String(state === 'loading'));
}

function controlsReady(ready) {
  for (const control of [play, timeline, byId('activity'), byId('reset'), ...actions]) {
    control.disabled = !ready;
  }
  for (const slider of sliders) {
    const gaze = ['gazeX', 'gazeY'].includes(slider.dataset.pose);
    slider.disabled = !ready || (controller.form === 'mature' && !gaze);
  }
}

function setPlayState() {
  const playing = Boolean(controller?.playing);
  play.textContent = playing ? '暂停' : '播放';
  play.setAttribute('aria-pressed', String(playing));
}

function showTime(time) {
  const rounded = Math.floor(time * 10);
  if (rounded === previousTenth) return;
  previousTenth = rounded;
  if (time > Number(timeline.max)) timeline.max = String(Math.ceil(time / 12) * 12);
  timeline.value = String(time);
  timecode.value = `${time.toFixed(2)} s`;
}

function showError(error) {
  byId('error-detail').textContent = error.message;
  errorBox.hidden = false;
  setConnection('error', '动作渲染异常');
  setPlayState();
}

async function showForm(form) {
  const choice = ++request;
  selected = form;
  setConnection('loading', `正在加载${formNames[form]}`);
  errorBox.hidden = true;
  if (!controller) formButtons.forEach((button) => { button.disabled = true; });
  try {
    if (!controller) {
      controller = await mountLocalDafeiyu(byId('avatar'), {
        form, assetBase: '/rig-assets/',
        autoplay: !reduceMotion,
        onInteraction: ({ type }) => {
          byId('interaction').value = type === 'pet' ? '摸摸头 · 已响应' : '戳一下 · 已响应';
        },
        onFrame: embed ? undefined : ({ time }) => showTime(time),
        onError: showError,
      });
    } else if (!await controller.setForm(form)) {
      return;
    }
    if (choice !== request) return;
    for (const button of formButtons) button.setAttribute('aria-pressed', String(button.dataset.form === controller.form));
    controlsReady(true);
    setPlayState();
    const degraded = controller.health().some((plugin) => plugin.state === 'degraded');
    setConnection(degraded ? 'error' : 'ready', degraded ? '部分动作不可用' : `${formNames[form]}已就绪`);
  } catch (error) {
    if (choice === request) showError(error);
  } finally {
    if (choice === request) formButtons.forEach((button) => { button.disabled = false; });
  }
}

function displayPoseValue(name, value) {
  const output = document.querySelector(`[data-value="${name}"]`);
  output.value = `${Math.round(value * 100)}%`;
}

for (const button of formButtons) button.addEventListener('click', () => showForm(button.dataset.form));
for (const slider of sliders) {
  slider.addEventListener('input', () => {
    controller?.setPose({ [slider.dataset.pose]: slider.valueAsNumber });
    displayPoseValue(slider.dataset.pose, slider.valueAsNumber);
  });
}
for (const action of actions) action.addEventListener('click', () => controller?.react(action.dataset.react));
byId('reset').addEventListener('click', () => {
  controller?.setPose(Object.fromEntries(sliders.map((slider) => {
    slider.value = '0';
    document.querySelector(`[data-value="${slider.dataset.pose}"]`).value = '自动';
    return [slider.dataset.pose, null];
  })));
});
byId('activity').addEventListener('change', (event) => controller?.setActivity(event.target.value));
byId('background').addEventListener('change', (event) => { stage.dataset.background = event.target.value; });
byId('retry').addEventListener('click', () => showForm(selected));
play.addEventListener('click', () => {
  if (controller?.playing) controller.pause();
  else controller?.resume();
  setPlayState();
});
timeline.addEventListener('input', () => {
  controller?.pause();
  previousTenth = -1;
  controller?.seek(timeline.valueAsNumber);
  setPlayState();
});
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) controller?.dispose();
});
controlsReady(false);
showForm(selected);
