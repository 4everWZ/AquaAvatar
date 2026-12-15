import { randomUUID } from 'node:crypto';
import { BrowserWindow, dialog, session } from 'electron';
import { studioBase, studioNavigation, studioResource } from './studio-url.mjs';

export function makeStudioWindows({ show = true, review = (win, options) => dialog.showMessageBox(win, options) } = {}) {
  const windows = new Map();
  const sharing = new Set();
  let sequence = 0;

  return {
    async open(id, value) {
      const base = studioBase(value);
      const current = windows.get(id);
      if (current?.base.href === base.href) {
        current.win.focus();
        return;
      }
      current?.win.destroy();
      const profile = session.fromPartition(`studio-${++sequence}`);
      const win = new BrowserWindow({
        width: 1100, height: 820, minWidth: 600, minHeight: 460, title: 'Tuber Studio', show,
        webPreferences: { session: profile, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, devTools: false },
      });
      let micPrompt = false;
      const record = { win, base, profile, pending: new Set() };
      windows.set(id, record);
      profile.setPermissionRequestHandler((contents, permission, finish, details) => {
        const requestUrl = details.requestingUrl ?? '';
        const valid = () => windows.get(id) === record && !win.isDestroyed() && contents === win.webContents &&
          details.isMainFrame && studioNavigation(base, requestUrl) && studioNavigation(base, contents.getURL());
        if (permission !== 'media' || details.mediaTypes?.join() !== 'audio' || micPrompt || !valid() || !win.isFocused()) { finish(false); return; }
        micPrompt = true;
        void dialog.showMessageBox(win, {
          type: 'question', title: 'Tuber Studio 麦克风', message: '允许工坊使用麦克风？',
          detail: `${base.href}\n仅授权当前工坊请求。`, buttons: ['拒绝', '允许这次'], defaultId: 0, cancelId: 0, noLink: true,
        }).then(({ response }) => finish(response === 1 && valid()), () => finish(false)).finally(() => { micPrompt = false; });
      });
      profile.setPermissionCheckHandler(() => false);
      profile.webRequest.onBeforeRequest((request, finish) => finish({
        cancel: request.resourceType === 'mainFrame' ? !studioNavigation(base, request.url) : !studioResource(base, request.url),
      }));
      profile.on('will-download', (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (event, target) => { if (!studioNavigation(base, target)) event.preventDefault(); });
      win.webContents.on('will-attach-webview', (event) => event.preventDefault());
      win.once('closed', () => {
        if (windows.get(id) === record) windows.delete(id);
        for (const controller of record.pending) controller.abort();
        void profile.clearStorageData().catch(() => {});
      });
      await win.loadURL(base.href);
    },
    async share(id, { value, sample, allowed }) {
      const record = windows.get(id);
      const base = studioBase(value);
      const stillOpen = () => windows.get(id) === record && !record.win.isDestroyed() &&
        studioNavigation(base, record.win.webContents.getURL());
      if (!record || record.base.href !== base.href || !stillOpen()) {
        return { ok: false, message: '请先在当前实例的工坊窗口登录。' };
      }
      if (sharing.has(id)) return { ok: false, message: '已有一条感知正在等待确认。' };
      sharing.add(id);
      try {
        if (!await allowed()) return { ok: false, message: '桌面感知、发送和工坊记录授权均需启用。' };
        const reading = await sample(stillOpen);
        if (reading?.reason === 'denied') return { ok: false, message: '授权或目标已变更，本次未发送。' };
        const state = reading?.state;
        if (reading?.ok !== true || !['active', 'idle'].includes(state)) return { ok: false, message: '无法确认当前桌面的活跃状态。' };
        if (!stillOpen()) return { ok: false, message: '工坊窗口不可用。' };
        const { response } = await review(record.win, {
          type: 'question', title: '分享一条桌面感知', message: `发送桌面状态「${state === 'idle' ? '空闲' : '活跃'}」？`,
          detail: `${base.href}\n工坊会把这条状态保存为仅号主可见的观察记录。`,
          buttons: ['取消', '确认发送'], defaultId: 0, cancelId: 0, noLink: true,
        });
        if (response !== 1) return { ok: true, cancelled: true };
        if (!await allowed() || !stillOpen()) return { ok: false, message: '授权或目标已变更，本次未发送。' };
        const controller = new AbortController();
        record.pending.add(controller);
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const target = new URL('api/v1/agent/observations/desktop', base);
          const result = await record.profile.fetch(target.href, {
            method: 'POST', credentials: 'include', redirect: 'error', signal: controller.signal,
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ event_id: randomUUID(), state }),
          });
          if (result.ok && (await result.json()).ok === true) return { ok: true };
          return { ok: false, message: '工坊未接受这条感知。请检查当前窗口的号主登录。' };
        } catch {
          return { ok: false, message: '未收到工坊的确认回执。' };
        } finally {
          clearTimeout(timer);
          record.pending.delete(controller);
        }
      } finally {
        sharing.delete(id);
      }
    },
    abortShares(id) {
      for (const controller of windows.get(id)?.pending ?? []) controller.abort();
    },
    close(id) { windows.get(id)?.win.destroy(); },
    dispose() { for (const { win } of windows.values()) win.destroy(); },
  };
}
