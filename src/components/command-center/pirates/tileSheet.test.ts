import { describe, expect, it } from "vitest";
import {
  gidToSheetIndex1Based,
  indexToSourceRect,
  loadPirateTilemapPackedImage,
  PIRATE_SHEET_PX_H,
  PIRATE_SHEET_PX_W,
  PIRATE_TILE_COUNT,
  PIRATE_TILEMAP_PACKED_URL,
} from "./tileSheet";

describe("tileSheet", () => {
  it("maps gid 1 to top-left rect", () => {
    const r = indexToSourceRect(0);
    expect(r.sx).toBe(0);
    expect(r.sy).toBe(0);
    expect(r.w).toBe(16);
    expect(r.h).toBe(16);
  });
  it("last gid 136 is bottom-right of grid", () => {
    const r = indexToSourceRect(135);
    expect(r.sx + r.w).toBeLessThanOrEqual(PIRATE_SHEET_PX_W);
    expect(r.sy + r.h).toBeLessThanOrEqual(PIRATE_SHEET_PX_H);
  });
  it("gid 0 maps to -1", () => {
    expect(gidToSheetIndex1Based(0)).toBe(-1);
  });
  it("out-of-range gids are invalid", () => {
    expect(gidToSheetIndex1Based(200)).toBe(-1);
  });
  it("tile count matches grid", () => {
    expect(PIRATE_TILE_COUNT).toBe(17 * 8);
  });
  it("loadPirateTilemapPackedImage returns a single in-flight promise", () => {
    const a = loadPirateTilemapPackedImage();
    const b = loadPirateTilemapPackedImage();
    expect(b).toBe(a);
  });
  it("packed tilemap URL points at the numbered Kenney asset filename", () => {
    expect(PIRATE_TILEMAP_PACKED_URL).toContain(
      "02-tilemap-packed-kenney-monochrome-pirates-272x128.png",
    );
  });
});
