import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeImage } from 'electron';
import { verifyStudioObservation } from './native-studio.mjs';

async function eventually(label, predicate) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(60);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function verify({ panel, pets, snapshot, profileDir, app, screen, suspend, resume, portable, interceptRequests }) {
  const output = join(profileDir, 'desktop-verify.json');
  const completed = [];
  let exit = 0;
  const script = (win, source) => win.webContents.executeJavaScript(source, true);
  const click = (selector) => script(panel, `document.querySelector(${JSON.stringify(selector)}).click()`);
  const command = (name, payload) => script(panel, `window.aquaDesktop.request(${JSON.stringify(name)}, ${JSON.stringify(payload)})`);
  const playback = (id) => script(pets.get(id), 'window.aquaMeasure?.playback()');
  const expectForm = (id, form) => eventually(`${id} to render ${form}`, async () =>
    snapshot().pets.some((pet) => pet.id === id && pet.status === 'ready') &&
      await script(pets.get(id), `document.documentElement.dataset.form === ${JSON.stringify(form)}`));
  try {
    await eventually('settings have loaded', () => script(panel, `Boolean(document.querySelector('.pet-item'))`).catch(() => false));
    assert.equal(await script(panel, `typeof process`), 'undefined');
    assert.equal(await script(panel, `window.aquaDesktop.request('unsupported')`).then(({ ok }) => ok), false);
    assert.equal(await script(panel, `fetch('http://127.0.0.1:1/').then(() => false, () => true)`), true);
    const firstId = snapshot().pets[0].id;
    const forged = await script(panel, `window.aquaDesktop.request('companion', { id: ${firstId}, action: 'share-desktop', state: 'active' })`);
    assert.deepEqual(forged, { ok: false, message: '只能分享当前实例的桌面状态。' });
    await expectForm(firstId, 'q');
    completed.push('Native Windows host loads the offline shared renderer and isolates Node/remote navigation');

    const waitForFirstError = () => eventually('first pet reports missing artwork', () => snapshot().pets[0].status === 'error');
    let missingLayerRequests = 0;
    interceptRequests((request) => {
      if (request.method !== 'GET' || request.url !== 'aqua://app/rig-assets/mature/png/01.png') return;
      missingLayerRequests++;
      return new Response(null, { status: 404 });
    });
    await click('[name="form"][value="mature"]');
    await waitForFirstError();
    assert.deepEqual(await playback(firstId).then(({ form, playing }) => ({ form, playing })), { form: 'q', playing: false });
    const failedSwitchRequests = missingLayerRequests;
    assert(failedSwitchRequests > 0);
    await command('muted', { id: firstId, value: true });
    await command('muted', { id: firstId, value: false });
    await delay(350);
    assert.equal(missingLayerRequests, failedSwitchRequests);
    await click('[name="form"][value="q"]');
    await expectForm(firstId, 'q');
    assert((await playback(firstId)).playing);

    await click('[name="form"][value="mature"]');
    await waitForFirstError();
    const requestsBeforeReload = missingLayerRequests;
    await command('retry', { id: firstId });
    await eventually('reloaded renderer fails once', () => missingLayerRequests > requestsBeforeReload && snapshot().pets[0].status === 'error');
    assert.deepEqual(await playback(firstId), { form: null, playing: false, time: 0 });
    const failedStartupRequests = missingLayerRequests;
    await command('muted', { id: firstId, value: true });
    await command('muted', { id: firstId, value: false });
    await delay(350);
    assert.equal(missingLayerRequests, failedStartupRequests);
    interceptRequests();
    await click('#retry');
    await expectForm(firstId, 'mature');
    completed.push('A failed switch and startup stop requesting the missing layer and recover on a target change or explicit retry');

    if (portable) {
      let requests = 0;
      interceptRequests((request) => {
        if (request.method === 'GET' && /^aqua:\/\/app\/rig-assets\/(q|mature)\/png\/0[1-6]\.png$/.test(request.url)) requests++;
      });
      await click('[name="form"][value="q"]');
      await expectForm(firstId, 'q');
      assert.equal(requests, 6, 'The first switch reads the six fixed layers');
      for (const form of ['mature', 'q', 'mature']) {
        await click(`[name="form"][value="${form}"]`);
        await expectForm(firstId, form);
        assert.equal(requests, 6, `Rapidly switching to ${form} reuses its bound scene`);
      }
      interceptRequests();
      completed.push('Rapid two-way switching in the packaged host reuses bound scenes without reading artwork again');
    }

    await click('#add');
    await eventually('second pet to be added', () => snapshot().pets.length === 2);
    const secondId = snapshot().pets[1].id;
    await click(`[data-id="${secondId}"]`);
    await click('[name="form"][value="q"]');
    await expectForm(secondId, 'q');
    await expectForm(firstId, 'mature');
    assert.notDeepEqual(pets.get(firstId).getNativeWindowHandle(), pets.get(secondId).getNativeWindowHandle());
    for (const win of pets.values()) {
      assert(win.isVisible());
      assert(!win.isFocused() && !win.webContents.isOffscreen());
      assert.equal(win.getOpacity(), 0);
    }
    completed.push('Two separate native windows remain in independently switched forms');

    await script(panel, `(() => { const input = document.querySelector('#scale'); input.value = '130'; input.dispatchEvent(new Event('change')); })()`);
    await eventually('native scale', () => Math.abs(pets.get(secondId).getBounds().width - Math.min(416, screen.getPrimaryDisplay().workArea.width)) <= 2);
    assert.equal(snapshot().pets[0].scale, 100);
    await click('#visibility');
    await eventually('selected pet hidden', () => !snapshot().pets[1].visible && !pets.get(secondId).isVisible());
    await eventually('hidden pet paused', async () => (await playback(secondId))?.playing === false);
    const hidden = await playback(secondId);
    await command('form', { id: secondId, value: 'mature' });
    await command('muted', { id: secondId, value: true });
    await command('react', { id: secondId });
    await delay(250);
    assert.deepEqual(await playback(secondId), hidden);
    assert.equal(snapshot().pets[1].form, 'mature');
    assert(snapshot().pets[1].muted);
    await command('form', { id: secondId, value: 'q' });
    assert.equal(snapshot().pets[1].status, 'loading');
    assert.deepEqual(await playback(secondId), hidden);
    await command('visible', { id: secondId, value: true });
    await expectForm(secondId, 'q');
    await eventually('native double-switch window shown', () => pets.get(secondId).isVisible());
    assert((await playback(secondId)).playing);
    await command('visible', { id: secondId, value: false });
    await command('form', { id: secondId, value: 'mature' });
    await command('retry', { id: secondId });
    await eventually('hidden renderer shell', async () => Boolean(await playback(secondId)));
    assert.deepEqual(await playback(secondId), { form: null, playing: false, time: 0 });
    await click('#pass-through');
    await eventually('pass-through on', () => snapshot().passThrough);
    await script(pets.get(firstId), `document.body.classList.contains('pass-through')`).then(assert.ok);
    await click('#overlay');
    await eventually('native topmost cleared', () => !pets.get(firstId).isAlwaysOnTop() && !pets.get(secondId).isAlwaysOnTop());
    await click('#restore');
    await eventually('both pets restored', () => snapshot().pets.every(({ visible }) => visible) && !snapshot().passThrough);
    await expectForm(secondId, 'mature');
    assert(pets.get(secondId).isVisible() && (await playback(secondId)).playing);
    await command('form', { id: secondId, value: 'q' });
    await command('muted', { id: secondId, value: false });
    await expectForm(secondId, 'q');
    await click('#overlay');
    await eventually('native topmost restored', () => pets.get(firstId).isAlwaysOnTop() && pets.get(secondId).isAlwaysOnTop());
    suspend();
    await eventually('suspended pets paused', async () => !(await playback(firstId))?.playing && !(await playback(secondId))?.playing);
    assert([...pets.values()].every((win) => !win.isVisible()));
    resume();
    await eventually('resumed pets playing', async () => (await playback(firstId))?.playing && (await playback(secondId))?.playing);
    assert([...pets.values()].every((win) => win.isVisible()));
    assert.equal(snapshot().passThrough, false);
    assert(snapshot().pets.every(({ visible }) => visible));
    const saved = JSON.parse(await readFile(join(profileDir, 'desktop-v1.json'), 'utf8'));
    assert.deepEqual(saved.pets.map(({ form, scale, visible }) => [form, scale, visible]), [['mature', 100, true], ['q', 130, true]]);
    completed.push('Settings and native geometry/topmost stay consistent with persisted forms, scale and visibility');

    if (portable) {
      await eventually('local form portraits', () => script(panel,
        `Array.from(document.querySelectorAll('.form-mark img')).filter((image) => image.naturalWidth === 128).length === 2`));
      completed.push('Installed settings uses the two bundled 128px character portraits');
    }

    await script(panel, 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
    const capture = await panel.capturePage(undefined, { stayHidden: true });
    assert(!capture.isEmpty());
    await writeFile(join(profileDir, 'desktop-settings.png'), capture.toPNG());
    for (const [id, form] of [[firstId, 'mature'], [secondId, 'q']]) {
      const data = await script(pets.get(id), 'window.aquaMeasure.capture()');
      const image = nativeImage.createFromDataURL(data);
      assert(!image.isEmpty());
      const bitmap = image.toBitmap();
      let clear = 0;
      let colored = 0;
      for (let alpha = 3; alpha < bitmap.length; alpha += 4) {
        if (bitmap[alpha] === 0) clear++;
        if (bitmap[alpha] > 128) colored++;
      }
      assert(clear > 100 && colored > 100, `Expected transparent and rendered pixels for ${form}`);
      await writeFile(join(profileDir, `desktop-${form}.png`), image.toPNG());
    }
    completed.push('Captured settings and verified opaque art with transparent background in both actual Electron WebGL frames');

    const companion = await script(panel, `window.aquaDesktop.request('companion', { id: ${firstId}, action: 'get' })`);
    if (companion.available) {
      await click(`[data-id="${firstId}"]`);
      await click('#tab-companion');
      await eventually('companion settings', () => script(panel, `!document.querySelector('#connection').inert`));
      assert.deepEqual(companion.permissions, { sensing: false, sending: false, memory: false });
      assert.equal(companion.mode, 'local');
      await script(panel, `(() => { const message = document.querySelector('#message'); message.value = '你好'; message.dispatchEvent(new Event('input')); document.querySelector('#chat').requestSubmit(); })()`);
      await eventually('local reply', () => script(panel, `document.querySelectorAll('#messages .message').length === 2`));
      await script(panel, 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
      const companionCapture = await panel.capturePage(undefined, { stayHidden: true });
      if (!companionCapture.isEmpty()) await writeFile(join(profileDir, 'desktop-companion.png'), companionCapture.toPNG());
      await click(`[data-id="${secondId}"]`);
      await eventually('isolated conversation', () => script(panel, `!document.querySelector('#connection').inert && !document.querySelector('#messages .message')`));
      completed.push('Local chat responds with all grants off and a sibling Avatar has an independent conversation');
    }
    await verifyStudioObservation();
    completed.push('A native isolated Studio session submits one reviewed state with its owner cookie and aborts on denial or revoked grants');
  } catch (error) {
    exit = 1;
    completed.push(error.stack);
    for (const [id, pet] of pets) {
      const renderer = await script(pet, `({ path: location.pathname, loaded: document.readyState,
        form: document.documentElement.dataset.form, prompt: document.querySelector('#load-error')?.hidden,
        preload: typeof window.aquaDesktop, canvas: document.querySelector('#pet')?.width,
        resources: performance.getEntriesByType('resource').map(({name,responseStatus}) => [new URL(name).pathname, responseStatus]) })`).catch(() => ({}));
      const getState = await script(pet, `window.aquaDesktop.request('get')`).catch(() => ({}));
      renderer.getState = getState;
      completed.push({ id, status: snapshot().pets.find((item) => item.id === id)?.status, bounds: pet.getBounds(), renderer });
    }
  }
  await writeFile(output, JSON.stringify({ ok: exit === 0, completed }, null, 2));
  if (exit) app.exit(exit);
  else app.quit();
}
