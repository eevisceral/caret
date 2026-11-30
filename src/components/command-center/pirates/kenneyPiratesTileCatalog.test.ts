import { describe, expect, it } from "vitest";
import {
  ISLAND_PROP_BEACH_GIDS,
  ISLAND_PROP_ROCK_GIDS,
  ISLAND_PROP_TREE_GIDS,
  PIRATE_SHIP_BLOCKED_GIDS,
  TERRAIN_SAND_POOL_CORNER_NE_GID,
  TERRAIN_SAND_POOL_CORNER_NW_GID,
  TERRAIN_SAND_POOL_CORNER_SE_GID,
  TERRAIN_SAND_POOL_CORNER_SW_GID,
  TERRAIN_SHORE_E_GID,
  TERRAIN_SHORE_N_GID,
  TERRAIN_SHORE_S_GID,
  TERRAIN_SHORE_W_GID,
  TERRAIN_WATER_B_GID,
  TERRAIN_WATER_C_GID,
  TERRAIN_WATER_GID,
  WATER_BOULDER_SCATTER_GIDS,
  WATER_FLOATING_BOTTLE_GID,
  WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
  WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
  WATER_BOULDER_GROUP_GIDS,
  WATER_BOULDER_GROUP_TOP_LEFT_GID,
  WATER_BOULDER_GROUP_TOP_RIGHT_GID,
  SEA_SCATTER_GIDS,
  pickIslandThemedPropGid,
  pickNonBlockedDecorGid,
} from "./kenneyPiratesTileCatalog";
import { kenneyMonochromePiratesTileByGid } from "./kenneyPiratesTileManifest";
import { mulberry32 } from "./seededRng";

describe("kenneyPiratesTileCatalog", () => {
  it("pickNonBlockedDecorGid never returns a blocked id", () => {
    const rng = mulberry32(0xdeadbeef);
    for (let i = 0; i < 200; i += 1) {
      const g = pickNonBlockedDecorGid(rng);
      expect(PIRATE_SHIP_BLOCKED_GIDS.has(g)).toBe(false);
    }
  });

  it("pickIslandThemedPropGid only returns curated tree, rock, or beach GIDs", () => {
    const allowed = new Set<number>([
      ...ISLAND_PROP_TREE_GIDS,
      ...ISLAND_PROP_ROCK_GIDS,
      ...ISLAND_PROP_BEACH_GIDS,
    ]);
    const rng = mulberry32(0xf00d);
    for (let i = 0; i < 500; i += 1) {
      const g = pickIslandThemedPropGid(rng, i);
      expect(allowed.has(g)).toBe(true);
    }
  });

  it("water and shoreline terrain constants stay bound to seafloor/sandfloor semantic ids", () => {
    const expectations: ReadonlyArray<{ gid: number; id: string; summaryIncludes: string }> = [
      { gid: TERRAIN_WATER_GID, id: "seafloor-full", summaryIncludes: "seafloor-full" },
      { gid: TERRAIN_WATER_B_GID, id: "seafloor-full-alt", summaryIncludes: "seafloor-full-alt" },
      { gid: TERRAIN_WATER_C_GID, id: "seafloor-full-alt-2", summaryIncludes: "seafloor-full-alt-2" },
      { gid: TERRAIN_SHORE_W_GID, id: "sandfloor-left-shore", summaryIncludes: "sandfloor-left-shore" },
      { gid: TERRAIN_SHORE_E_GID, id: "sandfloor-right-shore", summaryIncludes: "sandfloor-right-shore" },
      { gid: TERRAIN_SHORE_N_GID, id: "sandfloor-top-shore", summaryIncludes: "sandfloor-top-shore" },
      { gid: TERRAIN_SHORE_S_GID, id: "sandfloor-bottom-shore", summaryIncludes: "sandfloor-bottom-shore" },
      { gid: TERRAIN_SAND_POOL_CORNER_NW_GID, id: "sandfloor-pool-corner-nw", summaryIncludes: "sandfloor-pool-corner-nw" },
      { gid: TERRAIN_SAND_POOL_CORNER_NE_GID, id: "sandfloor-pool-corner-ne", summaryIncludes: "sandfloor-pool-corner-ne" },
      { gid: TERRAIN_SAND_POOL_CORNER_SW_GID, id: "sandfloor-pool-corner-sw", summaryIncludes: "sandfloor-pool-corner-sw" },
      { gid: TERRAIN_SAND_POOL_CORNER_SE_GID, id: "sandfloor-pool-corner-se", summaryIncludes: "sandfloor-pool-corner-se" },
    ];

    for (const entry of expectations) {
      const row = kenneyMonochromePiratesTileByGid(entry.gid);
      expect(row).toBeDefined();
      expect(row?.id).toBe(entry.id);
      expect(row?.summary).toContain(entry.summaryIncludes);
    }
  });

  it("defines a stable 2x2 grouped water boulder mapping", () => {
    expect(WATER_BOULDER_GROUP_GIDS).toEqual([
      WATER_BOULDER_GROUP_TOP_LEFT_GID,
      WATER_BOULDER_GROUP_TOP_RIGHT_GID,
      WATER_BOULDER_GROUP_BOTTOM_LEFT_GID,
      WATER_BOULDER_GROUP_BOTTOM_RIGHT_GID,
    ]);
    expect(WATER_BOULDER_GROUP_GIDS).toEqual([52, 53, 69, 70]);
    for (const gid of WATER_BOULDER_GROUP_GIDS) {
      expect(SEA_SCATTER_GIDS).not.toContain(gid);
    }
  });

  it("keeps curated water boulder scatter and floating bottle mappings stable", () => {
    expect(WATER_BOULDER_SCATTER_GIDS).toEqual([35, 36, 54]);
    for (const gid of WATER_BOULDER_SCATTER_GIDS) {
      expect(SEA_SCATTER_GIDS).toContain(gid);
    }
    expect(SEA_SCATTER_GIDS).not.toContain(WATER_FLOATING_BOTTLE_GID);
    expect(WATER_FLOATING_BOTTLE_GID).toBe(91);
  });
});
