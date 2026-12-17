import { loadImageFromSource } from '../../packages/engine/assets.mjs';
import { mountAvatar } from '../../packages/engine/index.mjs';
import { validateSpriteManifest } from '../../packages/engine/sprite-manifest.mjs';
import { behaviorPlugin } from '../../plugins/behavior/index.mjs';
import { spritePetPlugin } from '../../plugins/sprite-pet/index.mjs';

async function checkAtlas(url, atlas) {
  const image = await loadImageFromSource(url, Image, undefined, '无法解码图集 ' + atlas.file);
  try {
    if (image.naturalWidth !== atlas.width || image.naturalHeight !== atlas.height) {
      throw new Error('图集尺寸与清单不一致 ' + atlas.file);
    }
  } finally {
    image.removeAttribute('src');
  }
}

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
  mount = mountAvatar, check = checkAtlas, onFrame, onError,
} = {}) {
  let current;
  let request = 0;

  async function load(files) {
    const ticket = ++request;
    const entries = rootFiles(files);
    const json = entries.get('manifest.json');
    const manifest = validateSpriteManifest(JSON.parse(await json.text()));
    const { form, designWidth, designHeight, bounds } = manifest;
    const urls = new Map();
    const canvas = stage.ownerDocument.createElement('canvas');
    canvas.dataset.loading = '';
    canvas.setAttribute('aria-label', '精灵包预览');
    let controller, visible, failure;
    const candidate = {
      manifest,
      get controller() { return controller; },
      dispose() {
        controller?.dispose();
        canvas.remove();
        for (const url of urls.values()) URL.revokeObjectURL(url);
      },
    };
    try {
      urls.set(json.name, URL.createObjectURL(json));
      // The runtime loads non-idle atlases lazily. Check those before
      // replacing a working preview, without pinning every decoded image.
      for (const atlas of Object.values(manifest.atlases)) {
        if (ticket !== request) return;
        const file = entries.get(atlas.file);
        if (!file) throw new Error('缺少图集 ' + atlas.file);
        if (!urls.has(file.name)) urls.set(file.name, URL.createObjectURL(file));
        await check(urls.get(file.name), atlas);
      }
      if (ticket !== request) return;
      stage.append(canvas);
      controller = await mount(canvas, {
        character: {
          id: 'local-preview', defaultForm: form,
          forms: { [form]: {
            width: designWidth, height: designHeight, bounds,
            spritePack: { manifest: json.name },
          } },
        },
        plugins: [behaviorPlugin, spritePetPlugin],
        resolveResource: (key, path) => key === form ? urls.get(path) : undefined,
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
