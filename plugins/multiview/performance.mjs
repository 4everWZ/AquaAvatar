import { lookMotion } from '../../packages/engine/index.mjs';
import { clamp, smoothstep } from '../../packages/engine/mesh.mjs';

export const duration = 13;

// Values are target positions in screen space. Timing is shared by the
// interactive preview and the exported motion, including the short glances.
export function demoTarget(seconds) {
  const t = seconds - duration * Math.floor(seconds / duration);
  const hold = (start, peak, end, rest) =>
    smoothstep(start, peak, t) * (1 - smoothstep(end, rest, t));
  const blinkAt = time => hold(time - .09, time, time + .033, time + .16);
  const smile = hold(9.12, 9.61, 10.52, 10.91);
  const tilt = hold(9.21, 9.58, 10.35, 10.76);
  return {
    x: -.92 * hold(.42, .445, .488, .516) + .8 * hold(.57, .598, .64, .668)
      - .7 * hold(1.24, 1.98, 4.08, 5.08) - .3 * hold(2.47, 3.09, 4.08, 5.08)
      + .7 * hold(5.86, 6.59, 8.4, 9.22) + .3 * hold(7.01, 7.55, 8.4, 9.22)
      - .068 * tilt,
    y: .18 * hold(1.48, 2.05, 2.57, 3.12) - .28 * hold(5.93, 6.58, 7.12, 7.8)
      + .91 * tilt,
    smile,
    blink: Math.max(blinkAt(.93), blinkAt(3.88), blinkAt(5.46), blinkAt(8.18),
      blinkAt(10.37), blinkAt(11.42)),
    speech: 1 - hold(3.47, 3.77, 5.07, 5.59) - hold(8.81, 9.12, 9.42, 9.74),
  };
}

function spring(frequency, damping, position = 0) {
  let velocity = 0;
  return (goal, dt) => {
    velocity += frequency * (frequency * (goal - position) - 2 * damping * velocity) * dt;
    position += velocity * dt;
    return position;
  };
}

const signed = value => clamp(value, -1, 1);
// Snap the tracker input just inside its noise threshold at either endpoint
// so a slow drag all the way to the edge reaches the final key too.
const target = value => Math.abs(value) > .98 ? Math.sign(value) : Math.abs(value) < .02 ? 0 : value;

function turnWithShoulders(head, body) {
  const delta = head - body;
  const excess = Math.abs(delta) - .22;
  if (excess <= 0) return head;
  return body + Math.sign(delta) * (.22 + .11 * Math.tanh(excess / .11));
}

// The model's physics3 groups exclusively own the three hair parameters.
export function createPerformance(initialYaw = 0, initialRoll = 0) {
  const follow = lookMotion(initialYaw);
  const head = spring(12, .83, initialYaw);
  const shoulders = spring(10.5, .86, initialYaw);
  const tilt = spring(12, .76, initialRoll);
  let time = 0;

  function advance({ x = 0, y = 0, smile = 0, blink, speech = 1 } = {}, dt = 0) {
    // Bound the spring timestep even when the host skips a frame.
    const elapsed = clamp(dt, 0, 3);
    const steps = Math.max(1, Math.ceil(elapsed * 240));
    const h = elapsed / steps;
    const dx = target(x), dy = target(y);
    let yaw, body, roll, pose;
    for (let i = 0; i < steps; ++i) {
      follow.advance(dx, dy, true, h, time, false);
      time += h;
      pose = follow.pose(time, false);
      body = signed(shoulders(pose.turn, h));
      yaw = turnWithShoulders(signed(head(pose.yaw, h)), body);
      roll = signed(tilt(.82 * pose.pitch - .105 * yaw, h));
    }
    // Compensate for the extra neck inertia. Suppress the tracking deadband
    // at rest so the final glance does not leave the iris slightly off-centre.
    const gaze = pose.gazeX + .68 * (pose.yaw - yaw) + .54 * smile;
    const open = 1 - clamp(blink ?? pose.blink);
    return {
      ParamAngleX: yaw * 30,
      ParamAngleZ: roll * 25,
      ParamBodyAngleX: body * 30,
      ParamEyeBallX: signed(Math.sign(gaze) * Math.max(0, Math.abs(gaze) - .018) / .982),
      ParamEyeLOpen: open,
      ParamEyeROpen: open,
      ParamEyeSmile: clamp(smile),
      ParamMouthOpenY: clamp(speech),
    };
  }
  return { advance };
}
