import { validateSpriteManifest } from '../engine/sprite-manifest.mjs';
import bedtime from './bedtime.json' with { type: 'json' };

// Full installed characters must support the desktop's unconditionally
// scheduled postures. A lite export is useful for preview, never installation.
const required = new Set(['eat', 'sit', ...bedtime.steps.filter(s => !s.optional).map(s => s.clip)]);
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/;

export function validateDesktopPack(data, expected) {
  validateSpriteManifest(data, 'q');
  const { id, displayName } = data.character ?? {};
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ||
      reserved.test(id) || ['aqua', 'dafeiyu', 'default'].includes(id) ||
      typeof displayName !== 'string' || !displayName.trim() || [...displayName].length > 64 ||
      /\p{Cc}/u.test(displayName)) throw Error('无效的角色标识或名称');
  if (expected && (data.profile !== 'full' || id !== expected.id || displayName !== expected.displayName)) {
    throw Error('角色信息与桌宠启动配置不匹配');
  }
  for (const { file } of Object.values(data.atlases)) {
    if (file.length > 255 || reserved.test(file)) throw Error('无效的图集文件名');
  }
  if (data.profile === 'full') {
    for (const name of required) {
      if (!Object.hasOwn(data.clips, name)) throw Error('缺少桌宠动作 ' + name);
    }
    if (!data.clips.walk.gait || !data.clips.walk.mirrorable) throw Error('缺少双向步态');
  }
  return data;
}
