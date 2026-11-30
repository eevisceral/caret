import dagre from "dagre";
import { PIRATE_TILE_PX } from "../components/command-center/pirates/tileSheet";
import type { CommandMapNodePosition, WorkspaceInfo } from "../types";

/** Kenney map unit: scaled tile sprite + overhead name + status chip (must match `.cc-unit--kenney`). */
export const AGENT_UNIT_NODE_WIDTH = 80;
/** Includes plumbob + nameplate + status chip + 16px figure. */
export const AGENT_UNIT_NODE_HEIGHT = 58;

/** Separator for React Flow node ids (workspace + thread). IDs must not contain this sequence. */
export const FLOW_NODE_SEP = "::";

export function makeFlowNodeId(workspaceId: string, threadId: string): string {
  return `${workspaceId}${FLOW_NODE_SEP}${threadId}`;
}

export function parseFlowNodeId(
  id: string,
): { workspaceId: string; threadId: string } | null {
  const i = id.indexOf(FLOW_NODE_SEP);
  if (i <= 0 || i + FLOW_NODE_SEP.length >= id.length) {
    return null;
  }
  return {
    workspaceId: id.slice(0, i),
    threadId: id.slice(i + FLOW_NODE_SEP.length),
  };
}

const WP_PREFIX = "wp:";

export function makeWaypointFlowId(workspaceId: string, waypointId: string): string {
  return `${WP_PREFIX}${workspaceId}${FLOW_NODE_SEP}${waypointId}`;
}

export function parseWaypointFlowId(
  id: string,
): { workspaceId: string; waypointId: string } | null {
  if (!id.startsWith(WP_PREFIX)) {
    return null;
  }
  const rest = id.slice(WP_PREFIX.length);
  const i = rest.indexOf(FLOW_NODE_SEP);
  if (i <= 0 || i + FLOW_NODE_SEP.length >= rest.length) {
    return null;
  }
  return {
    workspaceId: rest.slice(0, i),
    waypointId: rest.slice(i + FLOW_NODE_SEP.length),
  };
}

const WSZONE_PREFIX = "wszone:";

export function makeWorkspaceDeckFlowId(workspaceId: string): string {
  return `${WSZONE_PREFIX}${workspaceId}`;
}

export function parseWorkspaceDeckFlowId(id: string): { workspaceId: string } | null {
  if (!id.startsWith(WSZONE_PREFIX)) {
    return null;
  }
  const workspaceId = id.slice(WSZONE_PREFIX.length);
  if (!workspaceId) {
    return null;
  }
  return { workspaceId };
}

/**
 * Inset from zone cell origin to the island canvas.
 * Set to 0 so neighboring workspace mounts tile edge-to-edge with no structural gap.
 */
export const MAP_ZONE_DECK_INSET = 0;

/** Island playfield in whole map tiles (must match {@link PIRATE_TILE_PX} autotile grid). */
export const MAP_ISLAND_TILES_W = 20;
export const MAP_ISLAND_TILES_H = 14;

export function workspaceDeckDimensions(): { width: number; height: number } {
  return {
    width: MAP_ISLAND_TILES_W * PIRATE_TILE_PX,
    height: MAP_ISLAND_TILES_H * PIRATE_TILE_PX,
  };
}

export function workspaceDeckPosition(origin: { x: number; y: number }): { x: number; y: number } {
  return { x: origin.x + MAP_ZONE_DECK_INSET, y: origin.y + MAP_ZONE_DECK_INSET };
}

/**
 * Zone-local top-left for an `agentUnit` node standing on deck tile `(tx, ty)`: sprite row centered on
 * the tile, feet flush with the tile bottom. Matches {@link PIRATE_TILE_PX} and {@link AGENT_UNIT_NODE_*}.
 */
export function agentUnitLocalTopLeftForLandCell(tx: number, ty: number): { x: number; y: number } {
  const tileLeft = MAP_ZONE_DECK_INSET + tx * PIRATE_TILE_PX;
  const tileTop = MAP_ZONE_DECK_INSET + ty * PIRATE_TILE_PX;
  return {
    x: tileLeft + (PIRATE_TILE_PX - AGENT_UNIT_NODE_WIDTH) / 2,
    y: tileTop + PIRATE_TILE_PX - AGENT_UNIT_NODE_HEIGHT,
  };
}

/** Flow-space top-left for an agent on land cell `(tx, ty)`. */
export function agentUnitFlowTopLeftForLandCell(
  zoneOrigin: { x: number; y: number },
  tx: number,
  ty: number,
): { x: number; y: number } {
  const l = agentUnitLocalTopLeftForLandCell(tx, ty);
  return { x: zoneOrigin.x + l.x, y: zoneOrigin.y + l.y };
}

/** The Kenney island canvas rect in world (flow) space — not a React Flow node. */
export function flowIslandFrameForZoneIndex(zoneIndex: number): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const o = zoneOriginForIndex(zoneIndex);
  const p = workspaceDeckPosition(o);
  const d = workspaceDeckDimensions();
  return { x: p.x, y: p.y, width: d.width, height: d.height };
}

/** Axis-aligned union of every workspace island (Kenney) frame — the visual “all workspaces” extent. */
export function flowIslandFrameUnionRect(
  zoneCount: number,
): { x: number; y: number; width: number; height: number } | null {
  if (zoneCount <= 0) {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxR = -Infinity;
  let maxB = -Infinity;
  for (let i = 0; i < zoneCount; i++) {
    const r = flowIslandFrameForZoneIndex(i);
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxR = Math.max(maxR, r.x + r.width);
    maxB = Math.max(maxB, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxR - minX, height: maxB - minY };
}

/**
 * Smallest `zoneIndex` whose island frame contains the flow point, or `null` if not on any island.
 * Use for map clicks so “workspace” means the land mass, not the full stride cell.
 */
export function zoneIndexByIslandFrameHit(
  p: { x: number; y: number },
  zoneCount: number,
): number | null {
  for (let wi = 0; wi < zoneCount; wi++) {
    const r = flowIslandFrameForZoneIndex(wi);
    if (
      p.x >= r.x &&
      p.x <= r.x + r.width &&
      p.y >= r.y &&
      p.y <= r.y + r.height
    ) {
      return wi;
    }
  }
  return null;
}

/** Zone cell size = deck + inset on both sides (one stride step per grid column/row). */
export const MAP_ZONE_STRIDE_X = MAP_ISLAND_TILES_W * PIRATE_TILE_PX + MAP_ZONE_DECK_INSET * 2;
export const MAP_ZONE_STRIDE_Y = MAP_ISLAND_TILES_H * PIRATE_TILE_PX + MAP_ZONE_DECK_INSET * 2;

/** First four workspaces: 2×2 in reading order, then two columns to the right (top/bottom pairs). */
const ZONE_GRID_2X2: readonly { col: number; row: number }[] = [
  { col: 0, row: 0 },
  { col: 1, row: 0 },
  { col: 0, row: 1 },
  { col: 1, row: 1 },
];

/**
 * Maps stable workspace order index (0-based) to a 2-wide row grid slot.
 * Order: fill a 2×2 block first (1–4), then add pairs of columns to the right (5 top, 6 bottom, 7 top, …).
 */
export function zoneGridSlotForIndex(index: number): { col: number; row: number } {
  if (index < 0) {
    return { col: 0, row: 0 };
  }
  if (index < 4) {
    return ZONE_GRID_2X2[index]!;
  }
  const k = index - 4;
  return { col: 2 + Math.floor(k / 2), row: k % 2 };
}

function gridBoundingMaxForZoneCount(zoneCount: number): { maxCol: number; maxRow: number } {
  if (zoneCount <= 0) {
    return { maxCol: -1, maxRow: -1 };
  }
  let maxC = 0;
  let maxR = 0;
  for (let i = 0; i < zoneCount; i++) {
    const s = zoneGridSlotForIndex(i);
    maxC = Math.max(maxC, s.col);
    maxR = Math.max(maxR, s.row);
  }
  return { maxCol: maxC, maxRow: maxR };
}

/**
 * Whether another workspace occupies the adjacent grid cell (for island corner radius / seam hints).
 */
export function zoneMapNeighborFlags(
  zoneIndex: number,
  zoneCount: number,
): { hasLeft: boolean; hasRight: boolean; hasTop: boolean; hasBottom: boolean } {
  if (zoneIndex < 0 || zoneIndex >= zoneCount) {
    return { hasLeft: false, hasRight: false, hasTop: false, hasBottom: false };
  }
  const s = zoneGridSlotForIndex(zoneIndex);
  const occupied = (col: number, row: number): boolean => {
    if (col < 0 || row < 0) {
      return false;
    }
    for (let i = 0; i < zoneCount; i++) {
      if (i === zoneIndex) {
        continue;
      }
      const t = zoneGridSlotForIndex(i);
      if (t.col === col && t.row === row) {
        return true;
      }
    }
    return false;
  };
  return {
    hasLeft: occupied(s.col - 1, s.row),
    hasRight: occupied(s.col + 1, s.row),
    hasTop: occupied(s.col, s.row - 1),
    hasBottom: occupied(s.col, s.row + 1),
  };
}

/** Flow-space margin around the occupied workspace grid for pan limits (world px). */
export const MAP_FLOW_EDGE_MARGIN = 100;

/**
 * Pan bounds that grow with workspace count: 1–2 projects get a small chart; 4+ rows/columns add
 * extent naturally. Empty map uses a modest starter rect.
 */
export function mapFlowTranslateExtent(zoneCount: number): [[number, number], [number, number]] {
  const m = MAP_FLOW_EDGE_MARGIN;
  if (zoneCount <= 0) {
    const { width, height } = workspaceDeckDimensions();
    const w = width + MAP_ZONE_DECK_INSET * 2 + m * 2;
    const h = height + MAP_ZONE_DECK_INSET * 2 + m * 2;
    return [[-m, -m], [w, h]];
  }
  const { maxCol, maxRow } = gridBoundingMaxForZoneCount(zoneCount);
  const usedCols = maxCol + 1;
  const usedRows = maxRow + 1;
  const maxX = usedCols * MAP_ZONE_STRIDE_X + m;
  const maxY = usedRows * MAP_ZONE_STRIDE_Y + m;
  return [[-m, -m], [maxX, maxY]];
}

export function workspaceZoneIndex(
  workspacesOrdered: { id: string }[],
  workspaceId: string,
): number {
  const i = workspacesOrdered.findIndex((w) => w.id === workspaceId);
  return i < 0 ? 0 : i;
}

export function zoneOriginForIndex(index: number): { x: number; y: number } {
  const { col, row } = zoneGridSlotForIndex(index);
  return { x: col * MAP_ZONE_STRIDE_X, y: row * MAP_ZONE_STRIDE_Y };
}

/**
 * Map a flow (world) point to a workspace index when that cell on the map grid
 * has a workspace. Aligns with `zoneOriginForIndex` / the command map deck layout.
 */
export function workspaceZoneIndexForFlowPoint(
  flow: { x: number; y: number },
  zoneCount: number,
): number | null {
  if (zoneCount <= 0) {
    return null;
  }
  const col = Math.floor(flow.x / MAP_ZONE_STRIDE_X);
  const row = Math.floor(flow.y / MAP_ZONE_STRIDE_Y);
  if (col < 0 || row < 0) {
    return null;
  }
  for (let i = 0; i < zoneCount; i++) {
    const s = zoneGridSlotForIndex(i);
    if (s.col === col && s.row === row) {
      return i;
    }
  }
  return null;
}

export function sortWorkspacesForMap(workspaces: WorkspaceInfo[]): WorkspaceInfo[] {
  return [...workspaces].sort((a, b) => {
    const ao = a.settings.sortOrder ?? 0;
    const bo = b.settings.sortOrder ?? 0;
    if (ao !== bo) {
      return Number(ao) - Number(bo);
    }
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) {
      return byName;
    }
    return a.id.localeCompare(b.id);
  });
}

export type ThreadOrderEntry = { workspaceId: string; threadId: string };

/**
 * Dagre layout for threads that do not yet have saved positions.
 * Chains all new nodes in `rankdir: LR` order (stable global order).
 */
export function layoutNewThreadPositions(
  ordered: ThreadOrderEntry[],
  saved: Record<string, CommandMapNodePosition | undefined>,
): Record<string, { x: number; y: number }> {
  const toLayout = ordered.filter((e) => saved[e.threadId] == null);
  if (toLayout.length === 0) {
    return {};
  }

  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: "LR",
    nodesep: 14,
    ranksep: 26,
    marginx: 26,
    marginy: 26,
  });

  for (const entry of toLayout) {
    g.setNode(entry.threadId, { width: AGENT_UNIT_NODE_WIDTH, height: AGENT_UNIT_NODE_HEIGHT });
  }
  for (let i = 0; i < toLayout.length - 1; i++) {
    g.setEdge(toLayout[i].threadId, toLayout[i + 1].threadId);
  }

  dagre.layout(g);

  const out: Record<string, { x: number; y: number }> = {};
  for (const entry of toLayout) {
    const n = g.node(entry.threadId);
    if (n && typeof n.x === "number" && typeof n.y === "number") {
      out[entry.threadId] = {
        x: n.x - AGENT_UNIT_NODE_WIDTH / 2,
        y: n.y - AGENT_UNIT_NODE_HEIGHT / 2,
      };
    }
  }
  return out;
}

export function mergeCommandPositions(
  saved: Record<string, CommandMapNodePosition>,
  computed: Record<string, { x: number; y: number }>,
): Record<string, CommandMapNodePosition> {
  const next = { ...saved };
  for (const [id, pos] of Object.entries(computed)) {
    next[id] = { ...next[id], x: pos.x, y: pos.y };
  }
  return next;
}

/** Drop entries whose thread id is not in the allowed set. */
export function pruneCommandMapPositions(
  positions: Record<string, CommandMapNodePosition>,
  validThreadIds: Set<string>,
): Record<string, CommandMapNodePosition> {
  const out: Record<string, CommandMapNodePosition> = {};
  for (const [id, pos] of Object.entries(positions)) {
    if (validThreadIds.has(id)) {
      out[id] = pos;
    }
  }
  return out;
}
