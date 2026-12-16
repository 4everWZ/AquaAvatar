import { drawBedtime, bookOnSofa } from './bedtime-art.mjs';
import { steps, start, duration, frameAt, room, targets, camera, roomPoint, hit } from './bedtime-timeline.mjs';

const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const layer = (read = false) => {
  const surface = document.createElement('canvas');
  [surface.width, surface.height] = room;
  return surface.getContext('2d', { willReadFrequently: read });
};
const background = layer(), actor = layer(true), foreground = layer();
let position = 0, playing = false, wide = false, selecting = false, stopAt = duration;
let crop, book, lastTime, previous, request;
const seconds = ms => (ms / 1000).toFixed(1) + 's';
const feedback = message => { $('feedback').textContent = message; };

for (const step of steps) {
  const button = document.createElement('button');
  button.textContent = step.label;
  button.dataset.step = step.id;
  button.onclick = () => seek(start.get(step.id));
  $('steps').append(button);
}
$('position').max = duration;

function draw() {
  const frame = frameAt(position);
  crop = camera(frame, wide);
  const paint = (surface, name) => {
    surface.clearRect(0, 0, ...room);
    drawBedtime(surface, { ...frame, layer: name });
  };
  if (book !== bookOnSofa(frame)) {
    book = bookOnSofa(frame);
    paint(background, 'room');
  }
  paint(actor, 'actor');
  paint(foreground, 'foreground');
  for (const surface of [background, actor, foreground]) {
    ctx.drawImage(surface.canvas, ...crop, 0, 0, ...room);
  }
  // Remove the quilt from the interaction surface without cutting it out of the room.
  actor.save();
  actor.globalCompositeOperation = 'destination-out';
  actor.drawImage(foreground.canvas, 0, 0);
  actor.restore();
  if (selecting) {
    ctx.save();
    ctx.strokeStyle = '#ffdf92';
    ctx.lineWidth = 4;
    ctx.setLineDash([13, 7]);
    for (const { rect } of targets) ctx.strokeRect(...rect);
    ctx.restore();
  }
  $('position').value = position;
  $('clock').value = seconds(position) + ' / ' + seconds(duration);
  $('play').textContent = playing ? '暂停' : position === duration ? '重播' : '播放';
  $('wide').setAttribute('aria-pressed', wide);
  $('close').setAttribute('aria-pressed', !wide);
  $('select').setAttribute('aria-pressed', selecting);
  $('select').textContent = selecting ? '取消选择' : '选择家具';
  $('targets').hidden = !selecting;
  if (previous !== frame.step) {
    previous = frame.step;
    for (const b of $('steps').children) b.setAttribute('aria-current', b.dataset.step === previous);
  }
}

function tick(now) {
  if (!playing) return;
  position = Math.min(stopAt, position + Math.max(0, now - lastTime));
  lastTime = now;
  if (position === stopAt) {
    playing = false;
    feedback(stopAt < duration ? '回应结束，继续阅读。' : '已入睡。');
  }
  draw();
  if (playing) request = requestAnimationFrame(tick);
}

function seek(ms, play = false) {
  cancelAnimationFrame(request);
  selecting = false;
  stopAt = duration;
  position = ms;
  playing = play && !document.hidden;
  lastTime = performance.now();
  draw();
  if (playing) request = requestAnimationFrame(tick);
}

function reply() {
  seek(1400, true);
  stopAt = 3900;
  feedback('模拟回答中，手里的书和阅读姿势保持不变。');
}

function invite(value) {
  if (!selecting) return;
  seek(value === 'nap' ? start.get('close_book') : 0, value === 'nap');
  feedback(value === 'nap' ? '已模拟接受休息邀请，开始合书。' : '已回到沙发阅读。');
}

for (const target of targets) {
  const [left, top, w] = target.rect;
  const button = document.createElement('button');
  button.style.left = (left + w / 2) / room[0] * 100 + '%';
  button.style.top = top / room[1] * 100 + '%';
  button.textContent = target.label;
  button.onclick = () => { invite(target.invite); $('select').focus(); };
  $('targets').append(button);
}

function targetAt(event) {
  const [x, y] = roomPoint(canvas.getBoundingClientRect(), crop, event.clientX, event.clientY);
  return hit(x, y, actor.getImageData(x, y, 1, 1).data[3], selecting);
}
canvas.onpointermove = e => { canvas.style.cursor = targetAt(e) ? 'pointer' : 'default'; };
canvas.onclick = event => {
  const target = targetAt(event);
  if (target === 'actor') {
    if (previous === 'read' && !selecting) reply();
    else feedback('命中 Aqua · ' + steps.find(s => s.id === previous).label);
  } else if (target) invite(target);
  else feedback('未命中角色或可选家具，桌面模式下此处应穿透。');
};
$('reply').onclick = reply;
$('play').onclick = () => seek(position === duration ? 0 : position, !playing);
$('position').oninput = e => seek(Number(e.target.value));
for (const size of ['close', 'wide']) {
  $(size).onclick = () => {
    wide = size === 'wide';
    selecting = false;
    draw();
    feedback('镜头已切换，活动进度保持不变。');
  };
}
$('select').onclick = () => {
  const enable = !selecting;
  seek(position);
  selecting = enable;
  if (enable) wide = true;
  draw();
  feedback(enable ? '点沙发或床发出一次邀请，按 Esc 取消。' : '已退出家具选择。');
};
window.onkeydown = e => {
  if (e.key === 'Escape' && selecting) $('select').click();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) seek(position);
});
draw();
