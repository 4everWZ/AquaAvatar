import fixture from '../../packages/contracts/bedtime.json' with { type: 'json' };

export const { room, anchors, targets, steps } = fixture;
export const start = new Map();
let total = 0;
for (const step of steps) {
  start.set(step.id, total);
  total += step.durationMs;
}
export const duration = total;

export function frameAt(position) {
  const ms = Math.max(0, Math.min(duration, position));
  const step = steps.findLast(s => ms >= start.get(s.id));
  const progress = (ms - start.get(step.id)) / step.durationMs;
  const travel = step.id === 'walk' ? progress : Number(ms >= start.get('sit_bed'));
  return {
    step: step.id, progress, seconds: ms / 1000, speaking: ms >= 1400 && ms < 3600,
    x: anchors.sofa[0] + (anchors.bed[0] - anchors.sofa[0]) * travel,
    y: anchors.sofa[1] + (anchors.bed[1] - anchors.sofa[1]) * travel,
  };
}

export function camera(frame, wide) {
  if (wide) return [0, 0, ...room];
  const [w, h] = fixture.closeCrop;
  return [Math.min(room[0] - w, Math.max(0, frame.x - w / 2)), frame.y + 56 - h, w, h];
}

export function roomPoint(bounds, crop, clientX, clientY) {
  const [x, y, w, h] = crop;
  return [Math.floor(x + w * (clientX - bounds.left) / bounds.width),
    Math.floor(y + h * (clientY - bounds.top) / bounds.height)];
}

export function hit(x, y, alpha, selecting) {
  if (alpha >= 32) return 'actor';
  if (!selecting) return null;
  return targets.find(({ rect: [left, top, width, height] }) =>
    x >= left && y >= top && x < left + width && y < top + height)?.invite ?? null;
}
