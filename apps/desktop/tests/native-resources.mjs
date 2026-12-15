import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.ceil(sorted.length * fraction) - 1] : null;
}

async function until(predicate, description) {
  const limit = Date.now() + 20000;
  while (Date.now() < limit) {
    if (await predicate()) return;
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

export async function benchmarkResources({ panel, pets, snapshot, profileDir, app, screen, tiers, reuseBoundForms, remove }) {
  const output = join(profileDir, 'desktop-resources.json');
  const details = {
    startedAt: new Date().toISOString(), electron: process.versions.electron, platform: process.platform,
    displayScale: screen.getPrimaryDisplay().scaleFactor, nativeWindowOpacity: 0, offscreenRendering: true,
    frameRateCap: 60, tiers, reuseBoundForms, phases: [], switches: [],
  };
  const save = () => writeFile(output, JSON.stringify(details, null, 2));
  const execute = (win, source) => win.webContents.executeJavaScript(source, true);
  const action = (name, payload) => execute(panel, `window.aquaDesktop.request(${JSON.stringify(name)}, ${JSON.stringify(payload ?? null)})`);
  const renderedForm = (id, form) => until(async () => {
    const current = snapshot().pets.find((pet) => pet.id === id);
    return current?.status === 'ready' && await execute(pets.get(id), 'document.documentElement.dataset.form') === form;
  }, `pet ${id} form ${form}`);

  function memorySample() {
    return {
      at: new Date().toISOString(),
      windows: [...pets].map(([id, win]) => ({ id, visible: win.isVisible(), rendererPid: win.webContents.getOSProcessId() })),
      processes: app.getAppMetrics().map(({ pid, type, creationTime, memory, cpu }) => ({
        pid, type, creationTime, privateKiB: memory.privateBytes ?? null, workingSetKiB: memory.workingSetSize,
        systemCpuPercent: cpu.percentCPUUsage, cpuSeconds: cpu.cumulativeCPUUsage,
      })),
    };
  }

  async function phase(count, name, seconds, { frameProbe = false, touch = false } = {}) {
    const windows = [...pets];
    const view = { count, name, samples: [], frames: [] };
    const paintCounts = windows.map(() => 0);
    const handlers = windows.map(([id, win], index) => {
      const listener = () => { paintCounts[index]++; };
      win.webContents.on('paint', listener);
      return listener;
    });
    if (frameProbe) await Promise.all(windows.map(([, win]) => execute(win, 'window.aquaMeasure.start()')));
    app.getAppMetrics();
    for (let second = 1; second <= seconds; second++) {
      if (touch && second === Math.ceil(seconds / 2)) {
        await Promise.all(windows.map(([, win]) => execute(win, 'window.aquaMeasure.touch()')));
      }
      await wait(1000);
      view.samples.push(memorySample());
    }
    if (frameProbe) {
      view.frames = await Promise.all(windows.map(async ([id, win], index) => {
        const samples = await execute(win, 'window.aquaMeasure.stop()');
        const { width, height } = win.getBounds();
        return { id, width, height, paints: paintCounts[index], draws: samples.render.length, frameP95Ms: percentile(samples.frames, .95),
          cpuRenderP95Ms: percentile(samples.render, .95), touchMs: samples.touch, frameIntervalsMs: samples.frames };
      }));
      if (touch) assert(view.frames.every((record) => record.paints > 4 && record.touchMs.length === 1), `${name} expects active, interactive rendering`);
    }
    windows.forEach(([, win], index) => win.webContents.removeListener('paint', handlers[index]));
    details.phases.push(view);
    await save();
  }

  try {
    assert.equal(pets.size, 0, 'Start with a dedicated profile seeded with zero pets');
    await phase(0, 'empty', 6);
    for (const count of tiers) {
      const ids = [];
      for (let i = 0; i < count; i++) {
        const { id } = await action('add');
        ids.push(id);
        const win = pets.get(id);
        assert.equal(win.getOpacity(), 0);
        assert(!win.isFocused() && win.webContents.isOffscreen());
        await renderedForm(id, i === 0 ? 'q' : 'mature');
      }
      await wait(3000);
      await phase(count, 'shown', 7, { frameProbe: true, touch: true });
      const originalForms = snapshot().pets.map(({ form }) => form);
      for (let step = 0; step < 4; step++) {
        const forms = step % 2 === 0 ? originalForms.map((form) => form === 'q' ? 'mature' : 'q') : originalForms;
        const start = performance.now();
        await Promise.all(ids.map((id, index) => action('form', { id, value: forms[index] })));
        await Promise.all(ids.map((id, index) => renderedForm(id, forms[index])));
        details.switches.push({ count, step, durationMs: performance.now() - start, ...memorySample() });
      }
      await phase(count, 'afterSwitch', 6, { frameProbe: true, touch: true });
      for (const id of ids) await action('visible', { id, value: false });
      assert([...pets.values()].every((win) => !win.isVisible()));
      await phase(count, 'hidden', 8, { frameProbe: true });
      for (const id of ids) await action('visible', { id, value: true });
      await until(() => [...pets.values()].every((win) => win.isVisible()), 'all pet windows to show');
      await wait(1500);
      await phase(count, 'restored', 6, { frameProbe: true, touch: true });
      const windows = [...pets.values()];
      for (const id of ids) assert(await remove(id));
      await until(() => pets.size === 0 && windows.every((win) => win.isDestroyed()), 'all pet windows to close');
      await phase(count, 'released', 9);
    }
    details.ok = true;
    await save();
    app.quit();
  } catch (error) {
    details.ok = false;
    details.error = error.stack;
    await save();
    app.exit(1);
  }
}
