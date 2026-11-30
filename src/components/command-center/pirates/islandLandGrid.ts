import {
  AGENT_UNIT_NODE_HEIGHT,
  AGENT_UNIT_NODE_WIDTH,
  MAP_ZONE_DECK_INSET,
} from "../../../utils/commandMapLayout";
import { isFullSandfloorInteriorLandCell } from "./landWaterAutotile";
import { mulberry32 } from "./seededRng";
import { PIRATE_TILE_PX } from "./tileSheet";

export type IslandLandModel = {
  tw: number;
  th: number;
  isLand: (tx: number, ty: number) => boolean;
  stats: IslandLandStats;
};

export type IslandLandStats = {
  landCount: number;
  interiorCount: number;
  shorelineCount: number;
  edgeRatio: number;
  narrowNeckCount: number;
  isCompact: boolean;
};

/**
 * Any full sandfloor cell on the island (ignores decor). Used when seeded spawn lists are empty.
 */
export function firstFullSandfloorCellInModel(model: IslandLandModel): { tx: number; ty: number } | null {
  const { tw, th } = model;
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      if (isFullSandfloorInteriorLandCell(tx, ty, tw, th, model.isLand)) {
        return { tx, ty };
      }
    }
  }
  return null;
}

const DIR4: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** Axis multiplier² vs a 1.0 baseline; radii use √this (larger ⇒ more land, same angular silhouette). */
const ISLAND_DEFAULT_AREA_SCALE = 5.1;
const ISLAND_DEFAULT_RADIUS_SCALE = Math.sqrt(ISLAND_DEFAULT_AREA_SCALE);
/** Max ellipse semi-axis as a fraction of half-width/height — room for {@link enforceEdgeWaterGapInPlace} ocean ring. */
const ISLAND_MAX_AXIS_FRAC = 0.88;
export const ISLAND_SHORELINE_EDGE_WATER_GAP_TILES = 1;

function push4NeighborsIndex(i: number, tw: number, th: number, out: number[]): void {
  out.length = 0;
  const tx = i % tw;
  const ty = Math.floor(i / tw);
  if (ty > 0) {
    out.push(i - tw);
  }
  if (ty < th - 1) {
    out.push(i + tw);
  }
  if (tx > 0) {
    out.push(i - 1);
  }
  if (tx < tw - 1) {
    out.push(i + 1);
  }
}

function landAt(cells: readonly boolean[] | boolean[], i: number): boolean {
  return Boolean(cells[i]);
}

/**
 * 3×3 Moore neighborhood: out-of-bounds counts as water.
 */
function countMoore8Land(
  cells: readonly boolean[] | boolean[],
  tx: number,
  ty: number,
  tw: number,
  th: number,
): number {
  let n = 0;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const x = tx + dx;
      const y = ty + dy;
      if (x < 0 || y < 0 || x >= tw || y >= th) {
        continue;
      }
      if (landAt(cells, y * tw + x)) {
        n += 1;
      }
    }
  }
  return n;
}

/**
 * Rounds ragged / checkerboardy edges; two majority passes, then re‑assert one land body.
 */
function smoothLandMooreMajority5InPlace(cells: boolean[], tw: number, th: number, passes: number): void {
  const n = tw * th;
  const nxt = new Array<boolean>(n);
  for (let p = 0; p < passes; p += 1) {
    for (let i = 0; i < n; i += 1) {
      const tx = i % tw;
      const ty = Math.floor(i / tw);
      const c = countMoore8Land(cells, tx, ty, tw, th);
      nxt[i] = c >= 5;
    }
    for (let i = 0; i < n; i += 1) {
      cells[i] = nxt[i]!;
    }
  }
}

/**
 * Keep a single 4-connected land body — drops stray pixels and dislodged blobs that read as random scatter.
 */
function keepLargestLandComponentInPlace(cells: boolean[], tw: number, th: number): void {
  const n = tw * th;
  const seen = new Array<boolean>(n);
  let best: number[] = [];
  const nbr: number[] = [];
  for (let s = 0; s < n; s += 1) {
    if (!cells[s] || seen[s]) {
      continue;
    }
    const comp: number[] = [];
    const q: number[] = [s];
    seen[s] = true;
    for (let qi = 0; qi < q.length; qi += 1) {
      const u = q[qi]!;
      comp.push(u);
      push4NeighborsIndex(u, tw, th, nbr);
      for (const v of nbr) {
        if (cells[v] && !seen[v]) {
          seen[v] = true;
          q.push(v);
        }
      }
    }
    if (comp.length > best.length) {
      best = comp;
    }
  }
  for (let i = 0; i < n; i += 1) {
    cells[i] = false;
  }
  for (const i of best) {
    cells[i] = true;
  }
}

function countTrue(cells: readonly boolean[]): number {
  let n = 0;
  for (const b of cells) {
    if (b) {
      n += 1;
    }
  }
  return n;
}

function hashUnitFloat(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x, 0x85ebca6b) ^ Math.imul(y, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h / 0xffffffff;
}

function angularDistance(a: number, b: number): number {
  const d = Math.atan2(Math.sin(a - b), Math.cos(a - b));
  return Math.abs(d);
}

function countOrthogonalLandNeighbors(cells: readonly boolean[], tx: number, ty: number, tw: number, th: number): number {
  let n = 0;
  if (ty > 0 && landAt(cells, (ty - 1) * tw + tx)) {
    n += 1;
  }
  if (tx < tw - 1 && landAt(cells, ty * tw + (tx + 1))) {
    n += 1;
  }
  if (ty < th - 1 && landAt(cells, (ty + 1) * tw + tx)) {
    n += 1;
  }
  if (tx > 0 && landAt(cells, ty * tw + (tx - 1))) {
    n += 1;
  }
  return n;
}

const PRUNE_1TILE_SPUR_MAX_PASSES = 512;

/**
 * Removes 1-tile “hair” and isthmuses: any land with ≤1 land 4-neighbor (tips, isolated pixels)
 * is deleted and the pass repeats, peeling until only branches of width ≥2 remain at junctions.
 * Keeps Kenney 4-neighbor autotile able to form a closed shoreline without 1-tick jigs that never get corner tiles.
 */
export function pruneOneTileSpursInPlace(cells: boolean[], tw: number, th: number): void {
  for (let p = 0; p < PRUNE_1TILE_SPUR_MAX_PASSES; p += 1) {
    const remove: number[] = [];
    for (let ty = 0; ty < th; ty += 1) {
      for (let tx = 0; tx < tw; tx += 1) {
        const i = ty * tw + tx;
        if (!cells[i]) {
          continue;
        }
        const c = countOrthogonalLandNeighbors(cells, tx, ty, tw, th);
        if (c <= 1) {
          remove.push(i);
        }
      }
    }
    if (remove.length === 0) {
      return;
    }
    for (const i of remove) {
      cells[i] = false;
    }
  }
}

function shorelineEdgeWaterGapTilesForGrid(tw: number, th: number): number {
  const maxGapX = Math.max(0, Math.floor((tw - 2) / 2));
  const maxGapY = Math.max(0, Math.floor((th - 2) / 2));
  return Math.min(ISLAND_SHORELINE_EDGE_WATER_GAP_TILES, maxGapX, maxGapY);
}

function enforceEdgeWaterGapInPlace(cells: boolean[], tw: number, th: number): void {
  const edgeGap = shorelineEdgeWaterGapTilesForGrid(tw, th);
  const minTx = edgeGap;
  const minTy = edgeGap;
  const maxTx = tw - 1 - edgeGap;
  const maxTy = th - 1 - edgeGap;
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      if (tx < minTx || tx > maxTx || ty < minTy || ty > maxTy) {
        cells[ty * tw + tx] = false;
      }
    }
  }
}

/** Land may not form a cardinal shoreline run longer than this (water on one orthogonal side). */
const MAX_STRAIGHT_CARDINAL_SHORELINE_RUN = 4;

function isWaterCell(cells: readonly boolean[], tx: number, ty: number, tw: number, th: number): boolean {
  if (tx < 0 || ty < 0 || tx >= tw || ty >= th) {
    return true;
  }
  return !cells[ty * tw + tx]!;
}

/**
 * Prefer a **2×2** water pocket (concave pool‑corner sand tiles at render) when all four cells are land;
 * otherwise a single‑tile notch.
 */
function addCardinalShoreBreak(
  flip: Set<number>,
  cells: boolean[],
  tw: number,
  th: number,
  pool: ReadonlyArray<readonly [number, number]>,
  fallback: readonly [number, number],
): void {
  const ok =
    pool.length > 0 &&
    pool.every(([x, y]) => x >= 0 && y >= 0 && x < tw && y < th && cells[y * tw + x]!);
  if (ok) {
    for (const [x, y] of pool) {
      flip.add(y * tw + x);
    }
    return;
  }
  const [fx, fy] = fallback;
  if (fx >= 0 && fy >= 0 && fx < tw && fy < th && cells[fy * tw + fx]!) {
    flip.add(fy * tw + fx);
  }
}

function collectBreaksFor1dRunHorizontal(
  flip: Set<number>,
  cells: boolean[],
  tw: number,
  th: number,
  runStart: number,
  x1: number,
  ty: number,
  mode: "north" | "south",
): void {
  const max = MAX_STRAIGHT_CARDINAL_SHORELINE_RUN;
  let a = runStart;
  while (a + max <= x1) {
    const bx = a + max;
    if (mode === "north" && ty + 1 < th && bx + 1 <= x1) {
      addCardinalShoreBreak(
        flip,
        cells,
        tw,
        th,
        [
          [bx, ty],
          [bx + 1, ty],
          [bx, ty + 1],
          [bx + 1, ty + 1],
        ],
        [bx, ty],
      );
    } else if (mode === "south" && ty > 0 && bx + 1 <= x1) {
      addCardinalShoreBreak(
        flip,
        cells,
        tw,
        th,
        [
          [bx, ty - 1],
          [bx + 1, ty - 1],
          [bx, ty],
          [bx + 1, ty],
        ],
        [bx, ty],
      );
    } else {
      addCardinalShoreBreak(flip, cells, tw, th, [], [bx, ty]);
    }
    a += max + 1;
  }
}

function collectBreaksFor1dRunVertical(
  flip: Set<number>,
  cells: boolean[],
  tw: number,
  th: number,
  runStart: number,
  y1: number,
  tx: number,
  mode: "west" | "east",
): void {
  const max = MAX_STRAIGHT_CARDINAL_SHORELINE_RUN;
  let a = runStart;
  while (a + max <= y1) {
    const by = a + max;
    if (mode === "west" && tx + 1 < tw && by + 1 <= y1) {
      addCardinalShoreBreak(
        flip,
        cells,
        tw,
        th,
        [
          [tx, by],
          [tx + 1, by],
          [tx, by + 1],
          [tx + 1, by + 1],
        ],
        [tx, by],
      );
    } else if (mode === "east" && tx > 0 && by + 1 <= y1) {
      addCardinalShoreBreak(
        flip,
        cells,
        tw,
        th,
        [
          [tx - 1, by],
          [tx, by],
          [tx - 1, by + 1],
          [tx, by + 1],
        ],
        [tx, by],
      );
    } else {
      addCardinalShoreBreak(flip, cells, tw, th, [], [tx, by]);
    }
    a += max + 1;
  }
}

/**
 * Cuts **2×2** sand‑framed pools (or 1×1 fallback) along long cardinal shoreline runs so straight facings stay
 * short; pool corners render with concave sand/water wedges. Re‑asserts a single land body after edits.
 */
function breakLongStraightCardinalShorelinesInPlace(cells: boolean[], tw: number, th: number): void {
  const MAX_ITERS = 32;
  for (let iter = 0; iter < MAX_ITERS; iter += 1) {
    const flip = new Set<number>();

    for (let ty = 0; ty < th; ty += 1) {
      let runStart: number | null = null;
      for (let tx = 0; tx <= tw; tx += 1) {
        const inRun =
          tx < tw &&
          cells[ty * tw + tx]! &&
          isWaterCell(cells, tx, ty - 1, tw, th);
        if (inRun && runStart === null) {
          runStart = tx;
        }
        if ((!inRun || tx === tw) && runStart !== null) {
          collectBreaksFor1dRunHorizontal(flip, cells, tw, th, runStart, tx - 1, ty, "north");
          runStart = null;
        }
      }
    }

    for (let ty = 0; ty < th; ty += 1) {
      let runStart: number | null = null;
      for (let tx = 0; tx <= tw; tx += 1) {
        const inRun =
          tx < tw &&
          cells[ty * tw + tx]! &&
          isWaterCell(cells, tx, ty + 1, tw, th);
        if (inRun && runStart === null) {
          runStart = tx;
        }
        if ((!inRun || tx === tw) && runStart !== null) {
          collectBreaksFor1dRunHorizontal(flip, cells, tw, th, runStart, tx - 1, ty, "south");
          runStart = null;
        }
      }
    }

    for (let tx = 0; tx < tw; tx += 1) {
      let runStart: number | null = null;
      for (let ty = 0; ty <= th; ty += 1) {
        const inRun =
          ty < th &&
          cells[ty * tw + tx]! &&
          isWaterCell(cells, tx - 1, ty, tw, th);
        if (inRun && runStart === null) {
          runStart = ty;
        }
        if ((!inRun || ty === th) && runStart !== null) {
          collectBreaksFor1dRunVertical(flip, cells, tw, th, runStart, ty - 1, tx, "west");
          runStart = null;
        }
      }
    }

    for (let tx = 0; tx < tw; tx += 1) {
      let runStart: number | null = null;
      for (let ty = 0; ty <= th; ty += 1) {
        const inRun =
          ty < th &&
          cells[ty * tw + tx]! &&
          isWaterCell(cells, tx + 1, ty, tw, th);
        if (inRun && runStart === null) {
          runStart = ty;
        }
        if ((!inRun || ty === th) && runStart !== null) {
          collectBreaksFor1dRunVertical(flip, cells, tw, th, runStart, ty - 1, tx, "east");
          runStart = null;
        }
      }
    }

    if (flip.size === 0) {
      break;
    }
    for (const i of flip) {
      cells[i] = false;
    }
    keepLargestLandComponentInPlace(cells, tw, th);
  }
}

function computeIslandLandStats(cells: readonly boolean[], tw: number, th: number): IslandLandStats {
  let landCount = 0;
  let interiorCount = 0;
  let shorelineCount = 0;
  let narrowNeckCount = 0;

  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      const i = ty * tw + tx;
      if (!cells[i]) {
        continue;
      }
      landCount += 1;
      const n4 = countOrthogonalLandNeighbors(cells, tx, ty, tw, th);
      if (n4 === 4) {
        interiorCount += 1;
      } else {
        shorelineCount += 1;
      }
      if (n4 <= 2) {
        narrowNeckCount += 1;
      }
    }
  }

  const edgeRatio = landCount > 0 ? shorelineCount / landCount : 1;
  const isCompact = landCount <= 36 || interiorCount <= 6 || edgeRatio >= 0.72 || narrowNeckCount >= Math.max(4, Math.floor(landCount * 0.34));

  return {
    landCount,
    interiorCount,
    shorelineCount,
    edgeRatio,
    narrowNeckCount,
    isCompact,
  };
}

/**
 * Procedural island mask: **smooth** polar edge (no per‑pixel noise), optional Moore
 * smoothing, then a single 4‑connected body.
 */
export function buildIslandLandFromSeed(
  islandSeed: number,
  widthPx: number,
  heightPx: number,
): IslandLandModel {
  const tw = Math.max(1, Math.floor(widthPx / PIRATE_TILE_PX));
  const th = Math.max(1, Math.floor(heightPx / PIRATE_TILE_PX));
  const cells = new Array<boolean>(tw * th);
  const I = (tx: number, ty: number) => ty * tw + tx;
  const rng = mulberry32(islandSeed ^ 0x9e3779b1);
  const halfW = tw / 2;
  const halfH = th / 2;
  const rot = rng() * Math.PI * 2;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  /**
   * Ellipse axes scaled by {@link ISLAND_DEFAULT_RADIUS_SCALE}; angular profile (bays, harmonics) unchanged,
   * so silhouettes stay organic while land area grows.
   */
  const rxBase = 0.31 + rng() * 0.11;
  const ryBase = 0.29 + rng() * 0.11;
  const rx = Math.max(0.5, halfW * Math.min(ISLAND_MAX_AXIS_FRAC, rxBase * ISLAND_DEFAULT_RADIUS_SCALE));
  const ry = Math.max(0.5, halfH * Math.min(ISLAND_MAX_AXIS_FRAC, ryBase * ISLAND_DEFAULT_RADIUS_SCALE));
  const cx = halfW + (rng() - 0.5) * 0.65;
  const cy = halfH + (rng() - 0.5) * 0.65;
  const ph1 = rng() * Math.PI * 2;
  const ph2 = rng() * Math.PI * 2;
  const ph3 = rng() * Math.PI * 2;
  const ph4 = rng() * Math.PI * 2;
  const ph5 = rng() * Math.PI * 2;
  const a2 = 0.034 + rng() * 0.028;
  const a3 = 0.03 + rng() * 0.03;
  const a5 = 0.012 + rng() * 0.02;
  const a7 = 0.008 + rng() * 0.014;
  const a11 = 0.004 + rng() * 0.01;
  const bayDirA = rng() * Math.PI * 2;
  const bayDirB = bayDirA + Math.PI * (0.55 + rng() * 0.25);
  const bayWidthA = 0.5 + rng() * 0.25;
  const bayWidthB = 0.45 + rng() * 0.25;
  const bayDepthA = 0.045 + rng() * 0.055;
  const bayDepthB = 0.03 + rng() * 0.05;
  const peninsulaDir = bayDirA + Math.PI + (rng() - 0.5) * 0.5;
  const peninsulaWidth = 0.55 + rng() * 0.3;
  const peninsulaBoost = 0.018 + rng() * 0.028;
  const subOffsets: readonly [number, number][] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      let insideSamples = 0;
      for (let s = 0; s < subOffsets.length; s += 1) {
        const [ox, oy] = subOffsets[s]!;
        const px = tx + ox;
        const py = ty + oy;
        const dx = px - cx;
        const dy = py - cy;
        const rxRot = dx * cosR - dy * sinR;
        const ryRot = dx * sinR + dy * cosR;
        const u = rxRot / Math.max(0.4, rx);
        const v = ryRot / Math.max(0.4, ry);
        const r = Math.hypot(u, v);
        const tht = Math.atan2(v, u);
        const coastalNoise =
          (hashUnitFloat(islandSeed ^ 0xa511e9b3, tx * 4 + s, ty * 4 + s) - 0.5) * 0.035 +
          (hashUnitFloat(islandSeed ^ 0xbb67ae85, tx * 2 + s * 3, ty * 2 + s * 5) - 0.5) * 0.028;
        const dBayA = angularDistance(tht, bayDirA);
        const dBayB = angularDistance(tht, bayDirB);
        const dPeninsula = angularDistance(tht, peninsulaDir);
        const bayCut =
          bayDepthA * Math.exp(-(dBayA * dBayA) / Math.max(0.12, 2 * bayWidthA * bayWidthA)) +
          bayDepthB * Math.exp(-(dBayB * dBayB) / Math.max(0.12, 2 * bayWidthB * bayWidthB));
        const peninsulaOutset =
          peninsulaBoost *
          Math.exp(-(dPeninsula * dPeninsula) / Math.max(0.16, 2 * peninsulaWidth * peninsulaWidth));
        /** Harmonic contour + bay cuts + opposite-side peninsula avoids repeated "same oval" silhouettes. */
        const rMax =
          1.0 +
          a3 * Math.sin(3 * tht + ph1) +
          a2 * Math.sin(2 * tht + ph2) +
          a5 * Math.sin(5 * tht + ph3) +
          a7 * Math.sin(7 * tht + ph4) +
          a11 * Math.sin(11 * tht + ph5) +
          coastalNoise +
          peninsulaOutset -
          bayCut;
        if (r <= rMax) {
          insideSamples += 1;
        }
      }
      cells[I(tx, ty)] = insideSamples >= 2;
    }
  }
  keepLargestLandComponentInPlace(cells, tw, th);
  const beforeMoore = cells.slice();
  smoothLandMooreMajority5InPlace(cells, tw, th, 2);
  if (countTrue(cells) < 8) {
    for (let i = 0; i < cells.length; i += 1) {
      cells[i] = beforeMoore[i]!;
    }
  }
  enforceEdgeWaterGapInPlace(cells, tw, th);
  keepLargestLandComponentInPlace(cells, tw, th);
  breakLongStraightCardinalShorelinesInPlace(cells, tw, th);
  keepLargestLandComponentInPlace(cells, tw, th);
  const beforeOneTilePrune = cells.slice();
  pruneOneTileSpursInPlace(cells, tw, th);
  keepLargestLandComponentInPlace(cells, tw, th);
  if (countTrue(cells) < 8) {
    for (let i = 0; i < cells.length; i += 1) {
      cells[i] = beforeOneTilePrune[i]!;
    }
    keepLargestLandComponentInPlace(cells, tw, th);
  }
  const stats = computeIslandLandStats(cells, tw, th);
  return {
    tw,
    th,
    isLand: (tx, ty) => tx >= 0 && ty >= 0 && tx < tw && ty < th && cells[I(tx, ty)]!,
    stats,
  };
}

/** Flat `tw * th` booleans, row-major — matches `WorkspaceIslandLayer`’s `isLand[ty * tw + tx]`. */
export function flatLandCells(model: IslandLandModel): boolean[] {
  const { tw, th, isLand } = model;
  const out = new Array<boolean>(tw * th);
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      out[ty * tw + tx] = isLand(tx, ty);
    }
  }
  return out;
}

export function listLandCellCoords(model: IslandLandModel): { tx: number; ty: number }[] {
  const { tw, th, isLand } = model;
  const out: { tx: number; ty: number }[] = [];
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      if (isLand(tx, ty)) {
        out.push({ tx, ty });
      }
    }
  }
  return out;
}

/**
 * One random walk step: move to a random orthogonally-adjacent land cell, or stay.
 */
export function stepRandomOnLand(
  model: IslandLandModel,
  tx: number,
  ty: number,
  rng: () => number,
): { tx: number; ty: number } {
  const { tw, th, isLand } = model;
  if (!isLand(tx, ty)) {
    return { tx, ty };
  }
  const options: { tx: number; ty: number }[] = [];
  for (const [dx, dy] of DIR4) {
    const x = tx + dx;
    const y = ty + dy;
    if (x >= 0 && y >= 0 && x < tw && y < th && isLand(x, y)) {
      options.push({ tx: x, ty: y });
    }
  }
  if (options.length === 0) {
    return { tx, ty };
  }
  return options[Math.floor(rng() * options.length)] ?? { tx, ty };
}

/**
 * Picks a stable starting land cell from seed (same island + thread → same start).
 */
export function pickStartLandCell(
  model: IslandLandModel,
  salt: number,
): { tx: number; ty: number } | null {
  const all = listLandCellCoords(model);
  if (all.length === 0) {
    return null;
  }
  const r = mulberry32(salt ^ 0x6a09e667);
  const i = Math.floor(r() * all.length) % all.length;
  return all[i] ?? null;
}

/**
 * Map a zone-local saved pin (thread position) to a land cell; if off-island, use `fallback`.
 * `local` is flow position minus `zoneOrigin` (same as persisted commandMap node positions).
 */
export function cellFromZoneLocalForIsland(
  local: { x: number; y: number },
  model: IslandLandModel,
  fallback: { tx: number; ty: number },
): { tx: number; ty: number } {
  const { tw, th } = model;
  const ok = (cx: number, cy: number) =>
    cx >= 0 &&
    cy >= 0 &&
    cx < tw &&
    cy < th &&
    isFullSandfloorInteriorLandCell(cx, cy, tw, th, model.isLand);

  const txFoot = Math.floor(
    (local.x - MAP_ZONE_DECK_INSET - (PIRATE_TILE_PX - AGENT_UNIT_NODE_WIDTH) / 2) / PIRATE_TILE_PX,
  );
  const tyFoot =
    Math.floor((local.y + AGENT_UNIT_NODE_HEIGHT - MAP_ZONE_DECK_INSET) / PIRATE_TILE_PX) - 1;

  if (ok(txFoot, tyFoot)) {
    return { tx: txFoot, ty: tyFoot };
  }

  const txLegacy = Math.floor((local.x - MAP_ZONE_DECK_INSET) / PIRATE_TILE_PX);
  const tyLegacy = Math.floor((local.y - MAP_ZONE_DECK_INSET) / PIRATE_TILE_PX);
  if (ok(txLegacy, tyLegacy)) {
    return { tx: txLegacy, ty: tyLegacy };
  }

  if (ok(fallback.tx, fallback.ty)) {
    return { tx: fallback.tx, ty: fallback.ty };
  }
  const first = firstFullSandfloorCellInModel(model);
  if (first) {
    return first;
  }
  for (let cy = 0; cy < th; cy += 1) {
    for (let cx = 0; cx < tw; cx += 1) {
      if (ok(cx, cy)) {
        return { tx: cx, ty: cy };
      }
    }
  }
  return pickStartLandCell(model, 0) ?? { tx: 0, ty: 0 };
}
