import { prepareLocalSprite } from '../../packages/engine/local-sprite.mjs';
import { validateSpriteManifest } from '../../packages/engine/sprite-manifest.mjs';
import { validateDesktopPack } from '../../packages/contracts/desktop-pack.mjs';
import { mountAvatar } from '../../packages/engine/index.mjs';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';

// Read the candidate once, inside onFrame, before WebGL clears the back
// buffer. A legal atlas rectangle can still be transparent or off stage.
function hasPixels(canvas) {
  const gl = canvas.getContext('webgl2');
  const pixels = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
  return false;
}

// A directory input includes descendants. Never combine atlases or manifests
// across directories, even if another form happens to use the same filenames.
function rootFiles(files) {
  const entries = new Map();
  let folder;
  for (const file of files) {
    const path = file.webkitRelativePath.split('/');
    if (path.length !== 2 || !path[0] || path[1] !== file.name) continue;
    folder ??= path[0];
    if (folder !== path[0] || entries.has(file.name)) throw new Error('请选择单个精灵包目录。');
    entries.set(file.name, file);
  }
  if (!entries.has('manifest.json')) throw new Error('请直接选择含 manifest.json 的 sprite 目录。');
  return entries;
}

export function createSpritePreview(stage, {
  mount = mountAvatar, check, onFrame, onError,
} = {}) {
  let current;
  let request = 0;

  async function load(files) {
    const ticket = ++request;
    const entries = rootFiles(files);
    const canvas = stage.ownerDocument.createElement('canvas');
    canvas.dataset.loading = '';
    canvas.setAttribute('aria-label', '精灵包预览');
    let controller, visible, failure, resources;
    const candidate = {
      get manifest() { return resources.manifest; },
      get controller() { return controller; },
      dispose() {
        controller?.dispose();
        canvas.remove();
        resources?.dispose();
      },
    };
    try {
      resources = await prepareLocalSprite(name => entries.get(name), {
        check, stale: () => ticket !== request,
        validate: data => data?.character === undefined ? validateSpriteManifest(data) : validateDesktopPack(data),
      });
      if (ticket !== request) return;
      const { form } = resources.manifest;
      stage.append(canvas);
      controller = await mount(canvas, {
        character: {
          id: 'local-preview', defaultForm: form,
          forms: { [form]: resources.rig },
        },
        plugins: [behaviorPlugin, spritePetPlugin],
        resolveResource: resources.resolveResource,
        autoplay: false, pointer: false,
        onFrame(frame) {
          if (current === candidate) onFrame?.(frame);
          else if (visible === undefined) visible = frame.sprite?.ready && hasPixels(canvas);
        },
        onHealth(event) {
          if (event.state === 'degraded') failure = new Error(event.id + ' 加载失败 ' + event.detail);
        },
        onError(error) {
          if (current === candidate) onError?.(error);
          else failure = error;
        },
      });
      if (ticket !== request) return;
      if (failure) throw failure;
      if (!visible || controller.health().some(p => p.state !== 'healthy')) {
        throw new Error('没有可见的待机首帧，请检查透明度、锚点和偏移。');
      }
      const previous = current;
      current = candidate;
      delete canvas.dataset.loading;
      previous?.dispose();
      return candidate;
    } catch (error) {
      if (ticket === request) throw failure ?? error;
    } finally {
      if (current !== candidate) candidate.dispose();
    }
  }

  return {
    load,
    get current() { return current; },
    dispose() {
      request++;
      current?.dispose();
      current = undefined;
    },
  };
}
