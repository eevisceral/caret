import {
  ISLAND_GOLD_PILE_GID,
  ISLAND_GOLD_PILE_MAX_PER_ISLAND,
  ISLAND_PALM_PAIRS,
  ISLAND_PALM_SMALL_GID,
  ISLAND_FLAG_SMALL_GID,
  ISLAND_ROWBOAT_LEFT_GID,
  ISLAND_ROWBOAT_RIGHT_GID,
  ISLAND_SINGLETON_DECOR_GIDS,
  ISLAND_SMALL_PALM_SPAWN_CHANCE,
  pickIslandGroundDecorRockGid,
} from "./kenneyPiratesTileCatalog";
import {
  closestLandCandidatesToBoatRun,
  collectLandNearTwoTileHorizontalRun,
  collectRowboatLeftCellsWithFallback,
  collectRowboatShorelineWaterLeftCells,
  isRowboatOneTileInlandNorthOrSouthShore,
  isRowboatShorelineOpenSeaWaterPair,
  isRowboatShoreStripFacingOpenSea,
  rowboatHasMinHorizontalLandRun,
} from "./islandRowboat";
import {
  AGENT_UNIT_NODE_HEIGHT,
  AGENT_UNIT_NODE_WIDTH,
  MAP_ZONE_DECK_INSET,
} from "../../../utils/commandMapLayout";
import {
  firstFullSandfloorCellInModel,
  flatLandCells,
  type IslandLandModel,
} from "./islandLandGrid";
import { isFullSandfloorInteriorLandCell, waterNeighborMask4 } from "./landWaterAutotile";
import { PIRATE_TILE_PX } from "./tileSheet";
import { mulberry32 } from "./seededRng";

/** Must match {@link WorkspaceIslandLayer} decor RNG: `islandSeed ^ decorSeed ^ 0x52dce729`. */
const ISLAND_DECOR_RNG_MIX = 0x52dce729;

const FLAG_NO_DECOR_RADIUS_TILES = 2;
const DECOR_MIN_SPACING_TILES = 1;

function pickFrom<T>(items: readonly T[], rng: () => number): T | null {
  if (items.length === 0) {
    return null;
  }
  return items[Math.floor(rng() * items.length)] ?? null;
}

function pickNearestUnoccupied(
  cells: readonly number[],
  tw: number,
  cx: number,
  cy: number,
  occupied: ReadonlySet<number>,
): number | null {
  let best: number | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const i of cells) {
    if (occupied.has(i)) {
      continue;
    }
    const tx = i % tw;
    const ty = Math.floor(i / tw);
    const d = (tx - cx) ** 2 + (ty - cy) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function gridCentroid(indices: readonly number[], tw: number): { x: number; y: number } {
  if (indices.length === 0) {
    return { x: 0, y: 0 };
  }
  let sx = 0;
  let sy = 0;
  for (const i of indices) {
    sx += i % tw;
    sy += Math.floor(i / tw);
  }
  return { x: sx / indices.length, y: sy / indices.length };
}

function countLandNeighbors4(isLand: readonly boolean[], tx: number, ty: number, tw: number, th: number): number {
  let n = 0;
  if (ty > 0 && isLand[(ty - 1) * tw + tx]) {
    n += 1;
  }
  if (tx < tw - 1 && isLand[ty * tw + (tx + 1)]) {
    n += 1;
  }
  if (ty < th - 1 && isLand[(ty + 1) * tw + tx]) {
    n += 1;
  }
  if (tx > 0 && isLand[ty * tw + (tx - 1)]) {
    n += 1;
  }
  return n;
}

function cellDistanceSquared(cellA: number, cellB: number, tw: number): number {
  const ax = cellA % tw;
  const ay = Math.floor(cellA / tw);
  const bx = cellB % tw;
  const by = Math.floor(cellB / tw);
  return (ax - bx) ** 2 + (ay - by) ** 2;
}

function areCellsWithinOneTile(cellA: number, cellB: number, tw: number): boolean {
  const ax = cellA % tw;
  const ay = Math.floor(cellA / tw);
  const bx = cellB % tw;
  const by = Math.floor(cellB / tw);
  return Math.abs(ax - bx) <= 1 && Math.abs(ay - by) <= 1;
}

function canPlaceSameDecorNearCell(
  cell: number,
  gid: number,
  tw: number,
  cellsByDecorGid: ReadonlyMap<number, readonly number[]>,
): boolean {
  const sameDecorCells = cellsByDecorGid.get(gid);
  if (!sameDecorCells) {
    return true;
  }
  return sameDecorCells.every((placedCell) => !areCellsWithinOneTile(cell, placedCell, tw));
}

function canPlaceDecorWithSpacing(
  cell: number,
  tw: number,
  decorCells: readonly number[],
  minSpacingTiles: number,
): boolean {
  for (const placedCell of decorCells) {
    const ax = cell % tw;
    const ay = Math.floor(cell / tw);
    const bx = placedCell % tw;
    const by = Math.floor(placedCell / tw);
    if (Math.abs(ax - bx) <= minSpacingTiles && Math.abs(ay - by) <= minSpacingTiles) {
      return false;
    }
  }
  return true;
}

function pickDecorCell(
  candidates: readonly number[],
  rng: () => number,
  tw: number,
  decorCells: readonly number[],
  minSpacingTiles: number,
): number | null {
  const spacedCandidates = candidates.filter((cell) => canPlaceDecorWithSpacing(cell, tw, decorCells, minSpacingTiles));
  if (spacedCandidates.length > 0) {
    return pickFrom(spacedCandidates, rng);
  }
  return pickFrom(candidates, rng);
}

function markDecorPlacement(
  cell: number,
  gid: number,
  occupied: Set<number>,
  cellsByDecorGid: Map<number, number[]>,
  decorCells: number[],
): void {
  occupied.add(cell);
  decorCells.push(cell);
  const sameDecorCells = cellsByDecorGid.get(gid);
  if (sameDecorCells) {
    sameDecorCells.push(cell);
    return;
  }
  cellsByDecorGid.set(gid, [cell]);
}

function indexToCell(i: number, tw: number): { tx: number; ty: number } {
  return { tx: i % tw, ty: Math.floor(i / tw) };
}

function pickSeededCell(cells: readonly { tx: number; ty: number }[], salt: number): { tx: number; ty: number } | null {
  if (cells.length === 0) {
    return null;
  }
  const r = mulberry32(salt ^ 0x6a09e667);
  const i = Math.floor(r() * cells.length) % cells.length;
  return cells[i] ?? null;
}

type IslandDecorSim = {
  isLand: boolean[];
  interiorCells: number[];
  occupied: Set<number>;
  tw: number;
  th: number;
};

/**
 * Replays the same land-decor occupancy as {@link WorkspaceIslandLayer} (terrain props only —
 * not water scatter). `decorSeed` must match `hashStringToUint32('workspace-decor|' + workspaceId)`.
 */
function simulateIslandLandDecorOccupancy(
  model: IslandLandModel,
  islandSeed: number,
  decorSeed: number,
): IslandDecorSim {
  const { tw, th } = model;
  const isLand = flatLandCells(model);
  const idx = (tx: number, ty: number) => ty * tw + tx;
  const landCells: number[] = [];
  const interiorCells: number[] = [];

  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      const i = idx(tx, ty);
      if (!isLand[i]) {
        continue;
      }
      landCells.push(i);
      if (waterNeighborMask4(tx, ty, tw, th, model.isLand) === 0) {
        interiorCells.push(i);
      }
    }
  }

  const occupied = new Set<number>();
  const cellsByDecorGid = new Map<number, number[]>();
  const decorCells: number[] = [];
  const decorPool = interiorCells;
  const center = gridCentroid(interiorCells.length > 0 ? interiorCells : landCells, tw);
  const rng = mulberry32(islandSeed ^ decorSeed ^ ISLAND_DECOR_RNG_MIX);

  const markerBottomPool = decorPool.filter((i) => {
    if (occupied.has(i)) {
      return false;
    }
    const tx = i % tw;
    const ty = Math.floor(i / tw);
    if (ty <= 0) {
      return false;
    }
    const topI = idx(tx, ty - 1);
    return decorPool.includes(topI) && !occupied.has(topI);
  });

  const markerBottom = pickNearestUnoccupied(markerBottomPool, tw, center.x, center.y, occupied);
  let markerTop: number | null = null;
  if (markerBottom != null) {
    const tx = markerBottom % tw;
    const ty = Math.floor(markerBottom / tw);
    markerTop = idx(tx, ty - 1);
    occupied.add(markerTop);
    occupied.add(markerBottom);
  }

  const flagNoDecorRadiusSquared = FLAG_NO_DECOR_RADIUS_TILES * FLAG_NO_DECOR_RADIUS_TILES;
  const flagAnchorCells: readonly number[] =
    markerBottom == null
      ? []
      : markerTop == null
        ? [markerBottom]
        : [markerBottom, markerTop];
  const isOutsideFlagNoDecorZone = (cell: number): boolean =>
    flagAnchorCells.every((anchor) => cellDistanceSquared(cell, anchor, tw) > flagNoDecorRadiusSquared);
  const decorPoolNoFlagZone = decorPool.filter(isOutsideFlagNoDecorZone);

  const drawPalmPair = (): boolean => {
    const palmPair = pickFrom(ISLAND_PALM_PAIRS, rng);
    if (!palmPair) {
      return false;
    }
    const palmBottomPool = decorPoolNoFlagZone.filter((i) => {
      if (occupied.has(i)) {
        return false;
      }
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      if (ty <= 0) {
        return false;
      }
      const topI = idx(tx, ty - 1);
      return (
        isLand[topI] &&
        !occupied.has(topI) &&
        canPlaceDecorWithSpacing(topI, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
        canPlaceDecorWithSpacing(i, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
        canPlaceSameDecorNearCell(topI, palmPair.top, tw, cellsByDecorGid) &&
        canPlaceSameDecorNearCell(i, palmPair.bottom, tw, cellsByDecorGid)
      );
    });
    const palmBottom = pickDecorCell(palmBottomPool, rng, tw, decorCells, DECOR_MIN_SPACING_TILES);
    if (palmBottom == null) {
      return false;
    }
    const tx = palmBottom % tw;
    const ty = Math.floor(palmBottom / tw);
    const topI = idx(tx, ty - 1);
    markDecorPlacement(topI, palmPair.top, occupied, cellsByDecorGid, decorCells);
    markDecorPlacement(palmBottom, palmPair.bottom, occupied, cellsByDecorGid, decorCells);
    return true;
  };

  const drawSmallPalm = (): boolean => {
    const smallPalmCandidates = decorPoolNoFlagZone.filter((i) => {
      if (occupied.has(i)) {
        return false;
      }
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      return countLandNeighbors4(isLand, tx, ty, tw, th) >= 2 && canPlaceSameDecorNearCell(i, ISLAND_PALM_SMALL_GID, tw, cellsByDecorGid);
    });
    const smallPalmCell = pickDecorCell(smallPalmCandidates, rng, tw, decorCells, DECOR_MIN_SPACING_TILES);
    if (smallPalmCell == null) {
      return false;
    }
    markDecorPlacement(smallPalmCell, ISLAND_PALM_SMALL_GID, occupied, cellsByDecorGid, decorCells);
    return true;
  };

  const islandPolicy = model.stats.isCompact ? "compact" : "normal";
  const baseLargePalmPairs = islandPolicy === "compact" ? 1 : 2;
  const densityLargePalmPairs = islandPolicy === "compact" ? Math.floor(landCells.length / 170) : Math.floor(landCells.length / 95);
  const softLargePalmCap = islandPolicy === "compact" ? 2 : 4;
  const bonusLargePalmPair = rng() < 0.35 ? 1 : 0;
  const targetLargePalmPairs = Math.min(softLargePalmCap, baseLargePalmPairs + densityLargePalmPairs + bonusLargePalmPair);
  for (let p = 0; p < targetLargePalmPairs; p += 1) {
    if (!drawPalmPair()) {
      break;
    }
  }
  if (rng() < ISLAND_SMALL_PALM_SPAWN_CHANCE) {
    drawSmallPalm();
  }

  const rowboatBaseOkLand = (l: number, r: number): boolean =>
    rowboatHasMinHorizontalLandRun(isLand, l, tw) &&
    !occupied.has(l) &&
    !occupied.has(r) &&
    isOutsideFlagNoDecorZone(l) &&
    isOutsideFlagNoDecorZone(r) &&
    canPlaceDecorWithSpacing(l, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
    canPlaceDecorWithSpacing(r, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
    canPlaceSameDecorNearCell(l, ISLAND_ROWBOAT_LEFT_GID, tw, cellsByDecorGid) &&
    canPlaceSameDecorNearCell(r, ISLAND_ROWBOAT_RIGHT_GID, tw, cellsByDecorGid);

  const rowboatBaseOkWater = (l: number, r: number): boolean =>
    !isLand[l] &&
    !isLand[r] &&
    !occupied.has(l) &&
    !occupied.has(r) &&
    isOutsideFlagNoDecorZone(l) &&
    isOutsideFlagNoDecorZone(r) &&
    canPlaceDecorWithSpacing(l, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
    canPlaceDecorWithSpacing(r, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
    canPlaceSameDecorNearCell(l, ISLAND_ROWBOAT_LEFT_GID, tw, cellsByDecorGid) &&
    canPlaceSameDecorNearCell(r, ISLAND_ROWBOAT_RIGHT_GID, tw, cellsByDecorGid);

  const rowboatWaterLeftPool = collectRowboatShorelineWaterLeftCells(
    isLand,
    tw,
    th,
    (l, r) => rowboatBaseOkWater(l, r) && isRowboatShorelineOpenSeaWaterPair(isLand, l, r, tw, th),
  );
  const rowboatLandLeftPool = collectRowboatLeftCellsWithFallback(isLand, tw, th, [
    (l, r) => rowboatBaseOkLand(l, r) && isRowboatShoreStripFacingOpenSea(isLand, l, r, tw, th),
    (l, r) => rowboatBaseOkLand(l, r) && isRowboatOneTileInlandNorthOrSouthShore(isLand, l, r, tw, th),
  ]);
  const rowboatLeftPool = rowboatWaterLeftPool.length > 0 ? rowboatWaterLeftPool : rowboatLandLeftPool;
  const rowboatLeftI = pickFrom(rowboatLeftPool, rng);
  if (rowboatLeftI != null) {
    const rowboatRightI = rowboatLeftI + 1;
    markDecorPlacement(rowboatLeftI, ISLAND_ROWBOAT_LEFT_GID, occupied, cellsByDecorGid, decorCells);
    markDecorPlacement(rowboatRightI, ISLAND_ROWBOAT_RIGHT_GID, occupied, cellsByDecorGid, decorCells);

    const nearBoat = collectLandNearTwoTileHorizontalRun(rowboatLeftI, tw, th, 2, isLand);
    const smallFlagCandidates = nearBoat.filter(
      (i) =>
        !occupied.has(i) &&
        isOutsideFlagNoDecorZone(i) &&
        canPlaceDecorWithSpacing(i, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
        canPlaceSameDecorNearCell(i, ISLAND_FLAG_SMALL_GID, tw, cellsByDecorGid),
    );
    const smallFlagCell = pickDecorCell(
      closestLandCandidatesToBoatRun(smallFlagCandidates, rowboatLeftI, tw),
      rng,
      tw,
      decorCells,
      DECOR_MIN_SPACING_TILES,
    );
    if (smallFlagCell != null) {
      markDecorPlacement(smallFlagCell, ISLAND_FLAG_SMALL_GID, occupied, cellsByDecorGid, decorCells);
    }
  }

  for (const singletonDecorGid of ISLAND_SINGLETON_DECOR_GIDS) {
    const singletonDecorCandidates = decorPoolNoFlagZone.filter((i) => {
      if (occupied.has(i)) {
        return false;
      }
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      return countLandNeighbors4(isLand, tx, ty, tw, th) >= 2 && canPlaceSameDecorNearCell(i, singletonDecorGid, tw, cellsByDecorGid);
    });
    const singletonDecorCell = pickDecorCell(singletonDecorCandidates, rng, tw, decorCells, DECOR_MIN_SPACING_TILES);
    if (singletonDecorCell == null) {
      continue;
    }
    markDecorPlacement(singletonDecorCell, singletonDecorGid, occupied, cellsByDecorGid, decorCells);
  }

  const groundDecorPool = decorPoolNoFlagZone.filter((i) => !occupied.has(i));
  for (let b = 0; b < ISLAND_GOLD_PILE_MAX_PER_ISLAND; b += 1) {
    const groundDecorCandidates = groundDecorPool.filter(
      (i) => !occupied.has(i) && canPlaceSameDecorNearCell(i, ISLAND_GOLD_PILE_GID, tw, cellsByDecorGid),
    );
    const groundDecorCell = pickDecorCell(groundDecorCandidates, rng, tw, decorCells, DECOR_MIN_SPACING_TILES);
    if (groundDecorCell == null) {
      continue;
    }
    markDecorPlacement(groundDecorCell, ISLAND_GOLD_PILE_GID, occupied, cellsByDecorGid, decorCells);
  }
  const groundDecorCount = islandPolicy === "compact" ? 2 : Math.min(4, 2 + Math.floor(landCells.length / 85));
  for (let r = 0; r < groundDecorCount; r += 1) {
    const groundDecorGid = pickIslandGroundDecorRockGid(rng);
    const groundDecorCandidates = groundDecorPool.filter(
      (i) => !occupied.has(i) && canPlaceSameDecorNearCell(i, groundDecorGid, tw, cellsByDecorGid),
    );
    const groundDecorCell = pickDecorCell(groundDecorCandidates, rng, tw, decorCells, DECOR_MIN_SPACING_TILES);
    if (groundDecorCell == null) {
      continue;
    }
    markDecorPlacement(groundDecorCell, groundDecorGid, occupied, cellsByDecorGid, decorCells);
  }

  return { isLand, interiorCells, occupied, tw, th };
}

function openInteriorSpawnCellsFromSim(sim: IslandDecorSim, model: IslandLandModel): { tx: number; ty: number }[] {
  const { tw, th } = sim;
  return sim.interiorCells
    .filter((i) => {
      if (sim.occupied.has(i)) {
        return false;
      }
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      return isFullSandfloorInteriorLandCell(tx, ty, tw, th, model.isLand);
    })
    .map((i) => indexToCell(i, tw));
}

/**
 * Land cells that are (a) not sea, (b) not shoreline — cardinal water mask is 0, (c) not covered by
 * simulated terrain decor (palm, flag, rowboat, rocks, etc.). Matches {@link WorkspaceIslandLayer}
 * land-decor rules.
 */
export function listOpenInteriorSpawnCells(
  model: IslandLandModel,
  islandSeed: number,
  decorSeed: number = 0,
): { tx: number; ty: number }[] {
  const sim = simulateIslandLandDecorOccupancy(model, islandSeed, decorSeed);
  return openInteriorSpawnCellsFromSim(sim, model);
}

/**
 * Picks a spawn tile: **open full sandfloor** only (not water, not shoreline, not pool-ring wedges,
 * not terrain decor). If decor consumes every such cell, returns null — callers must not fall back
 * to shoreline or arbitrary land.
 */
export function pickOpenInteriorSpawnCell(
  model: IslandLandModel,
  islandSeed: number,
  decorSeed: number,
  salt: number,
): { tx: number; ty: number } | null {
  const sim = simulateIslandLandDecorOccupancy(model, islandSeed, decorSeed);
  const tier1 = openInteriorSpawnCellsFromSim(sim, model);
  return pickSeededCell(tier1, salt);
}

const STANCE_FOOT_PAD_PX = 3;

/**
 * Nearest **open** full-sandfloor tile (spawn policy) to a zone-local agent position; falls back to any
 * full sandfloor, then `{ tx: 0, ty: 0 }`.
 */
export function snapAgentUnitLocalToLandCell(
  local: { x: number; y: number },
  model: IslandLandModel,
  islandSeed: number,
  decorSeed: number,
): { tx: number; ty: number } {
  const open = listOpenInteriorSpawnCells(model, islandSeed, decorSeed);
  const px = local.x + AGENT_UNIT_NODE_WIDTH / 2;
  const py = local.y + AGENT_UNIT_NODE_HEIGHT - STANCE_FOOT_PAD_PX;

  const pickNearest = (cells: readonly { tx: number; ty: number }[]): { tx: number; ty: number } | null => {
    if (cells.length === 0) {
      return null;
    }
    let best = cells[0]!;
    let bestD = Number.POSITIVE_INFINITY;
    for (const c of cells) {
      const cx = MAP_ZONE_DECK_INSET + c.tx * PIRATE_TILE_PX + PIRATE_TILE_PX / 2;
      const cy = MAP_ZONE_DECK_INSET + c.ty * PIRATE_TILE_PX + PIRATE_TILE_PX / 2;
      const d = (cx - px) ** 2 + (cy - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  };

  const fromOpen = pickNearest(open);
  if (fromOpen) {
    return fromOpen;
  }
  const { tw, th } = model;
  const allFull: { tx: number; ty: number }[] = [];
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      if (isFullSandfloorInteriorLandCell(tx, ty, tw, th, model.isLand)) {
        allFull.push({ tx, ty });
      }
    }
  }
  const fromAny = pickNearest(allFull);
  if (fromAny) {
    return fromAny;
  }
  return firstFullSandfloorCellInModel(model) ?? { tx: 0, ty: 0 };
}
