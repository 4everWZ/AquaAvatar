import { lookMotion } from '../../packages/engine/index.mjs';
import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { clamp, smoothstep } from '../../packages/engine/mesh.mjs';
import { bindMesh } from './mesh.mjs';
import { rendererFor } from './renderer.mjs';

const multiviewRig = {
  id:'multiview.keyforms', domain:'rig', apiVersion:1,
  create({keys}) {
    const base = bindMesh(keys), fringe = bindMesh(keys), torso = bindMesh(keys);
    function command(mesh, part, order) {
      return { mesh, layer:mesh.key[part], order };
    }
    return {
      buildFrame(frame) {
        const skin = base(frame,'base');
        skin.key.express(frame);
        return [command(skin,'base',1),command(torso(frame,'torso'),'torso',0),
          command(fringe(frame,'fringe'),'fringe',2)];
      },
    };
  },
};

function demonstration(time) {
  const t = time%12;
  const x = t<.6 ? 0 : t<.68 ? -.9 : t<1.15 ? 0 : t<2.7 ? -.69 : t<4.3 ? -1
    : t<6 ? 0 : t<7.6 ? .69 : t<9.3 ? 1 : t<10.6 ? -.47 : 0;
  const y = t>6 && t<7.6 ? -.31 : t>9.3 && t<10.6 ? .22 : 0;
  const eye = Math.min(...[.93,3.94,5.74,8.74,11.14].map(v=>Math.abs(v-t)));
  return { target:{ x,y }, blink:1-smoothstep(.029,.13,eye),
    speech:1 - smoothstep(3.61,3.97,t)*(1-smoothstep(5.6,6.12,t)) };
}

export function mountKeyforms(canvas, keys, onHealth) {
  const renderer = rendererFor(canvas);
  const session = new PluginSession(new PluginRegistry([multiviewRig]), { keys }, onHealth);
  let follow = lookMotion(), lastTime = 0, lastYaw = 0, offset = 0, velocity = 0;
  function render({time,dt,target,yaw,blink,speech=1}) {
    if (time<lastTime) { follow = lookMotion(); lastYaw = offset = velocity = 0; }
    lastTime = time;
    const manual = yaw != null;
    dt = clamp(dt,0,.1);
    if (manual) {
      // Seed the return to pointer control from the pose on display. A
      // frozen frame has no clock ticks to settle the follow controller.
      follow = lookMotion(yaw);
    }
    follow.advance(manual ? yaw : target.x,manual ? 0 : target.y,true,manual?0:dt,manual?0:time-dt,false);
    const p = follow.pose(time,false);
    // Limit neck travel while the sternum catches up after a sudden reversal.
    const requested = p.yaw;
    p.yaw = p.turn + clamp(requested-p.turn,-.33,.33);
    p.gazeX = clamp(p.gazeX + .68*(requested-p.yaw),-1,1);
    // A damped response to the change of bearing. Gravity and inertia have a
    // stronger visible effect on loose tips than at the scalp.
    if (manual) {
      offset = velocity = 0;
    } else {
      velocity -= (p.yaw-lastYaw)*103;
      const steps = Math.max(1,Math.ceil(dt*120));
      for (let i=0;i<steps;i++) {
        velocity -= (240*offset + 20*velocity) * dt/steps;
        offset += velocity*dt/steps;
      }
    }
    lastYaw = p.yaw;
    const pose = { ...p, time:manual ? 0 : time, speech, smile:1,
      blink:blink ?? (manual ? 0 : p.blink), sway:clamp(offset,-6,6) };
    if (manual) Object.assign(pose,{ yaw,turn:yaw,pitch:0,gazeX:0,gazeY:0 });
    renderer.begin();
    session.render(pose,renderer);
    const issue = session.health().find(item=>item.state==='degraded');
    if (issue) throw new Error(issue.detail);
    return pose;
  }
  return {
    render, demo:(time,dt)=>render({time,dt,...demonstration(time)}),
    thumbnail:(id,canvas)=>keys.find(key=>key.id===id).thumbnail(canvas),
    dispose() { session.dispose(); renderer.dispose(); keys.length=0; },
  };
}
