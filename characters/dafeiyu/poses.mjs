import { walkArt } from './locomotion.mjs'

// Keep the staged files and playback variants in sync.
export const poses = {
  sit: ['sit', 'rest'],
  eat: ['eat', 'bite'],
  nap: ['nap'],
}
export const motionArt = [...walkArt, ...Object.values(poses).flat()]
