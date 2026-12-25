import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import { createNavigation, toWindow } from './navigation.mjs';

test('desktop follows the physical trajectory and can retarget before landing', async () => {
  const engine = createMotionEngine();
  let xy = [0.07, 1];
  const nav = createNavigation(engine, async p => xy = p ?? xy, assert.fail);
  await nav.sync();
  nav.move([0.93, 0.1], { prompt: 'move' });
  for (let i = 0; i < 120; i++) {
    const before = xy;
    await nav.follow(engine.step(1 / 60));
    assert.ok(Math.abs(before[0] - xy[0]) < 0.02);
  }
  assert.ok(xy[0] > 0.2 && xy[1] < 0.7);
  nav.move([0.02, 1], { prompt: 'move' });
  for (let i = 0; i < 600; i++) await nav.follow(engine.step(1 / 60));
  assert.ok(nav.arrived());
  assert.ok(Math.abs(xy[0] - 0.02) < 1e-6 && xy[1] === 1);
  assert.throws(() => nav.move([0, Number.NaN], { prompt: 'move' }));
});

test('one in-flight write, manual takeover uses the measured position', async () => {
  const engine = createMotionEngine();
  let unblock, writes = 0;
  const nav = createNavigation(engine, async target => {
    if (!target) return [0.75, 0.5];
    writes++;
    await new Promise(resolve => { unblock = resolve; });
    return target;
  }, assert.fail);
  await nav.sync();
  nav.move([0.1, 1], { prompt: 'move' });
  for (let i = 0; i < 50; i++) nav.follow(engine.step(1 / 60));
  assert.equal(writes, 1);
  const stopped = nav.sync();
  unblock();
  await stopped;
  assert.deepEqual(toWindow(engine.getState().frame.rootPosition), [0.75, 0.5]);
  assert.equal(nav.moving(), false);
  assert.equal(nav.arrived(), false);
});

test('placing a window at the floor waits for the edit owner to drain the old route', async () => {
  async function exercise(drainFirst) {
    const engine=createMotionEngine();let actual=[.15,.30],finish;
    const nav=createNavigation(engine,async next=>{
      if(!next)return [...actual];
      await new Promise(resolve=>{finish=resolve;});return actual=[...next];
    },assert.fail);
    await nav.sync();nav.move([.85,.08],{prompt:'move'});
    const oldWrite=nav.follow(engine.step(1/60));assert.equal(typeof finish,'function');
    const edit=nav.sync();
    if(!drainFirst)actual=[.5,1];
    finish();await oldWrite;await edit;
    if(drainFirst)actual=[.5,1];
    await nav.sync(); // Escape reads the real position, never invents a floor.
    return {actual,owner:nav.measured(),y:engine.getState().frame.rootPosition[1]};
  }
  const raced=await exercise(false),settled=await exercise(true);
  assert.ok(raced.actual[1]<.5&&raced.y>.5);assert.deepEqual(raced.actual,raced.owner);
  assert.deepEqual(settled,{actual:[.5,1],owner:[.5,1],y:0});
});

test('denied native movement never acknowledges arrival', async () => {
  const engine = createMotionEngine();
  const notices = [];
  const nav = createNavigation(engine, async () => { throw Error(); }, msg => notices.push(msg));
  nav.move([1, 1], { prompt: 'move' });
  await nav.follow(engine.step(1 / 60));
  assert.equal(notices.length, 1);
  assert.ok(!nav.arrived() && !nav.moving());
});

test('the host supplies its receipt tolerance for measured window drift', async () => {
  const engine = createMotionEngine();
  const notices = [];
  const nav = createNavigation(engine, async ([x, y]) => [x + .01, y], msg => notices.push(msg), .005);
  nav.move([.8, 1], { prompt: 'walk' });
  await nav.follow(engine.step(1 / 60));
  assert.equal(notices.length, 1);
  assert.ok(!nav.arrived() && !nav.moving());
});
