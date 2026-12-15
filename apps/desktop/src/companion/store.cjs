const { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { CompanionError, normalizeState } = require('./config.cjs');

function makeStore(directory) {
  const pathFor = id => join(directory, 'instance-' + id + '.json');
  return {
    load(id) {
      try {
        const raw = JSON.parse(readFileSync(pathFor(id), 'utf8'));
        if (raw?.version !== 1) throw new Error('Unsupported companion state');
        return normalizeState(raw);
      } catch (error) {
        if (error.code === 'ENOENT') return normalizeState();
        throw new CompanionError('无法读取当前实例的陪伴记录。');
      }
    },
    save(id, state) {
      const path = pathFor(id);
      const pending = path + '.writing';
      try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(pending, JSON.stringify(state) + '\n', { mode: 0o600 });
        renameSync(pending, path);
      } catch {
        throw new CompanionError('无法保存当前实例的陪伴设置。');
      } finally {
        try { rmSync(pending, { force: true }); } catch { /* keep the original failure */ }
      }
    },
    forget(id) {
      try {
        rmSync(pathFor(id) + '.writing', { force: true });
        rmSync(pathFor(id), { force: true });
      } catch {
        throw new CompanionError('无法清除当前实例的陪伴记录。');
      }
    },
  };
}

function makeVault(safeStorage) {
  async function available() {
    if (!await safeStorage?.isAsyncEncryptionAvailable?.()) return false;
    if (process.platform !== 'linux') return true;
    return !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend?.());
  }
  return {
    available,
    async seal(secret) {
      try {
        if (!await available()) throw new Error('Storage unavailable');
        const encrypted = await safeStorage.encryptStringAsync(secret);
        if (!Buffer.isBuffer(encrypted) || !encrypted.length) throw new Error('Invalid cipher text');
        return encrypted.toString('base64');
      } catch {
        throw new CompanionError('系统安全存储不可用，密钥未保存。');
      }
    },
    async unseal(ciphertext) {
      if (!ciphertext) return '';
      try {
        if (!await available()) throw new Error('Storage unavailable');
        const { result } = await safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64'));
        if (typeof result !== 'string' || !result) throw new Error('Invalid secret');
        return result;
      } catch {
        throw new CompanionError('无法读取已保存的密钥，请重新配置。');
      }
    },
  };
}

module.exports = { makeStore, makeVault };
