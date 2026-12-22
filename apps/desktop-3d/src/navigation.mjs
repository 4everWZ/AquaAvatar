// Normalized host coordinates grow down. The shared policy uses Y-up meters.
export const toRoot = ([x, y]) => [x * 2 - 1, 1 - y, 0];
export const toWindow = ([x, y]) => [Math.max(0, Math.min(1, (x + 1) / 2)), Math.max(0, Math.min(1, 1 - y))];

export function createNavigation(engine, locate, report, arrivalTolerance = 0.02) {
  let pending = null;
  let goal = null;
  let arrived = false;
  let revision = 0;
  let last = null;

  async function sync() {
    const token = ++revision;
    goal = null;
    arrived = false;
    await pending;
    if (token !== revision) return;
    const measured = await locate(null);
    if (token !== revision) return;
    last = measured;
    engine.relocate(toRoot(measured));
  }

  function move(point, intent) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
      throw new RangeError('目标超出工作区');
    }
    const spatialTarget = toRoot(point);
    engine.setIntent({ ...intent, spatialTarget });
    revision++;
    goal = spatialTarget;
    arrived = false;
  }

  // At most one native write may be outstanding. No backlog of stale frames.
  function follow(frame) {
    if (!goal || pending) return;
    const token = revision;
    const settled = Math.hypot(...frame.rootPosition.map((n, i) => n - goal[i])) < 0.002
      && (goal[1] > 0 || frame.locomotion === 'ground');
    const next = toWindow(settled ? goal : frame.rootPosition);
    if (!settled && last && Math.hypot(next[0] - last[0], next[1] - last[1]) < 0.0005) return;
    pending = locate(next).then(actual => {
      if (token !== revision) return;
      last = actual;
      const accepted = Math.hypot(next[0] - actual[0], next[1] - actual[1]) <= arrivalTolerance;
      if (settled || !accepted) {
        goal = null;
        arrived = settled && accepted;
        if (!accepted) {
          engine.relocate(toRoot(actual));
          report('窗口位置受限，已停止移动。');
        }
      }
    }).catch(() => {
      if (token !== revision) return;
      goal = null;
      report('窗口移动未确认。');
    }).finally(() => { pending = null; });
    return pending;
  }
  return { sync, move, follow, measured:()=>last&&[...last], arrived: () => arrived, moving: () => goal !== null };
}
