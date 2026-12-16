import { PluginRegistry, PluginSession } from '../../packages/engine/plugins.mjs';
import { createPerformance, demoTarget } from './performance.mjs';

const rig = {
  id: 'multiview.cubism', domain: 'rig', apiVersion: 1,
  create({ model }) {
    let motion = createPerformance();
    return {
      buildFrame(frame) {
        const { dt, yaw, target } = frame;
        if (yaw != null) motion = createPerformance(yaw);
        const params = motion.advance(target, yaw == null ? dt : 0);
        frame.params = params;
        return [{ mesh: model, order: 0 }];
      },
    };
  },
};

// The host owns the frame clock. Advance only the authored parameters and
// native pendulums, without the player's default idle head movements.
export async function mountCubism(canvas, source, pixi, onHealth) {
  const model = await pixi.live2d.Live2DModel.from(source, { autoInteract: false, autoUpdate: false });
  const internal = model.internalModel;
  const core = internal.coreModel;
  if (!internal.physics) {
    model.destroy({ texture: true, baseTexture: true });
    throw new Error('Model requires physics3 hair groups');
  }
  const { width, height } = canvas;
  const app = new pixi.Application({ view: canvas, width, height, backgroundAlpha: 0,
    autoStart: false, preserveDrawingBuffer: true, antialias: true });
  app.stage.addChild(model);
  model.anchor.set(.5);
  model.position.set(width / 2, height / 2);
  model.scale.set(.99 * Math.min(width / model.width, height / model.height));
  const session = new PluginSession(new PluginRegistry([rig]), { model }, onHealth);
  let smile = 0;
  const renderer = {
    draw({ mesh }, { params, dt, yaw }) {
      for (const [name, value] of Object.entries(params)) core.setParameterValueById(name, value);
      if (yaw != null) {
        // A frozen key needs repeatable hair irrespective of the last live frame.
        for (const id of ['ParamHairFront','ParamHairBack','ParamAhoge']) core.setParameterValueById(id, 0);
      } else if (dt > 0) {
        internal.physics.evaluate(core, dt);
      }
      core.update();
      app.renderer.render(mesh.parent);
    },
  };

  function present(frame) {
    session.render(frame, renderer);
    const issue = session.health().find(item => item.state === 'degraded');
    if (issue) throw new Error(issue.detail);
    const p = frame.params;
    return { yaw: p.ParamAngleX / 30, turn: p.ParamBodyAngleX / 30,
      gazeX: p.ParamEyeBallX, roll: p.ParamAngleZ, speech: p.ParamMouthOpenY };
  }
  return {
    render({ dt, yaw, target, blink, speech = 1, portrait = false }) {
      if (portrait) target = demoTarget(10);
      smile = yaw != null ? 0 : smile + (Number(portrait) - smile) * (1 - Math.exp(-dt * 9));
      return present({ dt, yaw, target: { ...target, smile, blink: blink ?? (yaw != null ? 0 : undefined), speech } });
    },
    demo(time, dt) {
      const target = demoTarget(time);
      smile = target.smile;
      return present({ dt, target });
    },
    thumbnail(yaw, thumb) {
      present({ dt: 0, yaw, target: {} });
      thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
    },
    dispose() {
      session.dispose();
      app.destroy(false, { children: true, texture: true, baseTexture: true });
    },
  };
}
