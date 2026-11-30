import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type MapWaypointContextMenuProps = {
  open: boolean;
  anchor: { x: number; y: number } | null;
  label: string;
  onClose: () => void;
  onDelete: () => void;
};

export function MapWaypointContextMenu({
  open,
  anchor,
  label,
  onClose,
  onDelete,
}: MapWaypointContextMenuProps) {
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

  const pad = 8;
  const estW = 200;
  const estH = 48;
  const left = Math.min(Math.max(pad, anchor.x), window.innerWidth - estW - pad);
  const top = Math.min(Math.max(pad, anchor.y), window.innerHeight - estH - pad);

  return createPortal(
    <div
      ref={menuRef}
      className="cc-map-pane-menu"
      role="menu"
      aria-label={`Map pin ${label}`}
      data-testid="cc-waypoint-context-menu"
      style={{ position: "fixed", left, top, zIndex: 10_000 }}
    >
      <button
        type="button"
        className="cc-map-pane-menu__item cc-font-mono"
        role="menuitem"
        onClick={() => runAndClose(onDelete)}
      >
        Delete pin
      </button>
    </div>,
    document.body,
  );
}
