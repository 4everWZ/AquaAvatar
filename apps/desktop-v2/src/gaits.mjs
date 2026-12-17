import { gaits } from '../../../characters/dafeiyu/locomotion.mjs'
import { createLocomotionRegistry } from '../../../packages/engine/locomotion.mjs'
export { aspect, qScale } from '../../../characters/dafeiyu/locomotion.mjs'
export { supportsPosture } from '../../../characters/dafeiyu/poses.mjs'

const locomotion = createLocomotionRegistry(gaits, (id, error) =>
  console.warn('Unavailable gait', id, error))

export function walkPlan(form, lively, short = false) {
  return locomotion.get('dafeiyu.' + form, lively, short)
}
