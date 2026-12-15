import { mountDafeiyu } from '../../../characters/dafeiyu/index.mjs'
import type { Form } from './bridge'

type Motion = {
  setLookTarget(point: { x: number, y: number } | null): void
  dispose(): void
  setForm(form: Form): Promise<boolean>
  pause(): void
  seek(seconds: number): void
  resume(): void
  readonly form: Form
  readonly playing: boolean
}
export const bindCharacter = (canvas: HTMLCanvasElement, form: Form, events: {
  onInteraction(): void
  onFrame(): void
  onError(error: unknown): void
}): Promise<Motion> => mountDafeiyu(canvas, {
  ...events, form, pointer: true, autoplay: true, externalLook: true,
  maxTextureExtent: 1024, reuseBoundForms: false, cpuMaterials: true,
  assetBase: new URL('./rig-assets/', document.baseURI),
}) as Promise<Motion>
