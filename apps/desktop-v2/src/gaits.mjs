import { aspect, motionSources } from '../../../characters/dafeiyu/locomotion.mjs'
import { dafeiyuCharacter } from '../../../characters/dafeiyu/local.mjs'
import { createLocomotionRegistry, spriteLocomotion } from '../../../packages/engine/locomotion.mjs'
import { validateSpriteManifest } from '../../../packages/engine/sprite-manifest.mjs'
export { aspect }
export { supportsPosture } from '../../../characters/dafeiyu/poses.mjs'

function compile(plugin) {
  const registry = createLocomotionRegistry([plugin], (_, error) => { throw error })
  return (lively, short = false) => registry.get(plugin.id, lively, short)
}

// Resolve every atlas using the exact same contract used to stage and render
// the pack. Atlas page order can differ from the artist's playback order.
export function bindSpriteWalk(form, data, source, base) {
  const pack = validateSpriteManifest(data, form)
  const clip = pack.clips.walk
  if (!clip?.mirrorable) throw Error('Missing bidirectional walk')
  if (!clip.gait && (source.legacySize?.[0] !== pack.designWidth ||
     source.legacySize?.[1] !== pack.designHeight || source.legacyFrames !== clip.frames.length)) {
    throw Error('No registered floor contacts for this cycle')
  }
  const plan = compile(clip.gait ? spriteLocomotion(form, clip, aspect) : source.plugin)
  const scale = aspect / pack.designWidth
  const resolve = typeof base === 'function' ? base : file => base + file
  const cells = clip.frames.map(({ rect, offset, atlas }) => ({
    rect, offset, art: resolve(pack.atlases[atlas].file), atlas: pack.atlases[atlas],
  }))
  return {
    direction: clip.gait?.direction ?? source.direction,
    plan(lively, short = false) {
      return plan(lively, short).map(key => {
        const { rect, offset, art, atlas } = cells[key.frame]
        return { ...key, art, rect, atlas, scale, x: aspect / 2 + offset[0] * scale,
          y: source.baseline - key.floor * scale }
      })
    },
  }
}

// Composition entry. Missing sprite data must never disable a sibling portrait.
export function desktopGaits(localFile, character = dafeiyuCharacter, sources = motionSources) {
  return Object.entries(sources).map(([form, source]) => {
    if (source.plates) {
      const path = name => localFile(form + '/' + source.plates + name + '.png')
      const plan = compile(source.plugin)
      return { form, overlay: true, stable: new Map(source.stable.map(name => [name, path(name)])),
        resolved: { direction: source.direction, plan: (lively, short = false) =>
          plan(lively, short).map(key => ({ ...key, art: path(key.art) })) } }
    }
    const file = localFile(form + '/' + character.forms[form].spritePack.manifest)
    return { form, overlay: false, stable: new Map(),
      load: async () => {
        const response = await fetch(file)
        if (!response.ok) throw Error('Missing sprite pack')
        return bindSpriteWalk(form, await response.json(), source, new URL('.', file).href)
      } }
  })
}
