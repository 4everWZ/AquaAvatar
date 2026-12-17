import assert from 'node:assert/strict';
import test from 'node:test';
import { camera, duration, frameAt, hit, roomPoint, start, steps } from './bedtime-timeline.mjs';
import { bookOnSofa } from './bedtime-art.mjs';

test('one actor and book follow the same timeline in both crops', () => {
  assert.equal(frameAt(1750).speaking, true);
  assert.equal(frameAt(1750).step, 'read');
  let x = 0;
  for (let ms = 0; ms <= duration; ms += 50) {
    const frame = frameAt(ms);
    assert.ok(frame.x >= x);
    x = frame.x;
    for (const wide of [true, false]) {
      const crop = camera(frame, wide);
      const [left, top, w, h] = crop;
      const bounds = { left: 12, top: 30, width: w / 2, height: h / 2 };
      const [rx, ry] = roomPoint(bounds, crop, 12 + (x - left) / 2, 30 + (frame.y - top) / 2);
      assert.ok(Math.abs(rx - x) <= 1 && ry === frame.y);
      assert.ok(x > left && x < left + w && ry < top + h);
    }
  }
  assert.equal(bookOnSofa(frameAt(start.get('close_book'))), false);
  assert.equal(bookOnSofa(frameAt(start.get('put_book'))), false);
  assert.equal(bookOnSofa(frameAt(start.get('stand') - 1)), false);
  assert.equal(bookOnSofa(frameAt(start.get('stand'))), true);
  assert.equal(frameAt(duration).step, steps.at(-1).id);
});

test('transparent quilt area passes through until explicitly selecting furniture', () => {
  assert.equal(hit(1250, 610, 0, false), null);
  assert.equal(hit(1250, 610, 0, true), 'nap');
  assert.equal(hit(780, 530, 0, true), 'read');
  assert.equal(hit(780, 530, 245, true), 'actor');
  assert.equal(hit(23, 25, 0, true), null);
});
