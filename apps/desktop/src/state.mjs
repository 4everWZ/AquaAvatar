import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const MAX_PETS = 4;
export const SIZE = { width: 320, height: 420 };
export const MIN_SCALE = 60;
export const MAX_SCALE = 160;
export const RECOVERY_SHORTCUT = 'Control+Alt+Shift+A';

export function scaleValue(value) {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(value / 5) * 5));
}

export function newPet(id, form = 'q') {
  return { id, form, scale: 100, visible: true, muted: false, position: null };
}

export function normalize(raw) {
  const input = raw?.version === 1 ? raw : {};
  const pets = [];
  for (const pet of Array.isArray(input.pets) ? input.pets : [newPet(1)]) {
    if (!Number.isSafeInteger(pet?.id) || pet.id < 1 || pet.id >= Number.MAX_SAFE_INTEGER || pets.some(({ id }) => id === pet.id)) continue;
    pets.push({
      ...newPet(pet.id, pet.form === 'mature' ? 'mature' : 'q'),
      visible: pet.visible !== false,
      muted: pet.muted === true,
      scale: Number.isFinite(pet.scale) ? scaleValue(pet.scale) : 100,
      position: Number.isSafeInteger(pet.position?.x) && Number.isSafeInteger(pet.position?.y)
        ? { x: pet.position.x, y: pet.position.y }
        : null,
    });
    if (pets.length === MAX_PETS) break;
  }
  const minimumId = Math.max(0, ...pets.map(({ id }) => id)) + 1;
  return {
    version: 1,
    overlay: input.overlay !== false,
    speech: input.speech === true,
    nextId: Number.isSafeInteger(input.nextId) ? Math.max(minimumId, input.nextId) : minimumId,
    pets,
  };
}

export function makeBounds(pet, area, offset = 0) {
  const width = Math.min(area.width, Math.round(SIZE.width * pet.scale / 100));
  const height = Math.min(area.height, Math.round(SIZE.height * pet.scale / 100));
  const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(max, value)));
  return {
    x: clamp(pet.position?.x ?? area.x + area.width - width - 24 - offset, area.x, area.x + area.width - width),
    y: clamp(pet.position?.y ?? area.y + area.height - height - 24 - offset / 2, area.y, area.y + area.height - height),
    width,
    height,
  };
}

export function readState(path) {
  try {
    return { state: normalize(JSON.parse(readFileSync(path, 'utf8'))) };
  } catch (error) {
    return {
      state: normalize(),
      warning: error.code === 'ENOENT' ? '' : '无法读取上次设置。修改后会保存新的设置。',
    };
  }
}

export function saveState(path, state) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.writing`;
  try {
    writeFileSync(temp, `${JSON.stringify(normalize(state), null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
