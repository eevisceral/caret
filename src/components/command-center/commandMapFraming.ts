import type { FitViewOptions, Node } from "@xyflow/react";
import {
  AGENT_UNIT_NODE_HEIGHT,
  AGENT_UNIT_NODE_WIDTH,
  flowIslandFrameUnionRect,
} from "../../utils/commandMapLayout";

/**
 * fitView padding is a React Flow ratio of viewport width/height. Slightly looser values keep
 * workspace deck frames and thread cards readable; first-open uses a longer ease-in.
 */
export const MAP_FIT = {
  firstOpen: { padding: 0.36, duration: 420 as const },
  frame: { padding: 0.34, duration: 360 as const },
  /**
   * Tight fit of the Kenney island playfield in the map pane (Mod workspace hops, Mod+F with workspace only, “frame zone”).
   * Low padding = strong zoom; small margin so labels / rim don’t feel clipped.
   */
  workspaceIsland: { padding: 0.08, duration: 300 as const },
  /** Mod+/, Mod+arrows, Mod+1–9 — same island fit as `workspaceIsland`; instant hop avoids subpixel seams during zoom ease. */
  workspaceCycle: { padding: 0.08, duration: 0 as const },
} as const;

/** Tighter framing when only a few islands exist — map feels like a small chart, not an ocean. */
export function mapFitPaddingForWorkspaceCount(workspaceCount: number): number {
  const n = Math.max(0, workspaceCount);
  if (n <= 2) {
    return 0.16;
  }
  if (n <= 4) {
    return 0.22;
  }
  return 0.28;
}

/**
 * Optional aesthetic zoom-out floor for few-workspace maps (larger = less “empty sea”).
 * Do **not** use this for React Flow’s `minZoom` or `fitView` options: a high floor prevents
 * `fitView` from zooming out enough to include every node when the graph extent is large.
 */
export function mapMinZoomFloorForWorkspaceCount(zoneCount: number): number {
  const n = Math.max(0, zoneCount);
  if (n === 0) {
    return 0.22;
  }
  if (n <= 2) {
    return 0.42;
  }
  if (n <= 4) {
    return 0.32;
  }
  if (n <= 6) {
    return 0.26;
  }
  return 0.2;
}

/**
 * Must match `<ReactFlow maxZoom={…} />` / `fitViewOptions` on the map so
 * programmatic fits do not overshoot and get clamped on the next frame (jank).
 */
export const MAP_VIEW_MAX_ZOOM = 1.8 as const;

export type MapFitBase = (typeof MAP_FIT)[keyof typeof MAP_FIT];

export function mapFitViewOptions(
  base: MapFitBase,
  minZoom: number,
): Pick<FitViewOptions, "padding" | "duration" | "minZoom" | "maxZoom"> {
  return {
    padding: base.padding,
    duration: base.duration,
    minZoom,
    maxZoom: MAP_VIEW_MAX_ZOOM,
  };
}

/**
 * “Fit all” / hotkey fit: same max zoom and dynamic padding as initial
 * {@link mapFitPaddingForWorkspaceCount} so the full-map framing matches `fitViewOptions` on the pane.
 */
export function mapFitAllViewOptions(
  padding: number,
  minZoom: number,
  duration: number,
): Pick<FitViewOptions, "padding" | "duration" | "minZoom" | "maxZoom"> {
  return {
    padding,
    duration,
    minZoom,
    maxZoom: MAP_VIEW_MAX_ZOOM,
  };
}

/**
 * Snap React Flow pan (`translate` in px) to **device** pixels so CSS transforms (islands, agents) and
 * the pirate sea canvas (`tx * devicePixelRatio` in `setTransform`) share one raster grid.
 * Without this, top-row zones (smaller flow `cy`) often land on fractional `ty`; the canvas vs CSS
 * compositor rounds differently and a 1px horizontal “hairline” appears at medium–large panes.
 */
export function snapViewportTranslation(x: number, y: number): { x: number; y: number } {
  if (typeof window === "undefined") {
    return { x: Math.round(x), y: Math.round(y) };
  }
  const dpr = window.devicePixelRatio || 1;
  return {
    x: Math.round(x * dpr) / dpr,
    y: Math.round(y * dpr) / dpr,
  };
}

/**
 * Pairs with React Flow’s `setViewport` — `padding` is the same ratio as `fitView` options (0–0.5).
 * Centers the **flow-space** `rect` in the pane in screen space.
 */
export function viewportToFitFlowRect(
  flowRect: { x: number; y: number; width: number; height: number },
  paneWidth: number,
  paneHeight: number,
  minZoom: number,
  maxZoom: number,
  padding: number,
): { x: number; y: number; zoom: number } {
  const padX = padding * paneWidth;
  const padY = padding * paneHeight;
  const availW = Math.max(1, paneWidth - 2 * padX);
  const availH = Math.max(1, paneHeight - 2 * padY);
  const zRaw = Math.min(availW / flowRect.width, availH / flowRect.height);
  const zoom = Math.max(minZoom, Math.min(maxZoom, zRaw));
  const cx = flowRect.x + flowRect.width / 2;
  const cy = flowRect.y + flowRect.height / 2;
  const x = paneWidth * 0.5 - cx * zoom;
  const y = paneHeight * 0.5 - cy * zoom;
  const snapped = snapViewportTranslation(x, y);
  return { x: snapped.x, y: snapped.y, zoom };
}

/**
 * Defer one frame + layout read so React Flow can measure nodes after a state update
 * (e.g. dismissing a menu) before fitView.
 */
export function scheduleLayoutFrame(fn: () => void): void {
  if (typeof requestAnimationFrame === "undefined") {
    queueMicrotask(fn);
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(fn);
  });
}

function flowRectUnion(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const maxX = Math.max(a.x + a.width, b.x + b.width);
  const maxY = Math.max(a.y + a.height, b.y + b.height);
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function nodeFlowRect(n: Node): { x: number; y: number; width: number; height: number } {
  const w = n.measured?.width ?? n.width ?? AGENT_UNIT_NODE_WIDTH;
  const h = n.measured?.height ?? n.height ?? AGENT_UNIT_NODE_HEIGHT;
  return { x: n.position.x, y: n.position.y, width: w, height: h };
}

/**
 * Extent for “fit all workspaces”: every island (visual zone) plus every flow node so
 * `fitView` (which only sees nodes) cannot miss a whole project zone or a dragged pin.
 */
export function mapFitAllExtentRect(zoneCount: number, nodes: Node[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  const island = flowIslandFrameUnionRect(zoneCount);
  const fromNodes = nodes.map(nodeFlowRect);
  const parts: { x: number; y: number; width: number; height: number }[] = [];
  if (island) {
    parts.push(island);
  }
  parts.push(...fromNodes);
  if (parts.length === 0) {
    return null;
  }
  return parts.reduce((acc, p) => flowRectUnion(acc, p));
}
