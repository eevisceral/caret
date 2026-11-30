import { describe, expect, it } from "vitest";
import {
  closestLandCandidatesToBoatRun,
  chebyshevDistanceToTwoTileHorizontalRun,
  collectLandNearTwoTileHorizontalRun,
  collectRowboatLeftCellsWithFallback,
  collectRowboatShorelineWaterLeftCells,
  isRowboatNorthOrSouthOpenWater,
  isRowboatOneTileInlandNorthOrSouthShore,
  isRowboatShorelineOpenSeaWaterPair,
  isRowboatShoreStripFacingOpenSea,
  rowboatHasMinHorizontalLandRun,
  rowboatRelaxedShorelinePair,
  waterHasClearCardinalRayToNorthEdge,
  waterHasClearCardinalRayToSouthEdge,
} from "./islandRowboat";

describe("islandRowboat", () => {
  it("detects N/S open water for a horizontal pair", () => {
    const tw = 5;
    const th = 4;
    const cells = new Array<boolean>(tw * th).fill(false);
    const setLand = (tx: number, ty: number) => {
      cells[ty * tw + tx] = true;
    };
    for (let tx = 0; tx < 5; tx += 1) {
      setLand(tx, 2);
    }
    const leftI = 1 + 2 * tw;
    const rightI = leftI + 1;
    expect(isRowboatNorthOrSouthOpenWater(cells, leftI, rightI, tw, th)).toBe(true);
  });

  it("collectRowboatLeftCellsWithFallback with inland rule excludes on-shore pairs", () => {
    const tw = 6;
    const th = 5;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let tx = 1; tx <= 4; tx += 1) {
      for (let ty = 1; ty <= 3; ty += 1) {
        cells[ty * tw + tx] = true;
      }
    }
    const inland = (l: number, r: number) => isRowboatOneTileInlandNorthOrSouthShore(cells, l, r, tw, th);
    const pool = collectRowboatLeftCellsWithFallback(cells, tw, th, [inland]);
    expect(pool.length).toBeGreaterThan(0);
    for (const leftI of pool) {
      expect(inland(leftI, leftI + 1)).toBe(true);
      expect(isRowboatNorthOrSouthOpenWater(cells, leftI, leftI + 1, tw, th)).toBe(false);
    }
  });

  it("isRowboatOneTileInlandNorthOrSouthShore requires a shoreline buffer row toward the sea", () => {
    const tw = 5;
    const th = 5;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let tx = 0; tx < 5; tx += 1) {
      cells[tx + 1 * tw] = true;
      cells[tx + 2 * tw] = true;
      cells[tx + 3 * tw] = true;
    }
    const onShoreLeft = 1 + 1 * tw;
    expect(isRowboatNorthOrSouthOpenWater(cells, onShoreLeft, onShoreLeft + 1, tw, th)).toBe(true);
    expect(isRowboatOneTileInlandNorthOrSouthShore(cells, onShoreLeft, onShoreLeft + 1, tw, th)).toBe(false);
    const inlandLeft = 1 + 2 * tw;
    expect(isRowboatOneTileInlandNorthOrSouthShore(cells, inlandLeft, inlandLeft + 1, tw, th)).toBe(true);
    expect(isRowboatNorthOrSouthOpenWater(cells, inlandLeft, inlandLeft + 1, tw, th)).toBe(false);
  });

  it("isRowboatOneTileInlandNorthOrSouthShore rejects beaches toward enclosed interior pools", () => {
    const tw = 10;
    const th = 12;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let ty = 1; ty <= 10; ty += 1) {
      for (let tx = 1; tx <= 8; tx += 1) {
        cells[ty * tw + tx] = true;
      }
    }
    for (const [tx, ty] of [
      [4, 4],
      [5, 4],
      [4, 5],
      [5, 5],
    ] as const) {
      cells[ty * tw + tx] = false;
    }
    const poolWater = 4 + 5 * tw;
    expect(waterHasClearCardinalRayToNorthEdge(poolWater, cells, tw, th)).toBe(false);
    const boatLeft = 4 + 7 * tw;
    expect(isRowboatOneTileInlandNorthOrSouthShore(cells, boatLeft, boatLeft + 1, tw, th)).toBe(false);
  });

  it("waterHasClearCardinalRayToNorthEdge is false when a northward march hits land before the top edge", () => {
    const tw = 6;
    const th = 6;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let ty = 1; ty <= 4; ty += 1) {
      for (let tx = 1; tx <= 4; tx += 1) {
        cells[ty * tw + tx] = true;
      }
    }
    for (const [tx, ty] of [
      [2, 2],
      [3, 2],
      [2, 3],
      [3, 3],
    ] as const) {
      cells[ty * tw + tx] = false;
    }
    expect(waterHasClearCardinalRayToNorthEdge(2 + 2 * tw, cells, tw, th)).toBe(false);
  });

  it("waterHasClearCardinalRayToSouthEdge reaches the bottom map row through water", () => {
    const tw = 4;
    const th = 4;
    const cells = new Array<boolean>(tw * th).fill(true);
    for (let tx = 0; tx < tw; tx += 1) {
      cells[tx + (th - 1) * tw] = false;
    }
    cells[1 + (th - 2) * tw] = false;
    expect(waterHasClearCardinalRayToSouthEdge(1 + (th - 2) * tw, cells, tw, th)).toBe(true);
  });

  it("isRowboatShorelineOpenSeaWaterPair is true for water north of a beach with open sea to the map north", () => {
    const tw = 6;
    const th = 3;
    const cells = new Array<boolean>(tw * th).fill(false);
    // Row 0: sea (boat sits here); row 1: beach; row 2: water.
    for (let tx = 0; tx < tw; tx += 1) {
      cells[tx + 1 * tw] = true;
    }
    const leftI = 1 + 0 * tw;
    expect(cells[leftI]).toBe(false);
    expect(cells[leftI + tw]).toBe(true);
    expect(isRowboatShorelineOpenSeaWaterPair(cells, leftI, leftI + 1, tw, th)).toBe(true);
  });

  it("collectRowboatShorelineWaterLeftCells only yields water cells", () => {
    const tw = 6;
    const th = 3;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let tx = 0; tx < tw; tx += 1) {
      cells[tx + 1 * tw] = true;
    }
    const pool = collectRowboatShorelineWaterLeftCells(
      cells,
      tw,
      th,
      (l, r) => isRowboatShorelineOpenSeaWaterPair(cells, l, r, tw, th),
    );
    expect(pool.length).toBeGreaterThan(0);
    for (const leftI of pool) {
      expect(cells[leftI]).toBe(false);
      expect(cells[leftI + 1]).toBe(false);
    }
  });

  it("isRowboatShoreStripFacingOpenSea allows one land row against open sea (no extra inland buffer)", () => {
    const tw = 6;
    const th = 2;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let tx = 0; tx < tw; tx += 1) {
      cells[tx + 1 * tw] = true;
    }
    const leftI = 1 + 1 * tw;
    expect(isRowboatOneTileInlandNorthOrSouthShore(cells, leftI, leftI + 1, tw, th)).toBe(false);
    expect(isRowboatShoreStripFacingOpenSea(cells, leftI, leftI + 1, tw, th)).toBe(true);
  });

  it("rowboatHasMinHorizontalLandRun requires 3+ contiguous land on the boat row", () => {
    const tw = 5;
    const th = 2;
    const cells = new Array<boolean>(tw * th).fill(false);
    for (let tx = 1; tx <= 2; tx += 1) {
      cells[tx + 0 * tw] = true;
    }
    expect(rowboatHasMinHorizontalLandRun(cells, 1 + 0 * tw, tw)).toBe(false);
    cells[3 + 0 * tw] = true;
    expect(rowboatHasMinHorizontalLandRun(cells, 1 + 0 * tw, tw)).toBe(true);
  });

  it("closestLandCandidatesToBoatRun keeps only minimal Chebyshev distance to the boat run", () => {
    const tw = 5;
    const leftI = 1 + 1 * tw;
    expect(chebyshevDistanceToTwoTileHorizontalRun(0 + 1 * tw, leftI, tw)).toBe(1);
    expect(chebyshevDistanceToTwoTileHorizontalRun(4 + 1 * tw, leftI, tw)).toBe(2);
    const pool = [0 + 0 * tw, 0 + 1 * tw, 4 + 1 * tw];
    const closest = closestLandCandidatesToBoatRun(pool, leftI, tw);
    expect(closest).toEqual([0 + 0 * tw, 0 + 1 * tw]);
  });

  it("collectLandNearTwoTileHorizontalRun lists neighbors around an E–W pair", () => {
    const tw = 5;
    const th = 3;
    const cells = new Array<boolean>(tw * th).fill(false);
    cells[1 + 1 * tw] = true;
    cells[2 + 1 * tw] = true;
    cells[0 + 1 * tw] = true;
    cells[3 + 1 * tw] = true;
    const leftI = 1 + 1 * tw;
    const near = collectLandNearTwoTileHorizontalRun(leftI, tw, th, 1, cells);
    expect(near).toContain(0 + 1 * tw);
    expect(near).toContain(3 + 1 * tw);
    expect(near).not.toContain(leftI);
    expect(near).not.toContain(leftI + 1);
  });

  it("rowboatRelaxedShorelinePair is true when either tile touches water", () => {
    const tw = 4;
    const th = 3;
    const cells = new Array<boolean>(tw * th).fill(false);
    cells[1 + 1 * tw] = true;
    cells[2 + 1 * tw] = true;
    expect(rowboatRelaxedShorelinePair(cells, 1 + 1 * tw, 2 + 1 * tw, tw, th)).toBe(true);
  });
});
