import { createSpritePreview } from './sprite-preview.mjs';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const choose = byId('choose');
const directory = byId('directory');
const clip = byId('clip');
const frame = byId('frame');
const play = byId('play');
const position = byId('position');
let spec;
let waiting;

function status(state, text) {
  byId('status').dataset.state = state;
  byId('status').value = text;
}

function syncPlay() {
  const controller = preview.current.controller;
  play.textContent = controller.playing ? '暂停' : '播放';
}

const preview = createSpritePreview(stage, {
  onError(error) {
    status('error', error.message);
    syncPlay();
  },
  onFrame({ sprite, time }) {
    if (!spec || !sprite?.ready || sprite.clip !== clip.value) return;
    frame.value = String(sprite.index + 1);
    position.value = frame.value + ' / ' + frame.max;
    if (waiting) {
      const { autoplay } = waiting;
      waiting = null;
      frame.disabled = spec.frames.length < 2;
      play.disabled = false;
      if (!autoplay) preview.current.controller.pause();
      // Start at the requested frame once the runtime's lazy atlas has arrived.
      preview.current.controller.seek(0);
      syncPlay();
    } else if (!spec.loop && time >= spec.frames.length / spec.fps) {
      preview.current.controller.pause();
      syncPlay();
    }
  },
});

function seekFrame(index) {
  const controller = preview.current.controller;
  // Seeking backwards resets the behavior clock. Anchor it at the clip start.
  const time = (index + 0.5) / spec.fps;
  if (controller.time > time) controller.seek(0);
  controller.seek(time);
}

function selectClip(autoplay) {
  const { manifest, controller } = preview.current;
  waiting = null;
  spec = undefined;
  controller.pause();
  controller.seek(0);
  spec = manifest.clips[clip.value];
  byId('spec').textContent = [spec.frames.length + ' 帧', spec.fps + ' fps', spec.loop ? '循环' : '单次'].join(' · ');
  frame.max = String(spec.frames.length);
  frame.value = '1';
  frame.disabled = play.disabled = true;
  position.value = '加载中';
  waiting = { autoplay };
  controller.resume();
  controller.triggerBehavior(clip.value, { managed: true });
}

choose.addEventListener('click', () => directory.click());
directory.addEventListener('change', async () => {
  const files = [...directory.files];
  directory.value = '';
  if (!files.length) return;
  choose.disabled = true;
  status('loading', '正在检查图集与首帧');
  try {
    const loaded = await preview.load(files);
    if (!loaded) return;
    const { manifest } = loaded;
    const clips = Object.keys(manifest.clips);
    byId('empty').hidden = true;
    byId('info').textContent = [manifest.form, manifest.profile, clips.length + ' 个动作',
      manifest.hitZones.tail ? '含尾部热区' : '无尾部热区'].join(' · ');
    clip.replaceChildren(...clips.map(name => new Option(name, name)));
    clip.disabled = false;
    clip.value = manifest.defaultClip;
    status('ready', '已加载本地精灵包');
    selectClip(!matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (error) {
    const prefix = preview.current ? '保留原形象。' : '';
    status('error', prefix + error.message);
  } finally {
    choose.disabled = false;
  }
});
byId('background').addEventListener('change', event => { stage.dataset.background = event.target.value; });
clip.addEventListener('change', () => selectClip(preview.current.controller.playing));
play.addEventListener('click', () => {
  const controller = preview.current.controller;
  if (controller.playing) controller.pause();
  else {
    if (!spec.loop && frame.value === frame.max) controller.seek(0);
    controller.resume();
  }
  syncPlay();
});
frame.addEventListener('input', () => {
  preview.current.controller.pause();
  seekFrame(frame.valueAsNumber - 1);
  syncPlay();
});
window.addEventListener('pagehide', event => {
  if (!event.persisted) preview.dispose();
});
