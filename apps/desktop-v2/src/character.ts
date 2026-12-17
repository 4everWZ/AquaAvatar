import { dafeiyuCharacter, mountLocalDafeiyu } from '../../../characters/dafeiyu/local.mjs'
import { mountAvatar } from '../../../packages/engine/index.mjs'
import { installedIdentity, isBubble, readPackFile, type AutonomyMode, type Form } from './bridge'
import { installedPack } from './installed-pack.mjs'
import type { Point } from './geometry'
import type { SpriteFrame } from './life'
import type { Activity, Contact } from './petGesture'

export const characterName = installedIdentity?.displayName ?? dafeiyuCharacter.displayName
const pack = installedIdentity && !isBubble ? installedPack(installedIdentity, readPackFile, undefined) : null
export const installedGaits = pack ? [{ form: 'q', overlay: false, stable: new Map<string, string>(),
  load: async () => (await pack).walk }] : undefined
if (pack) window.addEventListener('pagehide', e => {
  if (!e.persisted) void pack.then(data => data.dispose(), () => {})
})

type Motion = {
  setLookTarget(point: Point | null, options?: { ambient?: boolean }): void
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
  const options = {
    ...events, form, pointer: false, autoplay: true, externalLook: true,
    maxCachedAtlases: 3,
    coalesceSpriteClips: ['read'],
    reportSpriteFace: true,
    maxTextureExtent: 1024, reuseBoundForms: false, cpuMaterials: true, assetBase,
  }
  if (pack) return mountAvatar(canvas, { ...options, ...(await pack).options }) as Promise<Motion>
  return mountLocalDafeiyu(canvas, options) as Promise<Motion>
}
