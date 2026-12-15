import { strict as assert } from 'node:assert';
import test from 'node:test';
import { matureKeys } from '../../characters/dafeiyu/mature-keys.mjs';
import { matureExpressions } from '../../characters/dafeiyu/mature-expressions.mjs';
import { bindMesh, interval } from './mesh.mjs';

const keys = matureKeys.map(key=>({...key,height:key.rows.at(-1)[0]}));
const neutral = { yaw:0, turn:0, time:0, pitch:0, sway:0 };

test('artwork, facial landmarks and topology cover the same ordered views',()=>{
  assert.deepEqual(new Set(keys.map(k=>k.id)),new Set(Object.keys(matureExpressions)));
  for (const [index,key] of keys.entries()) {
    if (index) assert.ok(key.yaw > keys[index-1].yaw);
    for (const [j,row] of key.rows.entries()) {
      assert.equal(row.length,keys[0].rows[0].length);
      if (j) assert.ok(row[0]>key.rows[j-1][0]);
      for (let i=2;i<row.length;i++) assert.ok(row[i]>row[i-1],key.id);
    }
    const {a,b,t}=interval(keys,key.yaw);
    assert.equal((t<.5?a:b).id,key.id);
    assert.equal(matureExpressions[key.id].eyes.length,Math.abs(key.yaw)===1?1:2);
  }
});

test('a held shoulder keeps its plate and coordinates while the head leads',()=>{
  const sample=bindMesh(keys);
  const held=sample(neutral,'torso').data.slice();
  for (const yaw of [-.33,.33]) {
    const frame={...neutral,yaw,sway:5,pitch:.6};
    assert.deepEqual(sample(frame,'torso').data,held);
    assert.notEqual(sample(frame,'base').key,sample(frame,'torso').key);
  }
});

test('all sampled triangles preserve winding during turns, pitch and fringe overshoot',()=>{
  const sample=bindMesh(keys);
  for (let step=-100;step<=100;step++) for(const sign of [-1,1]) {
    const yaw=step/100;
    const turn=Math.min(1,Math.max(-1,yaw-sign*.33));
    for(const part of ['base','torso','fringe']) {
      const {data,indices}=sample({yaw,turn,sway:sign*6,pitch:sign,time:step*.01},part);
      for(let j=0;j<indices.length;j+=3) {
        const a=indices[j]*4,b=indices[j+1]*4,c=indices[j+2]*4;
        const area=(data[b]-data[a])*(data[c+1]-data[a+1])-(data[c]-data[a])*(data[b+1]-data[a+1]);
        if(!(area>0)) assert.fail([part,yaw,sign,j,area].join(' '));
      }
    }
  }
});
