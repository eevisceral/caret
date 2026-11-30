import { describe, expect, it } from "vitest";
import { buildIslandLandFromSeed, flatLandCells } from "./islandLandGrid";
import { isFullSandfloorInteriorLandCell, waterNeighborMask4 } from "./landWaterAutotile";
import { listOpenInteriorSpawnCells, pickOpenInteriorSpawnCell } from "./islandSpawnCells";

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

describe("islandSpawnCells", () => {
  it("open interior spawn cells stay on non-shore land and remain deterministic", () => {
    const seed = 0x42c0ffee;
    const model = buildIslandLandFromSeed(seed, 320, 240);
    const a = listOpenInteriorSpawnCells(model, seed);
    const b = listOpenInteriorSpawnCells(model, seed);
    expect(a).toEqual(b);

    const cells = flatLandCells(model);
    for (const c of a) {
      expect(model.isLand(c.tx, c.ty)).toBe(true);
      expect(countLandNeighbors4(cells, c.tx, c.ty, model.tw, model.th)).toBe(4);
    }
  });

  it("seeded spawn pick uses open interior cells when available", () => {
    const seed = 0x12345678;
    const model = buildIslandLandFromSeed(seed, 320, 240);
    const open = listOpenInteriorSpawnCells(model, seed);
    if (open.length === 0) {
      return;
    }
    const expected = new Set(open.map((c) => `${c.tx},${c.ty}`));
    for (let i = 0; i < 20; i += 1) {
      const picked = pickOpenInteriorSpawnCell(model, seed, 0, i + 1);
      expect(picked).not.toBeNull();
      expect(expected.has(`${picked?.tx},${picked?.ty}`)).toBe(true);
    }
  });

  it("spawn pick is always full sandfloor interior when non-null, and matches the open list", () => {
    const decorSeed = 0;
    for (const islandSeed of [0, 0x42c0ffee, 0x12345678, 0xdead01, 0x9000f00d]) {
      const model = buildIslandLandFromSeed(islandSeed, 320, 240);
      const openSet = new Set(
        listOpenInteriorSpawnCells(model, islandSeed, decorSeed).map((c) => `${c.tx},${c.ty}`),
      );
      const isLand2d = (x: number, y: number) => model.isLand(x, y);
      for (let salt = 0; salt < 12; salt += 1) {
        const p = pickOpenInteriorSpawnCell(model, islandSeed, decorSeed, salt);
        if (p == null) {
          continue;
        }
        expect(model.isLand(p.tx, p.ty)).toBe(true);
        expect(isFullSandfloorInteriorLandCell(p.tx, p.ty, model.tw, model.th, isLand2d)).toBe(true);
        expect(waterNeighborMask4(p.tx, p.ty, model.tw, model.th, isLand2d)).toBe(0);
        expect(openSet.has(`${p.tx},${p.ty}`)).toBe(true);
      }
    }
  });
});
