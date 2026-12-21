import React, { useEffect, useRef, useState } from 'react';
import { QuickBubble } from './QuickBubble';
import './styles.css';
import { connectStomach } from './stomach.mjs';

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
  const [bubbleText, setBubbleText] = useState('');
  const stomach = useRef<ReturnType<typeof connectStomach> | null>(null);
  useEffect(() => {
    const bridge = connectStomach(
      (window as Window & { __TAURI__?: unknown }).__TAURI__, setStomachItems, setBubbleText,
    );
    stomach.current = bridge;
    void bridge.refresh();
    return () => { bridge.dispose(); stomach.current = null; };
  }, []);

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
    if (!invoke) setBubbleText('浏览器预览不暂存文件。');
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setDraft('');
    try {
      if (invoke) {
        await invoke('chat_send', { petId: 1, text });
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
          {stomachItems.map(item => (
            <button type="button" className="chip" key={item.id} onClick={() => stomach.current?.release(item.id)}>
              退回 {item.name}
            </button>
          ))}
          {invoke && <button type="button" className="chip chip--warn" onClick={() => stomach.current?.undo()}>
            撤销上次整理
          </button>}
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
