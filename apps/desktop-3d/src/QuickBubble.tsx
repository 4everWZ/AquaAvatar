import React from 'react';

export interface QuickBubbleProps {
  message: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  sending?: boolean;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

/**
 * Fixed-screen-coordinate quick chat bubble.
 * Stays anchored to the bottom-left viewport corner so it never shakes while Aqua walks.
 */
export function QuickBubble({
  message,
  draft,
  onDraftChange,
  onSend,
  sending = false,
  onPointerEnter,
  onPointerLeave,
}: QuickBubbleProps) {
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && draft.trim()) {
      event.preventDefault();
      onSend();
    }
  };

  return (
    <section
      className="quick-bubble"
      aria-label="Aqua 快捷对话框"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <p className="quick-bubble__text">{message}</p>
      <div className="quick-bubble__composer">
        <input
          className="quick-bubble__input"
          type="text"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="和 Aqua 说点什么…"
          disabled={sending}
        />
        <button
          className="quick-bubble__send"
          type="button"
          onClick={onSend}
          disabled={sending || !draft.trim()}
        >
          发送
        </button>
      </div>
    </section>
  );
}
