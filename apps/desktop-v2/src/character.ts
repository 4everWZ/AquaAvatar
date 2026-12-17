import { dafeiyuCharacter, mountLocalDafeiyu } from '../../../characters/dafeiyu/local.mjs'
import type { AutonomyMode, Form } from './bridge'
import type { Point } from './geometry'
import type { SpriteFrame } from './life'
import type { Activity, Contact } from './petGesture'

export const characterName = dafeiyuCharacter.displayName

type Motion = {
  setLookTarget(point: Point | null): void
  setActivity(value: Activity): void
  setBehaviorMode?(mode: AutonomyMode | 'reactive'): void
  setPose(pose: { lean?: number | null, tail?: number | null, speech?: number | null,
    turn?: number | null, yaw?: number | null, pitch?: number | null }): void
  setExpression?(updates: { emotion?: string | null, viseme?: string | null } | null): void
  triggerBehavior?(name: string, opts?: Record<string, unknown>): void
  spriteClipInfo?(name: string): { frames: number, loop: boolean } | undefined
  contact(gesture: Contact, point?: Point): void
  dispose(): void
  setForm(form: Form): Promise<boolean>
  pause(): void
  seek(seconds: number): void
  resume(): void
  readonly form: Form
  readonly playing: boolean
}

export function performActivity(pet: Motion, value: Activity) {
  pet.setActivity(value)
  if (pet.form === 'mature') {
    pet.setPose({ turn: 0, yaw: 0, pitch: 0, lean: 0, tail: null })
  } else {
    pet.setPose({ turn: null, yaw: null, pitch: null, lean: value === 'thinking' ? -.48 : null,
      tail: value === 'thinking' ? .38 : null })
  }
}

export const bindCharacter = async (canvas: HTMLCanvasElement, form: Form, events: {
  onInteraction(hit: { type: string, gesture: Contact }): void
  onFrame(frame: SpriteFrame): void
  onError(error: unknown): void
  behaviorMode: 'reactive' | 'quiet'
}): Promise<Motion> => {
  const assetBase = new URL('./rig-assets/', document.baseURI)
  return mountLocalDafeiyu(canvas, {
    ...events, form, pointer: false, autoplay: true, externalLook: true,
    maxCachedAtlases: 3,
    maxTextureExtent: 1024, reuseBoundForms: false, cpuMaterials: true, assetBase,
  }) as Promise<Motion>
}
