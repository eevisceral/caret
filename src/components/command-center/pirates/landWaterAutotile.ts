import {
  PIRATE_SHIP_BLOCKED_GIDS,
  TERRAIN_GRASS_GID,
  TERRAIN_SAND_FLOOR_GIDS,
  TERRAIN_SAND_POOL_CORNER_NE_GID,
  TERRAIN_SAND_POOL_CORNER_NW_GID,
  TERRAIN_SAND_POOL_CORNER_SE_GID,
  TERRAIN_SAND_POOL_CORNER_SW_GID,
  TERRAIN_SHORE_NE_GID,
  TERRAIN_SHORE_E_GID,
  TERRAIN_SHORE_N_GID,
  TERRAIN_SHORE_NW_GID,
  TERRAIN_SHORE_SE_GID,
  TERRAIN_SHORE_S_GID,
  TERRAIN_SHORE_SW_GID,
  TERRAIN_SHORE_W_GID,
} from "./kenneyPiratesTileCatalog";

/**
 * 4-bit land/water edge mask. Bit set = that cardinal neighbor is water (or out of bounds, treated as water).
 * N=0x8, E=0x4, S=0x2, W=0x1 (same bit order as Tiled/standard blob helpers).
 */
export const MASK_N = 0x8;
export const MASK_E = 0x4;
export const MASK_S = 0x2;
export const MASK_W = 0x1;
export type IslandAutotilePolicy = "compact" | "normal";

/**
 * OOB and non-land cells are treated as water for masking (global sea abuts the island).
 */
export function waterNeighborMask4(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  isLand: (x: number, y: number) => boolean,
): number {
  const waterAt = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= tw || y >= th) {
      return true;
    }
    return !isLand(x, y);
  };
  let m = 0;
  if (waterAt(tx, ty - 1)) {
    m |= MASK_N;
  }
  if (waterAt(tx + 1, ty)) {
    m |= MASK_E;
  }
  if (waterAt(tx, ty + 1)) {
    m |= MASK_S;
  }
  if (waterAt(tx - 1, ty)) {
    m |= MASK_W;
  }
  return m;
}

/**
 * GIDs for land cells from Kenney Monochrome Pirates `12-sample-map-overworld.tmx` terrain layer:
 * 4-neighbor autotile lookup after correlating (mask → dominant hand-placed GID), plus interior variety.
 * Ship / hull tiles are rejected via `rejectBlocked` at paint time.
 */
const MASK_TO_GID: readonly number[] = (() => {
  const t = new Array<number>(16).fill(0);
  /** Cardinal shores: water on W/E/N/S of the tile (see `autotileIslandLandGidForCell` note). */
  t[0x1] = TERRAIN_SHORE_W_GID;
  t[0x2] = TERRAIN_SHORE_S_GID;
  t[0x3] = TERRAIN_SHORE_SW_GID;
  t[0x4] = TERRAIN_SHORE_E_GID;
  t[0x5] = TERRAIN_GRASS_GID;
  t[0x6] = TERRAIN_SHORE_SE_GID;
  t[0x7] = TERRAIN_SHORE_N_GID;
  t[0x8] = TERRAIN_SHORE_N_GID;
  t[0x9] = TERRAIN_SHORE_NW_GID;
  t[0xa] = TERRAIN_GRASS_GID;
  t[0xb] = TERRAIN_SHORE_N_GID;
  t[0xc] = TERRAIN_SHORE_NE_GID;
  t[0xd] = TERRAIN_SHORE_N_GID;
  t[0xe] = TERRAIN_SHORE_S_GID;
  t[0xf] = TERRAIN_GRASS_GID; // 1×1 islet
  return t;
})();

const INTERIOR_GIDS: readonly number[] = TERRAIN_SAND_FLOOR_GIDS;
const INTERIOR_WEIGHTS: readonly number[] = [44, 24, 18, 14];

function pickInteriorGid(rng: () => number): number {
  const total = INTERIOR_WEIGHTS.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < INTERIOR_GIDS.length; i += 1) {
    r -= INTERIOR_WEIGHTS[i] ?? 0;
    if (r <= 0) {
      return INTERIOR_GIDS[i] ?? TERRAIN_GRASS_GID;
    }
  }
  return TERRAIN_GRASS_GID;
}

function isAllowedTerrainGid(g: number): boolean {
  if (g < 1 || g > 136) {
    return false;
  }
  return !PIRATE_SHIP_BLOCKED_GIDS.has(g);
}

/**
 * Land with no cardinal water (`mask === 0`) but exactly one diagonal **notch** of water — ring tile for a 1×1
 * pocket or one corner of a 2×2 pool. The diagonal cell must sit between two **land** cardinals from this cell
 * so open ocean / OOB is not mistaken for pool water.
 */
export function sandPoolCornerGidForCell(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  isLand: (x: number, y: number) => boolean,
): number | null {
  const waterDiag = (dx: number, dy: number): boolean => {
    const x = tx + dx;
    const y = ty + dy;
    if (x < 0 || y < 0 || x >= tw || y >= th) {
      return false;
    }
    if (isLand(x, y)) {
      return false;
    }
    let ax: number;
    let ay: number;
    let bx: number;
    let by: number;
    if (dx === 1 && dy === 1) {
      ax = tx + 1;
      ay = ty;
      bx = tx;
      by = ty + 1;
    } else if (dx === -1 && dy === 1) {
      ax = tx - 1;
      ay = ty;
      bx = tx;
      by = ty + 1;
    } else if (dx === 1 && dy === -1) {
      ax = tx + 1;
      ay = ty;
      bx = tx;
      by = ty - 1;
    } else if (dx === -1 && dy === -1) {
      ax = tx - 1;
      ay = ty;
      bx = tx;
      by = ty - 1;
    } else {
      return false;
    }
    return isLand(ax, ay) && isLand(bx, by);
  };
  const se = waterDiag(1, 1);
  const sw = waterDiag(-1, 1);
  const ne = waterDiag(1, -1);
  const nw = waterDiag(-1, -1);
  const n = (se ? 1 : 0) + (sw ? 1 : 0) + (ne ? 1 : 0) + (nw ? 1 : 0);
  if (n !== 1) {
    return null;
  }
  if (se) {
    return TERRAIN_SAND_POOL_CORNER_NW_GID;
  }
  if (sw) {
    return TERRAIN_SAND_POOL_CORNER_NE_GID;
  }
  if (ne) {
    return TERRAIN_SAND_POOL_CORNER_SW_GID;
  }
  return TERRAIN_SAND_POOL_CORNER_SE_GID;
}

/**
 * **Full** sandfloor interior (weighted GIDs 1/2/3/22) — not ocean shoreline, not water, not embedded
 * pool-ring wedges ({@link sandPoolCornerGidForCell}).
 */
export function isFullSandfloorInteriorLandCell(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  isLand: (x: number, y: number) => boolean,
): boolean {
  if (!isLand(tx, ty)) {
    return false;
  }
  if (waterNeighborMask4(tx, ty, tw, th, isLand) !== 0) {
    return false;
  }
  return sandPoolCornerGidForCell(tx, ty, tw, th, isLand) == null;
}

/**
 * Picks a terrain GID for a land cell from the 4-bit water-adjacency mask. Uses weighted interior grass
 * when mask is 0; otherwise a curated shore/corner/strip GID, or a safe fallback if blocked.
 */
export function autotileLandGidForMask(mask: number, interiorRng: () => number): number {
  return autotileLandGidForCell(-1, -1, 0, 0, null, mask, interiorRng);
}

/**
 * Same as {@link autotileLandGidForMask} but with optional cell coordinates + land predicate so
 * 2-bit corners can disambiguate **inner** (diagonal land) vs **outer** (diagonal water) like Kenney demos.
 * When `isLand` is null, only the 4-bit table is used (coordinates ignored).
 */
export function autotileLandGidForCell(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  isLand: null | ((x: number, y: number) => boolean),
  mask: number,
  interiorRng: () => number,
): number {
  const m = mask & 0xf;
  if (m === 0) {
    if (isLand) {
      const pool = sandPoolCornerGidForCell(tx, ty, tw, th, isLand);
      if (pool != null && isAllowedTerrainGid(pool)) {
        return pool;
      }
    }
    for (let t = 0; t < 8; t += 1) {
      const g = pickInteriorGid(interiorRng);
      if (isAllowedTerrainGid(g)) {
        return g;
      }
    }
    return TERRAIN_GRASS_GID;
  }
  if (isLand) {
    const landAt = (x: number, y: number) => (x >= 0 && y >= 0 && x < tw && y < th ? isLand(x, y) : false);
    // Convex outer corners vs inner 2-step corners (4,5,38,40): diagonal *into* the land fill must be land.
    const inner0x9 = m === 0x9 && landAt(tx - 1, ty - 1); // N+W → NW diagonal (matches Kenney 38)
    const inner0xc = m === 0xc && landAt(tx - 1, ty + 1); // N+E → SW diagonal → inner 40
    const inner0x3 = m === 0x3 && landAt(tx + 1, ty + 1); // S+W → SE diagonal → inner 4
    const inner0x6 = m === 0x6 && landAt(tx - 1, ty - 1); // S+E → NW diagonal → inner 5
    if (inner0xc) {
      const g = 40;
      if (isAllowedTerrainGid(g)) {
        return g;
      }
    }
    if (inner0x9) {
      const g = 38;
      if (isAllowedTerrainGid(g)) {
        return g;
      }
    }
    if (inner0x3) {
      const g = 4;
      if (isAllowedTerrainGid(g)) {
        return g;
      }
    }
    if (inner0x6) {
      const g = 5;
      if (isAllowedTerrainGid(g)) {
        return g;
      }
    }
  }
  const g0 = MASK_TO_GID[m] ?? TERRAIN_GRASS_GID;
  if (isAllowedTerrainGid(g0)) {
    return g0;
  }
  return TERRAIN_GRASS_GID;
}

/**
 * Minimal island autotile. `compact` is intentionally strict to keep small islands coherent.
 * `normal` keeps limited corner variation for larger islands without reintroducing path strips.
 */
export function autotileIslandLandGidForCell(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  isLand: (x: number, y: number) => boolean,
  mask: number,
  interiorRng: () => number,
  policy: IslandAutotilePolicy = "compact",
): number {
  const m = mask & 0xf;
  if (m === 0) {
    const pool = sandPoolCornerGidForCell(tx, ty, tw, th, isLand);
    if (pool != null && isAllowedTerrainGid(pool)) {
      return pool;
    }
    return pickInteriorGid(interiorRng);
  }
  if (m === 0xf) {
    return pickInteriorGid(interiorRng);
  }
  /**
   * Kenney shore tiles: dark “water” sits on the side that faces the sea; light sand + white foam faces inland.
   * Earlier code paired 21↔E and 39↔N (TMX column adjacency vs sprite orientation), which drew water toward
   * island interiors.
   */
  if (m === MASK_W) {
    return TERRAIN_SHORE_W_GID;
  }
  if (m === MASK_E) {
    return TERRAIN_SHORE_E_GID;
  }
  if (m === MASK_N) {
    return TERRAIN_SHORE_N_GID;
  }
  if (m === MASK_S) {
    return TERRAIN_SHORE_S_GID;
  }
  if (m === (MASK_N | MASK_W)) {
    return TERRAIN_SHORE_NW_GID;
  }
  if (m === (MASK_N | MASK_E)) {
    return TERRAIN_SHORE_NE_GID;
  }
  if (m === (MASK_S | MASK_W)) {
    return TERRAIN_SHORE_SW_GID;
  }
  if (m === (MASK_S | MASK_E)) {
    return TERRAIN_SHORE_SE_GID;
  }
  // Two opposite water edges (thin struts): still perimeter, so keep a shoreline-facing tile.
  if (m === (MASK_E | MASK_W)) {
    return TERRAIN_SHORE_W_GID;
  }
  if (m === (MASK_N | MASK_S)) {
    return TERRAIN_SHORE_N_GID;
  }
  // 3-water masks are still perimeter cells; map to a shoreline pointing away from the sole land neighbor.
  if (m === (MASK_N | MASK_E | MASK_S)) {
    return TERRAIN_SHORE_E_GID;
  }
  if (m === (MASK_N | MASK_W | MASK_S)) {
    return TERRAIN_SHORE_W_GID;
  }
  if (m === (MASK_E | MASK_S | MASK_W)) {
    return TERRAIN_SHORE_S_GID;
  }
  if (m === (MASK_N | MASK_E | MASK_W)) {
    return TERRAIN_SHORE_N_GID;
  }
  void policy;
  // Safety net: any non-interior land mask should still show as shoreline, never plain sand.
  return TERRAIN_SHORE_N_GID;
}
