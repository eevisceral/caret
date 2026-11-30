import { describe, expect, it } from "vitest";
import {
  autotileIslandLandGidForCell,
  autotileLandGidForCell,
  autotileLandGidForMask,
  MASK_E,
  MASK_N,
  MASK_S,
  MASK_W,
  sandPoolCornerGidForCell,
  waterNeighborMask4,
} from "./landWaterAutotile";
import {
  TERRAIN_GRASS_GID,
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
} from "./kenneyPiratesTileCatalog";

function landRect(x0: number, y0: number, w: number, h: number) {
  return (x: number, y: number) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
}

describe("landWaterAutotile", () => {
  it("interior of blob has mask 0", () => {
    const tw = 9;
    const th = 9;
    const isLand = landRect(2, 2, 5, 5);
    expect(waterNeighborMask4(4, 4, tw, th, isLand)).toBe(0);
  });

  it("corner land cell has two water sides (N+W)", () => {
    const tw = 5;
    const th = 5;
    const isLand = landRect(1, 1, 3, 3);
    expect(waterNeighborMask4(1, 1, tw, th, isLand)).toBe(MASK_N | MASK_W);
  });

  it("single-cell islet has all four water neighbors in a 3×3", () => {
    const tw = 3;
    const th = 3;
    const isLand = (x: number, y: number) => x === 1 && y === 1;
    expect(waterNeighborMask4(1, 1, tw, th, isLand)).toBe(MASK_N | MASK_E | MASK_S | MASK_W);
  });

  it("autotileLandGidForMask returns grass family for full mask", () => {
    const g = autotileLandGidForMask(0, () => 0.1);
    expect([1, 2, 3, 22]).toContain(g);
  });

  it("autotileLandGidForMask maps cardinal shores from lookup", () => {
    expect(autotileLandGidForMask(MASK_W, () => 0)).toBe(TERRAIN_SHORE_W_GID);
    expect(autotileLandGidForMask(MASK_E, () => 0)).toBe(TERRAIN_SHORE_E_GID);
    expect(autotileLandGidForMask(MASK_N, () => 0)).toBe(TERRAIN_SHORE_N_GID);
    expect(autotileLandGidForMask(MASK_S, () => 0)).toBe(TERRAIN_SHORE_S_GID);
  });

  it("2-bit corner uses inner GID when diagonal is land (N+W / NW land)", () => {
    const tw = 3;
    const th = 3;
    // Land: NW + center + E + S (center has N+W water, NW diag land, E/S land — not a 1-tile sliver).
    const isLand = (x: number, y: number) =>
      (x === 0 && y === 0) || (x === 1 && y === 1) || (x === 2 && y === 1) || (x === 1 && y === 2);
    const m = waterNeighborMask4(1, 1, tw, th, isLand);
    expect(m).toBe(MASK_N | MASK_W);
    expect(autotileLandGidForCell(1, 1, tw, th, isLand, m, () => 0)).toBe(38);
  });

  it("2-bit S+W corner uses inner tile 4 when SE diagonal is land", () => {
    const tw = 4;
    const th = 4;
    const isLand = (x: number, y: number) =>
      (x === 1 && y === 0) ||
      (x === 2 && y === 0) ||
      (x === 1 && y === 1) ||
      (x === 2 && y === 1) ||
      (x === 2 && y === 2);
    const m = waterNeighborMask4(1, 1, tw, th, isLand);
    expect(m).toBe(MASK_S | MASK_W);
    expect(autotileLandGidForCell(1, 1, tw, th, isLand, m, () => 0)).toBe(4);
  });

  it("sandPoolCornerGidForCell returns each quadrant for a 2×2 water pocket", () => {
    const tw = 7;
    const th = 7;
    const hole = (x: number, y: number) => x >= 2 && x <= 3 && y >= 2 && y <= 3;
    const isLand = (x: number, y: number) =>
      x >= 1 && x <= 5 && y >= 1 && y <= 5 && !hole(x, y);
    expect(sandPoolCornerGidForCell(1, 1, tw, th, isLand)).toBe(TERRAIN_SAND_POOL_CORNER_NW_GID);
    expect(sandPoolCornerGidForCell(4, 1, tw, th, isLand)).toBe(TERRAIN_SAND_POOL_CORNER_NE_GID);
    expect(sandPoolCornerGidForCell(1, 4, tw, th, isLand)).toBe(TERRAIN_SAND_POOL_CORNER_SW_GID);
    expect(sandPoolCornerGidForCell(4, 4, tw, th, isLand)).toBe(TERRAIN_SAND_POOL_CORNER_SE_GID);
    expect(autotileLandGidForCell(1, 1, tw, th, isLand, 0, () => 0)).toBe(TERRAIN_SAND_POOL_CORNER_NW_GID);
  });
});

describe("autotileIslandLandGidForCell", () => {
  it("uses concave pool-corner sand when mask 0 and one diagonal is water", () => {
    const tw = 7;
    const th = 7;
    const hole = (x: number, y: number) => x >= 2 && x <= 3 && y >= 2 && y <= 3;
    const isLand = (x: number, y: number) =>
      x >= 1 && x <= 5 && y >= 1 && y <= 5 && !hole(x, y);
    expect(autotileIslandLandGidForCell(1, 1, tw, th, isLand, 0, () => 0)).toBe(TERRAIN_SAND_POOL_CORNER_NW_GID);
    expect(autotileIslandLandGidForCell(4, 4, tw, th, isLand, 0, () => 0)).toBe(TERRAIN_SAND_POOL_CORNER_SE_GID);
  });

  it("uses uniform grass for interior and single-cell islets", () => {
    expect(autotileIslandLandGidForCell(4, 4, 9, 9, landRect(2, 2, 5, 5), 0, () => 0)).toBe(TERRAIN_GRASS_GID);
    const tw = 3;
    const th = 3;
    const islet = (x: number, y: number) => x === 1 && y === 1;
    const m = waterNeighborMask4(1, 1, tw, th, islet);
    expect(autotileIslandLandGidForCell(1, 1, tw, th, islet, m, () => 0)).toBe(TERRAIN_GRASS_GID);
  });

  it("south cardinal uses semantic south shore for island and full autotile", () => {
    expect(autotileLandGidForMask(MASK_S, () => 0)).toBe(TERRAIN_SHORE_S_GID);
    const tw = 5;
    const th = 5;
    const isLand = landRect(1, 1, 3, 3);
    const m = waterNeighborMask4(2, 3, tw, th, isLand);
    expect(m).toBe(MASK_S);
    expect(autotileLandGidForCell(2, 3, tw, th, isLand, m, () => 0)).toBe(TERRAIN_SHORE_S_GID);
    expect(autotileIslandLandGidForCell(2, 3, tw, th, isLand, m, () => 0)).toBe(TERRAIN_SHORE_S_GID);
    expect(autotileIslandLandGidForCell(2, 3, tw, th, isLand, m, () => 0, "normal")).toBe(TERRAIN_SHORE_S_GID);
  });

  it("keeps 3-water perimeter masks on shoreline tiles in compact policy", () => {
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_N | MASK_E | MASK_S, () => 0)).toBe(
      TERRAIN_SHORE_E_GID,
    );
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_N | MASK_W | MASK_S, () => 0)).toBe(
      TERRAIN_SHORE_W_GID,
    );
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_E | MASK_S | MASK_W, () => 0)).toBe(
      TERRAIN_SHORE_S_GID,
    );
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_N | MASK_E | MASK_W, () => 0)).toBe(
      TERRAIN_SHORE_N_GID,
    );
  });

  it("keeps opposite 2-water masks on shoreline tiles (never interior sand)", () => {
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_E | MASK_W, () => 0)).toBe(TERRAIN_SHORE_W_GID);
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_N | MASK_S, () => 0)).toBe(TERRAIN_SHORE_N_GID);
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_E | MASK_W, () => 0, "normal")).toBe(
      TERRAIN_SHORE_W_GID,
    );
    expect(autotileIslandLandGidForCell(0, 0, 1, 1, () => true, MASK_N | MASK_S, () => 0, "normal")).toBe(
      TERRAIN_SHORE_N_GID,
    );
  });

  it("uses shoreline corner instead of path tile 4 on micro-island S+W edges", () => {
    const tw = 4;
    const th = 4;
    const isLand = (x: number, y: number) =>
      (x === 1 && y === 0) ||
      (x === 2 && y === 0) ||
      (x === 1 && y === 1) ||
      (x === 2 && y === 1) ||
      (x === 2 && y === 2);
    const m = waterNeighborMask4(1, 1, tw, th, isLand);
    expect(autotileLandGidForCell(1, 1, tw, th, isLand, m, () => 0)).toBe(4);
    expect(autotileIslandLandGidForCell(1, 1, tw, th, isLand, m, () => 0)).toBe(TERRAIN_SHORE_SW_GID);
  });

  it("uses shoreline corner sprite for outer N+W in compact + normal", () => {
    const tw = 5;
    const th = 5;
    const isLand = landRect(1, 1, 3, 3);
    const m = waterNeighborMask4(1, 1, tw, th, isLand);
    expect(m).toBe(MASK_N | MASK_W);
    expect(autotileIslandLandGidForCell(1, 1, tw, th, isLand, m, () => 0)).toBe(TERRAIN_SHORE_NW_GID);
    expect(autotileIslandLandGidForCell(1, 1, tw, th, isLand, m, () => 0, "normal")).toBe(TERRAIN_SHORE_NW_GID);
  });

  it("uses shoreline corner sprites for all convex corner masks", () => {
    const tw = 5;
    const th = 5;
    const isLand = landRect(1, 1, 3, 3);
    const map: Record<number, number> = {
      [MASK_N | MASK_W]: TERRAIN_SHORE_NW_GID,
      [MASK_N | MASK_E]: TERRAIN_SHORE_NE_GID,
      [MASK_S | MASK_W]: TERRAIN_SHORE_SW_GID,
      [MASK_S | MASK_E]: TERRAIN_SHORE_SE_GID,
    };
    const cells: { tx: number; ty: number }[] = [
      { tx: 1, ty: 1 },
      { tx: 3, ty: 1 },
      { tx: 1, ty: 3 },
      { tx: 3, ty: 3 },
    ];
    for (const c of cells) {
      const m = waterNeighborMask4(c.tx, c.ty, tw, th, isLand);
      expect(autotileIslandLandGidForCell(c.tx, c.ty, tw, th, isLand, m, () => 0)).toBe(map[m]!);
      expect(autotileIslandLandGidForCell(c.tx, c.ty, tw, th, isLand, m, () => 0, "normal")).toBe(map[m]!);
    }
  });
});
