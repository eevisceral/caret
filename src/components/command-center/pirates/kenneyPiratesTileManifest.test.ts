import { describe, expect, it } from "vitest";
import { KENNEY_MONOCHROME_PIRATES_TILES, kenneyMonochromePiratesTileByGid } from "./kenneyPiratesTileManifest";
import { PIRATE_TILE_COUNT } from "./tileSheet";
import {
  ISLAND_ANCHOR_GID,
  ISLAND_FLAG_SMALL_GID,
  ISLAND_ROWBOAT_LEFT_GID,
  ISLAND_ROWBOAT_RIGHT_GID,
  ISLAND_ROUGH_SAND_PATCH_GID,
  ISLAND_X_MARK_GID,
  KENNEY_TERRAIN_SEMANTIC_TILES,
  TERRAIN_GRASS_GID,
  TERRAIN_SHORE_W_GID,
  TERRAIN_WATER_GID,
  TREASURE_CHEST_CLOSED_GID,
  TREASURE_CHEST_HALF_OPEN_GID,
  TREASURE_CHEST_OPEN_GID,
  WATER_FLOATING_BOTTLE_GID,
  WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
  WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
  WATER_BOULDER_GROUP_TOP_LEFT_GID,
  WATER_BOULDER_GROUP_TOP_RIGHT_GID,
} from "./kenneyPiratesTileCatalog";

describe("kenneyPiratesTileManifest", () => {
  it("lists every packed tile once in GID order", () => {
    expect(KENNEY_MONOCHROME_PIRATES_TILES).toHaveLength(PIRATE_TILE_COUNT);
    const ids = new Set<string>();
    for (let i = 0; i < KENNEY_MONOCHROME_PIRATES_TILES.length; i += 1) {
      const row = KENNEY_MONOCHROME_PIRATES_TILES[i]!;
      expect(row.gid).toBe(i + 1);
      expect(row.sheetIndex0).toBe(i);
      ids.add(row.id);
    }
    expect(ids.size).toBe(PIRATE_TILE_COUNT);
  });

  it("lookup matches array entries", () => {
    for (const row of KENNEY_MONOCHROME_PIRATES_TILES) {
      expect(kenneyMonochromePiratesTileByGid(row.gid)).toEqual(row);
    }
    expect(kenneyMonochromePiratesTileByGid(0)).toBeUndefined();
    expect(kenneyMonochromePiratesTileByGid(137)).toBeUndefined();
  });

  it("uses semantic terrain ids and aligned labels for known terrain tiles", () => {
    expect(kenneyMonochromePiratesTileByGid(TERRAIN_WATER_GID)).toMatchObject({
      gid: TERRAIN_WATER_GID,
      id: "seafloor-full",
      artLabel: "Sea floor (full)",
    });
    expect(kenneyMonochromePiratesTileByGid(TERRAIN_GRASS_GID)).toMatchObject({
      gid: TERRAIN_GRASS_GID,
      id: "sandfloor-full-a",
      artLabel: "Sand floor (full A)",
    });
    expect(kenneyMonochromePiratesTileByGid(TERRAIN_SHORE_W_GID)).toMatchObject({
      gid: TERRAIN_SHORE_W_GID,
      id: "sandfloor-left-shore",
      artLabel: "Sand floor (left shore)",
    });

    for (const tile of Object.values(KENNEY_TERRAIN_SEMANTIC_TILES)) {
      expect(kenneyMonochromePiratesTileByGid(tile.gid)).toMatchObject({
        gid: tile.gid,
        id: tile.semanticId,
        summary: tile.summary,
        artLabel: tile.artLabel,
      });
    }
  });

  it("sets artLabel only for curated / role-based tiles", () => {
    expect(kenneyMonochromePiratesTileByGid(TERRAIN_WATER_GID)).toMatchObject({
      gid: TERRAIN_WATER_GID,
      artLabel: "Sea floor (full)",
    });
    expect(kenneyMonochromePiratesTileByGid(78)).toMatchObject({
      gid: 78,
      artLabel: "Galleon (sample map)",
    });
    expect(kenneyMonochromePiratesTileByGid(83)).toMatchObject({
      gid: 83,
      artLabel: "Prop fragment (excluded)",
    });
    const unlabeled = KENNEY_MONOCHROME_PIRATES_TILES.find((r) => r.artLabel === undefined);
    expect(unlabeled).toBeDefined();
    expect(unlabeled!.artLabel).toBeUndefined();
  });

  it("labels treasure chest status sprites with stable curated ids", () => {
    expect(kenneyMonochromePiratesTileByGid(TREASURE_CHEST_OPEN_GID)).toMatchObject({
      gid: TREASURE_CHEST_OPEN_GID,
      id: "prop-treasure-chest-open",
      artLabel: "Treasure chest (open)",
    });
    expect(kenneyMonochromePiratesTileByGid(TREASURE_CHEST_HALF_OPEN_GID)).toMatchObject({
      gid: TREASURE_CHEST_HALF_OPEN_GID,
      id: "prop-treasure-chest-half-open",
      artLabel: "Treasure chest (half-open)",
    });
    expect(kenneyMonochromePiratesTileByGid(TREASURE_CHEST_CLOSED_GID)).toMatchObject({
      gid: TREASURE_CHEST_CLOSED_GID,
      id: "prop-treasure-chest-closed",
      artLabel: "Treasure chest (closed)",
    });
  });

  it("labels singleton island decor props with stable curated ids", () => {
    expect(kenneyMonochromePiratesTileByGid(ISLAND_ROUGH_SAND_PATCH_GID)).toMatchObject({
      gid: ISLAND_ROUGH_SAND_PATCH_GID,
      id: "prop-island-rough-sand-patch",
      artLabel: "Rough sand patch",
    });
    expect(kenneyMonochromePiratesTileByGid(ISLAND_ANCHOR_GID)).toMatchObject({
      gid: ISLAND_ANCHOR_GID,
      id: "prop-island-anchor",
      artLabel: "Anchor",
    });
    expect(kenneyMonochromePiratesTileByGid(ISLAND_X_MARK_GID)).toMatchObject({
      gid: ISLAND_X_MARK_GID,
      id: "prop-island-x-mark",
      artLabel: "X mark",
    });
  });

  it("labels grouped water boulder tiles with stable curated ids", () => {
    expect(kenneyMonochromePiratesTileByGid(WATER_BOULDER_GROUP_TOP_LEFT_GID)).toMatchObject({
      gid: WATER_BOULDER_GROUP_TOP_LEFT_GID,
      id: "prop-water-boulder-group-top-left",
      artLabel: "Water boulder (group top-left)",
    });
    expect(kenneyMonochromePiratesTileByGid(WATER_BOULDER_GROUP_TOP_RIGHT_GID)).toMatchObject({
      gid: WATER_BOULDER_GROUP_TOP_RIGHT_GID,
      id: "prop-water-boulder-group-top-right",
      artLabel: "Water boulder (group top-right)",
    });
    expect(kenneyMonochromePiratesTileByGid(WATER_BOULDER_GROUP_BOTTOM_LEFT_GID)).toMatchObject({
      gid: WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
      id: "prop-water-boulder-group-bottom-left",
      artLabel: "Water boulder (group bottom-left)",
    });
    expect(kenneyMonochromePiratesTileByGid(WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID)).toMatchObject({
      gid: WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
      id: "prop-water-boulder-group-bottom-right",
      artLabel: "Water boulder (group bottom-right)",
    });
  });

  it("labels floating bottle water decor with stable curated id", () => {
    expect(kenneyMonochromePiratesTileByGid(WATER_FLOATING_BOTTLE_GID)).toMatchObject({
      gid: WATER_FLOATING_BOTTLE_GID,
      id: "prop-water-floating-bottle",
      artLabel: "Floating bottle",
    });
  });

  it("labels small beach flag for curated boat-side placement", () => {
    expect(kenneyMonochromePiratesTileByGid(ISLAND_FLAG_SMALL_GID)).toMatchObject({
      gid: ISLAND_FLAG_SMALL_GID,
      id: "prop-island-flag-small",
      artLabel: "Island flag (small)",
    });
  });

  it("labels paired rowboat shore props before generic ship-blocked copy", () => {
    expect(kenneyMonochromePiratesTileByGid(ISLAND_ROWBOAT_LEFT_GID)).toMatchObject({
      gid: ISLAND_ROWBOAT_LEFT_GID,
      id: "prop-island-rowboat-left",
      artLabel: "Rowboat (stern)",
    });
    expect(kenneyMonochromePiratesTileByGid(ISLAND_ROWBOAT_RIGHT_GID)).toMatchObject({
      gid: ISLAND_ROWBOAT_RIGHT_GID,
      id: "prop-island-rowboat-right",
      artLabel: "Rowboat (bow)",
    });
  });
});
