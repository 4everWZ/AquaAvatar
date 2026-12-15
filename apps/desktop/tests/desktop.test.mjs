import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { locateBundleRequest } from '../src/bundle.mjs';
import { makeBounds, newPet, normalize, readState, saveState } from '../src/state.mjs';
import { makeSpeechQueue } from '../src/speech.mjs';
import { studioBase, studioNavigation, studioResource } from '../src/studio-url.mjs';

function work(t) {
  const root = fileURLToPath(new URL('../../../tmp/', import.meta.url));
  mkdirSync(root, { recursive: true });
  const area = mkdtempSync(join(root, 'desktop-test-'));
  t.after(() => rmSync(area, { recursive: true, force: true }));
  return area;
}

test('desktop state preserves independently selected forms, visibility, scale and monitor positions', (t) => {
  const file = join(work(t), 'settings.json');
  const state = normalize({ version: 1, speech: true, passThrough: true, nextId: 9, pets: [
    { ...newPet(1, 'mature'), scale: 155, position: { x: -280, y: 44 } },
    { ...newPet(2), visible: false, scale: 68, muted: true },
    { ...newPet(2, 'mature') },
  ] });
  saveState(file, state);
  assert.deepEqual(readState(file).state, { version: 1, nextId: 9, overlay: true, speech: true, pets: [
    { ...newPet(1, 'mature'), scale: 155, position: { x: -280, y: 44 } },
    { ...newPet(2), visible: false, scale: 70, muted: true },
  ] });
  writeFileSync(file, '{ truncated');
  assert.match(readState(file).warning, /无法读取/);
  assert.equal(readState(file).state.pets.length, 1);
});

test('restored bounds remain inside the display work area at small scale and on negative coordinates', () => {
  const area = { x: -640, y: 0, width: 640, height: 480 };
  const large = makeBounds({ ...newPet(1), scale: 160, position: { x: 999999, y: -100 } }, area);
  assert.deepEqual(large, { x: -512, y: 0, width: 512, height: 480 });
  assert.deepEqual(makeBounds(newPet(1), area), { x: -344, y: 36, width: 320, height: 420 });
});

test('speech serializes distinct pets and ignores late completion from a canceled utterance', () => {
  const actions = [];
  const queue = makeSpeechQueue({ start: ({ id }) => actions.push(['start', id]), stop: ({ id }) => actions.push(['stop', id]), onChange() {} });
  queue.add(1, 'First');
  queue.add(2, 'Second');
  queue.add(1, 'Third');
  assert.equal(queue.current(), 1);
  queue.clear(1);
  assert.equal(queue.current(), 1);
  assert.equal(queue.finish(1, 1), true);
  assert.equal(queue.current(), 2);
  assert.equal(queue.finish(1, 1), false);
  assert.equal(queue.finish(2, 2), true);
  assert.equal(queue.current(), null);
  assert.deepEqual(actions, [['start', 1], ['stop', 1], ['start', 2]]);
});

test('only renderer pages, public engine modules and numbered rig layers are served', (t) => {
  const root = work(t);
  const renderer = join(root, 'renderer');
  const art = join(root, 'art');
  mkdirSync(renderer, { recursive: true });
  mkdirSync(join(art, 'q', 'png'), { recursive: true });
  writeFileSync(join(renderer, 'pet.html'), '<canvas></canvas>');
  writeFileSync(join(art, 'q', 'png', '01.png'), 'fixture');
  writeFileSync(join(art, 'q', 'png', 'request.json'), '{}');
  writeFileSync(join(root, 'private.json'), '{}');
  const check = (suffix) => locateBundleRequest(`aqua://app/${suffix}`, { renderer, project: root, art });
  assert.equal(check('pet.html').mime, 'text/html; charset=utf-8');
  assert.equal(check('rig-assets/q/png/01.png').mime, 'image/png');
  assert.equal(check('rig-assets/q/png/request.json'), undefined);
  assert.equal(check('../private.json'), undefined);
  assert.equal(check('rig-assets/q/png/%2e%2e%5cprivate.json'), undefined);
});

test('Studio only navigates within the exact mount and matches equivalent same-origin resources', () => {
  const base = studioBase('http://localhost:8000/aqua');
  assert.equal(base.href, 'http://localhost:8000/aqua/');
  assert.equal(studioNavigation(base, 'http://localhost:8000/aqua/chat'), true);
  assert.equal(studioNavigation(base, 'http://localhost:8000/aquarium'), false);
  assert.equal(studioNavigation(base, 'http://localhost:8000/aqua/%2f../other'), false);
  assert.equal(studioResource(base, 'blob:http://localhost:8000/aqua/video'), true);
  assert.equal(studioResource(base, 'ws://localhost:8000/events'), true);
  assert.equal(studioResource(base, 'wss://elsewhere.invalid/events'), false);
  for (const url of ['https://user:pass@example.com', 'http://example.com/studio', 'https://example.com/?token=abc', 'https://example.com/#key']) {
    assert.throws(() => studioBase(url));
  }
});
