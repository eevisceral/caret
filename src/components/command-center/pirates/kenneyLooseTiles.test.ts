// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PIRATE_SHEET_COLS = 17;
const PIRATE_TILE_COUNT = 136;
const TILES_DIR = path.join(
  process.cwd(),
  "public/third-party/kenney-monochrome-pirates/tiles-by-gid",
);

describe("Kenney Monochrome Pirates loose tile PNGs", () => {
  it("has exactly 136 tiles named gid-NNN-rR-cC.png (GID 001–136, row-major 17×8 grid)", () => {
    expect(
      fs.existsSync(TILES_DIR),
      `Expected Kenney loose tiles directory to exist: ${TILES_DIR}`,
    ).toBe(true);

    const entries = fs.readdirSync(TILES_DIR);
    if (entries.length === 0) {
      expect.fail(
        `Expected Kenney loose tiles directory not to be empty: ${TILES_DIR}`,
      );
    }

    const pngNames = new Set(
      entries.filter((name: string) => name.endsWith(".png")),
    );
    if (pngNames.size === 0) {
      expect.fail(
        `Expected at least one PNG in Kenney loose tiles directory: ${TILES_DIR}`,
      );
    }

    for (let gid = 1; gid <= PIRATE_TILE_COUNT; gid += 1) {
      const idx = gid - 1;
      const r = Math.floor(idx / PIRATE_SHEET_COLS);
      const c = idx % PIRATE_SHEET_COLS;
      const expected = `gid-${String(gid).padStart(3, "0")}-r${r}-c${c}.png`;
      expect(
        pngNames.has(expected),
        `Missing expected tile file: ${expected} (Tiled GID ${gid}, row ${r}, col ${c})`,
      ).toBe(true);
    }

    expect(
      pngNames.size,
      `Expected exactly ${PIRATE_TILE_COUNT} PNG files in ${TILES_DIR}, found ${pngNames.size}`,
    ).toBe(PIRATE_TILE_COUNT);
  });
});
