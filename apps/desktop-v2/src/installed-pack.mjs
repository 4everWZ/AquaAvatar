import { validateDesktopPack } from '../../../packages/contracts/desktop-pack.mjs'
import { prepareLocalSprite } from '../../../packages/engine/local-sprite.mjs'
import { behaviorPlugin } from '../../../plugins/behavior/index.mjs'
import { spritePetPlugin } from '../../../plugins/sprite-pet/index.mjs'
import { bindSpriteWalk } from './gaits.mjs'

// A data-only pack is composed here. No scripts, backend configuration or
// fallback art from the bundled pet are accepted through the manifest.
export async function installedPack(identity, read, check) {
  const resources = await prepareLocalSprite(read, {
    check, validate: data => validateDesktopPack(data, identity),
  })
  const { manifest, resolveResource, rig, dispose } = resources
  try {
    const walk = bindSpriteWalk('q', manifest, { baseline: .829 }, file => resolveResource('q', file))
    return {
      dispose, walk,
      options: {
        character: { ...identity, defaultForm: 'q', forms: { q: rig } },
        resolveResource,
        // Body bytes have already crossed the native boundary. No CSP
        // exception or network fallback is necessary to read the manifest.
        fetch: async url => {
          if (url !== resolveResource('q', rig.spritePack.manifest)) throw Error('未知角色资源')
          return { ok: true, json: async () => manifest }
        },
        selectPlugins: ({ spriteManifest }) => {
          if (!spriteManifest) throw Error('角色包加载失败')
          return [behaviorPlugin, spritePetPlugin]
        },
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
