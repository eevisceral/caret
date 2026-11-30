import { describe, expect, it } from "vitest";
import {
  buildIslandLandFromSeed,
  flatLandCells,
  ISLAND_SHORELINE_EDGE_WATER_GAP_TILES,
  pickStartLandCell,
  pruneOneTileSpursInPlace,
  stepRandomOnLand,
} from "./islandLandGrid";
import {
  autotileIslandLandGidForCell,
  MASK_E,
  MASK_N,
  MASK_S,
  MASK_W,
  waterNeighborMask4,
} from "./landWaterAutotile";
import {
  TERRAIN_GRASS_GID,
  TERRAIN_SAND_FLOOR_GIDS,
  TERRAIN_SAND_POOL_CORNER_NE_GID,
  TERRAIN_SAND_POOL_CORNER_NW_GID,
  TERRAIN_SAND_POOL_CORNER_SE_GID,
  TERRAIN_SAND_POOL_CORNER_SW_GID,
  TERRAIN_SHORE_E_GID,
  TERRAIN_SHORE_NE_GID,
  TERRAIN_SHORE_N_GID,
  TERRAIN_SHORE_NW_GID,
  TERRAIN_SHORE_S_GID,
  TERRAIN_SHORE_SE_GID,
  TERRAIN_SHORE_SW_GID,
  TERRAIN_SHORE_W_GID,
  TERRAIN_WATER_B_GID,
  TERRAIN_WATER_C_GID,
  TERRAIN_WATER_GID,
} from "./kenneyPiratesTileCatalog";
import { mulberry32 } from "./seededRng";

const MAX_ALLOWED_STRAIGHT_SHORE = 4;

function isWater(cells: readonly boolean[], tx: number, ty: number, tw: number, th: number): boolean {
  if (tx < 0 || ty < 0 || tx >= tw || ty >= th) {
    return true;
  }
  return !cells[ty * tw + tx];
}

/** Longest contiguous cardinal shoreline run (land with water on one side: N/S/E/W). */
function maxCardinalStraightShorelineRun(cells: readonly boolean[], tw: number, th: number): number {
  let maxRun = 0;
  for (let ty = 0; ty < th; ty += 1) {
    let n = 0;
    for (let tx = 0; tx < tw; tx += 1) {
      const ok = cells[ty * tw + tx] && isWater(cells, tx, ty - 1, tw, th);
      n = ok ? n + 1 : 0;
      maxRun = Math.max(maxRun, n);
    }
    n = 0;
    for (let tx = 0; tx < tw; tx += 1) {
      const ok = cells[ty * tw + tx] && isWater(cells, tx, ty + 1, tw, th);
      n = ok ? n + 1 : 0;
      maxRun = Math.max(maxRun, n);
    }
  }
  for (let tx = 0; tx < tw; tx += 1) {
    let n = 0;
    for (let ty = 0; ty < th; ty += 1) {
      const ok = cells[ty * tw + tx] && isWater(cells, tx - 1, ty, tw, th);
      n = ok ? n + 1 : 0;
      maxRun = Math.max(maxRun, n);
    }
    n = 0;
    for (let ty = 0; ty < th; ty += 1) {
      const ok = cells[ty * tw + tx] && isWater(cells, tx + 1, ty, tw, th);
      n = ok ? n + 1 : 0;
      maxRun = Math.max(maxRun, n);
    }
  }
  return maxRun;
}

function boundingBoxFillRatio(cells: readonly boolean[], tw: number, th: number): number {
  let minX = tw;
  let minY = th;
  let maxX = -1;
  let maxY = -1;
  let land = 0;
  for (let ty = 0; ty < th; ty += 1) {
    for (let tx = 0; tx < tw; tx += 1) {
      if (!cells[ty * tw + tx]) {
        continue;
      }
      land += 1;
      minX = Math.min(minX, tx);
      minY = Math.min(minY, ty);
      maxX = Math.max(maxX, tx);
      maxY = Math.max(maxY, ty);
    }
  }
  if (land === 0 || maxX < minX || maxY < minY) {
    return 0;
  }
  const bboxArea = (maxX - minX + 1) * (maxY - minY + 1);
  return land / Math.max(1, bboxArea);
}

describe("islandLandGrid", () => {
  it("never exceeds max straight cardinal shoreline segment length", () => {
    for (let s = 0; s < 48; s += 1) {
      const m = buildIslandLandFromSeed(0x5c0a0000 + s, 560, 420);
      const cells = flatLandCells(m);
      expect(maxCardinalStraightShorelineRun(cells, m.tw, m.th)).toBeLessThanOrEqual(MAX_ALLOWED_STRAIGHT_SHORE);
    }
  });

  it("buildIslandLandFromSeed is deterministic and yields a usable land mass", () => {
    const a = buildIslandLandFromSeed(0x42c0ffee, 320, 240);
    const b = buildIslandLandFromSeed(0x42c0ffee, 320, 240);
    expect(a.tw).toBe(b.tw);
    expect(a.th).toBe(b.th);
    let landCells = 0;
    for (let ty = 0; ty < a.th; ty += 1) {
      for (let tx = 0; tx < a.tw; tx += 1) {
        expect(a.isLand(tx, ty)).toBe(b.isLand(tx, ty));
        if (a.isLand(tx, ty)) {
          landCells += 1;
        }
      }
    }
    expect(landCells).toBeGreaterThan(8);
  });

  it("stepRandomOnLand only moves to orthogonally adjacent land", () => {
    const m = buildIslandLandFromSeed(0xfeed, 200, 200);
    const c0 = pickStartLandCell(m, 1);
    expect(c0).not.toBeNull();
    const r = mulberry32(0x9e);
    if (!c0) {
      return;
    }
    let cur = c0;
    for (let t = 0; t < 20; t += 1) {
      const c1 = stepRandomOnLand(m, cur.tx, cur.ty, r);
      expect(Math.abs(c1.tx - cur.tx) + Math.abs(c1.ty - cur.ty)).toBeLessThanOrEqual(1);
      expect(m.isLand(c1.tx, c1.ty)).toBe(true);
      cur = c1;
    }
  });

  it("computes coherent compactness metrics", () => {
    const m = buildIslandLandFromSeed(0x1234abcd, 240, 180);
    expect(m.stats.landCount).toBeGreaterThan(0);
    expect(m.stats.shorelineCount).toBeLessThanOrEqual(m.stats.landCount);
    expect(m.stats.interiorCount + m.stats.shorelineCount).toBe(m.stats.landCount);
    expect(m.stats.edgeRatio).toBeGreaterThanOrEqual(0);
    expect(m.stats.edgeRatio).toBeLessThanOrEqual(1);
  });

  it("keeps medium-size non-compact islands organic instead of chunky", () => {
    let nonCompactCount = 0;
    for (let s = 0; s < 24; s += 1) {
      const m = buildIslandLandFromSeed(0xc0de0000 + s, 560, 420);
      if (m.stats.isCompact) {
        continue;
      }
      nonCompactCount += 1;
      const cells = flatLandCells(m);
      const fillRatio = boundingBoxFillRatio(cells, m.tw, m.th);
      const narrowRatio = m.stats.narrowNeckCount / Math.max(1, m.stats.landCount);
      expect(fillRatio).toBeLessThan(0.88);
      expect(narrowRatio).toBeLessThan(0.31);
      expect(m.stats.edgeRatio).toBeLessThan(0.8);
      expect(m.stats.interiorCount).toBeGreaterThan(10);
    }
    expect(nonCompactCount).toBeGreaterThan(0);
  });

  it("keeps all shorelines at least one water tile from the container edge", () => {
    for (let s = 0; s < 32; s += 1) {
      const m = buildIslandLandFromSeed(0xbad50000 + s, 320, 224);
      const cells = flatLandCells(m);
      for (let ty = 0; ty < m.th; ty += 1) {
        for (let tx = 0; tx < m.tw; tx += 1) {
          if (!cells[ty * m.tw + tx]) {
            continue;
          }
          expect(tx).toBeGreaterThanOrEqual(ISLAND_SHORELINE_EDGE_WATER_GAP_TILES);
          expect(ty).toBeGreaterThanOrEqual(ISLAND_SHORELINE_EDGE_WATER_GAP_TILES);
          expect(tx).toBeLessThanOrEqual(m.tw - 1 - ISLAND_SHORELINE_EDGE_WATER_GAP_TILES);
          expect(ty).toBeLessThanOrEqual(m.th - 1 - ISLAND_SHORELINE_EDGE_WATER_GAP_TILES);
        }
      }
    }
  });

  it("compact islands emit only strict compact-safe terrain gids", () => {
    /** Matches `autotileIslandLandGidForCell` compact outputs: grass interior + shoreline cardinals/corners. */
    const allowed = new Set([
      ...TERRAIN_SAND_FLOOR_GIDS,
      TERRAIN_GRASS_GID,
      TERRAIN_SHORE_W_GID,
      TERRAIN_SHORE_E_GID,
      TERRAIN_SHORE_N_GID,
      TERRAIN_SHORE_S_GID,
      TERRAIN_SHORE_NW_GID,
      TERRAIN_SHORE_NE_GID,
      TERRAIN_SHORE_SW_GID,
      TERRAIN_SHORE_SE_GID,
      TERRAIN_SAND_POOL_CORNER_NW_GID,
      TERRAIN_SAND_POOL_CORNER_NE_GID,
      TERRAIN_SAND_POOL_CORNER_SW_GID,
      TERRAIN_SAND_POOL_CORNER_SE_GID,
    ]);
    const forbidden = new Set([TERRAIN_WATER_GID, TERRAIN_WATER_B_GID, TERRAIN_WATER_C_GID]);
    let sawCompact = false;
    for (let s = 0; s < 40; s += 1) {
      const m = buildIslandLandFromSeed(0xabcd0000 + s, 140, 110);
      if (!m.stats.isCompact) {
        continue;
      }
      sawCompact = true;
      const cells = flatLandCells(m);
      const idx = (tx: number, ty: number) => ty * m.tw + tx;
      for (const policy of ["compact", "normal"] as const) {
        let shorelineLandCellCount = 0;
        for (let ty = 0; ty < m.th; ty += 1) {
          for (let tx = 0; tx < m.tw; tx += 1) {
            if (!cells[idx(tx, ty)]) {
              continue;
            }
            const mask = waterNeighborMask4(tx, ty, m.tw, m.th, (x, y) => cells[idx(x, y)] ?? false);
            const gid = autotileIslandLandGidForCell(
              tx,
              ty,
              m.tw,
              m.th,
              (x, y) => cells[idx(x, y)] ?? false,
              mask,
              () => 0,
              policy,
            );
            expect(allowed.has(gid)).toBe(true);
            expect(forbidden.has(gid)).toBe(false);
            if (gid !== TERRAIN_GRASS_GID) {
              shorelineLandCellCount += 1;
            }
          }
        }
        expect(shorelineLandCellCount).toBeGreaterThan(0);
      }
    }
    expect(sawCompact).toBe(true);
  });

  it("pruneOneTileSpursInPlace removes a single-tile isthmus", () => {
    const tw = 5;
    const th = 5;
    const cells = new Array<boolean>(tw * th).fill(false);
    const set = (tx: number, ty: number) => {
      cells[ty * tw + tx] = true;
    };
    set(1, 1);
    set(2, 1);
    set(1, 2);
    set(2, 2);
    set(0, 1);
    pruneOneTileSpursInPlace(cells, tw, th);
    expect(cells[1 * tw + 0]).toBe(false);
    expect(cells[1 * tw + 1]).toBe(true);
  });

  it("pruneOneTileSpursInPlace does not erode 2+ tile-thick land", () => {
    const tw = 4;
    const th = 4;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let y = 1; y <= 2; y += 1) {
      for (let x = 1; x <= 2; x += 1) {
        cells[y * tw + x] = true;
      }
    }
    const before = cells.slice();
    pruneOneTileSpursInPlace(cells, tw, th);
    expect(cells).toEqual(before);
  });

  it("maps shoreline masks to semantic shoreline constants for compact and normal", () => {
    const cases: ReadonlyArray<{ mask: number; expected: number }> = [
      { mask: MASK_W, expected: TERRAIN_SHORE_W_GID },
      { mask: MASK_E, expected: TERRAIN_SHORE_E_GID },
      { mask: MASK_N, expected: TERRAIN_SHORE_N_GID },
      { mask: MASK_S, expected: TERRAIN_SHORE_S_GID },
      { mask: MASK_N | MASK_W, expected: TERRAIN_SHORE_NW_GID },
      { mask: MASK_N | MASK_E, expected: TERRAIN_SHORE_NE_GID },
      { mask: MASK_S | MASK_W, expected: TERRAIN_SHORE_SW_GID },
      { mask: MASK_S | MASK_E, expected: TERRAIN_SHORE_SE_GID },
    ];
    for (const policy of ["compact", "normal"] as const) {
      expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, 0, () => 0, policy)).toBe(TERRAIN_GRASS_GID);
      expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, 0xf, () => 0, policy)).toBe(TERRAIN_GRASS_GID);
      for (const c of cases) {
        expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, c.mask, () => 0, policy)).toBe(c.expected);
      }
    }
  });
});
