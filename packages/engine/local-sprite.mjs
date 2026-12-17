import { loadImageFromSource } from './assets.mjs';
import { validateSpriteManifest } from './sprite-manifest.mjs';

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

// Both file-picker previews and installed packs must validate every page
// before activation. Only compressed blobs survive the sequential checks.
export async function prepareLocalSprite(read, { check = checkAtlas, validate = validateSpriteManifest, stale } = {}) {
  const json = await read('manifest.json', 'application/json');
  const manifest = validate(JSON.parse(await json.text()));
  const { form, designWidth: width, designHeight: height, bounds } = manifest;
  const urls = new Map();
  function dispose() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }
  try {
    urls.set('manifest.json', URL.createObjectURL(json));
    for (const atlas of Object.values(manifest.atlases)) {
      if (stale?.()) throw new Error('Superseded sprite request');
      if (!urls.has(atlas.file)) {
        const file = await read(atlas.file, atlas.mime);
        if (!file) throw new Error('缺少图集 ' + atlas.file);
        urls.set(atlas.file, URL.createObjectURL(file));
      }
      await check(urls.get(atlas.file), atlas);
    }
    return {
      manifest, dispose,
      rig: { width, height, bounds, spritePack: { manifest: 'manifest.json' } },
      resolveResource: (key, path) => key === form ? urls.get(path) : undefined,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
