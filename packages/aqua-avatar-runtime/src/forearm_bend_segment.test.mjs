import test from 'node:test';
import assert from 'node:assert/strict';
import {isForearmUnfoldSegment, interpolateForearmBend as bend} from './forearm_bend_segment.mjs';
import {dot, unit, add, multiply, subtract, mix} from './pose_math.mjs';

const rad = d => d*Math.PI/180, len = v => Math.hypot(...v), near = (a,b,eps=1e-10) => {
  assert.ok(Math.abs(a-b)<=eps, `${a} != ${b}`);
};
const nearVec = (a,b,eps=1e-10) => near(len(subtract(a,b)),0,eps);
const from = {u:[1,0,0],v:unit([.4,.9,.15])};
const to = {u:unit([.15,.8,-.14]),v:unit([-.4,.16,.85])};
const limits = {upperLength:.237470585,lowerLength:.2353717,maxReachFraction:.995,
  foldClearance:.005,maxBendRadians:rad(125)};
const params = {from,to,...limits};
const wrist = r => add(multiply(r.u,limits.upperLength),multiply(r.v,limits.lowerLength));

test('only the measured unfold and inverse transition select transported bend', () => {
  const phases=['start','unfold-outside','lift-outside','turn-above','draw-in-over-rail','lower','hold'];
  for (const a of phases) for (const b of phases) {
    assert.equal(isForearmUnfoldSegment(a,b),
      a!==b && [a,b].includes('start') && [a,b].includes('unfold-outside'));
  }
});

test('exact boundaries, preserved segment lengths, continuous reachable forward and reverse', () => {
  const a=bend({...params,t:0}), b=bend({...params,t:1});
  nearVec(a.u,from.u); nearVec(a.v,from.v); nearVec(b.u,to.u); nearVec(b.v,to.v);
  const f=[],r=[]; let state=null;
  for(let i=0;i<=120;i++){
    const result=bend({...params,t:i/120,previousPlaneAngle:state});
    assert.ok(result);
    state=result.planeAngle;
    const elbow=multiply(result.u,limits.upperLength), hand=wrist(result);
    near(len(elbow),limits.upperLength); near(len(subtract(hand,elbow)),limits.lowerLength);
    assert.ok(len(hand)<.999*(limits.upperLength+limits.lowerLength));
    near(Math.acos(dot(result.u,result.v)),result.theta);
    if(f.length)assert.ok(len(subtract(hand,wrist(f.at(-1))))<.02);
    f.push(result);
  }
  state=null;
  for(let i=0;i<=120;i++){
    const result=bend({...params,from:to,to:from,t:i/120,previousPlaneAngle:state});
    assert.ok(result);state=result.planeAngle;r.push(result);
  }
  for(let i=0;i<=120;i++){nearVec(f[i].u,r[120-i].u);nearVec(f[i].v,r[120-i].v);}
});

test('through-straight independent-vector counterfactual retains bent reserve', () => {
  const p={...params,from:{u:[1,0,0],v:unit([.7,.7,0])},to:{u:[1,0,0],v:unit([.7,-.7,.01])}};
  const old=unit(mix(p.from.v,p.to.v,.5));
  const oldReach=len(add(multiply(p.from.u,limits.upperLength),multiply(old,limits.lowerLength)));
  const now=bend({...p,t:.5});
  assert.ok(oldReach>.999*(limits.upperLength+limits.lowerLength));
  assert.ok(now); assert.ok(now.theta>rad(40));
  assert.ok(len(wrist(now))<oldReach-.02);
});

test('continuous plane unwrap keeps neighboring interior results near a changing branch cut', () => {
  const polar = a => [Math.cos(rad(60)),Math.sin(rad(60))*Math.cos(rad(a)),Math.sin(rad(60))*Math.sin(rad(a))];
  const A={u:[1,0,0],v:polar(0)}, B={u:[1,0,0],v:polar(179.9)}, C={u:[1,0,0],v:polar(-179.9)};
  const x=bend({...params,from:A,to:B,t:.5});
  const y=bend({...params,from:A,to:C,t:.5,previousPlaneAngle:x.planeAngle});
  assert.ok(x&&y);
  assert.ok(y.planeAngle>x.planeAngle);
  assert.ok(len(subtract(x.v,y.v))<.002);
  near(x.theta,y.theta);
});

test('reject ambiguous upper transport, opposite bend plane, superextension and invalid input atomically', () => {
  const tests=[
    {...params,to:{u:[-1,0,0],v:[0,1,0]}},
    {...params,from:{u:[1,0,0],v:[0,1,0]},to:{u:[1,0,0],v:[0,-1,0]}},
    {...params,from:{u:[1,0,0],v:[1,.01,0]}},
    {...params,to:{u:[1,0,0],v:[-.99,.02,0]}},
    {...params,to:{u:[0,0,0],v:[0,1,0]}},
    {...params,maxReachFraction:.999}, {...params,foldClearance:1},
    {...params,upperLength:NaN}, {...params,previousPlaneAngle:Infinity},
    {...params,t:-.1}, {...params,t:1.1}, {...params,t:NaN},
  ];
  for (const p of tests) assert.equal(bend({t:.5,...p}),null);
  const state={angle:.1};
  assert.equal(bend({...params,to:{u:[-1,0,0],v:[0,1,0]},t:.5,previousPlaneAngle:state.angle}),null);
  assert.equal(state.angle,.1);
});
