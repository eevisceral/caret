import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { isMacPlatform } from "../../utils/platformPaths";
import type { DockMode } from "./CommandMinimapDock";

export type MapPaneContextMenuAnchor = { x: number; y: number };

export type MapPaneContextMenuProps = {
  open: boolean;
  anchor: MapPaneContextMenuAnchor | null;
  onClose: () => void;
  onFitView: () => void;
  onResetLayout: () => void;
  /** Register another folder as a workspace (native picker). */
  onAddWorkspace?: () => void;
  /** Workspaces in map order (e.g. sortWorkspacesForMap). */
  workspaces: { id: string; name: string }[];
  onNewThreadInWorkspace?: (workspaceId: string) => void;
  onRemoveWorkspace?: (workspaceId: string) => void;
  minimapMode: DockMode;
  onShowMinimap: () => void;
  onHideMinimap: () => void;
};

export function MapPaneContextMenu({
  open,
  anchor,
  onClose,
  onFitView,
  onResetLayout,
  onAddWorkspace,
  workspaces,
  onNewThreadInWorkspace,
  onRemoveWorkspace,
  minimapMode,
  onShowMinimap,
  onHideMinimap,
}: MapPaneContextMenuProps) {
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

  if (!open || !anchor || typeof document === "undefined") {
    return null;
  }

  const isMac = isMacPlatform();
  const kbdF = isMac ? "⌘F" : "Ctrl+F";
  const kbdR = isMac ? "⌘R" : "Ctrl+R";
  const pad = 8;
  const estW = 220;
  const estH = 240;
  const longWorkspaceList =
    workspaces.length > 0 && (onNewThreadInWorkspace || onRemoveWorkspace);
  const left = Math.min(Math.max(pad, anchor.x), window.innerWidth - estW - pad);
  const top = Math.min(Math.max(pad, anchor.y), window.innerHeight - estH - pad);

  return createPortal(
    <div
      ref={menuRef}
      className={
        "cc-map-pane-menu" + (longWorkspaceList ? " cc-map-pane-menu--scroll" : "")
      }
      role="menu"
      aria-label="Map actions"
      data-testid="cc-map-pane-menu"
      style={{ position: "fixed", left, top, zIndex: 10_000 }}
    >
      <button
        type="button"
        className="cc-map-pane-menu__item cc-font-mono"
        role="menuitem"
        onClick={() => runAndClose(onFitView)}
      >
        Fit view <kbd className="cc-kbd">{kbdF}</kbd>
      </button>
      <button
        type="button"
        className="cc-map-pane-menu__item cc-font-mono"
        role="menuitem"
        onClick={() => runAndClose(onResetLayout)}
      >
        Reset layout <kbd className="cc-kbd">{kbdR}</kbd>
      </button>
      <div className="cc-map-pane-menu__sep" role="separator" />
      {minimapMode === "hidden" ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onShowMinimap)}
        >
          Show minimap
        </button>
      ) : (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onHideMinimap)}
        >
          Hide minimap
        </button>
      )}
      {onAddWorkspace ? (
        <button
          type="button"
          className="cc-map-pane-menu__item cc-font-mono"
          role="menuitem"
          onClick={() => runAndClose(onAddWorkspace)}
        >
          Add workspace
        </button>
      ) : null}
      {workspaces.length > 0 && (onNewThreadInWorkspace || onRemoveWorkspace) ? (
        <>
          <div className="cc-map-pane-menu__sep" role="separator" />
          {workspaces.length > 2 ? (
            <details className="cc-map-pane-menu__details">
              <summary className="cc-map-pane-menu__summary cc-font-mono">
                Workspace actions…
              </summary>
              {onNewThreadInWorkspace ? (
                <div
                  className="cc-map-pane-menu__sub"
                  data-cc-onboarding="pane-new-thread"
                >
                  {workspaces.length === 1 ? "New agent" : "New agent in…"}
                </div>
              ) : null}
              {onNewThreadInWorkspace
                ? (
                    workspaces.length === 1 ? [workspaces[0]] : workspaces
                  ).map((w) => (
                    <button
                      key={`new-${w.id}`}
                      type="button"
                      className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--thread"
                      role="menuitem"
                      title={w.name}
                      onClick={() => runAndClose(() => onNewThreadInWorkspace(w.id))}
                    >
                      {workspaces.length === 1 ? "Spawn agent" : w.name}
                    </button>
                  ))
                : null}
              {onRemoveWorkspace ? (
                <div className="cc-map-pane-menu__sub">Remove from list</div>
              ) : null}
              {onRemoveWorkspace
                ? workspaces.map((w) => (
                    <button
                      key={`rem-${w.id}`}
                      type="button"
                      className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--thread cc-map-pane-menu__item--danger"
                      role="menuitem"
                      title={w.name}
                      onClick={() => runAndClose(() => onRemoveWorkspace(w.id))}
                    >
                      {w.name}
                    </button>
                  ))
                : null}
            </details>
          ) : (
            <>
              {onNewThreadInWorkspace ? (
                <div
                  className="cc-map-pane-menu__sub"
                  data-cc-onboarding="pane-new-thread"
                >
                  {workspaces.length === 1 ? "New agent" : "New agent in…"}
                </div>
              ) : null}
              {onNewThreadInWorkspace
                ? (
                    workspaces.length === 1 ? [workspaces[0]] : workspaces
                  ).map((w) => (
                    <button
                      key={`new-${w.id}`}
                      type="button"
                      className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--thread"
                      role="menuitem"
                      title={w.name}
                      onClick={() => runAndClose(() => onNewThreadInWorkspace(w.id))}
                    >
                      {workspaces.length === 1 ? "Spawn agent" : w.name}
                    </button>
                  ))
                : null}
              {onRemoveWorkspace ? (
                <div className="cc-map-pane-menu__sub">Remove from list</div>
              ) : null}
              {onRemoveWorkspace
                ? workspaces.map((w) => (
                    <button
                      key={`rem-${w.id}`}
                      type="button"
                      className="cc-map-pane-menu__item cc-font-mono cc-map-pane-menu__item--thread cc-map-pane-menu__item--danger"
                      role="menuitem"
                      title={w.name}
                      onClick={() => runAndClose(() => onRemoveWorkspace(w.id))}
                    >
                      {w.name}
                    </button>
                  ))
                : null}
            </>
          )}
        </>
      ) : null}
    </div>,
    document.body,
  );
}
