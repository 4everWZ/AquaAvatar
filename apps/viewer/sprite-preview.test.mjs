import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';
import { createSpritePreview } from './sprite-preview.mjs';

function file(name, text = '', folder = 'sprite') {
  const entry = new File([text], name);
  entry.webkitRelativePath = folder + '/' + name;
  return entry;
}

function pack(form, second = 'other.png') {
  const atlas = file => ({ file, width: 2, height: 2, mime: 'image/png' });
  const clip = atlas => ({
    fps: 4, loop: true, facing: 'front', mirrorable: false, faceOverlay: 'none', pivot: [0, 0],
    frames: [{ atlas, rect: [0, 0, 2, 2], offset: [0, 0] }],
  });
  return [file('manifest.json', JSON.stringify({
    apiVersion: 1, format: 'aqua-sprite-pack', profile: 'full', form, defaultClip: 'idle',
    designWidth: 2, designHeight: 2, bounds: [0, 0, 2, 2], padding: 0,
    hitZones: { head: [0, 0, 1, 0.5], body: [0, 0.5, 1, 1] },
    atlases: { body: atlas('body.png'), other: atlas(second) },
    clips: { idle: clip('body'), wave: clip('other') },
  })), file('body.png'), file('other.png')];
}

function fixture() {
  const canvases = new Set();
  const controls = { state: 'healthy', alpha: 255, released: 0 };
  const stage = {
    append(canvas) { canvases.add(canvas); },
    ownerDocument: { createElement: () => ({
      width: 1, height: 1, dataset: {}, setAttribute() {},
      remove() { canvases.delete(this); },
      getContext: () => ({ readPixels(...args) { args.at(-1)[3] = controls.alpha; } }),
    }) },
  };
  const preview = createSpritePreview(stage, {
    check: async url => assert.ok((await fetch(url)).ok),
    async mount(canvas, options) {
      assert.ok(canvases.has(canvas) && 'loading' in canvas.dataset);
      assert.deepEqual(options.plugins, [behaviorPlugin, spritePetPlugin]);
      const { defaultForm, forms } = options.character;
      assert.deepEqual(Object.keys(forms), [defaultForm]);
      const src = options.resolveResource(defaultForm, forms[defaultForm].spritePack.manifest);
      assert.equal((await (await fetch(src)).json()).form, defaultForm);
      assert.equal(options.resolveResource('another', 'body.png'), undefined);
      assert.equal(options.resolveResource(defaultForm, 'unused.png'), undefined);
      options.onFrame({ sprite: { ready: true } });
      return {
        url: options.resolveResource(defaultForm, 'other.png'),
        health: () => [{ state: controls.state }],
        dispose() { controls.released++; },
      };
    },
  });
  return { preview, canvases, controls };
}

test('single-form local packs swap only after drawing and release old URLs', async () => {
  const { preview, canvases, controls } = fixture();
  const q = await preview.load([...pack('q'), file('unused.png')]);
  assert.equal(q.manifest.form, 'q');
  assert.equal(q.manifest.hitZones.tail, undefined);
  assert.ok((await fetch(q.controller.url)).ok);
  const next = await preview.load(pack('mature'));
  assert.equal(preview.current, next);
  assert.equal(next.manifest.form, 'mature');
  assert.equal(canvases.size, 1);
  assert.equal(controls.released, 1);
  await assert.rejects(fetch(q.controller.url));
  preview.dispose();
  assert.equal(canvases.size, 0);
  await assert.rejects(fetch(next.controller.url));
});

test('nested, unsafe or missing lazy files, degraded plugins and blank frames preserve the last preview', async () => {
  const { preview, canvases, controls } = fixture();
  const prior = await preview.load(pack('q'));
  await assert.rejects(preview.load(pack('mature', '../other.png')), /invalid filename/);
  await assert.rejects(preview.load([file('manifest.json', '{}', 'outer/sprite')]), /manifest.json/);
  const broken = pack('mature');
  broken[2] = file('other.png', '', 'sprite/sub');
  await assert.rejects(preview.load(broken), /other.png/);
  controls.state = 'degraded';
  await assert.rejects(preview.load(pack('mature')));
  controls.state = 'healthy';
  controls.alpha = 0;
  await assert.rejects(preview.load(pack('mature')), /待机首帧/);
  assert.equal(preview.current, prior);
  assert.ok((await fetch(prior.controller.url)).ok);
  assert.equal(canvases.size, 1);
  assert.equal(controls.released, 2);
  preview.dispose();
});
