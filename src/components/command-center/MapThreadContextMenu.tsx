import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { WorkspaceInfo } from "../../types";

export type MapThreadContextMenuProps = {
  open: boolean;
  anchor: { x: number; y: number } | null;
  threadId: string;
  threadName: string;
  workspace: WorkspaceInfo | null;
  onClose: () => void;
  onConnect?: () => void;
  onNewThreadInWorkspace?: () => void;
  onArchive?: () => void;
  onCopyThreadId?: () => void;
  onFrameThisThread?: () => void;
};

export function MapThreadContextMenu({
  open,
  anchor,
  threadId,
  threadName,
  workspace,
  onClose,
  onConnect,
  onNewThreadInWorkspace,
  onArchive,
  onCopyThreadId,
  onFrameThisThread,
}: MapThreadContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  const runAndClose = useCallback(
    (fn: () => void) => {
      fn();
      onClose();
    },
    [onClose],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const el = menuRef.current;
      if (!el?.contains(e.target as globalThis.Node)) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, onClose]);

  if (!open || !anchor || !workspace || typeof document === "undefined") {
    return null;
  }

  const pad = 8;
  const estW = 240;
  const estH = 360;
  const left = Math.min(Math.max(pad, anchor.x), window.innerWidth - estW - pad);
  const top = Math.min(Math.max(pad, anchor.y), window.innerHeight - estH - pad);

  return createPortal(
    <div
      ref={menuRef}
      className="cc-map-pane-menu cc-map-pane-menu--thread"
      role="menu"
      aria-label={`Agent ${threadName}`}
      data-testid="cc-thread-context-menu"
      style={{ position: "fixed", left, top, zIndex: 10_000 }}
    >
      <div className="cc-map-pane-menu__head" title={threadId}>
        {threadName}
      </div>
      {onConnect ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onConnect)}
        >
          Connect project
        </button>
      ) : null}
      {onNewThreadInWorkspace ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onNewThreadInWorkspace)}
        >
          New agent in this project
        </button>
      ) : null}
      {onFrameThisThread ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onFrameThisThread)}
        >
          Focus this agent
        </button>
      ) : null}
      <div className="cc-map-pane-menu__sep" role="separator" />
      {onCopyThreadId ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onCopyThreadId)}
        >
          Copy agent ID
        </button>
      ) : null}
      {onArchive ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--danger"
          role="menuitem"
          onClick={() => runAndClose(onArchive)}
        >
          Archive agent
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
