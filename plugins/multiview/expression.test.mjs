import assert from 'node:assert/strict';
import test from 'node:test';
import { paintExpression } from './expression.mjs';
import { matureExpressions } from '../../characters/dafeiyu/mature-expressions.mjs';

test('all seven keys locate independent eyes on the corresponding source sheet', () => {
  for (const [name, panel, count] of [
    ['left', 0, 3], ['front', 1, 3], ['right', 2, 3],
    ['midLeft', 0, 2], ['midRight', 1, 2], ['farLeft', 0, 2], ['farRight', 1, 2],
  ]) {
    const { eyes, mouth: [x, y, w, h] } = matureExpressions[name];
    const width = (count === 3 ? 3061 : 2496) / count;
    assert.equal(eyes.length, name.startsWith('far') ? 1 : 2);
    assert.ok(x > panel * width && x + w < (panel + 1) * width);
    assert.ok(h > 0 && y + h < (count === 3 ? 1312 : 1664));
    let previous = panel * width;
    for (const { columns, iris: [cx, cy] } of eyes) {
      assert.ok(columns[0][0] < cx && cx < columns.at(-1)[0]);
      for (const [u, start, upper, lower, end] of columns) {
        assert.ok(previous < u && u < (panel + 1) * width);
        assert.ok(start <= upper && upper <= lower && lower <= end && end < y);
        previous = u;
      }
      assert.ok(cy < y);
    }
  }
});

test('unmodified expression leaves the original painted face untouched', () => {
  for (const spec of Object.values(matureExpressions)) {
    paintExpression(null, null, spec, { gazeX: 0, gazeY: 0, speech: 1, blink: 0, smile: 1 });
  }
});

// Red and green encode the original X and Y. A feature tracking the pointer
// must sample smaller coordinates when looking right and down.
class CoordinateCanvas {
  getContext() { return this; }
  drawImage(image) { image.reads++; }
  createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; }
  getImageData(x, y, w, h) {
    const image = this.createImageData(w, h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) image.data.set([i, j, 11, 255], 4 * (j * w + i));
    }
    return image;
  }
  putImageData(image) { this.pixels = image.data.slice(); }
}

function installCanvas(t) {
  const previous = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = CoordinateCanvas;
  t.after(() => {
    if (previous) globalThis.OffscreenCanvas = previous;
    else delete globalThis.OffscreenCanvas;
  });
}

test('iris sampling follows both axes without bleeding into the fringe or accumulating drift', t => {
  installCanvas(t);
  const master = { reads: 0 };
  for (const spec of Object.values(matureExpressions)) {
    function read(dir) {
      const centers = [];
      const ctx = { drawImage(canvas, x, y) {
        const { iris: [cx, cy] } = spec.eyes[centers.length];
        const i = 4 * ((cy - y) * canvas.width + cx - x);
        assert.equal(canvas.pixels[3], 0);
        assert.equal(canvas.pixels.at(-1), 0);
        assert.equal(canvas.pixels[i + 3], 255);
        centers.push(canvas.pixels.slice(i, i + 2));
      } };
      paintExpression(ctx, master, spec, { gazeX: dir, gazeY: dir });
      assert.equal(centers.length, spec.eyes.length);
      return centers;
    }
    const negative = read(-1), positive = read(1);
    for (const [i, [x, y]] of positive.entries()) {
      assert.ok(x < negative[i][0] && y < negative[i][1]);
    }
    assert.deepEqual(read(-1), negative);
  }
  assert.equal(master.reads, 12);
});

test('a full blink covers every iris and a closed smile never redraws the open mouth', t => {
  installCanvas(t);
  const master = { reads: 0 };
  for (const spec of Object.values(matureExpressions)) {
    let depth = 0, eyes = 0, lips = 0, originalMouth = 0;
    const ctx = {
      globalAlpha: 1,
      save() { ++depth; }, restore() { --depth; },
      createLinearGradient() { return { addColorStop() {} }; },
      translate() {}, scale() {}, beginPath() {}, closePath() {},
      moveTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, ellipse() {},
      fill() {}, clip() {}, stroke() { ++lips; },
      drawImage(image, x, y) {
        if (image === master) {
          assert.equal(x, spec.mouth[0] - 4);
          assert.equal(y, spec.mouth[1] - 4);
          ++originalMouth;
          return;
        }
        const [cx, cy] = spec.eyes[eyes++].iris;
        const index = 4 * ((cy - y) * image.width + cx - x);
        assert.equal(image.pixels[index], 255);
        assert.equal(image.pixels[index + 3], 255);
      },
    };
    paintExpression(ctx, master, spec, { blink: 1, gazeX: 1, smile: 1, speech: 0 });
    assert.equal(depth, 0);
    assert.equal(eyes, spec.eyes.length);
    assert.equal(originalMouth, 0);
    assert.equal(lips, 1);
    paintExpression(ctx, master, spec, { speech: .5 });
    assert.equal(depth, 0);
    assert.equal(originalMouth, 1);
    assert.equal(lips, 1);
  }
});
