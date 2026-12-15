import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

function percentile(samples, fraction) {
  const sorted = samples.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2)) : null;
}

export async function benchmark({ panel, pets, snapshot, profileDir, app, screen, mode }) {
  const warmup = mode === 'full' ? 30000 : 3000;
  const sample = mode === 'full' ? 60000 : 8000;
  const profile = { mode, nativeWindowOpacity: 0, offscreenRendering: true, frameRateCap: 60, windowsCompositing: false, backgroundThrottling: false,
    warmup, sample, roundsPerTier: 3, displayScale: screen.getPrimaryDisplay().scaleFactor, rounds: [] };
  const output = join(profileDir, 'desktop-benchmark.json');
  const save = () => writeFile(output, JSON.stringify(profile, null, 2));
  const exec = (win, source) => win.webContents.executeJavaScript(source, true);
  try {
    for (const count of [1, 2, 4]) {
      while (pets.size < count) {
        await exec(panel, "window.aquaDesktop.request('add')");
      }
      const deadline = Date.now() + 20000;
      while (snapshot().pets.some(({ status }) => status !== 'ready') && Date.now() < deadline) await wait(100);
      assert(snapshot().pets.every(({ status }) => status === 'ready'));
      const windows = Array.from(pets.values());
      for (const win of windows) {
        assert.equal(win.getOpacity(), 0);
        assert(!win.isFocused());
        assert(win.webContents.isOffscreen());
      }
      for (let round = 1; round <= profile.roundsPerTier; round++) {
        await wait(warmup);
        const paintCounts = windows.map(() => 0);
        const handlers = windows.map((win, index) => {
          const listener = () => { paintCounts[index]++; };
          win.webContents.on('paint', listener);
          return listener;
        });
        await Promise.all(windows.map((win) => exec(win, 'window.aquaMeasure.start()')));
        await wait(sample / 2);
        await Promise.all(windows.map((win) => exec(win, 'window.aquaMeasure.touch()')));
        await wait(sample / 2);
        const result = await Promise.all(windows.map(async (win, index) => {
          const measure = await exec(win, 'window.aquaMeasure.stop()');
          win.webContents.removeListener('paint', handlers[index]);
          const { width, height } = win.getBounds();
          assert(measure.frames.length > 4);
          assert(paintCounts[index] > 4);
          assert.equal(measure.touch.length, 1, 'The posed sprite must react to a pointer event');
          return { form: snapshot().pets[index].form, width, height, frames: measure.frames.length,
            paints: paintCounts[index],
            cpuRenderP95Ms: percentile(measure.render, .95), frameP95Ms: percentile(measure.frames, .95),
            touchesAccepted: measure.touch.length, pointerToDrawMs: percentile(measure.touch, .95),
            frameIntervalsMs: measure.frames };
        }));
        profile.rounds.push({ count, round, result });
        await save();
      }
    }
    profile.ok = true;
    await save();
    app.quit();
  } catch (error) {
    profile.ok = false;
    profile.error = error.message;
    await save();
    app.exit(1);
  }
}
