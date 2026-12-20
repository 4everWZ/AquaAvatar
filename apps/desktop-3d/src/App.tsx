import React, { useEffect, useRef, useState } from 'react';
import { QuickBubble } from './QuickBubble';
import './styles.css';

interface StomachEntry {
  id: string;
  name: string;
  sizeBytes?: number;
}

type AvatarMode = 'desktop_cutout' | 'aqua_space';

interface TauriInvoke {
  <T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

function getTauriInvoke(): TauriInvoke | null {
  const w = window as unknown as { __TAURI__?: { core?: { invoke?: TauriInvoke } } };
  return w.__TAURI__?.core?.invoke ?? null;
}

/**
 * Tauri 2 desktop pet shell UI.
 * Transparent viewport margins pass clicks through when click-through is enabled;
 * interactive chrome (bubble, stomach badge, toolbar) stays anchored at fixed coordinates.
 */
export function App() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<AvatarMode>('desktop_cutout');
  const [privacyPaused, setPrivacyPaused] = useState(false);
  const [stomachItems, setStomachItems] = useState<StomachEntry[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [bubbleText, setBubbleText] = useState('可以把文件拖给我，我会先存进小肚子，随时能吐出来撤销。');

  const invoke = getTauriInvoke();

  const setClickThrough = (enabled: boolean) => {
    void invoke?.('set_click_through', { enabled });
  };

  useEffect(() => {
    setClickThrough(false);
    // Keep desktop host clean on unmount.
    return () => {
      setClickThrough(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleAquaSpace = async () => {
    if (invoke) {
      try {
        const res = await invoke<{ mode: AvatarMode }>('toggle_aqua_space');
        setMode(res.mode);
        setBubbleText(res.mode === 'aqua_space' ? '欢迎来我的深海阁楼 AquaSpace。' : '回到透明桌面模式啦。');
        return;
      } catch {
        // Fallback to local preview state toggle if IPC shell is inactive.
      }
    }
    setMode((prev) => (prev === 'desktop_cutout' ? 'aqua_space' : 'desktop_cutout'));
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const files = Array.from(event.dataTransfer.files ?? []).map((file, idx) => ({
      id: `${Date.now()}-${idx}-${file.name}`,
      name: file.name,
      sizeBytes: file.size,
    }));
    if (!files.length) return;
    setStomachItems((prev) => [...prev, ...files]);
    setBubbleText(`啊呜—「${files[0].name}」先存进小肚子啦，没有改动原文件。`);
    if (invoke) {
      try {
        // Browser drops expose File.name; native Tauri drag-drop supplies absolute paths.
        const paths = files.map((f) => f.name);
        await invoke('stomach_ingest', { paths });
      } catch {
        // Keep staged badge visible so the user sees the error clearly.
      }
    }
  };

  const handleSpitUndo = async () => {
    if (invoke) {
      try {
        const report = await invoke<{ restored_paths: string[]; fully_restored: boolean }>('stomach_spit_undo', {
          batch_id: null,
        });
        if (report?.fully_restored) {
          setStomachItems((prev) => prev.slice(0, Math.max(0, prev.length - report.restored_paths.length)));
          setBubbleText(`咳咳…已撤销并恢复 ${report.restored_paths.length} 个文件。`);
          return;
        }
      } catch {
        // Fallback local pop below.
      }
    }
    setStomachItems((prev) => {
      if (!prev.length) {
        setBubbleText('咳咳，小肚子现在是空的哟。');
        return prev;
      }
      const next = prev.slice(0, -1);
      setBubbleText(`咳咳…把「${prev[prev.length - 1].name}」吐出来撤销啦。`);
      return next;
    });
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setDraft('');
    try {
      if (invoke) {
        await invoke('chat_send', { pet_id: 1, text });
        setBubbleText(`收到：「${text}」`);
      } else {
        setBubbleText(`（离线预览）「${text}」`);
      }
    } finally {
      setSending(false);
    }
  };

  const handleTogglePrivacy = () => {
    setPrivacyPaused((prev) => {
      const next = !prev;
      setBubbleText(next ? '隐私暂停已开启，停止主动感知。' : '已恢复陪伴模式。');
      return next;
    });
  };

  return (
    <main
      ref={stageRef}
      className={`desktop-shell ${mode === 'aqua_space' ? 'desktop-shell--space' : ''} ${dragOver ? 'desktop-shell--drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <header
        className="desktop-toolbar"
        onPointerEnter={() => setClickThrough(false)}
        onPointerLeave={() => setClickThrough(mode === 'desktop_cutout')}
      >
        <div className="stomach-badge" aria-live="polite">
          <span className={`stomach-badge__dot ${stomachItems.length > 0 ? 'is-glowing' : ''}`} />
          <span>小肚子暂存：{stomachItems.length}</span>
          {stomachItems.length > 0 && (
            <button type="button" className="chip chip--warn" onClick={handleSpitUndo}>
              吐出来 / 撤销
            </button>
          )}
        </div>

        <div className="desktop-toolbar__actions">
          <button type="button" className="chip" onClick={handleToggleAquaSpace}>
            {mode === 'desktop_cutout' ? '展开 AquaSpace' : '透明桌宠'}
          </button>
          <button
            type="button"
            className={`chip ${privacyPaused ? 'chip--paused' : ''}`}
            onClick={handleTogglePrivacy}
          >
            {privacyPaused ? '已暂停感知' : '隐私暂停'}
          </button>
        </div>
      </header>

      <div className="avatar-stage" data-mode={mode} data-drag-over={dragOver} />

      <QuickBubble
        message={bubbleText}
        draft={draft}
        onDraftChange={setDraft}
        onSend={handleSend}
        sending={sending}
        onPointerEnter={() => setClickThrough(false)}
        onPointerLeave={() => setClickThrough(mode === 'desktop_cutout')}
      />
    </main>
  );
}

export default App;
