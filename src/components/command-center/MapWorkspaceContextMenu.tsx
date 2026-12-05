import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { ThreadSummary, WorkspaceInfo } from "../../types";
import { revealInFileManagerLabel } from "../../utils/platformPaths";

export type MapWorkspaceContextMenuProps = {
  open: boolean;
  anchor: { x: number; y: number } | null;
  workspace: WorkspaceInfo | null;
  /** Most recently updated first. */
  recentThreads: ThreadSummary[];
  onClose: () => void;
  onConnect?: () => void;
  onNewIsolatedAgent?: () => void;
  onNewThread?: () => void;
  onSelectThread: (threadId: string) => void;
  onFrameWorkspace: () => void;
  onFocusWorkspace?: () => void;
  /** Reveal the workspace directory in the system file manager (Finder, Explorer, …). */
  onRevealInFileManager?: () => void;
  onCopyPath?: () => void;
  onRemoveWorkspace?: () => void;
  /** Designate this workspace as a bot-run department (org chart). */
  onToggleDepartment?: () => void;
  /** Current designation, for the toggle label. */
  isDepartment?: boolean;
};

export function MapWorkspaceContextMenu({
  open,
  anchor,
  workspace,
  recentThreads,
  onClose,
  onConnect,
  onNewThread,
  onNewIsolatedAgent,
  onSelectThread,
  onFrameWorkspace,
  onFocusWorkspace,
  onRevealInFileManager,
  onCopyPath,
  onRemoveWorkspace,
  onToggleDepartment,
  isDepartment = false,
}: MapWorkspaceContextMenuProps) {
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
  const estH = Math.min(
    420,
    120 + recentThreads.length * 36 + (onRevealInFileManager ? 40 : 0),
  );
  const left = Math.min(Math.max(pad, anchor.x), window.innerWidth - estW - pad);
  const top = Math.min(Math.max(pad, anchor.y), window.innerHeight - estH - pad);

  return createPortal(
    <div
      ref={menuRef}
      className="cc-map-pane-menu cc-map-pane-menu--workspace"
      role="menu"
      aria-label={`Workspace ${workspace.name}`}
      data-testid="cc-workspace-context-menu"
      style={{ position: "fixed", left, top, zIndex: 10_000 }}
    >
      <div className="cc-map-pane-menu__head" title={workspace.path}>
        {workspace.name}
      </div>
      {onConnect ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onConnect)}
        >
          Connect
        </button>
      ) : null}
      {onNewThread ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onNewThread)}
        >
          New agent
        </button>
      ) : null}
      {onToggleDepartment ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onToggleDepartment)}
        >
          {isDepartment ? "Remove department designation" : "Designate as bot-run department"}
        </button>
      ) : null}
      {onNewIsolatedAgent ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onNewIsolatedAgent)}
        >
          New isolated agent
        </button>
      ) : null}
      {recentThreads.length ? (
        <>
          <div className="cc-map-pane-menu__sub">Recent agents</div>
          {recentThreads.map((t) => (
            <button
              key={t.id}
              type="button"
              className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--thread"
              role="menuitem"
              title={t.name}
              onClick={() => runAndClose(() => onSelectThread(t.id))}
            >
              {t.name}
            </button>
          ))}
        </>
      ) : null}
      <div className="cc-map-pane-menu__sep" role="separator" />
      <button
        type="button"
        className="cc-map-pane-menu__item cc-font-mono"
        role="menuitem"
        onClick={() => runAndClose(onFrameWorkspace)}
      >
        Focus this zone
      </button>
      {onFocusWorkspace ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onFocusWorkspace)}
        >
          Set active workspace
        </button>
      ) : null}
      {onRevealInFileManager ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onRevealInFileManager)}
        >
          {revealInFileManagerLabel()}
        </button>
      ) : null}
      {onCopyPath ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onCopyPath)}
        >
          Copy project path
        </button>
      ) : null}
      {onRemoveWorkspace ? (
        <>
          <div className="cc-map-pane-menu__sep" role="separator" />
          <button
            type="button"
            className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--danger"
            role="menuitem"
            onClick={() => runAndClose(onRemoveWorkspace)}
          >
            Remove workspace
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
