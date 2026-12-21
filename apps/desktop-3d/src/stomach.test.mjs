import test from 'node:test';
import assert from 'node:assert/strict';
import { connectStomach } from './stomach.mjs';

test('native receipts own the list, release and undo are independent', async () => {
  let drop, items, status, stop = false;
  const calls = [];
  const stored = [{ item_id: 'a', file_name: 'one' }];
  const invoke = async (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'stomach_items') return stored;
    if (cmd === 'stomach_ingest') {
      assert.equal(items.length, 1);
      assert.match(status, /等待/);
      if (args.paths.includes('missing')) throw Error();
      stored.push({ item_id: 'b', file_name: 'two' });
      return stored.slice(-1);
    }
    if (cmd === 'stomach_spit_undo') return { fully_restored: false, restored_paths: ['one'], conflict_count: 1 };
    if (cmd === 'stomach_release' && args.itemId === 'a') return stored.shift();
    throw Error();
  };
  const webview = { getCurrentWebview: () => ({
    async onDragDropEvent(cb) { drop = paths => cb({payload: {type:'drop', paths}}); return () => { stop = true; }; }
  }) };
  const client = connectStomach({ core: { invoke }, webview }, list => items = list, text => status = text);
  await client.refresh();
  await drop(['missing']);
  assert.match(status, /未确认/);
  assert.equal(items.length, 1);
  await drop(['two']);
  assert.equal(items.length, 2);
  await client.undo();
  assert.match(status, /冲突/);
  assert.equal(items.length, 2);
  await client.release('a');
  assert.deepEqual(items, [{id:'b', name:'two'}]);
  assert.deepEqual(calls.slice(-2), ['stomach_release','stomach_items']);
  await client.release('missing');
  assert.deepEqual(items, [{id:'b', name:'two'}]);
  client.dispose();
  assert.equal(stop, true);
});
