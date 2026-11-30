import { waterNeighborMask4 } from "./landWaterAutotile";

/**
 * From a **water** cell, step north tile-by-tile. True only if we reach the top map edge through water only
 * (no land due north). Cuts false positives where lagoon water 4‑connects to the sea sideways but does not
 * open seaward — common for Kenney shoreline pool carves.
 */
export function waterHasClearCardinalRayToNorthEdge(
  waterI: number,
  isLand: readonly boolean[],
  tw: number,
  th: number,
): boolean {
  const n = tw * th;
  if (waterI < 0 || waterI >= n || isLand[waterI]!) {
    return false;
  }
  let j = waterI;
  while (j >= tw) {
    const north = j - tw;
    if (isLand[north]!) {
      return false;
    }
    j = north;
  }
  return true;
}

/** Same as {@link waterHasClearCardinalRayToNorthEdge} but stepping south to the bottom edge. */
export function waterHasClearCardinalRayToSouthEdge(
  waterI: number,
  isLand: readonly boolean[],
  tw: number,
  th: number,
): boolean {
  const n = tw * th;
  if (waterI < 0 || waterI >= n || isLand[waterI]!) {
    return false;
  }
  const bottomStart = tw * (th - 1);
  let j = waterI;
  while (j < bottomStart) {
    const south = j + tw;
    if (isLand[south]!) {
      return false;
    }
    j = south;
  }
  return true;
}

/** Minimum contiguous land tiles on the boat’s row (E–W) required to place the 2‑wide rowboat. */
export const ISLAND_ROWBOAT_MIN_HORIZONTAL_LAND_RUN = 3;

/**
 * True when the maximal contiguous land segment in row `ty` that contains `[leftI, leftI+1]` is at least `minRun` wide.
 */
export function rowboatHasMinHorizontalLandRun(
  isLand: readonly boolean[],
  leftI: number,
  tw: number,
  minRun: number = ISLAND_ROWBOAT_MIN_HORIZONTAL_LAND_RUN,
): boolean {
  const rtx = leftI % tw;
  const rty = Math.floor(leftI / tw);
  const x0 = rtx;
  const x1 = rtx + 1;
  let left = x0;
  while (left > 0 && isLand[rty * tw + (left - 1)]!) {
    left -= 1;
  }
  let right = x1;
  while (right < tw - 1 && isLand[rty * tw + (right + 1)]!) {
    right += 1;
  }
  return right - left + 1 >= minRun;
}

/**
 * Left/right land indices form a valid rowboat strip: both land, open water to the **same** side (N or S)
 * so the craft reads beached parallel to a coast (bow east on the right-hand tile).
 */
export function isRowboatNorthOrSouthOpenWater(
  isLand: readonly boolean[],
  leftI: number,
  rightI: number,
  tw: number,
  th: number,
): boolean {
  const waterN = (i: number): boolean => {
    const ty = Math.floor(i / tw);
    if (ty <= 0) {
      return true;
    }
    return !isLand[i - tw]!;
  };
  const waterS = (i: number): boolean => {
    const ty = Math.floor(i / tw);
    if (ty >= th - 1) {
      return true;
    }
    return !isLand[i + tw]!;
  };
  return (
    (waterN(leftI) && waterN(rightI)) ||
    (waterS(leftI) && waterS(rightI))
  );
}

/**
 * Boat is **one tile inland** from a **seaward** N/S beach: the sand row between boat and water must face open
 * water that reaches the map edge in that direction (cardinal ray), not a side‑connected lagoon/pool carve.
 */
export function isRowboatOneTileInlandNorthOrSouthShore(
  isLand: readonly boolean[],
  leftI: number,
  rightI: number,
  tw: number,
  th: number,
): boolean {
  const waterN = (i: number): boolean => {
    const ty = Math.floor(i / tw);
    if (ty <= 0) {
      return true;
    }
    return !isLand[i - tw]!;
  };
  const waterS = (i: number): boolean => {
    const ty = Math.floor(i / tw);
    if (ty >= th - 1) {
      return true;
    }
    return !isLand[i + tw]!;
  };
  if (rightI !== leftI + 1) {
    return false;
  }
  const ty = Math.floor(leftI / tw);

  // North: open sea beyond a full shoreline row; boat has land south (not the south coast of a thin slab).
  if (
    ty >= 1 &&
    ty < th - 1 &&
    isLand[leftI - tw]! &&
    isLand[rightI - tw]! &&
    waterN(leftI - tw) &&
    waterN(rightI - tw) &&
    isLand[leftI + tw]! &&
    isLand[rightI + tw]! &&
    waterHasClearCardinalRayToNorthEdge(leftI - 2 * tw, isLand, tw, th) &&
    waterHasClearCardinalRayToNorthEdge(rightI - 2 * tw, isLand, tw, th)
  ) {
    return true;
  }
  // South: symmetric toward open sea.
  if (
    ty >= 1 &&
    ty < th - 1 &&
    isLand[leftI + tw]! &&
    isLand[rightI + tw]! &&
    waterS(leftI + tw) &&
    waterS(rightI + tw) &&
    isLand[leftI - tw]! &&
    isLand[rightI - tw]! &&
    waterHasClearCardinalRayToSouthEdge(leftI + 2 * tw, isLand, tw, th) &&
    waterHasClearCardinalRayToSouthEdge(rightI + 2 * tw, isLand, tw, th)
  ) {
    return true;
  }
  return false;
}

/**
 * Outer **beach row** or **thin** N/S coast: both boat tiles face open water on the same side (like
 * {@link isRowboatNorthOrSouthOpenWater}), and the water **immediately** beyond the boat reaches the map edge on a
 * cardinal ray. Skips the extra inland land row required by {@link isRowboatOneTileInlandNorthOrSouthShore} so
 * small islands and edge‑adjacent land can still dock a rowboat.
 */
export function isRowboatShoreStripFacingOpenSea(
  isLand: readonly boolean[],
  leftI: number,
  rightI: number,
  tw: number,
  th: number,
): boolean {
  if (rightI !== leftI + 1 || !isLand[leftI] || !isLand[rightI]) {
    return false;
  }
  if (!isRowboatNorthOrSouthOpenWater(isLand, leftI, rightI, tw, th)) {
    return false;
  }
  const waterN = (i: number): boolean => {
    const ty = Math.floor(i / tw);
    if (ty <= 0) {
      return true;
    }
    return !isLand[i - tw]!;
  };
  const waterS = (i: number): boolean => {
    const ty = Math.floor(i / tw);
    if (ty >= th - 1) {
      return true;
    }
    return !isLand[i + tw]!;
  };
  if (waterN(leftI) && waterN(rightI)) {
    const wL = leftI - tw;
    const wR = rightI - tw;
    return (
      waterHasClearCardinalRayToNorthEdge(wL, isLand, tw, th) &&
      waterHasClearCardinalRayToNorthEdge(wR, isLand, tw, th)
    );
  }
  if (waterS(leftI) && waterS(rightI)) {
    const wL = leftI + tw;
    const wR = rightI + tw;
    return (
      waterHasClearCardinalRayToSouthEdge(wL, isLand, tw, th) &&
      waterHasClearCardinalRayToSouthEdge(wR, isLand, tw, th)
    );
  }
  return false;
}

/**
 * E–W **water** pair along an N/S coast: the boat is drawn in shallow water (next to sand) with open
 * sea on a cardinal ray — reads at the waterline, not on interior terrain.
 * Land on one side, sea on the other; the adjacent **beach/land** row must allow a 3+ tile run (same
 * as {@link rowboatHasMinHorizontalLandRun} on that row).
 */
export function isRowboatShorelineOpenSeaWaterPair(
  isLand: readonly boolean[],
  leftI: number,
  rightI: number,
  tw: number,
  th: number,
): boolean {
  if (rightI !== leftI + 1 || isLand[leftI] || isLand[rightI]) {
    return false;
  }
  const ty = Math.floor(leftI / tw);
  // Water row directly north of a land (beach) row; open sea to the map's north.
  if (ty < th - 1 && isLand[leftI + tw] && isLand[rightI + tw]) {
    if (!rowboatHasMinHorizontalLandRun(isLand, leftI + tw, tw)) {
      return false;
    }
    return (
      waterHasClearCardinalRayToNorthEdge(leftI, isLand, tw, th) &&
      waterHasClearCardinalRayToNorthEdge(rightI, isLand, tw, th)
    );
  }
  // Water row directly south of land; open sea to the map's south.
  if (ty >= 1 && isLand[leftI - tw] && isLand[rightI - tw]) {
    if (!rowboatHasMinHorizontalLandRun(isLand, leftI - tw, tw)) {
      return false;
    }
    return (
      waterHasClearCardinalRayToSouthEdge(leftI, isLand, tw, th) &&
      waterHasClearCardinalRayToSouthEdge(rightI, isLand, tw, th)
    );
  }
  return false;
}

function isShorelineCell(isLand: readonly boolean[], i: number, tw: number, th: number): boolean {
  const tx = i % tw;
  const ty = Math.floor(i / tw);
  return waterNeighborMask4(tx, ty, tw, th, (x, y) => Boolean(isLand[y * tw + x])) !== 0;
}

export type RowboatCandidateFilter = (leftI: number, rightI: number) => boolean;

/**
 * Collects **left** tile indices for an E‑W rowboat (right = left + 1). Tries `tryFilters` in order until one yields candidates.
 */
export function collectRowboatLeftCellsWithFallback(
  isLand: readonly boolean[],
  tw: number,
  th: number,
  tryFilters: readonly RowboatCandidateFilter[],
): number[] {
  for (const pass of tryFilters) {
    const out: number[] = [];
    for (let ty = 0; ty < th; ty += 1) {
      for (let tx = 0; tx < tw - 1; tx += 1) {
        const leftI = ty * tw + tx;
        const rightI = leftI + 1;
        if (!isLand[leftI] || !isLand[rightI]) {
          continue;
        }
        if (!pass(leftI, rightI)) {
          continue;
        }
        out.push(leftI);
      }
    }
    if (out.length > 0) {
      return out;
    }
  }
  return [];
}

/**
 * E–W water pairs (right = left + 1) that pass `filter`. Used to place the rowboat on shoreline water.
 */
export function collectRowboatShorelineWaterLeftCells(
  isLand: readonly boolean[],
  tw: number,
  th: number,
  filter: RowboatCandidateFilter,
): number[] {
  const out: number[] = [];
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw - 1; tx += 1) {
      const leftI = ty * tw + tx;
      const rightI = leftI + 1;
      if (isLand[leftI] || isLand[rightI]) {
        continue;
      }
      if (filter(leftI, rightI)) {
        out.push(leftI);
      }
    }
  }
  return out;
}

/** At least one tile of the pair is shoreline (touches water cardinally). */
export function rowboatRelaxedShorelinePair(
  isLand: readonly boolean[],
  leftI: number,
  rightI: number,
  tw: number,
  th: number,
): boolean {
  return isShorelineCell(isLand, leftI, tw, th) || isShorelineCell(isLand, rightI, tw, th);
}

/** Minimum Chebyshev distance from a cell to the nearer tile of the E–W run `[leftI, leftI + 1]`. */
export function chebyshevDistanceToTwoTileHorizontalRun(cellI: number, leftI: number, tw: number): number {
  const tx = cellI % tw;
  const ty = Math.floor(cellI / tw);
  const lx0 = leftI % tw;
  const ly0 = Math.floor(leftI / tw);
  const lx1 = lx0 + 1;
  const d0 = Math.max(Math.abs(tx - lx0), Math.abs(ty - ly0));
  const d1 = Math.max(Math.abs(tx - lx1), Math.abs(ty - ly0));
  return Math.min(d0, d1);
}

/** Candidates that sit closest to the boat run (minimal Chebyshev distance among `candidates`). */
export function closestLandCandidatesToBoatRun(
  candidates: readonly number[],
  leftI: number,
  tw: number,
): number[] {
  if (candidates.length === 0) {
    return [];
  }
  let minD = Infinity;
  for (const c of candidates) {
    minD = Math.min(minD, chebyshevDistanceToTwoTileHorizontalRun(c, leftI, tw));
  }
  return candidates.filter((c) => chebyshevDistanceToTwoTileHorizontalRun(c, leftI, tw) === minD);
}

/**
 * Land cells within Chebyshev distance `maxDist` of either tile in an E–W run `[leftI, leftI + 1]`, excluding the
 * run tiles themselves (caller typically filters `occupied` too).
 */
export function collectLandNearTwoTileHorizontalRun(
  leftI: number,
  tw: number,
  th: number,
  maxDist: number,
  isLand: readonly boolean[],
): number[] {
  const run = new Set<number>([leftI, leftI + 1]);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const bi of [leftI, leftI + 1]) {
    const bx = bi % tw;
    const by = Math.floor(bi / tw);
    for (let dy = -maxDist; dy <= maxDist; dy += 1) {
      for (let dx = -maxDist; dx <= maxDist; dx += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const tx = bx + dx;
        const ty = by + dy;
        if (tx < 0 || ty < 0 || tx >= tw || ty >= th) {
          continue;
        }
        const i = ty * tw + tx;
        if (run.has(i) || seen.has(i)) {
          continue;
        }
        seen.add(i);
        if (isLand[i]) {
          out.push(i);
        }
      }
    }
  }
  return out;
}
