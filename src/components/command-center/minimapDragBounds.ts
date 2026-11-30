const ROOT_OBSTACLE_SELECTOR = ".cc-deck-island, .cc-event-log, .cc-thread-dock";

export type InsetRect = { left: number; top: number; right: number; bottom: number };

/** Caps drag nudge when the map pane is small so ±480px doesn’t shove the dock off a tiny viewport. */
export function minimapDragFallbackLimit(
  flowWidth: number,
  flowHeight: number,
  configuredMax = 480,
): number {
  const w = Math.max(0, flowWidth);
  const h = Math.max(0, flowHeight);
  return Math.max(24, Math.min(configuredMax, w * 0.45, h * 0.45, 280));
}

function applyObstacleToSafeInset(
  flow: DOMRectReadOnly,
  O: DOMRectReadOnly,
  edgePad: number,
  cur: InsetRect,
  touchPx: number,
): InsetRect {
  if (O.width <= 0 || O.height <= 0) {
    return cur;
  }
  const ix0 = Math.max(flow.left, O.left);
  const iy0 = Math.max(flow.top, O.top);
  const ix1 = Math.min(flow.right, O.right);
  const iy1 = Math.min(flow.bottom, O.bottom);
  if (ix1 <= ix0 || iy1 <= iy0) {
    return cur;
  }

  let { left: L, top: T, right: R, bottom: B } = cur;

  if (iy0 <= flow.top + touchPx) {
    T = Math.max(T, O.bottom + edgePad);
  }
  if (iy1 >= flow.bottom - touchPx) {
    B = Math.min(B, O.top - edgePad);
  }
  if (ix0 <= flow.left + touchPx) {
    L = Math.max(L, O.right + edgePad);
  }
  if (ix1 >= flow.right - touchPx) {
    R = Math.min(R, O.left - edgePad);
  }

  return { left: L, top: T, right: R, bottom: B };
}

export function computeMinimapSafeInsetRect(
  flow: DOMRectReadOnly,
  layoutRoot: Element,
  flowEl: Element,
  edgePad: number,
  innerPad: number,
): InsetRect {
  let cur: InsetRect = {
    left: flow.left + innerPad,
    top: flow.top + innerPad,
    right: flow.right - innerPad,
    bottom: flow.bottom - innerPad,
  };

  for (const el of layoutRoot.querySelectorAll(ROOT_OBSTACLE_SELECTOR)) {
    if (el instanceof HTMLElement) {
      cur = applyObstacleToSafeInset(flow, el.getBoundingClientRect(), edgePad, cur, 4);
    }
  }

  const controls = flowEl.querySelector(".react-flow__controls");
  if (controls instanceof HTMLElement) {
    cur = applyObstacleToSafeInset(flow, controls.getBoundingClientRect(), edgePad, cur, 4);
  }

  const minSpan = 32;
  if (cur.right - cur.left < minSpan || cur.bottom - cur.top < minSpan) {
    return {
      left: flow.left + innerPad,
      top: flow.top + innerPad,
      right: flow.right - innerPad,
      bottom: flow.bottom - innerPad,
    };
  }

  return cur;
}

export function clampMinimapOffset(args: {
  x: number;
  y: number;
  dockRect: DOMRectReadOnly;
  safe: InsetRect;
  fallback: number;
}): { x: number; y: number } {
  return clampMinimapOffsetFromBases({
    x: args.x,
    y: args.y,
    baseL: args.dockRect.left - args.x,
    baseR: args.dockRect.right - args.x,
    baseT: args.dockRect.top - args.y,
    baseB: args.dockRect.bottom - args.y,
    safe: args.safe,
    fallback: args.fallback,
  });
}

/** Bases = panel rect edges minus current translate (stable for the whole drag). */
export function clampMinimapOffsetFromBases(args: {
  x: number;
  y: number;
  baseL: number;
  baseR: number;
  baseT: number;
  baseB: number;
  safe: InsetRect;
  fallback: number;
}): { x: number; y: number } {
  const { x, y, baseL, baseR, baseT, baseB, safe, fallback } = args;
  const xMin = safe.left - baseL;
  const xMax = safe.right - baseR;
  const yMin = safe.top - baseT;
  const yMax = safe.bottom - baseB;

  if (xMin > xMax || yMin > yMax) {
    const spanX = Math.max(0, safe.right - safe.left);
    const spanY = Math.max(0, safe.bottom - safe.top);
    const cap = Math.max(
      24,
      Math.min(fallback, spanX * 0.45, spanY * 0.45, 280),
    );
    return {
      x: Math.max(-cap, Math.min(cap, x)),
      y: Math.max(-cap, Math.min(cap, y)),
    };
  }

  return {
    x: Math.min(xMax, Math.max(xMin, x)),
    y: Math.min(yMax, Math.max(yMin, y)),
  };
}
