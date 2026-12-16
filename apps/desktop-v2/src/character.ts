import { dafeiyuCharacter, mountDafeiyu } from '../../../characters/dafeiyu/index.mjs'
import type { Form } from './bridge'
import type { Point } from './geometry'
import type { Activity, Contact } from './petGesture'

export const characterName = dafeiyuCharacter.displayName

type Motion = {
  setLookTarget(point: Point | null): void
  setActivity(value: Activity): void
  setPose(pose: {lean?: number | null, tail?: number | null, speech?: number | null}): void
  setExpression?(updates: {emotion?: string | null, viseme?: string | null} | null): void
  triggerBehavior?(name: string, opts?: Record<string, unknown>): void
  contact(gesture: Contact, point?: Point): void
  dispose(): void
  setForm(form: Form): Promise<boolean>
  pause(): void
  seek(seconds: number): void
  resume(): void
  readonly form: Form
  readonly playing: boolean
}

// The engine's thinking glance yields to a live pointer. Give the desktop
// companion a small, spring-driven shift of weight while gaze is occupied.
export function performActivity(pet: Motion, value: Activity) {
  pet.setActivity(value)
  pet.setPose(value === 'thinking' ? {lean: -.48, tail: .38} : {lean: null, tail: null})
}

export const bindCharacter = (canvas: HTMLCanvasElement, form: Form, events: {
  onInteraction(hit: {type: string, gesture: Contact}): void
  onFrame(): void
  onError(error: unknown): void
}): Promise<Motion> => mountDafeiyu(canvas, {
  ...events, form, pointer: false, autoplay: true, externalLook: true,
  behaviorMode: 'autonomous', maxCachedAtlases: 3,
  maxTextureExtent: 1024, reuseBoundForms: false, cpuMaterials: true,
  assetBase: new URL('./rig-assets/', document.baseURI),
}) as Promise<Motion>
