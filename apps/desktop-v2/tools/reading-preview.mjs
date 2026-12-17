import { createReadingPortrait } from '../../../plugins/reading-portrait/index.mjs';
import { paintReader, paintRoom } from '../src/readingScene.mjs';

const stage = document.querySelector('#stage');
const message = document.querySelector('#message');
const room = document.querySelector('#room').getContext('2d');
const reader = document.querySelector('#reader').getContext('2d');
const pause = document.querySelector('#pause');

async function start() {
  const assets = document.querySelector('#assets');
  const { manifest, images } = JSON.parse(assets.textContent);
  assets.remove();
  async function decode(file) {
    const image = new Image();
    image.src = images[file];
    await image.decode();
    return image;
  }
  const [background, nook, ...layers] = await Promise.all([
    decode('room.png'), manifest.nook ? decode(manifest.nook) : null,
    ...manifest.layers.map(({ file }) => decode(file)),
  ]);
  const portrait = createReadingPortrait(manifest, new Map(manifest.layers.map(({ id }, i) => [id, layers[i]])));
  if (!nook) {
    const compact = document.querySelector('[data-view="compact"]');
    compact.textContent = '透明立绘';
    compact.title = '当前素材包没有小景，透明背景下只显示 Aqua。';
  }
  let view = document.querySelector('[data-view][aria-pressed="true"]').dataset.view;
  let speaking = false;
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frame = 0;
  let previous;
  let seconds = 0;

  function draw() {
    const { width, height } = reader.canvas;
    reader.clearRect(0, 0, width, height);
    const pose = { seconds, speaking };
    let state;
    if (room.canvas.hidden) {
      // Keep the original actor scale uniform. Only the camera changes.
      const detail = view === 'detail';
      const scale = Math.min(width / (portrait.width * (detail ? 0.68 : 1)),
        height / (portrait.height * (detail ? 0.535 : 1)));
      const center = detail ? portrait.anchor[0] : portrait.width / 2;
      reader.save();
      reader.translate(width / 2 - center * scale, detail ? -0.02 * portrait.height * scale
        : (height - portrait.height * scale) / 2);
      reader.scale(scale, scale);
      state = portrait.draw(reader, pose);
      reader.restore();
    } else {
      state = paintReader(reader, portrait, view, pose);
    }
    stage.dataset.eyes = state.eyes ?? 'reading';
    stage.dataset.mouth = state.mouth ?? 'closed';
    stage.dataset.renderer = state.renderer;
  }

  function configure() {
    const isolated = view === 'full' || view === 'detail';
    stage.toggleAttribute('data-isolated', isolated);
    stage.toggleAttribute('data-full-scene', view === 'compact' || (!!portrait.scene && view === 'wide'));
    room.canvas.hidden = isolated;
    if (isolated) {
      const ratio = stage.clientWidth / stage.clientHeight;
      reader.canvas.height = 1152;
      reader.canvas.width = Math.round(1152 * ratio);
    } else {
      reader.canvas.width = room.canvas.width;
      reader.canvas.height = room.canvas.height;
      paintRoom(room, view === 'compact' ? nook : background, view, portrait);
    }
    reader.imageSmoothingQuality = 'high';
    draw();
  }

  function tick(time) {
    if (previous === undefined || time - previous >= 1000 / (speaking ? 30 : 20) - 1) {
      if (previous !== undefined) seconds += Math.min(0.1, (time - previous) / 1000);
      previous = time;
      draw();
    }
    frame = requestAnimationFrame(tick);
  }

  function playback() {
    cancelAnimationFrame(frame);
    previous = undefined;
    pause.setAttribute('aria-pressed', String(paused));
    pause.querySelector('span').textContent = paused ? '继续' : '暂停';
    if (!paused && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function select(group, onChange) {
    const choices = document.querySelectorAll('[data-' + group + ']');
    for (const button of choices) {
      button.onclick = () => {
        for (const other of choices) other.setAttribute('aria-pressed', String(other === button));
        onChange(button.dataset[group]);
      };
    }
  }
  select('view', choice => { view = choice; configure(); });
  select('mode', choice => { speaking = choice === 'reply'; draw(); });
  pause.onclick = () => { paused = !paused; playback(); };
  document.addEventListener('keydown', event => {
    if (event.code === 'Space' && !event.repeat && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      pause.click();
    }
  });
  document.addEventListener('visibilitychange', playback);
  window.addEventListener('resize', () => { if (room.canvas.hidden) configure(); });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) portrait.dispose();
  });
  configure();
  playback();
  message.hidden = true;
}

start().catch(error => {
  message.textContent = '素材加载失败，请重新导出预览。';
  console.error(error);
});
