import { walkArt } from './locomotion.mjs'

export const motionArt = [...walkArt, 'nap']

// A form change preserves the activity, even when only Chibi can display it.
export function supportsPosture(form, posture, hasReading) {
  return form === 'q' || posture === 'idle' || posture === 'nap'
    || posture === 'stroll' || posture === 'walk' || (posture === 'read' && hasReading)
}
