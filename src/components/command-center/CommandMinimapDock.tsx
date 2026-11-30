import { MiniMap, Panel, type Node } from "@xyflow/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  clampMinimapOffset,
  clampMinimapOffsetFromBases,
  computeMinimapSafeInsetRect,
  minimapDragFallbackLimit,
  type InsetRect,
} from "./minimapDragBounds";

const STORAGE_KEY = "caret.commandMinimapDock.v1";

export type DockMode = "open" | "collapsed" | "hidden";

export type PersistedDock = {
  x: number;
  y: number;
  mode: DockMode;
};

const LEGACY_DRAG_FALLBACK_MAX_PX = 480;
const EDGE_PAD = 6;
const INNER_PAD = 4;

function normalizeMode(raw: unknown): DockMode {
  if (raw === "open" || raw === "collapsed" || raw === "hidden") {
    return raw;
  }
  return "open";
}

/** Auto mode while the user has no saved minimap preference: hidden with few zones, open from four workspaces up. */
export function getDefaultCommandMinimapModeForWorkspaceCount(workspaceCount: number): DockMode {
  return workspaceCount >= 4 ? "open" : "hidden";
}

export type LoadedCommandMinimapDock = {
  dock: PersistedDock;
  /** When false, `dock.mode` tracks workspace count until the user customizes (then we persist). */
  persist: boolean;
};

/**
 * Read saved minimap dock, or defaults for the current workspace count when nothing is stored.
 * Existing `localStorage` entries always set `persist: true` so prior user choices stay intact.
 */
export function loadCommandMinimapDockState(workspaceCount: number): LoadedCommandMinimapDock {
  if (typeof window === "undefined") {
    return {
      dock: { x: 0, y: 0, mode: getDefaultCommandMinimapModeForWorkspaceCount(workspaceCount) },
      persist: false,
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        dock: { x: 0, y: 0, mode: getDefaultCommandMinimapModeForWorkspaceCount(workspaceCount) },
        persist: false,
      };
    }
    const p = JSON.parse(raw) as Partial<PersistedDock> & { mode?: unknown };
    const mode = normalizeMode(p.mode);
    const x = typeof p.x === "number" && Number.isFinite(p.x) ? p.x : 0;
    const y = typeof p.y === "number" && Number.isFinite(p.y) ? p.y : 0;
    return { dock: { x, y, mode }, persist: true };
  } catch {
    return { dock: { x: 0, y: 0, mode: "open" }, persist: true };
  }
}

function writeDock(p: PersistedDock): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...p,
        x: Number.isFinite(p.x) ? p.x : 0,
        y: Number.isFinite(p.y) ? p.y : 0,
      }),
    );
  } catch {
    /* ignore */
  }
}

function queryMinimapPanel(flowEl: Element): HTMLElement | null {
  return (
    (flowEl.querySelector(".react-flow__panel.cc-minimap-dock") as HTMLElement | null) ??
    (flowEl.querySelector(".cc-minimap-dock") as HTMLElement | null)
  );
}

export type CommandMinimapDockProps = {
  dock: PersistedDock;
  setDock: Dispatch<SetStateAction<PersistedDock>>;
  /** When false, position/mode are not written to `localStorage` (implicit workspace-count default). */
  persistMinimap?: boolean;
  /** Called when the user drags, expands, collapses, or when pending approvals auto-open the minimap. */
  onDockCustomized?: () => void;
  maskColor: string;
  nodeColor: string | ((node: Node) => string);
  nodeClassName: string | ((node: Node) => string);
  /** When true, dock chrome uses alert-style motion (pending approvals). */
  attentionActive?: boolean;
  /** Used to auto-expand once when count goes from 0 to positive. */
  pendingApprovalCount?: number;
  /** Map stage wrapper (e.g. `.cc-flow-wrap`) for bounds + panel query. */
  flowContainerRef?: RefObject<HTMLElement | null>;
  /** Deck root for overlapping chrome (HUD, log, command bar, agent dock). */
  layoutRootRef?: RefObject<HTMLElement | null>;
  /** Invalidate bounds when panels toggle without resizing the flow node. */
  layoutObstructionKey?: string | number;
  /** XYFlow minimap node click (flow coordinates); receives the public `node` object. */
  onNodeClick?: (event: ReactMouseEvent<Element>, node: Node) => void;
};

export function CommandMinimapDock({
  dock,
  setDock,
  persistMinimap = true,
  onDockCustomized,
  maskColor,
  nodeColor,
  nodeClassName,
  attentionActive = false,
  pendingApprovalCount = 0,
  flowContainerRef,
  layoutRootRef,
  layoutObstructionKey = 0,
  onNodeClick,
}: CommandMinimapDockProps) {
  const { x, y, mode } = dock;

  const safeInsetRef = useRef<InsetRect | null>(null);
  const dragFallbackRef = useRef(LEGACY_DRAG_FALLBACK_MAX_PX);
  const xRef = useRef(x);
  const yRef = useRef(y);
  xRef.current = x;
  yRef.current = y;

  const prevPendingRef = useRef(pendingApprovalCount);
  useEffect(() => {
    const prev = prevPendingRef.current;
    prevPendingRef.current = pendingApprovalCount;
    if (prev === 0 && pendingApprovalCount > 0) {
      setDock((d) =>
        d.mode === "collapsed" || d.mode === "hidden" ? { ...d, mode: "open" } : d,
      );
      onDockCustomized?.();
    }
  }, [pendingApprovalCount, onDockCustomized, setDock]);

  const [touchUi, setTouchUi] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const sync = () => setTouchUi(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!persistMinimap) {
      return;
    }
    writeDock({ x, y, mode });
  }, [x, y, mode, persistMinimap]);

  const measureAndClamp = useCallback(() => {
    const flowEl = flowContainerRef?.current;
    const root = layoutRootRef?.current;
    if (!flowEl || !root) {
      safeInsetRef.current = null;
      return;
    }
    const panel = queryMinimapPanel(flowEl);
    if (!panel) {
      return;
    }
    const flow = flowEl.getBoundingClientRect();
    dragFallbackRef.current = minimapDragFallbackLimit(
      flow.width,
      flow.height,
      LEGACY_DRAG_FALLBACK_MAX_PX,
    );
    const safe = computeMinimapSafeInsetRect(flow, root, flowEl, EDGE_PAD, INNER_PAD);
    safeInsetRef.current = safe;

    const d = panel.getBoundingClientRect();
    const c = clampMinimapOffset({
      x: xRef.current,
      y: yRef.current,
      dockRect: d,
      safe,
      fallback: dragFallbackRef.current,
    });
    if (c.x !== xRef.current || c.y !== yRef.current) {
      xRef.current = c.x;
      yRef.current = c.y;
      setDock((prev) =>
        prev.x === c.x && prev.y === c.y ? prev : { ...prev, x: c.x, y: c.y },
      );
    }
  }, [flowContainerRef, layoutRootRef, setDock]);

  useLayoutEffect(() => {
    measureAndClamp();
  }, [measureAndClamp, layoutObstructionKey, mode, touchUi]);

  useEffect(() => {
    const flowEl = flowContainerRef?.current;
    const root = layoutRootRef?.current;
    if (!flowEl || typeof ResizeObserver === "undefined") {
      return;
    }
    const ro = new ResizeObserver(() => {
      measureAndClamp();
    });
    ro.observe(flowEl);
    if (root) {
      ro.observe(root);
    }
    const onWin = () => measureAndClamp();
    window.addEventListener("resize", onWin);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onWin);
    };
  }, [flowContainerRef, layoutRootRef, measureAndClamp]);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    baseL: number;
    baseR: number;
    baseT: number;
    baseB: number;
    basesValid: boolean;
  } | null>(null);

  const onHandlePointerDown = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) {
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      const flowEl = flowContainerRef?.current;
      let baseL = 0;
      let baseR = 0;
      let baseT = 0;
      let baseB = 0;
      let basesValid = false;
      if (flowEl) {
        const panel = queryMinimapPanel(flowEl);
        if (panel) {
          const r = panel.getBoundingClientRect();
          baseL = r.left - x;
          baseR = r.right - x;
          baseT = r.top - y;
          baseB = r.bottom - y;
          basesValid = r.width > 4 && r.height > 4;
        }
      }
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: x,
        originY: y,
        baseL,
        baseR,
        baseT,
        baseB,
        basesValid,
      };
    },
    [flowContainerRef, x, y],
  );

  const onHandlePointerMove = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) {
        return;
      }
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      let nx = d.originX + dx;
      let ny = d.originY + dy;
      const safe = safeInsetRef.current;
      if (safe && d.basesValid && flowContainerRef?.current && layoutRootRef?.current) {
        const c = clampMinimapOffsetFromBases({
          x: nx,
          y: ny,
          baseL: d.baseL,
          baseR: d.baseR,
          baseT: d.baseT,
          baseB: d.baseB,
          safe,
          fallback: dragFallbackRef.current,
        });
        nx = c.x;
        ny = c.y;
      } else {
        const lim = dragFallbackRef.current;
        nx = Math.max(-lim, Math.min(lim, nx));
        ny = Math.max(-lim, Math.min(lim, ny));
      }
      setDock((prev) =>
        prev.x === nx && prev.y === ny ? prev : { ...prev, x: nx, y: ny },
      );
    },
    [flowContainerRef, layoutRootRef, setDock],
  );

  const onHandlePointerUp = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) {
        return;
      }
      dragRef.current = null;
      onDockCustomized?.();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    },
    [onDockCustomized],
  );

  const expand = useCallback(() => {
    onDockCustomized?.();
    setDock((prev) => ({ ...prev, mode: "open" }));
  }, [onDockCustomized, setDock]);

  const collapse = useCallback(() => {
    onDockCustomized?.();
    setDock((prev) => ({ ...prev, mode: "collapsed" }));
  }, [onDockCustomized, setDock]);

  const minimapFrameStyle = useMemo((): CSSProperties => {
    return touchUi ? { width: 168, height: 118 } : { width: 148, height: 104 };
  }, [touchUi]);

  const isCollapsed = mode === "collapsed";

  const panelClass = [
    "cc-minimap-dock",
    `cc-minimap-dock--${mode}`,
    attentionActive ? "cc-minimap-dock--attention" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (mode === "hidden") {
    return null;
  }

  return (
    <Panel
      position="bottom-right"
      className={panelClass}
      style={{ transform: `translate(${x}px, ${y}px)` }}
      data-cc-onboarding="minimap"
    >
      <div
        className={
          isCollapsed
            ? "cc-minimap-dock__chrome cc-minimap-dock__chrome--collapsed"
            : "cc-minimap-dock__chrome"
        }
        role="toolbar"
        aria-label="Minimap"
      >
        <button
          type="button"
          className="cc-minimap-dock__handle"
          aria-label="Drag minimap"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp}
          onPointerCancel={onHandlePointerUp}
        >
          <span className="cc-minimap-dock__grip" aria-hidden>
            <span />
            <span />
          </span>
        </button>
        {isCollapsed ? (
          <button
            type="button"
            className="cc-minimap-dock__icon-btn cc-minimap-dock__icon-btn--expand"
            onClick={expand}
            aria-label="Expand minimap"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M6 15l6-6 6 6"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : (
          <>
            <span className="cc-minimap-dock__chrome-spacer" aria-hidden />
            <div className="cc-minimap-dock__chrome-actions">
              <button
                type="button"
                className="cc-minimap-dock__icon-btn"
                onClick={collapse}
                aria-label="Collapse minimap"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M6 9l6 6 6-6"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          </>
        )}
      </div>
      {mode === "open" ? (
        <div className="cc-minimap-dock__map-shell">
          <MiniMap
            pannable
            zoomable
            nodeBorderRadius={4}
            nodeStrokeWidth={1}
            nodeColor={nodeColor}
            nodeClassName={nodeClassName}
            maskColor={maskColor}
            style={minimapFrameStyle}
            onNodeClick={onNodeClick}
          />
        </div>
      ) : null}
    </Panel>
  );
}
