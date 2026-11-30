import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

const STORAGE_KEY = "caret.cc.eventLogPanelWidthPx.v1";

/** Default matches former rail: ~min(300px, 22vw) on typical viewports. */
const DEFAULT_EVENT_LOG_PANEL_WIDTH_PX = 300;
const MIN_WIDTH_PX = 200;
const MAX_WIDTH_CAP_PX = 640;
const MAX_WIDTH_VIEWPORT_RATIO = 0.5;

function readStoredWidth(): number {
  if (typeof window === "undefined") {
    return DEFAULT_EVENT_LOG_PANEL_WIDTH_PX;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw == null) {
      return DEFAULT_EVENT_LOG_PANEL_WIDTH_PX;
    }
    const n = Number(raw);
    return Number.isFinite(n) ? n : DEFAULT_EVENT_LOG_PANEL_WIDTH_PX;
  } catch {
    return DEFAULT_EVENT_LOG_PANEL_WIDTH_PX;
  }
}

function clampWidthPx(w: number): number {
  if (typeof window === "undefined") {
    return Math.min(MAX_WIDTH_CAP_PX, Math.max(MIN_WIDTH_PX, Math.round(w)));
  }
  const max = Math.min(
    MAX_WIDTH_CAP_PX,
    Math.max(MIN_WIDTH_PX, Math.floor(window.innerWidth * MAX_WIDTH_VIEWPORT_RATIO)),
  );
  return Math.min(max, Math.max(MIN_WIDTH_PX, Math.round(w)));
}

type DragRef = { pointerId: number; startX: number; startW: number } | null;

/**
 * Persisted width for the command-center event log (right rail). Drives
 * `--cc-event-log-gutter` on `.cc-deck-split`. Handle sits on the left edge
 * of the log: drag left to widen, drag right to narrow.
 */
export function usePersistedEventLogPanelWidth() {
  const [widthPx, setWidthPx] = useState(() =>
    typeof window === "undefined"
      ? DEFAULT_EVENT_LOG_PANEL_WIDTH_PX
      : clampWidthPx(readStoredWidth()),
  );
  const widthRef = useRef(widthPx);
  widthRef.current = widthPx;
  const dragRef = useRef<DragRef>(null);

  const clamp = useCallback((w: number) => clampWidthPx(w), []);

  useEffect(() => {
    const onResize = () => {
      setWidthPx((w) => clamp(w));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clamp]);

  const persist = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(widthRef.current));
    } catch {
      /* ignore */
    }
  }, []);

  const endDrag = useCallback(
    (el: HTMLDivElement | null, pointerId: number) => {
      if (dragRef.current?.pointerId !== pointerId) {
        return;
      }
      dragRef.current = null;
      persist();
      if (el?.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    },
    [persist],
  );

  const onResizePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) {
        return;
      }
      e.preventDefault();
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startW: widthRef.current,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [],
  );

  const onResizePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (d === null || e.pointerId !== d.pointerId) {
        return;
      }
      // Left edge: moving pointer left (smaller X) widens the panel.
      const next = clamp(d.startW + (d.startX - e.clientX));
      setWidthPx(next);
    },
    [clamp],
  );

  const onResizePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      endDrag(e.currentTarget, e.pointerId);
    },
    [endDrag],
  );

  const onResizeLostPointerCapture = useCallback(() => {
    dragRef.current = null;
    persist();
  }, [persist]);

  return {
    widthPx: clamp(widthPx),
    onResizePointerDown,
    onResizePointerMove,
    onResizePointerUp,
    onResizeLostPointerCapture,
  };
}
