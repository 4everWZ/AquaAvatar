import { mountCubism } from '../../plugins/multiview/index.mjs';

export const studyViews = ['farLeft','midLeft','left','front','right','midRight','farRight']
  .map((id, index) => ({ id, yaw: (index - 3) / 3 }));

export function mountStudy(canvas, { source = '/flow/AquaFlow.model3.json', onHealth } = {}) {
  return mountCubism(canvas, source, globalThis.PIXI, onHealth);
}
