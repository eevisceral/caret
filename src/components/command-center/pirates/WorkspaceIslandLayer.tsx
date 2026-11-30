import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { buildIslandLandFromSeed, flatLandCells } from "./islandLandGrid";
import { autotileIslandLandGidForCell, waterNeighborMask4 } from "./landWaterAutotile";
import { drawGid1Based } from "./drawTile";
import {
  ISLAND_GOLD_PILE_GID,
  ISLAND_GOLD_PILE_MAX_PER_ISLAND,
  ISLAND_FLAG_LARGE_BOTTOM_GID,
  ISLAND_FLAG_LARGE_TOP_GID,
  ISLAND_FLAG_SMALL_GID,
  ISLAND_PALM_PAIRS,
  ISLAND_PALM_SMALL_GID,
  ISLAND_ROWBOAT_LEFT_GID,
  ISLAND_ROWBOAT_RIGHT_GID,
  ISLAND_SINGLETON_DECOR_GIDS,
  ISLAND_SMALL_PALM_SPAWN_CHANCE,
  pickIslandGroundDecorRockGid,
  TERRAIN_WATER_B_GID,
  TERRAIN_WATER_C_GID,
  TERRAIN_WATER_GID,
  WATER_BOULDER_SCATTER_GIDS,
  WATER_FLOATING_BOTTLE_GID,
  WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
  WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
  WATER_BOULDER_GROUP_TOP_LEFT_GID,
  WATER_BOULDER_GROUP_TOP_RIGHT_GID,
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
import { mulberry32 } from "./seededRng";
import { loadPirateTilemapPackedImage, PIRATE_MAP_CANVAS_MAX_DPR, PIRATE_TILE_PX } from "./tileSheet";

type Props = {
  islandSeed: number;
  /** Workspace-specific salt so decor does not line up across islands sharing terrain seed. */
  decorSeed: number;
  widthPx: number;
  heightPx: number;
  /** Hide at far zoom. */
  minimal?: boolean;
};

export type IslandFlagAnchorPx = {
  x: number;
  y: number;
};

function pickFrom<T>(items: readonly T[], rng: () => number): T | null {
  if (items.length === 0) {
    return null;
  }
  return items[Math.floor(rng() * items.length)] ?? null;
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

export function computeIslandFlagAnchorPx(
  islandSeed: number,
  widthPx: number,
  heightPx: number,
): IslandFlagAnchorPx | null {
  const model = buildIslandLandFromSeed(islandSeed, widthPx, heightPx);
  const { tw } = model;
  const isLand = flatLandCells(model);
  const landCells: number[] = [];
  const interiorCells: number[] = [];
  const idx = (tx: number, ty: number) => ty * tw + tx;

  for (let ty = 0; ty < model.th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      const i = idx(tx, ty);
      if (!isLand[i]) {
        continue;
      }
      landCells.push(i);
      const mask = waterNeighborMask4(tx, ty, tw, model.th, (x, y) => isLand[idx(x, y)]);
      if (mask === 0) {
        interiorCells.push(i);
      }
    }
  }

  const occupied = new Set<number>();
  const center = gridCentroid(interiorCells.length > 0 ? interiorCells : landCells, tw);
  const decorPool = interiorCells;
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
  if (markerBottom == null) {
    return null;
  }
  const tx = markerBottom % tw;
  const ty = Math.floor(markerBottom / tw);
  return {
    x: tx * PIRATE_TILE_PX + PIRATE_TILE_PX / 2,
    y: (ty - 1) * PIRATE_TILE_PX,
  };
}

function countShoreNeighbors4(masks: readonly number[], tx: number, ty: number, tw: number, th: number): number {
  let n = 0;
  if (ty > 0 && (masks[(ty - 1) * tw + tx] ?? 0) !== 0) {
    n += 1;
  }
  if (tx < tw - 1 && (masks[ty * tw + (tx + 1)] ?? 0) !== 0) {
    n += 1;
  }
  if (ty < th - 1 && (masks[(ty + 1) * tw + tx] ?? 0) !== 0) {
    n += 1;
  }
  if (tx > 0 && (masks[ty * tw + (tx - 1)] ?? 0) !== 0) {
    n += 1;
  }
  return n;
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

function canPlaceWaterDecorAtCell(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  waterOccupied: ReadonlySet<number>,
  isWaterCell: (x: number, y: number) => boolean,
): boolean {
  if (tx < 0 || ty < 0 || tx >= tw || ty >= th) {
    return false;
  }
  const i = ty * tw + tx;
  return isWaterCell(tx, ty) && !waterOccupied.has(i);
}

function hasWaterGapFromShoreline(
  tx: number,
  ty: number,
  tw: number,
  th: number,
  isLand: readonly boolean[],
): boolean {
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= tw || ny >= th) {
        continue;
      }
      if (isLand[ny * tw + nx]) {
        return false;
      }
    }
  }
  return true;
}

function hasWaterGapFromMapEdge(tx: number, ty: number, tw: number, th: number): boolean {
  return tx > 0 && ty > 0 && tx < tw - 1 && ty < th - 1;
}

function canPlaceWaterDecorWithSpacing(
  cell: number,
  tw: number,
  placedWaterDecorCells: readonly number[],
  minSpacingTiles: number,
): boolean {
  const tx = cell % tw;
  const ty = Math.floor(cell / tw);
  for (const placedCell of placedWaterDecorCells) {
    const px = placedCell % tw;
    const py = Math.floor(placedCell / tw);
    if (Math.abs(tx - px) <= minSpacingTiles && Math.abs(ty - py) <= minSpacingTiles) {
      return false;
    }
  }
  return true;
}

function pickDistributedWaterCells(
  candidates: readonly number[],
  count: number,
  tw: number,
  rng: () => number,
  minSpacingTiles: number,
): number[] {
  const selected: number[] = [];
  if (count <= 0 || candidates.length === 0) {
    return selected;
  }
  const remaining = candidates.slice();
  for (let i = remaining.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const t = remaining[i]!;
    remaining[i] = remaining[j]!;
    remaining[j] = t;
  }
  while (remaining.length > 0 && selected.length < count) {
    let bestIdx = -1;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i]!;
      if (!canPlaceWaterDecorWithSpacing(candidate, tw, selected, minSpacingTiles)) {
        continue;
      }
      let minDistSq = Number.POSITIVE_INFINITY;
      for (const placedCell of selected) {
        minDistSq = Math.min(minDistSq, cellDistanceSquared(candidate, placedCell, tw));
      }
      if (selected.length === 0) {
        minDistSq = Number.MAX_SAFE_INTEGER;
      }
      const score = minDistSq + rng() * 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) {
      break;
    }
    const [picked] = remaining.splice(bestIdx, 1);
    if (picked == null) {
      break;
    }
    selected.push(picked);
  }
  return selected;
}

function smoothShoreMasks(
  rawMasks: readonly number[],
  isLand: readonly boolean[],
  tw: number,
  th: number,
  islandPolicy: "compact" | "normal",
): number[] {
  const masks = rawMasks.slice();
  const idx = (tx: number, ty: number) => ty * tw + tx;
  const pushNeighborMasks = (tx: number, ty: number, out: number[]): void => {
    out.length = 0;
    if (ty > 0) {
      const n = idx(tx, ty - 1);
      if (isLand[n]) {
        out.push(rawMasks[n] ?? 0);
      }
    }
    if (tx < tw - 1) {
      const n = idx(tx + 1, ty);
      if (isLand[n]) {
        out.push(rawMasks[n] ?? 0);
      }
    }
    if (ty < th - 1) {
      const n = idx(tx, ty + 1);
      if (isLand[n]) {
        out.push(rawMasks[n] ?? 0);
      }
    }
    if (tx > 0) {
      const n = idx(tx - 1, ty);
      if (isLand[n]) {
        out.push(rawMasks[n] ?? 0);
      }
    }
  };

  const neighborMasks: number[] = [];
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      const i = idx(tx, ty);
      if (!isLand[i]) {
        continue;
      }
      const mask = rawMasks[i] ?? 0;
      if (mask === 0) {
        continue;
      }

      const shoreNeighbors = countShoreNeighbors4(rawMasks, tx, ty, tw, th);
      if (shoreNeighbors === 0) {
        // Keep raw shoreline mask; do not collapse perimeter back to interior sand.
        continue;
      }

      pushNeighborMasks(tx, ty, neighborMasks);
      let bestMask = 0;
      let bestCount = 0;
      for (const neighborMask of neighborMasks) {
        if (neighborMask === 0) {
          continue;
        }
        let count = 0;
        for (const otherMask of neighborMasks) {
          if (otherMask === neighborMask) {
            count += 1;
          }
        }
        if (count > bestCount) {
          bestMask = neighborMask;
          bestCount = count;
        }
      }
      if (bestMask !== 0 && bestCount >= 2) {
        // Preserve the local shoreline direction to avoid single-cell mask discontinuities.
        masks[i] = bestMask;
        continue;
      }

      void islandPolicy;
    }
  }
  return masks;
}

/**
 * Procedural land only (PIRATE_TILE_PX grid); the global {@link PirateSeaLayer} is the only water.
 * Terrain tiles only—zone chrome and unit nametags sit in other layers; Kenney props read as fragments at this scale.
 */
export const WorkspaceIslandLayer = memo(function WorkspaceIslandLayer(props: Props) {
  const { islandSeed, decorSeed, widthPx, heightPx, minimal } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastSizeRef = useRef({ w: 0, h: 0, d: 0 });
  const [sheet, setSheet] = useState<HTMLImageElement | null>(null);
  const [sheetFailed, setSheetFailed] = useState(false);

  useEffect(() => {
    if (sheetFailed) {
      return;
    }
    let cancelled = false;
    loadPirateTilemapPackedImage()
      .then((img) => {
        if (!cancelled) {
          setSheet(img);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSheetFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sheetFailed]);

  useLayoutEffect(() => {
    if (minimal || sheetFailed) {
      return;
    }
    const canvas = canvasRef.current;
    const img = sheet;
    if (!canvas || !img) {
      return;
    }
    const model = buildIslandLandFromSeed(islandSeed, widthPx, heightPx);
    const { tw, th } = model;
    const islandPolicy = model.stats.isCompact ? "compact" : "normal";
    const isLand = flatLandCells(model);
    const rng = mulberry32(islandSeed ^ decorSeed ^ 0x52dce729);
    const dpr =
      typeof window !== "undefined"
        ? Math.min(PIRATE_MAP_CANVAS_MAX_DPR, window.devicePixelRatio || 1)
        : 1;
    const sz = lastSizeRef.current;
    if (sz.w !== widthPx || sz.h !== heightPx || sz.d !== dpr) {
      sz.w = widthPx;
      sz.h = heightPx;
      sz.d = dpr;
      canvas.width = Math.max(1, Math.floor(widthPx * dpr));
      canvas.height = Math.max(1, Math.floor(heightPx * dpr));
      canvas.style.width = `${widthPx}px`;
      canvas.style.height = `${heightPx}px`;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
    const idx = (tx: number, ty: number) => ty * tw + tx;
    const cellIsWater = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= tw || y >= th) {
        return true;
      }
      return !isLand[idx(x, y)];
    };
    const rawMasks = new Array<number>(tw * th).fill(0);
    const idxMask = (tx: number, ty: number) => ty * tw + tx;
    const interiorCells: number[] = [];
    const shorelineCells: number[] = [];
    const landCells: number[] = [];
    const nearShoreWaterCells: number[] = [];
    const openWaterCells: number[] = [];
    for (let ty = 0; ty < th; ty += 1) {
      for (let tx = 0; tx < tw; tx += 1) {
        if (cellIsWater(tx, ty)) {
          const i = idxMask(tx, ty);
          const adjacentLand = countLandNeighbors4(isLand, tx, ty, tw, th);
          if (adjacentLand > 0) {
            nearShoreWaterCells.push(i);
          } else {
            openWaterCells.push(i);
          }
          continue;
        }
        const m = waterNeighborMask4(tx, ty, tw, th, (x, y) => isLand[idx(x, y)]);
        rawMasks[idxMask(tx, ty)] = m;
        const i = idxMask(tx, ty);
        landCells.push(i);
        if (m === 0) {
          interiorCells.push(i);
        } else {
          shorelineCells.push(i);
        }
      }
    }
    const masks = smoothShoreMasks(rawMasks, isLand, tw, th, islandPolicy);
    ctx.clearRect(0, 0, widthPx, heightPx);
    const waterGids = [TERRAIN_WATER_GID, TERRAIN_WATER_B_GID, TERRAIN_WATER_C_GID] as const;
    for (let ty = 0; ty < th; ty += 1) {
      for (let tx = 0; tx < tw; tx += 1) {
        if (!cellIsWater(tx, ty)) {
          continue;
        }
        const px = tx * PIRATE_TILE_PX;
        const py = ty * PIRATE_TILE_PX;
        const waterGid = pickFrom(waterGids, rng) ?? TERRAIN_WATER_GID;
        drawGid1Based(ctx, img, waterGid, px, py);
      }
    }
    for (let ty = 0; ty < th; ty += 1) {
      for (let tx = 0; tx < tw; tx += 1) {
        if (cellIsWater(tx, ty)) {
          continue;
        }
        const px = tx * PIRATE_TILE_PX;
        const py = ty * PIRATE_TILE_PX;
        const mask = masks[idxMask(tx, ty)] ?? 0;
        const gid = autotileIslandLandGidForCell(
          tx,
          ty,
          tw,
          th,
          (x, y) => isLand[idx(x, y)] ?? false,
          mask,
          () => rng(),
          islandPolicy,
        );
        drawGid1Based(ctx, img, gid, px, py);
      }
    }

    const DECOR_MIN_SPACING_TILES = 1;
    const occupied = new Set<number>();
    const cellsByDecorGid = new Map<number, number[]>();
    const decorCells: number[] = [];
    const center = gridCentroid(interiorCells.length > 0 ? interiorCells : landCells, tw);
    // Decor should stay off the shoreline perimeter; only place on interior land cells.
    const decorPool = interiorCells;
    const markerBottomPool = decorPool.filter((i) => {
      if (occupied.has(i)) {
        return false;
      }
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      if (ty <= 0) {
        return false;
      }
      const topI = idxMask(tx, ty - 1);
      return decorPool.includes(topI) && !occupied.has(topI);
    });
    const markerBottom = pickNearestUnoccupied(markerBottomPool, tw, center.x, center.y, occupied);
    let markerTop: number | null = null;
    if (markerBottom != null) {
      const tx = markerBottom % tw;
      const ty = Math.floor(markerBottom / tw);
      markerTop = idxMask(tx, ty - 1);
      // Large flag must always render as top+bottom stacked pair.
      drawGid1Based(ctx, img, ISLAND_FLAG_LARGE_TOP_GID, tx * PIRATE_TILE_PX, (ty - 1) * PIRATE_TILE_PX);
      drawGid1Based(ctx, img, ISLAND_FLAG_LARGE_BOTTOM_GID, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
      occupied.add(markerTop);
      occupied.add(markerBottom);
    }
    const flagNoDecorRadiusTiles = 2;
    const flagNoDecorRadiusSquared = flagNoDecorRadiusTiles * flagNoDecorRadiusTiles;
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
      // Large palm trees are stacked: top (90) directly above base (106 or 107).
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
        const topI = idxMask(tx, ty - 1);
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
      const topI = idxMask(tx, ty - 1);
      drawGid1Based(ctx, img, palmPair.top, tx * PIRATE_TILE_PX, (ty - 1) * PIRATE_TILE_PX);
      drawGid1Based(ctx, img, palmPair.bottom, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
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
      const tx = smallPalmCell % tw;
      const ty = Math.floor(smallPalmCell / tw);
      drawGid1Based(ctx, img, ISLAND_PALM_SMALL_GID, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
      markDecorPlacement(smallPalmCell, ISLAND_PALM_SMALL_GID, occupied, cellsByDecorGid, decorCells);
      return true;
    };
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
    const rowboatLeftPick = pickFrom(rowboatLeftPool, rng);
    if (rowboatLeftPick != null) {
      const rowboatRightPick = rowboatLeftPick + 1;
      const rtx = rowboatLeftPick % tw;
      const rty = Math.floor(rowboatLeftPick / tw);
      drawGid1Based(ctx, img, ISLAND_ROWBOAT_LEFT_GID, rtx * PIRATE_TILE_PX, rty * PIRATE_TILE_PX);
      drawGid1Based(
        ctx,
        img,
        ISLAND_ROWBOAT_RIGHT_GID,
        (rtx + 1) * PIRATE_TILE_PX,
        rty * PIRATE_TILE_PX,
      );
      markDecorPlacement(rowboatLeftPick, ISLAND_ROWBOAT_LEFT_GID, occupied, cellsByDecorGid, decorCells);
      markDecorPlacement(rowboatRightPick, ISLAND_ROWBOAT_RIGHT_GID, occupied, cellsByDecorGid, decorCells);

      const nearBoat = collectLandNearTwoTileHorizontalRun(rowboatLeftPick, tw, th, 2, isLand);
      const smallFlagCandidates = nearBoat.filter(
        (i) =>
          !occupied.has(i) &&
          isOutsideFlagNoDecorZone(i) &&
          canPlaceDecorWithSpacing(i, tw, decorCells, DECOR_MIN_SPACING_TILES) &&
          canPlaceSameDecorNearCell(i, ISLAND_FLAG_SMALL_GID, tw, cellsByDecorGid),
      );
      const smallFlagPick = pickDecorCell(
        closestLandCandidatesToBoatRun(smallFlagCandidates, rowboatLeftPick, tw),
        rng,
        tw,
        decorCells,
        DECOR_MIN_SPACING_TILES,
      );
      if (smallFlagPick != null) {
        const ftx = smallFlagPick % tw;
        const fty = Math.floor(smallFlagPick / tw);
        drawGid1Based(ctx, img, ISLAND_FLAG_SMALL_GID, ftx * PIRATE_TILE_PX, fty * PIRATE_TILE_PX);
        markDecorPlacement(smallFlagPick, ISLAND_FLAG_SMALL_GID, occupied, cellsByDecorGid, decorCells);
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
      const tx = singletonDecorCell % tw;
      const ty = Math.floor(singletonDecorCell / tw);
      drawGid1Based(ctx, img, singletonDecorGid, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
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
      const tx = groundDecorCell % tw;
      const ty = Math.floor(groundDecorCell / tw);
      drawGid1Based(ctx, img, ISLAND_GOLD_PILE_GID, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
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
      const tx = groundDecorCell % tw;
      const ty = Math.floor(groundDecorCell / tw);
      drawGid1Based(ctx, img, groundDecorGid, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
      markDecorPlacement(groundDecorCell, groundDecorGid, occupied, cellsByDecorGid, decorCells);
    }

    // Add curated water decor with broad ocean distribution and anti-clumping spacing.
    const waterOccupied = new Set<number>();
    const WATER_DECOR_MIN_SPACING_TILES = 2;
    const eligibleWaterCells = [...nearShoreWaterCells, ...openWaterCells].filter((i) => {
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      return hasWaterGapFromShoreline(tx, ty, tw, th, isLand) && hasWaterGapFromMapEdge(tx, ty, tw, th);
    });
    const eligibleWaterCellSet = new Set<number>(eligibleWaterCells);
    const availableNearShoreWaterCells = nearShoreWaterCells.filter((i) => eligibleWaterCellSet.has(i));
    const availableOpenWaterCells = openWaterCells.filter((i) => eligibleWaterCellSet.has(i));
    // Large 2x2 water boulder cluster: place at most one full group per workspace island.
    const boulderOpenWaterTopLeftCandidates = availableOpenWaterCells.filter((i) => {
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      if (
        !canPlaceWaterDecorAtCell(tx, ty, tw, th, waterOccupied, cellIsWater) ||
        !canPlaceWaterDecorAtCell(tx + 1, ty, tw, th, waterOccupied, cellIsWater) ||
        !canPlaceWaterDecorAtCell(tx, ty + 1, tw, th, waterOccupied, cellIsWater) ||
        !canPlaceWaterDecorAtCell(tx + 1, ty + 1, tw, th, waterOccupied, cellIsWater)
      ) {
        return false;
      }
      return (
        hasWaterGapFromShoreline(tx, ty, tw, th, isLand) &&
        hasWaterGapFromShoreline(tx + 1, ty, tw, th, isLand) &&
        hasWaterGapFromShoreline(tx, ty + 1, tw, th, isLand) &&
        hasWaterGapFromShoreline(tx + 1, ty + 1, tw, th, isLand) &&
        hasWaterGapFromMapEdge(tx, ty, tw, th) &&
        hasWaterGapFromMapEdge(tx + 1, ty, tw, th) &&
        hasWaterGapFromMapEdge(tx, ty + 1, tw, th) &&
        hasWaterGapFromMapEdge(tx + 1, ty + 1, tw, th)
      );
    });
    const boulderTopLeftCandidates =
      boulderOpenWaterTopLeftCandidates.length > 0
        ? boulderOpenWaterTopLeftCandidates
        : availableNearShoreWaterCells.filter((i) => {
            const tx = i % tw;
            const ty = Math.floor(i / tw);
            return (
              canPlaceWaterDecorAtCell(tx, ty, tw, th, waterOccupied, cellIsWater) &&
              canPlaceWaterDecorAtCell(tx + 1, ty, tw, th, waterOccupied, cellIsWater) &&
              canPlaceWaterDecorAtCell(tx, ty + 1, tw, th, waterOccupied, cellIsWater) &&
              canPlaceWaterDecorAtCell(tx + 1, ty + 1, tw, th, waterOccupied, cellIsWater) &&
              hasWaterGapFromShoreline(tx, ty, tw, th, isLand) &&
              hasWaterGapFromShoreline(tx + 1, ty, tw, th, isLand) &&
              hasWaterGapFromShoreline(tx, ty + 1, tw, th, isLand) &&
              hasWaterGapFromShoreline(tx + 1, ty + 1, tw, th, isLand) &&
              hasWaterGapFromMapEdge(tx, ty, tw, th) &&
              hasWaterGapFromMapEdge(tx + 1, ty, tw, th) &&
              hasWaterGapFromMapEdge(tx, ty + 1, tw, th) &&
              hasWaterGapFromMapEdge(tx + 1, ty + 1, tw, th)
            );
          });
    const boulderTopLeft = pickFrom(boulderTopLeftCandidates, rng);
    const placedWaterDecorCells: number[] = [];
    if (boulderTopLeft != null) {
      const topLeftTx = boulderTopLeft % tw;
      const topLeftTy = Math.floor(boulderTopLeft / tw);
      const placements = [
        { tx: topLeftTx, ty: topLeftTy, gid: WATER_BOULDER_GROUP_TOP_LEFT_GID },
        { tx: topLeftTx + 1, ty: topLeftTy, gid: WATER_BOULDER_GROUP_TOP_RIGHT_GID },
        { tx: topLeftTx, ty: topLeftTy + 1, gid: WATER_BOULDER_GROUP_BOTTOM_LEFT_GID },
        { tx: topLeftTx + 1, ty: topLeftTy + 1, gid: WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID },
      ] as const;
      for (const placement of placements) {
        drawGid1Based(ctx, img, placement.gid, placement.tx * PIRATE_TILE_PX, placement.ty * PIRATE_TILE_PX);
        const i = placement.ty * tw + placement.tx;
        waterOccupied.add(i);
        placedWaterDecorCells.push(i);
      }
    }
    const weightedWaterDecorPool: readonly number[] = [
      ...WATER_BOULDER_SCATTER_GIDS,
      ...WATER_BOULDER_SCATTER_GIDS,
      ...WATER_BOULDER_SCATTER_GIDS,
      121,
      71,
      37,
    ];
    const availableOpenForScatter = availableOpenWaterCells.filter((i) => !waterOccupied.has(i));
    const availableNearForScatter = availableNearShoreWaterCells.filter((i) => !waterOccupied.has(i));
    const waterScatterTarget = Math.min(24, Math.max(8, Math.floor(eligibleWaterCells.length / 26)));
    const openWaterTarget = Math.min(availableOpenForScatter.length, Math.max(1, Math.floor(waterScatterTarget * 0.75)));
    const nearShoreTarget = Math.min(
      availableNearForScatter.length,
      Math.max(0, waterScatterTarget - openWaterTarget),
    );
    const openWaterDistributedCells = pickDistributedWaterCells(
      availableOpenForScatter,
      openWaterTarget,
      tw,
      rng,
      WATER_DECOR_MIN_SPACING_TILES,
    );
    for (const waterCell of openWaterDistributedCells) {
      const waterDecor = pickFrom(weightedWaterDecorPool, rng);
      if (waterDecor == null) {
        continue;
      }
      const tx = waterCell % tw;
      const ty = Math.floor(waterCell / tw);
      drawGid1Based(ctx, img, waterDecor, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
      waterOccupied.add(waterCell);
      placedWaterDecorCells.push(waterCell);
    }
    const nearShoreDistributedCells = pickDistributedWaterCells(
      availableNearForScatter.filter((i) => !waterOccupied.has(i)),
      nearShoreTarget,
      tw,
      rng,
      WATER_DECOR_MIN_SPACING_TILES,
    );
    for (const waterCell of nearShoreDistributedCells) {
      const waterDecor = pickFrom(weightedWaterDecorPool, rng);
      if (waterDecor == null) {
        continue;
      }
      const tx = waterCell % tw;
      const ty = Math.floor(waterCell / tw);
      drawGid1Based(ctx, img, waterDecor, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
      waterOccupied.add(waterCell);
      placedWaterDecorCells.push(waterCell);
    }
    const bottlePool = [...availableOpenWaterCells, ...availableNearShoreWaterCells].filter(
      (i) =>
        !waterOccupied.has(i) &&
        canPlaceWaterDecorWithSpacing(i, tw, placedWaterDecorCells, WATER_DECOR_MIN_SPACING_TILES),
    );
    const bottleCell = pickFrom(bottlePool, rng);
    if (bottleCell != null) {
      const tx = bottleCell % tw;
      const ty = Math.floor(bottleCell / tw);
      drawGid1Based(ctx, img, WATER_FLOATING_BOTTLE_GID, tx * PIRATE_TILE_PX, ty * PIRATE_TILE_PX);
      waterOccupied.add(bottleCell);
    }
  }, [islandSeed, decorSeed, widthPx, heightPx, minimal, sheet, sheetFailed]);

  if (minimal || sheetFailed) {
    return null;
  }

  return <canvas ref={canvasRef} className="cc-zone__island-canvas" width={1} height={1} aria-hidden />;
});
