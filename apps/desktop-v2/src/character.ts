import { mountDafeiyu } from '../../../characters/dafeiyu/index.mjs'
import pivots from '../../../characters/dafeiyu/mature-pivots.json'
import type { Form } from './bridge'

export type Motion = {
  setLookTarget(point: { x: number, y: number } | null): void
  dispose(): void
  setForm?(form: Form): Promise<boolean>
  pause(): void
  seek(seconds: number): void
  resume(): void
  readonly form: Form
  readonly playing: boolean
}
type Events = {
  onInteraction(): void
  onFrame(): void
  onError(error: unknown): void
}

export const bindCharacter = (canvas: HTMLCanvasElement, form: Form, events: Events): Promise<Motion> => mountDafeiyu(canvas, {
  ...events, form, pointer: true, autoplay: true, externalLook: true,
  maxTextureExtent: 1024, reuseBoundForms: false, cpuMaterials: true,
  assetBase: new URL('./rig-assets/', document.baseURI),
}) as Promise<Motion>

export async function bindToon(canvas: HTMLCanvasElement, input: HTMLCanvasElement,
  events: Events, signal: AbortSignal): Promise<Motion> {
  const [{mountToon}, response] = await Promise.all([
    import('../../../plugins/toon/index.mjs'),
    fetch(new URL('./rig-assets/mature/mature.glb', document.baseURI), {signal}),
  ])
  if (!response.ok) throw new Error('Missing local mature model')
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  const pet = mountToon(canvas, {
    ...events, input, bytes, pivots, onHealth: (status: unknown) => console.warn(status),
  })
  return Object.assign(pet, {form:'mature' as const})
}
