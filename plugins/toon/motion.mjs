// Absolute transforms in the model's rest frame. Z is up, -Y is forward.
// Apply X, Y, Z in that order to (vertex - restPivot), then add the moved pivot.
const { abs, atan2, cos, hypot, max, min, PI, sin, sqrt } = Math;
const clamp = (x, lo = -1, hi = 1) => max(lo, min(x, hi));
const mix = (a, b, t) => a + (b - a) * t;
function smooth(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}
const plus = (a, b) => a.map((x, i) => x + b[i]);
const minus = (a, b) => a.map((x, i) => x - b[i]);
const scale = (a, s) => a.map(x => x * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
const unit = a => scale(a, 1 / hypot(...a));

function yaw([x, y, z], a) {
  return [x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), z];
}

export function rotate([x, y, z], [rx, ry, rz]) {
  const y1 = y * cos(rx) - z * sin(rx);
  const z1 = y * sin(rx) + z * cos(rx);
  return yaw([x * cos(ry) + z1 * sin(ry), y1, z1 * cos(ry) - x * sin(ry)], rz);
}

// Aim a rest segment at its IK endpoint while retaining the requested twist.
function aim([x, y, z], delta, twist) {
  const [tx, ty, tz] = yaw(delta, -twist);
  const rx = Math.asin(clamp(ty / hypot(y, z))) - atan2(y, -z);
  const ry = atan2(x, -y * sin(rx) - z * cos(rx)) - atan2(tx, -tz);
  return [rx, ry, twist];
}

const spring = () => ({ value: 0, rate: 0 });

function advance(s, target, dt, frequency, speed, damping = 1) {
  const acceleration = frequency * (frequency * (target - s.value) - 2 * damping * s.rate);
  s.rate = clamp(s.rate + acceleration * dt, -speed, speed);
  s.value += s.rate * dt;
  return s.value;
}

// Ignore a glance that ends before fixation. Do not replay it a few frames later.
function attention() {
  let direction = 0, held = 0;
  return (value, dt) => {
    const side = abs(value) < .025 ? 0 : Math.sign(value);
    held = side === direction ? held + dt : dt;
    direction = side;
    return held;
  };
}

const sides = ['L', 'R'];
const opposite = side => side === 'L' ? 'R' : 'L';
const sign = side => side === 'L' ? -1 : 1;
const stance = () => ({ L: 0, R: 0, swing: null, lift: 0 });

// A contact transform is immutable until that same foot lifts again. Limit the
// separation of landings, not the stride from takeoff to landing (~two steps).
function step(feet, goal, dt) {
  if (!feet.swing) {
    const dl = abs(goal - feet.L), dr = abs(goal - feet.R);
    const exact = abs(goal) < .001 || abs(goal) > PI - .001;
    const tolerance = exact || abs(feet.L - feet.R) > .08 ? .003 : .22;
    if (max(dl, dr) < tolerance) return;
    const side = dl === dr ? (goal > feet.L ? 'R' : 'L') : dl > dr ? 'L' : 'R';
    const plant = feet[opposite(side)];
    const end = clamp(goal, plant - .55, plant + .55);
    const distance = abs(end - feet[side]);
    feet.swing = { side, start: feet[side], end, elapsed: 0, duration: .142 + .083 * distance };
  }
  const swing = feet.swing;
  swing.elapsed += dt;
  const t = min(1, swing.elapsed / swing.duration);
  feet[swing.side] = mix(swing.start, swing.end, smooth(t));
  feet.lift = sin(PI * t) ** 2 * min(1, abs(swing.end - swing.start) / .58);
  if (t === 1) {
    feet[swing.side] = swing.end;
    feet.swing = null;
    feet.lift = 0;
  }
}

function lowerBody(pivots, feet, pelvis, place) {
  const anchors = {};
  const shift = feet.swing ? -sign(feet.swing.side) * feet.lift : 0;
  const root = yaw([.074 * shift, 0, -.012 * feet.lift], pelvis);
  for (const side of sides) {
    const hip = pivots['thigh' + side], knee = pivots['shin' + side], ankle = pivots['foot' + side];
    const lift = side === feet.swing?.side ? feet.lift : 0;
    const contact = yaw(plus(ankle, [sign(side) * .052 * lift, 0, .126 * lift]), feet[side]);
    const upper = minus(knee, hip), lower = minus(ankle, knee);
    const length = hypot(...minus(ankle, hip));
    const [dx, dy] = minus(plus(root, yaw(hip, pelvis)), contact);
    // Both heels can stay planted even at maximum stride. Lower the hip before
    // solving either knee, so neither chain is pulled past full extension.
    const limit = sqrt(max(0, length * length - dx * dx - dy * dy)) + contact[2] - hip[2];
    root[2] = min(root[2], limit);
    anchors[side] = { hip, upper, lower, contact };
  }
  place('pelvis', plus(pivots.pelvis, root), [0, 0, pelvis]);
  for (const side of sides) {
    const { hip, upper, lower, contact } = anchors[side];
    const start = plus(yaw(hip, pelvis), root);
    const vector = minus(contact, start), length = hypot(...vector);
    const axis = unit(vector);
    const along = (dot(upper, upper) - dot(lower, lower) + length * length) / (2 * length);
    // Keep the lateral offset of the knee. Bending a nearly straight leg
    // along its rest pole alone would drive the knees into each other.
    const bend = sqrt(max(0, dot(upper, upper) - along * along - upper[0] ** 2));
    const twist = mix(pelvis, feet[side], .45);
    const forward = unit(cross(axis, yaw([1, 0, 0], twist)));
    const offset = plus(scale(cross(forward, axis), upper[0]), scale(forward, bend));
    const joint = plus(start, plus(scale(axis, along), offset));
    place('thigh' + side, start, aim(upper, minus(joint, start), twist));
    place('shin' + side, joint, aim(lower, minus(contact, joint), mix(twist, feet[side], .5)));
    place('foot' + side, contact, [0, 0, feet[side]]);
  }
  return shift;
}

const tail = ['tail0', 'tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'fluke'];
const flexibility = [0, .35, .7, 1, 1, .86, .48];

// Inertia propagates from the root to the fin. Bound local torsion, including
// after a sudden reversal, so a delayed tip never wraps around the legs.
function lagTail(chain, pelvis, dt) {
  chain[0].value = pelvis;
  for (let i = 1; i < chain.length; ++i) {
    const parent = chain[i - 1].value;
    const s = chain[i], limit = .016 + i * .004;
    const a = advance(s, parent, dt, 41 - i * 2, 6, .81);
    s.value = clamp(a, parent - limit, parent + limit);
  }
}

function solveTail(pivots, chain, place, attach, bones) {
  const root = attach('pelvis', 'tail0');
  const finAngle = chain.at(-1).value;
  const segments = flexibility.map((weight, i) => {
    const delta = minus(pivots[tail[i + 1]], pivots[tail[i]]);
    const roll = weight * (chain[i].value - chain[0].value) * .63;
    const angle = chain[i].value;
    return {
      delta, weight, roll, angle,
      vertical: cos(roll), rearX: sin(roll) * sin(angle - finAngle), rearY: cos(angle - finAngle),
    };
  });
  // Solve the chain pitch for the ground plane rather than snapping the fin
  // separately. Raising the fluke during a turn also clears the back heel.
  const lift = abs(finAngle - chain[0].value) * .21;
  const height = pivots.fluke[2] + lift;
  // In the fin's local frame the forward rim is .708 ahead of the pivot.
  // Bound the rear corners of each out-turned heel, even on a reversal.
  const clearance = max(...sides.map(side => {
    const name = 'foot' + side;
    const angle = bones[name][5] + sign(side) * PI / 15 - finAngle;
    const ankle = minus(plus(pivots[name], bones[name]), root);
    return yaw(ankle, -finAngle)[1] + .145 * cos(angle) + .108 * abs(sin(angle)) + .72;
  }));
  let lo = 0, hi = .4;
  for (let pass = 0; pass < 20; pass++) {
    const pitch = (lo + hi) * .5;
    let z = root[2], rear = 0;
    for (const { delta, weight, vertical, rearX, rearY } of segments) {
      const x = pitch * weight;
      const s = sin(x), c = cos(x);
      const rotatedZ = delta[1] * s + delta[2] * c;
      z += rotatedZ * vertical;
      rear += rotatedZ * rearX + (delta[1] * c - delta[2] * s) * rearY;
    }
    if (z >= height && rear >= clearance) hi = pitch;
    else lo = pitch;
  }
  let pivot = root;
  for (const [i, { delta, weight, roll, angle }] of segments.entries()) {
    const rotation = [hi * weight, roll, angle];
    place(tail[i], pivot, rotation);
    pivot = plus(pivot, rotate(delta, rotation));
  }
  place('fluke', pivot, [0, 0, finAngle]);
}

const blinkPhase = time => time % 4.67 - 2.55;

export function needsExpressionFrame(time) {
  const phase = blinkPhase(time);
  return phase > -.09 && phase < .21;
}

function blinkAt(time) {
  const elapsed = blinkPhase(time);
  return smooth(elapsed / .071) * (1 - smooth((elapsed - .088) / .113));
}

export function createMotion(pivots) {
  let feet, chain, horizontal, vertical, head, chest, pelvis, hair, pitch, eyeX, eyeY;
  let target, nod;

  function reset() {
    feet = stance();
    chain = tail.map(spring);
    horizontal = attention();
    vertical = attention();
    head = spring();
    chest = spring();
    pelvis = spring();
    hair = spring();
    pitch = spring();
    eyeX = spring();
    eyeY = spring();
    target = { head: 0, chest: 0, pelvis: 0 };
    nod = 0;
  }

  function tick(dt, x, y) {
    const turn = smooth((abs(x) - .38) / .62);
    const bearing = mix(x * 1.65, Math.sign(x) * PI, turn);
    const hold = horizontal(x, dt);
    if (hold >= .095) target.head = bearing * mix(.83, 1, turn);
    if (hold >= .172) target.chest = bearing * mix(.51, 1, turn);
    if (hold >= .24) target.pelvis = bearing * mix(.13, 1, turn);
    if (vertical(y, dt) >= .09) nod = y * .295;

    step(feet, target.pelvis, dt);
    const hips = (feet.L + feet.R) * .5;
    advance(pelvis, clamp(target.pelvis, hips - .21, hips + .21), dt, 27, 4.7);
    advance(chest, clamp(target.chest, pelvis.value - .43, pelvis.value + .43), dt, 18, 4.8);
    advance(head, clamp(target.head, chest.value - .8, chest.value + .8), dt, 20, 6.3);
    advance(pitch, nod, dt, 16, 1.55);
    advance(hair, mix(chest.value, head.value, .48), dt, 23, 6, .85);
    advance(eyeX, clamp((bearing - head.value) / .405), dt, 65, 32);
    advance(eyeY, clamp((y * .46 - pitch.value) / .33), dt, 65, 32);
    lagTail(chain, pelvis.value, dt);
  }

  function update(dtSeconds, { x, y }, timeSeconds = 0) {
    // Semi-implicit springs stay stable across 30/60/120 Hz and frame skips.
    const elapsed = clamp(dtSeconds, 0, .5);
    const count = Math.ceil(elapsed * 180);
    for (let i = 0; i < count; ++i) tick(elapsed / count, clamp(x), clamp(y));

    const bones = {};
    function place(name, origin, rotation) {
      bones[name] = [...minus(origin, pivots[name]), ...rotation];
    }
    function attach(parent, child) {
      const transform = bones[parent];
      return plus(plus(pivots[parent], transform),
        rotate(minus(pivots[child], pivots[parent]), transform.slice(3)));
    }

    const shift = lowerBody(pivots, feet, pelvis.value, place);
    const lean = .028 * shift + .012 * chest.rate;
    place('skirt', attach('pelvis', 'skirt'), [0, -.018 * shift, pelvis.value]);
    place('chest', attach('pelvis', 'chest'), [pitch.value * .16, lean, chest.value]);
    place('neck', attach('chest', 'neck'), [pitch.value * .51, lean, mix(chest.value, head.value, .53)]);
    place('head', attach('neck', 'head'), [pitch.value, lean * .5, head.value]);
    place('hair', attach('head', 'hair'), [pitch.value * .09, lean * .85, hair.value]);
    solveTail(pivots, chain, place, attach, bones);
    const eyes = clamp(head.value + eyeX.value * .405, -PI, PI);
    return {
      bones,
      blink: blinkAt(timeSeconds),
      gaze: [clamp((eyes - head.value) / .405), eyeY.value],
      angles: {
        eyes,
        head: head.value,
        chest: chest.value,
        pelvis: pelvis.value,
        tail: chain.at(-1).value,
      },
    };
  }

  reset();
  return { update, reset };
}
