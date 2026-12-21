// Only native events provide paths. A browser File.name cannot identify a local file.
export function connectStomach(tauri, onItems, onStatus) {
  const invoke = tauri?.core?.invoke;
  let active = true;
  let unsubscribe;
  let queue = Promise.resolve();

  function schedule(action) {
    queue = queue.then(async () => {
      if (!active || !invoke) return;
      let result;
      try {
        if (action) {
          onStatus('正在等待文件操作回执…');
          result = await action();
        }
      } catch {
        result = '操作未确认，请检查文件状态。';
      }
      try {
        const items = await invoke('stomach_items');
        if (active) onItems(items.map(({ item_id, file_name }) => ({ id: item_id, name: file_name })));
      } catch {
        result = (result ?? '') + ' 暂存列表未同步。';
      }
      if (active && result) onStatus(result);
    });
    return queue;
  }

  const webview = tauri?.webview?.getCurrentWebview();
  if (webview && invoke) {
    webview.onDragDropEvent(({ payload }) => {
      if (payload.type !== 'drop' || !payload.paths.length) return;
      return schedule(async () => {
        const added = await invoke('stomach_ingest', { paths: payload.paths });
        return `已暂存 ${added.length} 项，原文件未移动。`;
      });
    }).then(stop => { if (active) unsubscribe = stop; else stop(); })
      .catch(() => { if (active) onStatus('系统拖放不可用。'); });
  }
  return {
    refresh: () => schedule(),
    release: itemId => schedule(async () => {
      const item = await invoke('stomach_release', { itemId });
      return `已退回「${item.file_name}」，原文件未移动。`;
    }),
    undo: () => schedule(async () => {
      const report = await invoke('stomach_spit_undo', { batchId: null });
      const count = report.restored_paths.length;
      return report.fully_restored ? `已恢复 ${count} 个文件。`
        : `已恢复 ${count} 个文件，剩余 ${report.conflict_count} 处冲突。`;
    }),
    dispose() { active = false; unsubscribe?.(); },
  };
}
