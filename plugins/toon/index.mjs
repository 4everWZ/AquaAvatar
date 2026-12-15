import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { createMotion, needsExpressionFrame } from './motion.mjs';
import { articulateFace } from './face.mjs';
import { createRenderer } from './renderer.mjs';

const rig = {
  domain: 'rig', id: 'toon.skeleton', apiVersion: 1,
  create({ pivots, mesh }) {
    const motion = createMotion(pivots);
    return {
      seek: () => motion.reset(),
      buildFrame({ time, dt, target, speech }) {
        const pose = articulateFace(motion.update(dt, target, time), pivots, speech);
        return [{ order: 0, mesh, pose }];
      },
    };
  },
};

// The rig and the GPU renderer have independent lifetimes. Only the static
// buffer upload needs a GLB. The host can discard those bytes immediately.
export const toon3DRendererPlugin = {
  id: 'toon.webgl2', domain: 'renderer', apiVersion: 1,
  create(canvas, bytes, pivots) {
    const gpu = createRenderer(canvas, bytes, pivots);
    return { draw: ({ pose }) => gpu.draw(pose), dispose: gpu.dispose };
  },
};

export function mountToon(canvas, { bytes, pivots, renderer = toon3DRendererPlugin,
  onFrame, onError, onHealth, onInteraction, input = canvas }) {
  const mesh = renderer.create(canvas, bytes, pivots);
  let disposed = false, failed = false, raf = 0, playing = false;
  let time = 0, last = null, due = 0, activeUntil = 0;
  let target = { x: 0, y: 0 }, speech = 0;
  const session = new PluginSession(new PluginRegistry([rig]), { pivots, mesh }, status => {
    onHealth?.(status);
    if (status.state === 'degraded') failed = true;
  });
  function pause() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    playing = false;
    last = null;
    due = 0;
  }
  function fail(error) {
    if (disposed || failed && !playing) return;
    pause();
    failed = true;
    onError?.(error);
  }
  function lost() { fail(new Error('Lost toon graphics context')); }
  function render(dt) {
    const scale = Math.min(globalThis.devicePixelRatio || 1, 1024 / Math.max(1, input.clientHeight));
    const width = Math.max(1, Math.round(input.clientWidth * scale));
    const height = Math.max(1, Math.round(input.clientHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    time += dt;
    session.render({ time, dt, target, speech }, mesh);
    if (failed) throw new Error(session.health()[0]?.detail || 'Toon rig unavailable');
    onFrame?.({ time });
  }
  function frame(now) {
    if (!playing || disposed) return;
    try {
      // WebView2 can run at 165 Hz or more. Keep the physics clock in seconds
      // and cap the draw rate. A settled stance only needs occasional blinks.
      if (now + .5 < due) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const dt = last == null ? 0 : Math.min(.12, (now - last) / 1000);
      last = now;
      render(dt);
      const period = 1000 / (time < activeUntil || speech > 0 || needsExpressionFrame(time) ? 60 : 15);
      due = due && due + period > now ? due + period : now + period;
      if (playing && !disposed) raf = requestAnimationFrame(frame);
    } catch (error) { fail(error); }
  }
  function touch(event) {
    if (event.isPrimary && event.button === 0) onInteraction?.();
  }
  canvas.addEventListener('webglcontextlost', lost);
  input.addEventListener('pointerup', touch);
  return {
    get playing() { return playing; },
    health: () => session.health(),
    setLookTarget(point) {
      // Coordinates are relative to the pet window, not the full desktop.
      // The window edge is a three-quarter view. Sustained far targets allow a full step-around.
      target = point ? { x: (point.x - .5) * .91, y: (point.y - .18) * 1.7 } : { x: 0, y: 0 };
      activeUntil = time + 3;
      if (last != null && due - last > 20) due = 0;
    },
    setSpeech(value) { speech = value; },
    seek(seconds) {
      if (disposed) return;
      time = seconds;
      last = null;
      session.seek({ time });
      render(0);
    },
    pause,
    resume() {
      if (playing || disposed || failed) return;
      playing = true;
      raf = requestAnimationFrame(frame);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pause();
      canvas.removeEventListener('webglcontextlost', lost);
      input.removeEventListener('pointerup', touch);
      session.dispose();
      mesh.dispose();
    },
  };
}
